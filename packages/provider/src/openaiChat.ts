// OpenAI-compatible Chat Completions client for local servers (Ollama, llama.cpp server,
// LM Studio): `GET /v1/models` and `POST /v1/chat/completions` with `stream: false`.
// Same guards as local.ts: explicit loopback allowlist, `redirect: "manual"`, AbortController
// cancel, timeout, no cloud fallback. Extra: response size cap. An API key is optional and always
// supplied by the caller per call (the web app reads it from the unlocked passphrase vault, D16):
// it is sent only as `Authorization: Bearer` to the validated loopback endpoint, never logged and never
// part of an error message. Without a key the request carries no Authorization header and a 401/403 is
// reported as "token required".

import { assertNoRedirect } from "./redirect";
import { fetchWithBackoff, isRateLimitStatus, type BackoffListener } from "./rateLimit";
import { throwIfCancelled } from "./cancel";
import { ProviderError, ProviderErrorCode } from "./errors";
import { ProviderConnectionLog } from "./connection-log";
import { validateLocalEndpoint, type LocalModelProfile } from "./local";
import { streamWithOneEnd } from "./stream";
import type {
  CancelToken,
  Provider,
  ProviderApplyInput,
  ProviderApplyOutput,
  ProviderCapability,
  ProviderKind,
  ProviderProposeInput,
  ProviderProposeOutput,
  ProviderReadInput,
  ProviderReadOutput,
  ProviderRenderInput,
  ProviderRenderOutput,
  StreamHandler,
} from "./types";

export type AiProfileApi = "layouthero" | "openai-chat";

export const OPENAI_CHAT_TIMEOUT_MS = 60_000;
/** Hard cap on any response body read from the server. */
export const OPENAI_CHAT_MAX_RESPONSE_BYTES = 1_048_576;

/** Polish, shown to the user as is. */
export const OPENAI_TOKEN_UNSUPPORTED_MESSAGE =
  "token wymagany — nieobsługiwane: serwer odpowiedział 401/403. Dodaj klucz API w Ustawienia → Połączenia (magazyn kluczy) albo wyłącz uwierzytelnianie lokalnego serwera.";

/** Polish, shown when the server rejected the key that was sent. The key itself is never included. */
export const OPENAI_KEY_REJECTED_MESSAGE =
  "serwer odrzucił klucz API (401/403). Sprawdź klucz zapisany w magazynie kluczy.";

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** Base URL without a trailing slash or `/v1`; the client adds `/v1/...` itself. */
export function openAiBaseUrl(endpoint: string): string {
  return endpoint.replace(/\/+$/, "").replace(/\/v1$/i, "");
}

function assertEndpointAllowed(profile: LocalModelProfile): void {
  const validation = validateLocalEndpoint(profile);
  if (!validation.ok) {
    throw new ProviderError(
      (validation.code as ProviderErrorCode) ?? ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED,
      validation.message ?? "Local endpoint validation failed.",
    );
  }
}

/** Read a body as text, failing once it passes `maxBytes` (also checks Content-Length up front). */
async function readCappedText(response: Response, maxBytes: number): Promise<string> {
  const tooLarge = () =>
    new ProviderError(
      ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
      `Response exceeds the ${maxBytes} byte limit and was discarded.`,
      { details: { max_bytes: maxBytes } },
    );
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

interface RequestOptions {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  timeoutMs: number;
  maxBytes: number;
  signal?: CancelToken;
  log?: ProviderConnectionLog;
  action: "capability_probe" | "propose";
  /** Statuses that are returned to the caller instead of thrown. */
  tolerateStatus?: number[];
  /** Optional API key, sent as a Bearer header. Never stored, logged or echoed. */
  apiKey?: string;
  onBackoff?: BackoffListener;
}

interface RawResponse {
  status: number;
  text: string;
}

async function request(profile: LocalModelProfile, options: RequestOptions): Promise<RawResponse> {
  throwIfCancelledAsProviderError(options.signal);
  assertEndpointAllowed(profile);
  const url = `${openAiBaseUrl(profile.endpoint)}${options.path}`;
  const started = nowMs();
  const controller = new AbortController();
  let timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);
  let cancelledByCaller = false;
  const stopListening = options.signal?.onCancel(() => {
    cancelledByCaller = true;
    controller.abort();
  });
  const record = (outcome: "ok" | "error", reason?: string) =>
    options.log?.record({
      provider_id: profile.id,
      kind: "local",
      endpoint: profile.endpoint,
      action: options.action,
      outcome,
      ...(reason ? { reason } : {}),
      duration_ms: nowMs() - started,
    });
  try {
    const response = await fetchWithBackoff(
      () =>
        fetch(url, {
          method: options.method,
          headers: {
            Accept: "application/json",
            ...(options.method === "POST" ? { "Content-Type": "application/json" } : {}),
            ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
          },
          ...(options.method === "POST" ? { body: JSON.stringify(options.body) } : {}),
          redirect: "manual",
          signal: controller.signal,
        }),
      {
        abort: controller.signal,
        pause: () => clearTimeout(timeoutId),
        resume: () => {
          timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);
        },
        ...(options.onBackoff ? { onWait: options.onBackoff } : {}),
      },
    );
    assertNoRedirect(response, url);
    if (response.status === 401 || response.status === 403) {
      void response.body?.cancel().catch(() => undefined);
      throw new ProviderError(
        ProviderErrorCode.AUTHENTICATION_REQUIRED,
        options.apiKey ? OPENAI_KEY_REJECTED_MESSAGE : OPENAI_TOKEN_UNSUPPORTED_MESSAGE,
        { details: { status: response.status } },
      );
    }
    const text = await readCappedText(response, options.maxBytes);
    if (!response.ok && !(options.tolerateStatus ?? []).includes(response.status)) {
      throw new ProviderError(
        isRateLimitStatus(response.status) ? ProviderErrorCode.RATE_LIMITED : ProviderErrorCode.INTERNAL_ERROR,
        `Local server answered with status ${response.status}.`,
        { details: { status: response.status } },
      );
    }
    record(response.ok ? "ok" : "error", response.ok ? undefined : `status_${response.status}`);
    return { status: response.status, text };
  } catch (cause) {
    if (cancelledByCaller) {
      record("error", "cancelled");
      throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED, undefined, { cause });
    }
    if (cause instanceof ProviderError) {
      record("error", cause.code);
      throw cause;
    }
    const timedOut = cause instanceof Error && cause.name === "AbortError";
    record("error", timedOut ? "timeout" : "unreachable");
    if (timedOut) {
      throw new ProviderError(
        ProviderErrorCode.REQUEST_TIMEOUT,
        `Local server did not answer within ${options.timeoutMs}ms.`,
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

function throwIfCancelledAsProviderError(signal: CancelToken | undefined): void {
  try {
    throwIfCancelled(signal);
  } catch (cause) {
    throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED, undefined, { cause });
  }
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new ProviderError(
      ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
      `${what} is not valid JSON.`,
      { cause },
    );
  }
}

export interface ProbeOpenAiModelsOptions {
  timeoutMs?: number;
  signal?: CancelToken;
  log?: ProviderConnectionLog;
  maxResponseBytes?: number;
  /** Optional API key for a server that requires one (Bearer). */
  apiKey?: string;
  onBackoff?: BackoffListener;
}

/** `GET /v1/models`: the model ids the server offers. */
export async function probeOpenAiModels(
  profile: LocalModelProfile,
  options: ProbeOpenAiModelsOptions = {},
): Promise<string[]> {
  const raw = await request(profile, {
    method: "GET",
    path: "/v1/models",
    timeoutMs: options.timeoutMs ?? profile.timeout_ms ?? OPENAI_CHAT_TIMEOUT_MS,
    maxBytes: options.maxResponseBytes ?? OPENAI_CHAT_MAX_RESPONSE_BYTES,
    signal: options.signal,
    log: options.log,
    action: "capability_probe",
    ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
    ...(options.apiKey ? { apiKey: options.apiKey } : {}),
  });
  const body = parseJson(raw.text, "Model list");
  const data =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)["data"]
      : undefined;
  if (!Array.isArray(data)) {
    throw new ProviderError(
      ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
      "Model list has no `data` array (not an OpenAI-compatible /v1/models answer).",
    );
  }
  const ids: string[] = [];
  for (const entry of data) {
    const id = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>)["id"] : undefined;
    if (typeof id === "string" && id.length > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Parse a JSON object (or operations array) out of model text: plain, fenced, or the first `{...}` inside prose. */
export function extractJsonFromText(text: string): unknown {
  const trimmed = text.trim();
  const attempt = (candidate: string): { ok: true; value: unknown } | { ok: false } => {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      return { ok: false };
    }
  };
  const direct = attempt(trimmed);
  if (direct.ok && typeof direct.value === "object" && direct.value !== null) return direct.value;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    const inner = attempt(fenced[1].trim());
    if (inner.ok && typeof inner.value === "object" && inner.value !== null) return inner.value;
  }
  // Scan for balanced `{...}` blocks, string-aware; the first one that parses wins.
  for (let start = trimmed.indexOf("{"); start !== -1; start = trimmed.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const parsed = attempt(trimmed.slice(start, i + 1));
          if (parsed.ok && typeof parsed.value === "object" && parsed.value !== null) return parsed.value;
          break;
        }
      }
    }
  }
  throw new ProviderError(
    ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
    "Model answer contains no JSON object.",
  );
}

export interface OpenAiChatProviderOptions {
  profile: LocalModelProfile;
  log?: ProviderConnectionLog;
  timeoutMs?: number;
  maxResponseBytes?: number;
  /** System prompt describing the allowed operation JSON. Owned by the caller (no ops are invented here). */
  systemPrompt: string;
  /** Optional API key (from the unlocked vault). Held only for the life of this provider object. */
  apiKey?: string;
  /** Told about 429/503 waits of this provider's requests. */
  onBackoff?: BackoffListener;
}

function notImplemented(what: string): ProviderError {
  return new ProviderError(
    ProviderErrorCode.PROVIDER_NOT_IMPLEMENTED,
    `OpenAI-compatible local provider does not implement "${what}".`,
  );
}

export class OpenAiChatProvider implements Provider {
  readonly id: string;
  readonly name: string;
  readonly kind: ProviderKind = "local";
  readonly enabled = true;
  readonly profile: LocalModelProfile;
  private readonly log: ProviderConnectionLog;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly systemPrompt: string;
  private readonly apiKey: string | undefined;
  private readonly onBackoff: BackoffListener | undefined;

  constructor(options: OpenAiChatProviderOptions) {
    this.profile = options.profile;
    this.id = options.profile.id;
    this.name = options.profile.name;
    this.log = options.log ?? new ProviderConnectionLog();
    this.timeoutMs = options.timeoutMs ?? options.profile.timeout_ms ?? OPENAI_CHAT_TIMEOUT_MS;
    this.maxBytes = options.maxResponseBytes ?? OPENAI_CHAT_MAX_RESPONSE_BYTES;
    this.systemPrompt = options.systemPrompt;
    this.apiKey = options.apiKey || undefined;
    this.onBackoff = options.onBackoff;
  }

  getCapabilities(): ProviderCapability {
    return {
      tools: ["propose"],
      streaming: false,
      cancel: true,
      output_formats: ["json"],
      auth_required: Boolean(this.apiKey),
      metadata: {
        local: true,
        api: "openai-chat",
        model: this.profile.model,
        supports_images: false,
        supports_text: true,
        media_inputs: ["text"],
      },
    };
  }

  async propose(input: ProviderProposeInput, signal?: CancelToken): Promise<ProviderProposeOutput> {
    if ((input.images?.length ?? 0) > 0) {
      throw new ProviderError(
        ProviderErrorCode.UNSUPPORTED_CAPABILITY,
        "OpenAI-compatible local provider is text-only; images were blocked before sending.",
      );
    }
    const messages = [
      { role: "system", content: this.systemPrompt },
      { role: "user", content: input.prompt },
    ];
    const base = {
      model: this.profile.model,
      messages,
      stream: false,
      temperature: 0.2,
      ...(input.max_output_tokens ? { max_tokens: input.max_output_tokens } : {}),
    };
    const send = (body: Record<string, unknown>, tolerate: number[]) =>
      request(this.profile, {
        method: "POST",
        path: "/v1/chat/completions",
        body,
        timeoutMs: this.timeoutMs,
        maxBytes: this.maxBytes,
        signal,
        log: this.log,
        action: "propose",
        tolerateStatus: tolerate,
        ...(this.onBackoff ? { onBackoff: this.onBackoff } : {}),
        ...(this.apiKey ? { apiKey: this.apiKey } : {}),
      });
    // Ask for JSON mode; a server that rejects `response_format` (400/422) gets one retry without it.
    let raw = await send({ ...base, response_format: { type: "json_object" } }, [400, 422]);
    if (raw.status === 400 || raw.status === 422) raw = await send(base, []);
    const envelope = parseJson(raw.text, "Chat completion");
    const usage = readUsage((envelope as Record<string, unknown> | null)?.["usage"]);
    // An answer that cannot be used was still paid for: its reported usage goes with the error.
    const paid = usage ? { details: { usage } } : {};
    const choices =
      typeof envelope === "object" && envelope !== null
        ? (envelope as Record<string, unknown>)["choices"]
        : undefined;
    const first = Array.isArray(choices) ? (choices[0] as Record<string, unknown> | undefined) : undefined;
    const message = first?.["message"] as Record<string, unknown> | undefined;
    const content = message?.["content"];
    if (typeof content !== "string" || content.trim().length === 0) {
      throw new ProviderError(
        ProviderErrorCode.SCHEMA_VALIDATION_ERROR,
        "Chat completion has no text in choices[0].message.content.",
        paid,
      );
    }
    let parsed: unknown;
    try {
      parsed = extractJsonFromText(content);
    } catch (cause) {
      throw new ProviderError(ProviderErrorCode.SCHEMA_VALIDATION_ERROR, (cause as Error).message, { cause, ...paid });
    }
    const record = Array.isArray(parsed) ? { operations: parsed } : (parsed as Record<string, unknown>);
    return {
      ...(usage ? { usage } : {}),
      proposal_id: `openai-chat-${Date.now().toString(36)}`,
      summary: typeof record["summary"] === "string" ? (record["summary"] as string) : "",
      operations: Array.isArray(record["operations"]) ? (record["operations"] as unknown[]) : undefined,
    };
  }

  async streamPropose(
    input: ProviderProposeInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderProposeOutput> {
    return streamWithOneEnd(onEvent, signal, "OpenAI-compatible propose", () => this.propose(input, signal));
  }

  async read(_input: ProviderReadInput): Promise<ProviderReadOutput> {
    throw notImplemented("read");
  }
  async apply(_input: ProviderApplyInput): Promise<ProviderApplyOutput> {
    throw notImplemented("apply");
  }
  async render(_input: ProviderRenderInput): Promise<ProviderRenderOutput> {
    throw notImplemented("render");
  }
  async streamRender(_input: ProviderRenderInput, _onEvent: StreamHandler): Promise<ProviderRenderOutput> {
    throw notImplemented("streamRender");
  }
  cancel(signal: CancelToken): void {
    signal.cancel();
  }
  dispose(): void {}
}

/** Token counts exactly as the server reported them; anything else is not a usage figure. */
function readUsage(value: unknown): ProviderProposeOutput["usage"] {
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const input = record["prompt_tokens"];
  const output = record["completion_tokens"];
  if (!Number.isSafeInteger(input) || !Number.isSafeInteger(output)) return undefined;
  if ((input as number) < 0 || (output as number) < 0) return undefined;
  const details = record["prompt_tokens_details"];
  const cached = typeof details === "object" && details !== null ? (details as Record<string, unknown>)["cached_tokens"] : undefined;
  const known = Number.isSafeInteger(cached) && (cached as number) >= 0 && (cached as number) <= (input as number);
  return { input_tokens: input as number, output_tokens: output as number, ...(known ? { cached_input_tokens: cached as number } : {}) };
}

export interface ConnectOpenAiChatOptions {
  systemPrompt: string;
  log?: ProviderConnectionLog;
  timeoutMs?: number;
  maxResponseBytes?: number;
  /** Optional API key (Bearer) for the probe and the provider. */
  apiKey?: string;
  onBackoff?: BackoffListener;
  /** Cancels the probe, including a backoff wait. */
  signal?: CancelToken;
}

/** Validate the endpoint, probe `/v1/models`, return a provider. Models are returned for the picker. */
export async function connectOpenAiChat(
  profile: LocalModelProfile,
  options: ConnectOpenAiChatOptions,
): Promise<{ provider: OpenAiChatProvider; models: string[] }> {
  const log = options.log ?? new ProviderConnectionLog();
  const models = await probeOpenAiModels(profile, {
    timeoutMs: options.timeoutMs,
    log,
    maxResponseBytes: options.maxResponseBytes,
    ...(options.apiKey ? { apiKey: options.apiKey } : {}),
    ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const provider = new OpenAiChatProvider({
    profile,
    log,
    timeoutMs: options.timeoutMs,
    maxResponseBytes: options.maxResponseBytes,
    systemPrompt: options.systemPrompt,
    ...(options.apiKey ? { apiKey: options.apiKey } : {}),
    ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
  });
  return { provider, models };
}
