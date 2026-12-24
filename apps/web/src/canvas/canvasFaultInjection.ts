/**
 * D35: test-only switches for canvas context loss. A real 2D context cannot be made to stay lost
 * on demand, so browser tests set a sessionStorage key to make the recovery probes report a
 * context that never comes back (`stuck`) or one that never comes back without a CPU fallback
 * (`stuck-no-cpu`). Same stripping rule as `viewFaultInjection.ts`: `import.meta.env.MODE` is a
 * build-time literal, so the guard is dead code in a production bundle and the key never ships.
 */
export const CANVAS_FAULT_INJECTION_ENABLED: boolean = import.meta.env.MODE !== "production";

export const CANVAS_FAULT_STORAGE_KEY = "layouthero:canvas-fault";

export type CanvasFault = "stuck" | "stuck-no-cpu";

export function readCanvasFault(): CanvasFault | null {
  if (!CANVAS_FAULT_INJECTION_ENABLED) return null;
  try {
    if (typeof sessionStorage === "undefined") return null;
    const value = sessionStorage.getItem(CANVAS_FAULT_STORAGE_KEY);
    return value === "stuck" || value === "stuck-no-cpu" ? value : null;
  } catch {
    return null;
  }
}
