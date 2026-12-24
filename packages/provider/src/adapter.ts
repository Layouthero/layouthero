// HTTP live provider adapter — M3-03.
// Wraps a remote endpoint as a @layouthero/provider with timeout, auth, retry,
// and normalized streaming. No secrets are ever logged.

import { assertNoRedirect } from "./redirect";
import {
  type Provider,
  type ProviderConfig,
  type ProviderCapability,
  type ProviderReadInput,
  type ProviderReadOutput,
  type ProviderProposeInput,
  type ProviderProposeOutput,
  type ProviderApplyInput,
  type ProviderApplyOutput,
  type ProviderRenderInput,
  type ProviderRenderOutput,
  type StreamHandler,
  type CancelToken,
} from "./types";
import { ProviderError, ProviderErrorCode } from "./errors";
import { throwIfCancelled } from "./cancel";
import { streamWithOneEnd } from "./stream";

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_RETRIES = 2;
const RETRY_BACKOFF_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function headersFor(config: ProviderConfig): HeadersInit {
  const headers: HeadersInit = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  const options = config.options ?? {};
  const token = options["bearerToken"] ?? options["apiKey"];
  if (token && typeof token === "string") {
    const scheme = options["authScheme"] ?? "bearer";
    headers["Authorization"] = `${scheme === "bearer" ? "Bearer" : scheme} ${token}`;
  }
  return headers;
}

function endpointFor(config: ProviderConfig, path: string): string {
  const base = config.endpoint ?? "";
  if (!base) return path;
  const normalizedBase = base.replace(/\/$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  config: ProviderConfig,
): Promise<Response> {
  const timeoutMs = config.timeout_ms ?? DEFAULT_TIMEOUT_MS;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, { ...init, redirect: "manual", signal: controller.signal });
      clearTimeout(timeoutId);
      assertNoRedirect(response, url, ProviderErrorCode.ENDPOINT_UNREACHABLE);
      return response;
    } catch (cause) {
      clearTimeout(timeoutId);
      if (cause instanceof ProviderError) throw cause;
      lastError = cause;

      const isNetworkError = cause instanceof TypeError || (cause as Error)?.name === "AbortError";
      if (!isNetworkError || attempt >= MAX_RETRIES) {
        break;
      }
      await sleep(RETRY_BACKOFF_MS * (attempt + 1));
    }
  }

  if (lastError instanceof Error) {
    if (lastError.name === "AbortError") {
      throw new ProviderError(ProviderErrorCode.REQUEST_TIMEOUT, `Request to ${url} timed out after ${timeoutMs}ms`, {
        cause: lastError,
      });
    }
    throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE, `Endpoint ${url} is unreachable: ${lastError.message}`, {
      cause: lastError,
    });
  }
  throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE, `Endpoint ${url} is unreachable.`, {
    cause: lastError,
  });
}

async function requestJson<T>(
  config: ProviderConfig,
  path: string,
  body: unknown,
): Promise<T> {
  if (!config.endpoint) {
    throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE, `Provider "${config.id}" has no endpoint configured.`);
  }

  const response = await fetchWithRetry(endpointFor(config, path), {
    method: "POST",
    headers: headersFor(config),
    body: JSON.stringify(body),
  }, config);

  if (!response.ok) {
    const details: Record<string, unknown> = { status: response.status, statusText: response.statusText };
    let message = `Provider request failed with status ${response.status}`;
    let code: ProviderErrorCode = ProviderErrorCode.INTERNAL_ERROR;

    if (response.status === 401) {
      code = ProviderErrorCode.AUTHENTICATION_FAILED;
      message = "Provider authentication failed.";
    } else if (response.status === 403) {
      code = ProviderErrorCode.AUTHENTICATION_FAILED;
      message = "Provider authentication insufficient.";
    } else if (response.status === 429) {
      code = ProviderErrorCode.REQUEST_TIMEOUT;
      message = "Provider rate limit exceeded.";
    }

    try {
      const payload = (await response.json()) as { error?: { message?: string; code?: string } };
      if (payload?.error?.message) message = payload.error.message;
      if (payload?.error?.code) details["provider_code"] = payload.error.code;
    } catch {
      // Ignore non-JSON error bodies.
    }

    throw new ProviderError(code, message, { details, cause: new Error(message) });
  }

  return (await response.json()) as T;
}

function isCancelled(signal: CancelToken | undefined): boolean {
  return signal?.cancelled ?? false;
}

export function createHttpAdapter(config: ProviderConfig): Provider {
  if (!config.endpoint) {
    throw new ProviderError(ProviderErrorCode.INVALID_INPUT, `Provider "${config.id}" requires an endpoint URL.`);
  }

  const capabilities: ProviderCapability = {
    tools: ["read", "propose", "apply", "render", "cancel", "capabilities"],
    streaming: true,
    cancel: true,
    max_context_tokens: config.options?.max_context_tokens as number | undefined,
    output_formats: ["json", "png", "svg"],
    auth_required: Boolean(config.options?.bearerToken || config.options?.apiKey),
    metadata: { kind: "http", endpoint: config.endpoint },
  };

  return {
    id: config.id,
    name: config.name,
    kind: config.kind,
    enabled: config.enabled,

    getCapabilities(): ProviderCapability {
      return capabilities;
    },

    async read(input: ProviderReadInput, signal?: CancelToken): Promise<ProviderReadOutput> {
      throwIfCancelled(signal);
      if (isCancelled(signal)) {
        throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
      }
      return requestJson<ProviderReadOutput>(config, "/read", { input });
    },

    async propose(input: ProviderProposeInput, signal?: CancelToken): Promise<ProviderProposeOutput> {
      throwIfCancelled(signal);
      if (isCancelled(signal)) {
        throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
      }
      return requestJson<ProviderProposeOutput>(config, "/propose", { input });
    },

    async apply(input: ProviderApplyInput, signal?: CancelToken): Promise<ProviderApplyOutput> {
      throwIfCancelled(signal);
      if (isCancelled(signal)) {
        throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
      }
      return requestJson<ProviderApplyOutput>(config, "/apply", { input });
    },

    async render(input: ProviderRenderInput, signal?: CancelToken): Promise<ProviderRenderOutput> {
      throwIfCancelled(signal);
      if (isCancelled(signal)) {
        throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
      }
      return requestJson<ProviderRenderOutput>(config, "/render", { input });
    },

    async streamPropose(
      input: ProviderProposeInput,
      onEvent: StreamHandler,
      signal?: CancelToken,
    ): Promise<ProviderProposeOutput> {
      return streamWithOneEnd(onEvent, signal, "propose stream", () => this.propose(input, signal));
    },

    async streamRender(
      input: ProviderRenderInput,
      onEvent: StreamHandler,
      signal?: CancelToken,
    ): Promise<ProviderRenderOutput> {
      return streamWithOneEnd(onEvent, signal, "render stream", () => this.render(input, signal));
    },

    cancel(signal: CancelToken): void {
      signal.cancel();
    },

    dispose(): void {
      // HTTP adapter holds no persistent resources.
    },
  };
}

export { createHttpAdapter as createHttpProvider };
