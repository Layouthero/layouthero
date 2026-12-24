const PRESSED = "button, select, summary, a[href], input";

/**
 * Safari does not give the focus to a button that is pressed: it goes to an element around it, or nowhere. Everything
 * else here is built on the other rule, which Chromium and Firefox follow: a menu closes when the focus leaves it (in
 * Safari it closed under the pointer, before the click), and a window gives the focus back to what opened it. With a
 * `tabindex` of its own Safari focuses the button too. The order of Tab does not change; Safari's Tab, which passes over
 * buttons, then stops at this one.
 */
export function focusWhatIsPressed(target: Window = window): () => void {
  if (!target.navigator.vendor.startsWith("Apple")) return () => undefined;
  const onPointerDown = (event: PointerEvent) => {
    const element = event.target instanceof Element ? event.target : null;
    const pressed = element?.closest<HTMLElement>(PRESSED) ?? element?.closest("label")?.control;
    if (pressed && !pressed.hasAttribute("tabindex")) pressed.setAttribute("tabindex", "0");
  };
  target.addEventListener("pointerdown", onPointerDown, true);
  return () => target.removeEventListener("pointerdown", onPointerDown, true);
}
