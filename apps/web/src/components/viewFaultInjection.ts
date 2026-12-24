import type { ViewScope } from "./viewSafeMode.ts";

/**
 * Deterministic fault injection for RS16 evidence and tests.
 * Nothing throws unless a tab explicitly sets this sessionStorage key.
 *
 * D73: the hook exists only outside Vite's `production` mode (dev server, vitest and the
 * dedicated `fault-injection` build mode that browser tests use). `import.meta.env.MODE`
 * is replaced by a literal at build time, so the guards below are dead code in a
 * production bundle and the storage key never reaches it.
 */
export const VIEW_FAULT_INJECTION_ENABLED: boolean = import.meta.env.MODE !== "production";

export const VIEW_FAULT_STORAGE_KEY = "layouthero:view-fault";

export function readViewFault(scope: ViewScope): boolean {
  if (!VIEW_FAULT_INJECTION_ENABLED) return false;
  try {
    if (typeof sessionStorage === "undefined") return false;
    return sessionStorage.getItem(VIEW_FAULT_STORAGE_KEY) === scope;
  } catch {
    return false;
  }
}

export function setViewFault(scope: ViewScope | null): void {
  if (!VIEW_FAULT_INJECTION_ENABLED) return;
  try {
    if (typeof sessionStorage === "undefined") return;
    if (scope === null) sessionStorage.removeItem(VIEW_FAULT_STORAGE_KEY);
    else sessionStorage.setItem(VIEW_FAULT_STORAGE_KEY, scope);
  } catch {
    // Fault injection is best-effort for tests and evidence.
  }
}

/** Clears a leftover fault switch; no-op in production builds. */
export function clearViewFault(): void {
  setViewFault(null);
}
