// Cancel token implementation — M3-01.
// Simple cooperative cancellation mechanism for provider operations.

export interface CancelToken {
  readonly cancelled: boolean;
  onCancel(cb: () => void): () => void;
  cancel(): void;
}

export function createCancelToken(): CancelToken {
  let _cancelled = false;
  const callbacks = new Set<() => void>();

  return {
    get cancelled(): boolean {
      return _cancelled;
    },
    onCancel(cb: () => void): () => void {
      callbacks.add(cb);
      if (_cancelled) {
        cb();
      }
      return () => {
        callbacks.delete(cb);
      };
    },
    cancel(): void {
      if (_cancelled) return;
      _cancelled = true;
      for (const cb of callbacks) {
        try {
          cb();
        } catch {
          // Ignore callback errors during cancellation.
        }
      }
      callbacks.clear();
    },
  };
}

export function throwIfCancelled(signal: CancelToken | undefined): void {
  if (signal?.cancelled) {
    throw new Error("Operation cancelled");
  }
}

export function withCancel<T>(
  operation: (signal: CancelToken) => Promise<T>,
): { promise: Promise<T>; signal: CancelToken } {
  const signal = createCancelToken();
  return {
    promise: operation(signal),
    signal,
  };
}
