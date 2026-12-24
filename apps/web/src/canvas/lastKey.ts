/** The last thing the person did: a press of Tab, or anything else. Kept for the whole window, before any control sees it. */
let tab = false;

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (event) => { tab = event.key === "Tab"; }, true);
  window.addEventListener("pointerdown", () => { tab = false; }, true);
}

/** Whether a focus that arrives now came with Tab. */
export const lastKeyWasTab = (): boolean => tab;
