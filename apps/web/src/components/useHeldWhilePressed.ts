import * as React from "react";

let pressed = false;
const waiting = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => void (pressed = true), true);
  // The click is given after the release, to what lies under the pointer then: a turn later it has been.
  const release = () => window.setTimeout(() => {
    pressed = false;
    for (const show of [...waiting]) show();
  }, 0);
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("blur", release);
  // What a key does is answered at once, also when a release was never heard.
  window.addEventListener("keydown", () => void (pressed = false), true);
}

/**
 * The value as it was when the pointer went down, until the pointer is released. A press beside a field leaves the
 * field, and the message about its value would push what is being pressed away from under the pointer: the click was
 * lost. What was said about another `owner` is never held.
 */
export function useHeldWhilePressed<T>(value: T, owner: string | null): T {
  const [shown, setShown] = React.useState({ value, owner });
  const latest = React.useRef(shown);
  React.useLayoutEffect(() => {
    latest.current = { value, owner };
    if (!pressed) return void setShown(latest.current);
    const show = () => setShown(latest.current);
    waiting.add(show);
    return () => void waiting.delete(show);
  }, [value, owner]);
  return pressed && shown.owner === owner ? shown.value : value;
}
