import * as React from "react";

const px = (value: string) => Number.parseFloat(value) || 0;

/** The width a row needs to show every name in full, whether the names or their icons are on the screen now. */
function neededWidth(row: HTMLElement): number {
  const gap = px(getComputedStyle(row).columnGap);
  return [...row.children].reduce((sum, button, index) => {
    const style = getComputedStyle(button);
    const name = button.querySelector<HTMLElement>(".lh-bar-panel-name");
    const sides = px(style.paddingInlineStart) + px(style.paddingInlineEnd) + px(style.borderInlineStartWidth) + px(style.borderInlineEndWidth);
    return sum + (index > 0 ? gap : 0) + sides + (name?.scrollWidth ?? 0);
  }, 0);
}

/** The width the bar has left for the row, next to everything else that stands in the bar. */
function givenWidth(bar: HTMLElement, row: HTMLElement): number {
  const style = getComputedStyle(bar);
  const others = [...bar.children].filter((child) => child !== row) as HTMLElement[];
  const taken = others.reduce((sum, child) => sum + (child.classList.contains("lh-design-bar-spacer") ? 0 : child.offsetWidth), 0);
  return bar.clientWidth - px(style.paddingInlineStart) - px(style.paddingInlineEnd) - taken - others.length * px(style.columnGap);
}

/**
 * Three panels by name in the bar of a narrow window. A name that would be cut says less than a picture,
 * so the whole row changes to icons when the names have no room: longer words, larger letters, a very narrow screen.
 */
export function usePanelNames(): React.RefCallback<HTMLElement> {
  const stop = React.useRef<(() => void) | null>(null);
  return React.useCallback((row: HTMLElement | null) => {
    stop.current?.();
    stop.current = null;
    const bar = row?.parentElement;
    if (!row || !bar || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // Whole pixels: a name may be a part of a pixel wider than the browser says.
      row.dataset.names = neededWidth(row) > givenWidth(bar, row) + 1 ? "icons" : "shown";
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    for (const child of bar.children) observer.observe(child);
    for (const name of row.querySelectorAll(".lh-bar-panel-name")) observer.observe(name);
    // The app's own font can arrive after the first measure.
    void document.fonts?.ready.then(() => {
      if (row.isConnected) measure();
    });
    measure();
    stop.current = () => observer.disconnect();
  }, []);
}
