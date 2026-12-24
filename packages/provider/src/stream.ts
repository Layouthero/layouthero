// Streaming normalization helpers — M3-01.
// Normalizes provider stream events into a consistent format.

import type { CancelToken } from "./cancel";
import { ProviderError, ProviderErrorCode, normalizeError } from "./errors";

export type StreamEventType =
  | "start"
  | "chunk"
  | "tool_call"
  | "tool_result"
  | "progress"
  | "error"
  | "done"
  | "cancelled";

export interface StreamEvent<T = unknown> {
  seq: number;
  type: StreamEventType;
  payload: T;
  message?: string;
  timestamp: string;
}

export type StreamHandler<T = unknown> = (event: StreamEvent<T>) => void | Promise<void>;

let globalSeq = 0;

function nextSeq(): number {
  globalSeq += 1;
  return globalSeq;
}

export function createStreamEvent<T>(
  type: StreamEventType,
  payload: T,
  message?: string,
): StreamEvent<T> {
  return {
    seq: nextSeq(),
    type,
    payload,
    message,
    timestamp: new Date().toISOString(),
  };
}

export function startStreamEvent(message?: string): StreamEvent<void> {
  return createStreamEvent("start", undefined, message);
}

export function chunkStreamEvent(
  chunk: string,
  message?: string,
): StreamEvent<string> {
  return createStreamEvent("chunk", chunk, message);
}

export function toolCallStreamEvent(
  toolName: string,
  args: unknown,
  message?: string,
): StreamEvent<{ tool: string; args: unknown }> {
  return createStreamEvent("tool_call", { tool: toolName, args }, message);
}

export function toolResultStreamEvent(
  toolName: string,
  result: unknown,
  message?: string,
): StreamEvent<{ tool: string; result: unknown }> {
  return createStreamEvent("tool_result", { tool: toolName, result }, message);
}

export function progressStreamEvent(
  processed: number,
  total: number,
  message?: string,
): StreamEvent<{ processed: number; total: number }> {
  return createStreamEvent("progress", { processed, total }, message);
}

export function errorStreamEvent(
  code: string,
  message: string,
  details?: unknown,
): StreamEvent<{ code: string; message: string; details?: unknown }> {
  return createStreamEvent("error", { code, message, details }, message);
}

export function doneStreamEvent(message?: string): StreamEvent<void> {
  return createStreamEvent("done", undefined, message);
}

export function cancelledStreamEvent(message?: string): StreamEvent<void> {
  return createStreamEvent("cancelled", undefined, message);
}

/**
 * Wraps an async iterator of raw chunks into normalized StreamEvents.
 * Handles backpressure and cancellation gracefully.
 */
export async function* normalizeStream<T>(
  iterator: AsyncIterableIterator<T>,
  options: {
    onEvent?: StreamHandler<T>;
    signal?: { cancelled: boolean };
  },
): AsyncGenerator<StreamEvent<T>> {
  const { onEvent, signal } = options;

  const startEv = createStreamEvent<T>("start", undefined as unknown as T);
  yield startEv;
  if (onEvent) await onEvent(startEv);

  for await (const chunk of iterator) {
    if (signal?.cancelled) {
      const ev = createStreamEvent<T>("cancelled", undefined as unknown as T);
      yield ev;
      if (onEvent) await onEvent(ev);
      return;
    }
    const ev = createStreamEvent("chunk", chunk);
    yield ev;
    if (onEvent) await onEvent(ev);
  }

  const ev = createStreamEvent<T>("done", undefined as unknown as T);
  yield ev;
  if (onEvent) await onEvent(ev);
}

/**
 * Collects all stream events into an array, respecting cancellation.
 */
export async function collectStream<T>(
  iterator: AsyncIterableIterator<T>,
  options?: {
    onEvent?: StreamHandler<T>;
    signal?: { cancelled: boolean };
  },
): Promise<StreamEvent<T>[]> {
  const events: StreamEvent<T>[] = [];
  const opts = options ?? {};
  for await (const ev of normalizeStream(iterator, opts)) {
    events.push(ev);
  }
  return events;
}

/**
 * Run one streamed request: `start`, whatever `run` emits, then exactly one ending - `done`, `error`
 * or `cancelled`. A failed or cancelled request rejects and returns no result, so a caller cannot
 * apply part of an answer.
 */
export async function streamWithOneEnd<T>(
  onEvent: (event: StreamEvent) => void | Promise<void>,
  signal: CancelToken | undefined,
  label: string,
  run: () => Promise<T>,
): Promise<T> {
  await onEvent(startStreamEvent(`Starting ${label}`));
  let result: T;
  try {
    if (signal?.cancelled) throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
    result = await run();
    if (signal?.cancelled) throw new ProviderError(ProviderErrorCode.REQUEST_CANCELLED);
  } catch (cause) {
    const error = normalizeError(cause);
    await onEvent(
      signal?.cancelled || error.code === ProviderErrorCode.REQUEST_CANCELLED
        ? cancelledStreamEvent()
        : errorStreamEvent(error.code, error.message),
    );
    throw signal?.cancelled ? new ProviderError(ProviderErrorCode.REQUEST_CANCELLED) : cause;
  }
  await onEvent(doneStreamEvent(`${label} completed`));
  return result;
}
