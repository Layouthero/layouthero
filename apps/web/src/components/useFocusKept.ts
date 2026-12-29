import * as React from "react";

/**
 * A button that takes itself away (Reset, Remove) leaves the keyboard focus on nothing. Inside `root` the focus then goes
 * to the nearest button before it that is still there, else to the panel around. Never to a field: the next key, Delete
 * or an arrow, still means the layer. Focus that somebody else has placed meanwhile stays where it is.
 */
export function useFocusKept(root: React.RefObject<HTMLElement | null>): void {
  React.useEffect(() => {
    const panel = root.current;
    if (!panel || typeof MutationObserver === "undefined") return;
    let last: { control: HTMLElement; before: HTMLElement[] } | null = null;
    const onFocusIn = (event: FocusEvent) => {
      const control = event.target as HTMLElement;
      const buttons = [...panel.querySelectorAll<HTMLElement>("button:not([role=tab])")];
      last = { control, before: buttons.filter((button) => button !== control && button.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).reverse() };
    };
    // Left by hand: nothing to give back. Some browsers send this for a removed control too, before it is gone.
    const onFocusOut = () => {
      const left = last;
      queueMicrotask(() => {
        if (last === left && left?.control.isConnected && document.activeElement !== left.control) last = null;
      });
    };
    const observer = new MutationObserver(() => {
      if (!last || last.control.isConnected) return;
      const { before } = last;
      last = null;
      if (document.activeElement && document.activeElement !== document.body) return;
      for (const button of before) {
        if (!button.isConnected) continue;
        button.focus({ preventScroll: true });
        // A button that is switched off or folded away does not take it.
        if (document.activeElement === button) return;
      }
      panel.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
    });
    panel.addEventListener("focusin", onFocusIn);
    panel.addEventListener("focusout", onFocusOut);
    observer.observe(panel, { childList: true, subtree: true });
    return () => {
      panel.removeEventListener("focusin", onFocusIn);
      panel.removeEventListener("focusout", onFocusOut);
      observer.disconnect();
    };
  }, [root]);
}
