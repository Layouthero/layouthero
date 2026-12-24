import { readCanvasFault } from "./canvasFaultInjection.ts";

/**
 * D35: real signals for canvas context loss. The viewport paints the renderer's RGBA buffer
 * through a canvas 2D context, so the signals are the 2D `contextlost` / `contextrestored`
 * events and `CanvasRenderingContext2D.isContextLost()`.
 */

/** True while the canvas still has no usable 2D context. */
export function isCanvasContextLost(canvas: HTMLCanvasElement): boolean {
  if (readCanvasFault() !== null) return true;
  try {
    const context = canvas.getContext("2d");
    if (!context) return true;
    const probe = context as CanvasRenderingContext2D & { isContextLost?: () => boolean };
    return typeof probe.isContextLost === "function" ? probe.isContextLost() : false;
  } catch {
    return true;
  }
}

/**
 * Real availability check for the CPU fallback: a fresh canvas must hand out a software-backed
 * (`willReadFrequently`) 2D context that accepts pixel data.
 */
export function cpuFallbackAvailable(): boolean {
  if (readCanvasFault() === "stuck-no-cpu") return false;
  try {
    if (typeof ImageData === "undefined" || typeof document === "undefined") return false;
    const probe = document.createElement("canvas");
    probe.width = 1;
    probe.height = 1;
    const context = probe.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    context.putImageData(new ImageData(1, 1), 0, 0);
    const lost = (context as CanvasRenderingContext2D & { isContextLost?: () => boolean }).isContextLost;
    return typeof lost === "function" ? !lost.call(context) : true;
  } catch {
    return false;
  }
}
