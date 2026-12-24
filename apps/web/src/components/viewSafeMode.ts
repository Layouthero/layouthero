export const VIEW_FAILURES_STORAGE_KEY = "layouthero:view-failures";
export const VIEW_SAFE_MODE_THRESHOLD = 2;

export type ViewScope = "shell" | "panel" | "inspector" | "renderer";

export interface ViewFailureStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type ViewFailureCounts = Partial<Record<ViewScope, number>>;

function defaultStore(): ViewFailureStore | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    return sessionStorage;
  } catch {
    return null;
  }
}

export function readViewFailureCounts(store?: ViewFailureStore | null): ViewFailureCounts {
  const target = store === undefined ? defaultStore() : store;
  if (!target) return {};
  try {
    const raw = target.getItem(VIEW_FAILURES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const counts: ViewFailureCounts = {};
    for (const scope of ["shell", "panel", "inspector", "renderer"] as const) {
      const value = parsed?.[scope];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        counts[scope] = Math.floor(value);
      }
    }
    return counts;
  } catch {
    return {};
  }
}

export function recordViewFailure(
  scope: ViewScope,
  store?: ViewFailureStore | null,
): number {
  const target = store === undefined ? defaultStore() : store;
  const counts = readViewFailureCounts(target);
  const next = (counts[scope] ?? 0) + 1;
  counts[scope] = next;
  if (target) {
    try {
      target.setItem(VIEW_FAILURES_STORAGE_KEY, JSON.stringify(counts));
    } catch {
      // Session storage can be unavailable; the in-memory boundary still enters safe mode.
    }
  }
  return next;
}

export function clearViewFailures(
  scope?: ViewScope,
  store?: ViewFailureStore | null,
): void {
  const target = store === undefined ? defaultStore() : store;
  if (!target) return;
  try {
    if (!scope) {
      target.removeItem(VIEW_FAILURES_STORAGE_KEY);
      return;
    }
    const counts = readViewFailureCounts(target);
    delete counts[scope];
    if (Object.keys(counts).length === 0) {
      target.removeItem(VIEW_FAILURES_STORAGE_KEY);
    } else {
      target.setItem(VIEW_FAILURES_STORAGE_KEY, JSON.stringify(counts));
    }
  } catch {
    // Ignore storage failures.
  }
}

export function isSafeMode(scope: ViewScope, store?: ViewFailureStore | null): boolean {
  return (readViewFailureCounts(store)[scope] ?? 0) >= VIEW_SAFE_MODE_THRESHOLD;
}

export function hasAnySafeMode(store?: ViewFailureStore | null): boolean {
  return Object.values(readViewFailureCounts(store)).some(
    (count) => count >= VIEW_SAFE_MODE_THRESHOLD,
  );
}
