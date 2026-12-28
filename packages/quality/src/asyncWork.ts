import { yieldTask } from "@layouthero/core";

/** Controls for cooperative async quality checks so callers can bound work per pause and abort on cancel. */
export interface AsyncAuditControls {
  signal?: AbortSignal;
  /** Called between work units; defaults to yielding a macrotask so input and paint run. */
  pause?: () => Promise<void>;
  /** Maximum text layers laid out in one measureTexts call (default 12). */
  measureBatch?: number;
  /** Maximum layers checked in one rule slice before pausing (default 150). */
  nodeBatch?: number;
}

export const DEFAULT_MEASURE_BATCH = 12;
export const DEFAULT_NODE_BATCH = 150;

/** Yields a macrotask so browser clicks, keys, and rendering run between audit steps. */
export const defaultPause: () => Promise<void> = yieldTask;

export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

/** Checks for cancellation, yields to `controls.pause`, and checks cancellation again. */
export async function pauseNow(controls?: AsyncAuditControls): Promise<void> {
  throwIfAborted(controls?.signal);
  await (controls?.pause ?? defaultPause)();
  throwIfAborted(controls?.signal);
}
