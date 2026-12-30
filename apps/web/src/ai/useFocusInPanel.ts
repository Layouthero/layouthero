// A button that goes away, or can not be pressed any more, takes the focus with it: the next Escape or Tab would
// start from the top of the page. The panel takes it back. (`components/useFocusKept` gives it to the button before.)
import * as React from "react";

/** `lost` says where in the panel the focus belongs after `element` has gone. */
export function useFocusInPanel(panel: React.RefObject<HTMLElement | null>, lost: (element: HTMLElement) => HTMLElement | null): void {
  const place = React.useRef(lost);
  place.current = lost;
  React.useEffect(() => {
    const box = panel.current;
    if (!box || typeof MutationObserver === "undefined") return;
    const page = box.ownerDocument;
    let last: HTMLElement | null = null;
    const watch = (event: Event) => {
      // A press or a focus outside the panel: where the focus is now is the person's own choice.
      last = event.target instanceof HTMLElement && box.contains(event.target) ? event.target : null;
    };
    const pressed = (event: Event) => {
      if (!box.contains(event.target as Node)) last = null;
    };
    const check = () => {
      if (!last || (last.isConnected && !(last as HTMLButtonElement).disabled)) return;
      const active = page.activeElement;
      if (active && active !== page.body && active !== last) return;
      const target = place.current(last);
      last = null;
      target?.focus({ preventScroll: true });
    };
    page.addEventListener("focusin", watch);
    page.addEventListener("pointerdown", pressed, true);
    const observer = new MutationObserver(check);
    observer.observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
    return () => {
      observer.disconnect();
      page.removeEventListener("focusin", watch);
      page.removeEventListener("pointerdown", pressed, true);
    };
  }, [panel]);
}

/** A hand on a button is not quite still; further away the press was taken back. */
const STILL = 6;

/**
 * A press does its work also when what was pressed moves away before it is let go.
 * - Under a proposal the field for the question folds as soon as the cursor leaves it, and that would move the button.
 *   So the cursor stays until the click has done its work, and the focus goes to what was pressed only then.
 * - A picture or a warning that arrives meanwhile moves what stands below it. The browser then gives the click to what
 *   holds both places, and it is passed on to what was pressed.
 */
export function useSteadyClicks(field: string): { onMouseDown: React.MouseEventHandler<HTMLElement>; onClick: React.MouseEventHandler<HTMLElement> } {
  const held = React.useRef<{ pressed: HTMLElement; x: number; y: number; focusLater: boolean } | null>(null);
  return {
    onMouseDown: (event) => {
      const pressed = event.button === 0 ? (event.target as Element).closest<HTMLElement>("button, summary, a, label, input[type=checkbox], input[type=radio]") : null;
      const box = event.currentTarget.querySelector(`${field}:focus-within`);
      const focusLater = Boolean(pressed && box && !box.contains(pressed));
      held.current = pressed ? { pressed, x: event.clientX, y: event.clientY, focusLater } : null;
      if (focusLater) event.preventDefault();
    },
    onClick: (event) => {
      const press = held.current;
      held.current = null;
      if (!press?.pressed.isConnected) return;
      const { pressed } = press;
      if (press.focusLater) {
        const target = pressed instanceof HTMLLabelElement ? pressed.control : pressed;
        target?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
      }
      const still = Math.hypot(event.clientX - press.x, event.clientY - press.y) <= STILL;
      if (still && (event.target as Element).contains(pressed) && event.target !== pressed) pressed.click();
    },
  };
}
