// Bounded, cancellable backoff for HTTP 429 / 503. It repeats the very same request the caller
// already built and validated, so it adds no new outbound destination.

export const RATE_LIMIT_MAX_RETRIES = 3;
/** Longest single wait. A server asking for more gets no retry (never retry earlier than asked). */
export const RATE_LIMIT_MAX_DELAY_MS = 20_000;
export const RATE_LIMIT_BASE_DELAY_MS = 1_000;

/** `Retry-After` as milliseconds: delta seconds or an HTTP date. null when absent or unreadable. */
export function parseRetryAfter(value: string | null | undefined, nowMs: number = Date.now()): number | null {
  const text = value?.trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  if (!/[a-z]/i.test(text)) return null;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, at - nowMs);
}

/** One pending backoff: the request is sent again after `delayMs`. */
export interface BackoffWait {
  status: number;
  delayMs: number;
  /** Which retry this wait leads to, from 1 to `maxRetries`. */
  attempt: number;
  maxRetries: number;
}

/** Told when a wait starts, and with null when it ends (retry sent or cancelled). */
export type BackoffListener = (wait: BackoffWait | null) => void;

/** The statuses that are retried; still getting one afterwards means "rate limited". */
export function isRateLimitStatus(status: number): boolean {
  return status === 429 || status === 503;
}

function wait(ms: number, abort: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      abort.removeEventListener("abort", fail);
      resolve();
    }, ms);
    if (abort.aborted) fail();
    else abort.addEventListener("abort", fail, { once: true });
  });
}

export interface BackoffHooks {
  /** Aborting it ends a wait with an AbortError. */
  abort: AbortSignal;
  /** Stop the per-request timeout while waiting, and start it again for the next attempt. */
  pause: () => void;
  resume: () => void;
  onWait?: BackoffListener;
}

/** Calls `send` until it returns something other than 429/503, or the retry bound is reached. */
export async function fetchWithBackoff(send: () => Promise<Response>, hooks: BackoffHooks): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await send();
    if (!isRateLimitStatus(response.status)) return response;
    if (attempt >= RATE_LIMIT_MAX_RETRIES) return response;
    const asked = parseRetryAfter(response.headers?.get("retry-after"));
    if (asked !== null && asked > RATE_LIMIT_MAX_DELAY_MS) return response;
    void response.body?.cancel().catch(() => undefined);
    hooks.pause();
    const delayMs = asked ?? RATE_LIMIT_BASE_DELAY_MS * 2 ** attempt;
    hooks.onWait?.({ status: response.status, delayMs, attempt: attempt + 1, maxRetries: RATE_LIMIT_MAX_RETRIES });
    try {
      await wait(delayMs, hooks.abort);
    } finally {
      hooks.onWait?.(null);
    }
    hooks.resume();
  }
}
