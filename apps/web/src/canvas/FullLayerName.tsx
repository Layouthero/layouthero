// P2-B-09: while the layer tree is used from the keyboard, a name that does not fit its row is shown in full
// over it, in the words of the row: a layer without a name says so here too. The pointer has the title of the
// row for that, and a screen reader always hears the whole name.
import * as React from "react";
import { createPortal } from "react-dom";

export const FullLayerName: React.FC<{ tree: React.RefObject<HTMLElement | null>; rowId: string }> = ({ tree, rowId }) => {
  const [shown, setShown] = React.useState<{ text: string; left: number; top: number; height: number } | null>(null);
  // Firefox leaves `:focus-visible` as it was after a click, also when keys are used next. So the last thing used counts.
  const byKeys = React.useRef(false);
  React.useEffect(() => {
    const element = tree.current;
    if (!element) return;
    const read = (): void => {
      const row = element.matches(":focus-visible") || (byKeys.current && element.matches(":focus")) ? document.getElementById(rowId) : null;
      const name = row?.querySelector<HTMLElement>("[data-layer-name]");
      if (!row || !name || name.scrollWidth <= name.clientWidth) return setShown(null);
      const at = name.getBoundingClientRect();
      const line = row.getBoundingClientRect();
      setShown({ text: name.textContent ?? "", left: at.left, top: line.top, height: line.height });
    };
    // After the row that became active has been scrolled into view.
    const frame = requestAnimationFrame(read);
    const hide = (): void => setShown(null);
    const key = (event: KeyboardEvent): void => {
      if (!event.ctrlKey && !event.metaKey && !event.altKey) byKeys.current = true;
    };
    const press = (): void => {
      byKeys.current = false;
    };
    element.addEventListener("keydown", key, true);
    element.addEventListener("pointerdown", press, true);
    element.addEventListener("focus", read);
    element.addEventListener("blur", hide);
    window.addEventListener("scroll", read, true);
    window.addEventListener("resize", read);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("keydown", key, true);
      element.removeEventListener("pointerdown", press, true);
      element.removeEventListener("focus", read);
      element.removeEventListener("blur", hide);
      window.removeEventListener("scroll", read, true);
      window.removeEventListener("resize", read);
    };
  }, [tree, rowId]);
  if (!shown) return null;
  return createPortal(
    <div className="lh-full-layer-name" data-testid="full-layer-name" aria-hidden="true" style={{ left: shown.left, top: shown.top, minHeight: shown.height }}>
      {shown.text}
    </div>,
    document.body,
  );
};
