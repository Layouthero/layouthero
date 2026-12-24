import type { Rgba } from "@layouthero/core";

/** Whether there is a design on the page to take a colour from. */
export const canPickFromCanvas = (): boolean => document.querySelector(".lh-canvas-bitmap") !== null;

/**
 * Takes a colour from the design, for browsers without an eyedropper of their own (Firefox, Safari): the next press on
 * the canvas gives the pixel under it. An empty place gives nothing and the search goes on. Escape or a press on
 * anything else ends it with null. The press does nothing else.
 */
export function pickFromCanvas(signal: AbortSignal): Promise<Rgba | null> {
  return new Promise((resolve) => {
    const root = document.documentElement;
    const listening = new AbortController();
    const listen = { capture: true, signal: listening.signal };
    let found: Rgba | null | undefined;
    const end = () => {
      if (listening.signal.aborted) return;
      listening.abort();
      delete root.dataset.pickingColour;
      resolve(found ?? null);
    };
    const swallow = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    root.dataset.pickingColour = "true";
    signal.addEventListener("abort", end, listen);
    window.addEventListener("pointerdown", (event) => {
      swallow(event);
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      // On a phone the panel lies over a dimmed canvas: what is seen beside the panel can be picked as well.
      if (target?.closest(".lh-canvas-view, .lh-drawer-backdrop")) found = pixelAt(event.clientX, event.clientY) ?? undefined;
      else found = null;
    }, listen);
    for (const type of ["pointerup", "mousedown", "mouseup"]) window.addEventListener(type, swallow, listen);
    // The click comes last: nothing of the press reaches the canvas.
    window.addEventListener("click", (event) => {
      swallow(event);
      if (found !== undefined) end();
    }, listen);
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      swallow(event);
      end();
    }, listen);
  });
}

function pixelAt(clientX: number, clientY: number): Rgba | null {
  const context = new OffscreenCanvas(1, 1).getContext("2d");
  if (!context) return null;
  for (const canvas of document.querySelectorAll<HTMLCanvasElement>("canvas.lh-canvas-bitmap")) {
    const box = canvas.getBoundingClientRect();
    if (clientX < box.left || clientX >= box.right || clientY < box.top || clientY >= box.bottom) continue;
    const x = Math.floor(((clientX - box.left) * canvas.width) / box.width);
    const y = Math.floor(((clientY - box.top) * canvas.height) / box.height);
    context.clearRect(0, 0, 1, 1);
    context.drawImage(canvas, x, y, 1, 1, 0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    if (a === 255) return { r: r!, g: g!, b: b!, a };
  }
  return null;
}
