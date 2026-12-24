// Local model profile, capability detection and consent-gated fallback — AI01.
// A local provider has an explicit loopback endpoint that must be present in an
// explicit address allowlist. Capabilities are detected from the local model
// (never assumed); image inputs are blocked unless the model reports image
// support. Cloud fallback is never automatic: it requires explicit consent.

import { assertNoRedirect } from "./redirect";
import { fetchWithBackoff, isRateLimitStatus, type BackoffListener } from "./rateLimit";
import type {
  Provider,
  ProviderApplyInput,
  ProviderApplyOutput,
  ProviderCapability,
  ProviderErrorInfo,
  ProviderImageInput,
  ProviderKind,
  ProviderProposeInput,
  ProviderProposeOutput,
  ProviderReadInput,
  ProviderReadOutput,
  ProviderRenderInput,
  ProviderRenderOutput,
  ProviderToolName,
  StreamHandler,
  CancelToken,
} from "./types";
import { ProviderError, ProviderErrorCode, normalizeError } from "./errors";
import { throwIfCancelled } from "./cancel";
import { streamWithOneEnd } from "./stream";
import { ProviderConnectionLog, type ConnectionOutcome } from "./connection-log";
import { redactSecretString } from "./redact";

const DEFAULT_LOCAL_TIMEOUT_MS = 15000;
const DEFAULT_LOCAL_MAX_CONTEXT = 4096;
const ALLOWED_TOOLS: ProviderToolName[] = [
  "read",
  "propose",
  "apply",
  "render",
  "cancel",
  "capabilities",
];
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export interface LocalModelDeclaredCapabilities {
  supports_images?: boolean;
  supports_text?: boolean;
  max_context_tokens?: number;
  streaming?: boolean;
  tools?: ProviderToolName[];
}

export interface LocalModelProfile {
  id: string;
  name: string;
  /** Explicit local base URL, for example http://127.0.0.1:11434/v1 */
  endpoint: string;
  model: string;
  /** Explicit allowlist of permitted addresses (host:port, origin or full endpoint). */
  allowed_addresses: string[];
  timeout_ms?: number;
  /** Optional model metadata used only when no probe is requested. */
  declared_capabilities?: LocalModelDeclaredCapabilities;
}

export interface LocalModelCapabilities extends ProviderCapability {
  model: string;
  supports_images: boolean;
  supports_text: boolean;
  media_inputs: string[];
  detected_from: "probe" | "declared";
}

export interface LocalEndpointValidation {
  ok: boolean;
  url?: URL;
  address?: string;
  code?: string;
  message?: string;
}

function defaultPortFor(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === "https:" ? "443" : "80";
}

function normalizeAllowEntry(entry: string): string {
  return entry.trim().toLowerCase().replace(/\/+$/, "");
}

/** Validate that a local endpoint is loopback and explicitly allowlisted. */
export function validateLocalEndpoint(profile: LocalModelProfile): LocalEndpointValidation {
  let url: URL;
  try {
    url = new URL(profile.endpoint);
  } catch {
    return {
      ok: false,
      code: "LOCAL_ENDPOINT_NOT_ALLOWED",
      message: `Local endpoint "${profile.endpoint}" is not a valid URL.`,
    };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return {
      ok: false,
      code: "LOCAL_ENDPOINT_NOT_ALLOWED",
      message: `Local endpoint must use http or https (got "${url.protocol}").`,
    };
  }
  if (url.username || url.password) {
    return {
      ok: false,
      code: "LOCAL_ENDPOINT_NOT_ALLOWED",
      message: "Local endpoint must not contain credentials.",
    };
  }
  const hostname = url.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) {
    return {
      ok: false,
      code: ProviderErrorCode.LOCAL_ENDPOINT_NOT_LOOPBACK,
      message: `Local endpoint host "${url.hostname}" is not a loopback address.`,
    };
  }
  const address = `${hostname}:${defaultPortFor(url)}`;
  const allowed = new Set((profile.allowed_addresses ?? []).map(normalizeAllowEntry));
  if (allowed.size === 0) {
    return {
      ok: false,
      code: ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
      message: "Local profile requires an explicit address allowlist.",
    };
  }
  const candidates = [
    address,
    `${url.protocol}//${address}`,
    url.origin.toLowerCase(),
    normalizeAllowEntry(profile.endpoint),
  ];
  if (!candidates.some((candidate) => allowed.has(candidate))) {
    return {
      ok: false,
      code: ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
      message: `Local endpoint address "${address}" is not in the explicit allowlist.`,
    };
  }
  return { ok: true, url, address };
}

function endpointFor(profile: LocalModelProfile, path: string): string {
  const base = profile.endpoint.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

/** Whether a provider capability declaration supports image inputs. */
export function capabilitiesSupportImages(capabilities: ProviderCapability): boolean {
  const metadata = capabilities.metadata ?? {};
  if (metadata["supports_images"] === true) return true;
  const mediaInputs = metadata["media_inputs"];
  if (Array.isArray(mediaInputs) && mediaInputs.includes("image")) return true;
  return false;
}

/** Block image payloads before any network request when the model is text-only. */
export function assertInputCapability(
  capabilities: ProviderCapability,
  input: { images?: ProviderImageInput[] },
): void {
  const images = input.images ?? [];
  if (images.length === 0) return;
  if (!capabilitiesSupportImages(capabilities)) {
    throw new ProviderError(
      ProviderErrorCode.UNSUPPORTED_CAPABILITY,
      `Provider does not support image inputs; ${images.length} image(s) were blocked before sending.`,
      { details: { capability: "images", blocked_images: images.length } },
    );
  }
}

function capabilityFromProbe(
  profile: LocalModelProfile,
  body: Record<string, unknown>,
): LocalModelCapabilities {
  const supportsImages = body["supports_images"] === true;
  const supportsText = body["supports_text"] !== false;
  const rawTools = Array.isArray(body["tools"]) ? body["tools"] : [];
  const tools = rawTools.filter(
    (tool): tool is ProviderToolName =>
      typeof tool === "string" && (ALLOWED_TOOLS as string[]).includes(tool),
  );
  const maxTokens = body["max_context_tokens"];
  const maxContext =
    typeof maxTokens === "number" && Number.isInteger(maxTokens) && maxTokens > 0
      ? maxTokens
      : DEFAULT_LOCAL_MAX_CONTEXT;
  const model = typeof body["model"] === "string" && body["model"].length > 0
    ? body["model"]
    : profile.model;
  const mediaInputs = supportsImages ? ["text", "image"] : ["text"];
  return {
    tools: tools.length > 0 ? tools : ["read", "propose"],
    streaming: body["streaming"] === true,
    cancel: true,
    max_context_tokens: maxContext,
    output_formats: ["json"],
    auth_required: false,
    metadata: {
      local: true,
      model,
      supports_images: supportsImages,
      supports_text: supportsText,
      media_inputs: mediaInputs,
      endpoint: redactSecretString(profile.endpoint),
      detected_from: "probe",
    },
    model,
    supports_images: supportsImages,
    supports_text: supportsText,
    media_inputs: mediaInputs,
    detected_from: "probe",
  };
}

function declaredCapability(profile: LocalModelProfile): LocalModelCapabilities {
  const declared = profile.declared_capabilities ?? {};
  const supportsImages = declared.supports_images === true;
  const supportsText = declared.supports_text !== false;
  const maxContext =
    typeof declared.max_context_tokens === "number" && declared.max_context_tokens > 0
      ? Math.floor(declared.max_context_tokens)
      : DEFAULT_LOCAL_MAX_CONTEXT;
  const tools = (declared.tools ?? ["read", "propose"]).filter((tool) =>
    (ALLOWED_TOOLS as string[]).includes(tool),
  );
  const mediaInputs = supportsImages ? ["text", "image"] : ["text"];
  return {
    tools: tools.length > 0 ? tools : ["read", "propose"],
    streaming: declared.streaming === true,
    cancel: true,
    max_context_tokens: maxContext,
    output_formats: ["json"],
    auth_required: false,
    metadata: {
      local: true,
      model: profile.model,
      supports_images: supportsImages,
      supports_text: supportsText,
      media_inputs: mediaInputs,
      endpoint: redactSecretString(profile.endpoint),
      detected_from: "declared",
    },
    model: profile.model,
    supports_images: supportsImages,
    supports_text: supportsText,
    media_inputs: mediaInputs,
    detected_from: "declared",
  };
}

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** A server that answered with an error was reached: only a missing answer is ENDPOINT_UNREACHABLE. */
function codeForStatus(status: number): ProviderErrorCode {
  if (status === 401 || status === 403) return ProviderErrorCode.AUTHENTICATION_FAILED;
  return isRateLimitStatus(status) ? ProviderErrorCode.RATE_LIMITED : ProviderErrorCode.INTERNAL_ERROR;
}

/** The parser's own message quotes the body, so it stays in the cause. */
async function readJson(response: Response, what: string): Promise<unknown> {
  try {
    return await response.json();
  } catch (cause) {
    if ((cause as Error)?.name !== "SyntaxError") throw cause;
    throw new ProviderError(ProviderErrorCode.SCHEMA_VALIDATION_ERROR, `${what} returned an answer that is not JSON.`, { cause });
  }
}

export interface DetectLocalCapabilitiesOptions {
  log?: ProviderConnectionLog;
  timeoutMs?: number;
  onBackoff?: BackoffListener;
  /** Cancels the probe, including a backoff wait. */
  signal?: CancelToken;
}

/**
 * Probe a local model for its capabilities. Conservative defaults apply when
 * the model omits a field. No cloud endpoint is ever contacted.
 */
export async function detectLocalModelCapabilities(
  profile: LocalModelProfile,
  options: DetectLocalCapabilitiesOptions = {},
): Promise<LocalModelCapabilities> {
  const validation = validateLocalEndpoint(profile);
  if (!validation.ok || !validation.url) {
    throw new ProviderError(
      (validation.code as ProviderErrorCode) ?? ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
      validation.message ?? "Local endpoint validation failed.",
    );
  }
  const log = options.log;
  const timeoutMs = options.timeoutMs ?? profile.timeout_ms ?? DEFAULT_LOCAL_TIMEOUT_MS;
  const url = endpointFor(profile, "/capabilities");
  const started = nowMs();
  const controller = new AbortController();
  let timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const stopListening = options.signal?.onCancel(() => controller.abort());
  try {
    if (options.signal?.cancelled) throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
    const response = await fetchWithBackoff(
      () =>
        fetch(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          redirect: "manual",
          signal: controller.signal,
        }),
      {
        abort: controller.signal,
        pause: () => clearTimeout(timeoutId),
        resume: () => {
          timeoutId = setTimeout(() => controller.abort(), timeoutMs);
        },
        ...(options.onBackoff ? { onWait: options.onBackoff } : {}),
      },
    );
    assertNoRedirect(response, url);
    if (!response.ok) {
      throw new ProviderError(codeForStatus(response.status), `Local capability probe failed with status ${response.status}.`, {
        details: { status: response.status },
      });
    }
    const body = await readJson(response, "Local capability probe");
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new ProviderError(
        ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
        "Local capability probe returned a non-object payload.",
      );
    }
    const capabilities = capabilityFromProbe(profile, body as Record<string, unknown>);
    log?.record({
      provider_id: profile.id,
      kind: "local",
      endpoint: profile.endpoint,
      action: "capability_probe",
      outcome: "ok",
      reason: `supports_images=${capabilities.supports_images}`,
      duration_ms: nowMs() - started,
    });
    return capabilities;
  } catch (cause) {
    if (options.signal?.cancelled) throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED, undefined, { cause });
    const timedOut = cause instanceof Error && cause.name === "AbortError";
    const status = cause instanceof ProviderError ? cause.details?.["status"] : undefined;
    log?.record({
      provider_id: profile.id,
      kind: "local",
      endpoint: profile.endpoint,
      action: "capability_probe",
      outcome: "error",
      reason: status !== undefined ? `status_${status}` : cause instanceof ProviderError ? cause.code : timedOut ? "timeout" : "unreachable",
      duration_ms: nowMs() - started,
    });
    if (cause instanceof ProviderError) throw cause;
    if (timedOut) {
      throw new ProviderError(
        ProviderErrorCode.REQUEST_TIMEOUT,
        `Local capability probe timed out after ${timeoutMs}ms.`,
        { cause },
      );
    }
    throw new ProviderError(
      ProviderErrorCode.ENDPOINT_UNREACHABLE,
      `Local model endpoint is unreachable: ${(cause as Error)?.message ?? String(cause)}`,
      { cause },
    );
  } finally {
    clearTimeout(timeoutId);
    stopListening?.();
  }
}

export interface LocalModelProviderOptions {
  profile: LocalModelProfile;
  capabilities: LocalModelCapabilities;
  log: ProviderConnectionLog;
  timeoutMs?: number;
  /** Told about 429/503 waits of this provider's requests. */
  onBackoff?: BackoffListener;
}

export class LocalModelProvider implements Provider {
  readonly id: string;
  readonly name: string;
  readonly kind: ProviderKind = "local";
  readonly enabled = true;
  readonly profile: LocalModelProfile;
  readonly capabilities: LocalModelCapabilities;
  private readonly log: ProviderConnectionLog;
  private readonly timeoutMs: number;
  private readonly onBackoff: BackoffListener | undefined;

  constructor(options: LocalModelProviderOptions) {
    this.profile = options.profile;
    this.capabilities = options.capabilities;
    this.log = options.log;
    this.timeoutMs = options.timeoutMs ?? options.profile.timeout_ms ?? DEFAULT_LOCAL_TIMEOUT_MS;
    this.id = options.profile.id;
    this.name = options.profile.name;
    this.onBackoff = options.onBackoff;
  }

  getCapabilities(): ProviderCapability {
    return {
      ...this.capabilities,
      tools: [...this.capabilities.tools],
      output_formats: [...this.capabilities.output_formats],
      metadata: { ...this.capabilities.metadata },
    };
  }

  private async post<T>(
    action: "read" | "propose" | "apply" | "render",
    path: string,
    body: unknown,
    signal?: CancelToken,
  ): Promise<T> {
    throwIfCancelled(signal);
    if (signal?.cancelled) {
      throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
    }
    const validation = validateLocalEndpoint(this.profile);
    if (!validation.ok) {
      throw new ProviderError(
        (validation.code as ProviderErrorCode) ?? ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
        validation.message ?? "Local endpoint validation failed.",
      );
    }
    const url = endpointFor(this.profile, path);
    const started = nowMs();
    const controller = new AbortController();
    let timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
    // A cancel token aborts the in-flight request (not only the next one).
    let cancelledByCaller = false;
    const stopListening = signal?.onCancel(() => {
      cancelledByCaller = true;
      controller.abort();
    });
    try {
      const response = await fetchWithBackoff(
        () =>
          fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(body),
            redirect: "manual",
            signal: controller.signal,
          }),
        {
          abort: controller.signal,
          pause: () => clearTimeout(timeoutId),
          resume: () => {
            timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);
          },
          ...(this.onBackoff ? { onWait: this.onBackoff } : {}),
        },
      );
      assertNoRedirect(response, url);
      if (!response.ok) {
        this.log.record({
          provider_id: this.id,
          kind: "local",
          endpoint: this.profile.endpoint,
          action,
          outcome: "error",
          reason: `status_${response.status}`,
          duration_ms: nowMs() - started,
        });
        throw new ProviderError(
          codeForStatus(response.status),
          `Local provider request failed with status ${response.status}.`,
          { details: { status: response.status, statusText: response.statusText } },
        );
      }
      const payload = (await readJson(response, "Local provider request")) as T;
      this.log.record({
        provider_id: this.id,
        kind: "local",
        endpoint: this.profile.endpoint,
        action,
        outcome: "ok",
        duration_ms: nowMs() - started,
      });
      return payload;
    } catch (cause) {
      if (cause instanceof ProviderError) throw cause;
      if (cancelledByCaller) {
        this.log.record({
          provider_id: this.id,
          kind: "local",
          endpoint: this.profile.endpoint,
          action,
          outcome: "error",
          reason: "cancelled",
          duration_ms: nowMs() - started,
        });
        throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED, undefined, { cause });
      }
      const timedOut = cause instanceof Error && cause.name === "AbortError";
      this.log.record({
        provider_id: this.id,
        kind: "local",
        endpoint: this.profile.endpoint,
        action,
        outcome: "error",
        reason: timedOut ? "timeout" : "unreachable",
        duration_ms: nowMs() - started,
      });
      if (timedOut) {
        throw new ProviderError(
          ProviderErrorCode.REQUEST_TIMEOUT,
          `Local provider request timed out after ${this.timeoutMs}ms.`,
          { cause },
        );
      }
      throw new ProviderError(
        ProviderErrorCode.ENDPOINT_UNREACHABLE,
        `Local model endpoint is unreachable: ${(cause as Error)?.message ?? String(cause)}`,
        { cause },
      );
    } finally {
      clearTimeout(timeoutId);
      stopListening?.();
    }
  }

  private blockUnsupportedImages(action: "read" | "propose", input: { images?: ProviderImageInput[] }): void {
    if ((input.images?.length ?? 0) === 0) return;
    if (capabilitiesSupportImages(this.capabilities)) return;
    this.log.record({
      provider_id: this.id,
      kind: "local",
      endpoint: this.profile.endpoint,
      action,
      outcome: "blocked",
      reason: "image_input_unsupported",
      duration_ms: 0,
    });
    assertInputCapability(this.capabilities, input);
  }

  async read(input: ProviderReadInput, signal?: CancelToken): Promise<ProviderReadOutput> {
    this.blockUnsupportedImages("read", input);
    return this.post<ProviderReadOutput>("read", "/read", { input }, signal);
  }

  async propose(input: ProviderProposeInput, signal?: CancelToken): Promise<ProviderProposeOutput> {
    this.blockUnsupportedImages("propose", input);
    return this.post<ProviderProposeOutput>("propose", "/propose", { input }, signal);
  }

  async apply(input: ProviderApplyInput, signal?: CancelToken): Promise<ProviderApplyOutput> {
    return this.post<ProviderApplyOutput>("apply", "/apply", { input }, signal);
  }

  async render(input: ProviderRenderInput, signal?: CancelToken): Promise<ProviderRenderOutput> {
    return this.post<ProviderRenderOutput>("render", "/render", { input }, signal);
  }

  async streamPropose(
    input: ProviderProposeInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderProposeOutput> {
    return streamWithOneEnd(onEvent, signal, "local propose stream", () => this.propose(input, signal));
  }

  async streamRender(
    input: ProviderRenderInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderRenderOutput> {
    return streamWithOneEnd(onEvent, signal, "local render stream", () => this.render(input, signal));
  }

  cancel(signal: CancelToken): void {
    signal.cancel();
  }

  dispose(): void {
    // No persistent resources are held by the local provider.
  }
}

export interface LocalModelConnection {
  profile: LocalModelProfile;
  provider: LocalModelProvider;
  capabilities: LocalModelCapabilities;
  log: ProviderConnectionLog;
  endpoint: string;
  close(): void;
}

export interface ConnectLocalModelOptions {
  log?: ProviderConnectionLog;
  timeoutMs?: number;
  onBackoff?: BackoffListener;
  signal?: CancelToken;
}

/**
 * Connect a local model profile: validate the explicit allowlisted loopback
 * endpoint, probe its capabilities and return a usable provider.
 */
export async function connectLocalModel(
  profile: LocalModelProfile,
  options: ConnectLocalModelOptions = {},
): Promise<LocalModelConnection> {
  const log = options.log ?? new ProviderConnectionLog();
  const validation = validateLocalEndpoint(profile);
  if (!validation.ok) {
    throw new ProviderError(
      (validation.code as ProviderErrorCode) ?? ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
      validation.message ?? "Local endpoint validation failed.",
    );
  }
  const capabilities = await detectLocalModelCapabilities(profile, {
    log,
    timeoutMs: options.timeoutMs,
    ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const provider = new LocalModelProvider({
    profile,
    capabilities,
    log,
    timeoutMs: options.timeoutMs,
    ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
  });
  return {
    profile,
    provider,
    capabilities,
    log,
    endpoint: profile.endpoint,
    close: () => provider.dispose(),
  };
}

/** Create a provider from declared capabilities without a probe (tests/offline fixtures). */
export function createDeclaredLocalModelProvider(
  profile: LocalModelProfile,
  log: ProviderConnectionLog = new ProviderConnectionLog(),
): LocalModelProvider {
  const validation = validateLocalEndpoint(profile);
  if (!validation.ok) {
    throw new ProviderError(
      (validation.code as ProviderErrorCode) ?? ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
      validation.message ?? "Local endpoint validation failed.",
    );
  }
  return new LocalModelProvider({
    profile,
    capabilities: declaredCapability(profile),
    log,
  });
}

export interface LocalCloudFallback {
  id: string;
  provider: Provider;
  endpoint: string;
}

export type CloudFallbackState = "none" | "granted" | "revoked";

export interface CloudFallbackConsent {
  endpoint: string;
  state: CloudFallbackState;
  granted_by?: string;
  granted_at?: string;
  revoked_at?: string;
}

export type CloudFallbackStatus =
  | "not_needed"
  | "not_configured"
  | "not_consented"
  | "consent_revoked"
  | "public_network_unavailable"
  | "cloud_capability_unsupported"
  | "attempted_ok"
  | "attempted_failed";

export type LocalTaskOutcome =
  | { ok: true; via: "local" | "cloud"; output: ProviderProposeOutput; cloud_fallback: CloudFallbackStatus }
  | { ok: false; error: ProviderErrorInfo; cloud_fallback: CloudFallbackStatus };

export interface LocalModelGatewayOptions {
  local: LocalModelConnection | { provider: Provider; endpoint: string; log?: ProviderConnectionLog };
  cloud?: LocalCloudFallback;
  log?: ProviderConnectionLog;
  /** Whether the public network is usable. Defaults to navigator.onLine !== false. */
  publicNetworkAvailable?: () => boolean;
}

function isLocalConnection(
  value: LocalModelConnection | { provider: Provider; endpoint: string; log?: ProviderConnectionLog },
): value is LocalModelConnection {
  return (value as LocalModelConnection).capabilities !== undefined;
}

/**
 * Coordinates a local model with an optional cloud fallback. Cloud is used
 * only after explicit consent; image inputs are never sent to a text-only
 * local model and never silently routed to cloud.
 */
export class LocalModelGateway {
  private readonly localProvider: Provider;
  private readonly localId: string;
  private readonly localEndpoint: string;
  private readonly cloud?: LocalCloudFallback;
  private readonly log: ProviderConnectionLog;
  private readonly networkAvailable: () => boolean;
  private consent: CloudFallbackConsent;

  constructor(options: LocalModelGatewayOptions) {
    if (isLocalConnection(options.local)) {
      this.localProvider = options.local.provider;
      this.localId = options.local.profile.id;
      this.localEndpoint = options.local.endpoint;
      this.log = options.log ?? options.local.log;
    } else {
      this.localProvider = options.local.provider;
      this.localId = options.local.provider.id;
      this.localEndpoint = options.local.endpoint;
      this.log = options.log ?? options.local.log ?? new ProviderConnectionLog();
    }
    this.cloud = options.cloud;
    this.networkAvailable =
      options.publicNetworkAvailable ??
      (() => (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean" ? navigator.onLine : true));
    this.consent = { endpoint: options.cloud?.endpoint ?? "", state: "none" };
  }

  /** Explicit, recorded consent for cloud fallback. */
  grantCloudFallbackConsent(actorId: string): CloudFallbackConsent {
    if (!this.cloud) {
      this.consent = { endpoint: "", state: "none" };
      return { ...this.consent };
    }
    this.consent = {
      endpoint: this.cloud.endpoint,
      state: "granted",
      granted_by: actorId,
      granted_at: new Date().toISOString(),
    };
    return { ...this.consent };
  }

  revokeCloudFallbackConsent(): CloudFallbackConsent {
    this.consent = {
      endpoint: this.cloud?.endpoint ?? "",
      state: "revoked",
      ...(this.consent.granted_by ? { granted_by: this.consent.granted_by } : {}),
      ...(this.consent.granted_at ? { granted_at: this.consent.granted_at } : {}),
      revoked_at: new Date().toISOString(),
    };
    return { ...this.consent };
  }

  getCloudFallbackConsent(): CloudFallbackConsent {
    return { ...this.consent };
  }

  private logCloudFallback(outcome: ConnectionOutcome, reason: string, durationMs: number): void {
    if (!this.cloud) return;
    this.log.record({
      provider_id: this.cloud.id,
      kind: "remote",
      endpoint: this.cloud.endpoint,
      action: "fallback",
      outcome,
      reason,
      duration_ms: durationMs,
    });
  }

  async propose(input: ProviderProposeInput, signal?: CancelToken): Promise<LocalTaskOutcome> {
    try {
      const output = await this.localProvider.propose(input, signal);
      return { ok: true, via: "local", output, cloud_fallback: "not_needed" };
    } catch (cause) {
      const localError = normalizeError(cause);
      // A user cancellation never falls back to cloud.
      if (signal?.cancelled || localError.code === ProviderErrorCode.REQUEST_CANCELLED) {
        return {
          ok: false,
          error: { ...localError, code: ProviderErrorCode.REQUEST_CANCELLED },
          cloud_fallback: "not_needed",
        };
      }
      return this.tryCloudFallback(input, localError);
    }
  }

  private async tryCloudFallback(
    input: ProviderProposeInput,
    localError: ProviderErrorInfo,
  ): Promise<LocalTaskOutcome> {
    if (!this.cloud) {
      return { ok: false, error: localError, cloud_fallback: "not_configured" };
    }
    if (this.consent.state === "none") {
      this.logCloudFallback("blocked", "cloud_fallback_requires_consent", 0);
      return { ok: false, error: localError, cloud_fallback: "not_consented" };
    }
    if (this.consent.state !== "granted") {
      this.logCloudFallback("blocked", "cloud_fallback_consent_revoked", 0);
      return { ok: false, error: localError, cloud_fallback: "consent_revoked" };
    }
    if (!this.networkAvailable()) {
      this.logCloudFallback("blocked", "public_network_unavailable", 0);
      return { ok: false, error: localError, cloud_fallback: "public_network_unavailable" };
    }
    const cloudCapabilities = this.cloud.provider.getCapabilities();
    if ((input.images?.length ?? 0) > 0 && !capabilitiesSupportImages(cloudCapabilities)) {
      this.logCloudFallback("blocked", "cloud_capability_unsupported", 0);
      return { ok: false, error: localError, cloud_fallback: "cloud_capability_unsupported" };
    }
    const started = nowMs();
    try {
      const output = await this.cloud.provider.propose(input, undefined);
      this.logCloudFallback("ok", "consent_granted", nowMs() - started);
      return { ok: true, via: "cloud", output, cloud_fallback: "attempted_ok" };
    } catch (cause) {
      const cloudError = normalizeError(cause);
      this.logCloudFallback("error", cloudError.code, nowMs() - started);
      return { ok: false, error: cloudError, cloud_fallback: "attempted_failed" };
    }
  }

  getLocalInfo(): { id: string; endpoint: string } {
    return { id: this.localId, endpoint: this.localEndpoint };
  }
}

export function createLocalModelGateway(options: LocalModelGatewayOptions): LocalModelGateway {
  return new LocalModelGateway(options);
}
