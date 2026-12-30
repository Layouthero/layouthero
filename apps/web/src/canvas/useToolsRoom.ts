import * as React from "react";

/** One row of tools is at most this high, also with buttons for a finger; `--tools-room` in index.css is made for it. */
const ONE_ROW = 60;

/**
 * For the row of tools at the foot of the canvas. On a canvas too narrow for one row the tools stand in two, and what
 * stands above them (`--tools-room`: the notes, the bar of the chosen layer, the messages) has to go up with them.
 */
export function useToolsRoom(): React.RefCallback<HTMLElement> {
  const observer = React.useRef<ResizeObserver | null>(null);
  return React.useCallback((tools: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    const root = document.documentElement.style;
    root.removeProperty("--tools-room");
    if (!tools || typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver(() => {
      const height = tools.offsetHeight;
      if (height > ONE_ROW) root.setProperty("--tools-room", `${height + 20}px`);
      else root.removeProperty("--tools-room");
    });
    observer.current.observe(tools);
  }, []);
}
