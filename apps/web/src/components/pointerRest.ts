/** How long the pointer has to be still before something may move under it: longer on the tools of Design. */
export const POINTER_REST_MS = 1000;
export const TOOLS_REST_MS = 4000;

/** Whether a mouse stands on the tools of Design. A finger leaves its last place "hovered": it is not asked. */
function onTools(): boolean {
  return window.matchMedia?.("(hover: hover)")?.matches === true && document.querySelector(".lh-tool-pill:hover") !== null;
}

/**
 * Runs `run` after `delay`, or later: when nothing is pressed and the pointer has been still for a moment. For
 * whatever moves the page by itself: a press that a button moves away from is lost. Gives back the way to call it off.
 */
export function afterPointerRests(run: () => void, delay: number): () => void {
  let pressed = false;
  let moved = -Infinity;
  const note = (event: Event) => {
    moved = Date.now();
    if (event.type === "pointerdown") pressed = true;
    if (event.type === "pointerup" || event.type === "pointercancel") pressed = false;
  };
  const kinds = ["pointermove", "pointerdown", "pointerup", "pointercancel"] as const;
  for (const kind of kinds) window.addEventListener(kind, note, { capture: true, passive: true });
  let timer = window.setTimeout(check, delay);
  function stop() {
    window.clearTimeout(timer);
    for (const kind of kinds) window.removeEventListener(kind, note, { capture: true });
  }
  function check() {
    const left = moved + (onTools() ? TOOLS_REST_MS : POINTER_REST_MS) - Date.now();
    if (pressed || left > 0) {
      timer = window.setTimeout(check, Math.max(left, 100));
      return;
    }
    stop();
    run();
  }
  return stop;
}
