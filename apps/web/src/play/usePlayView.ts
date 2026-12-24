// How large the frame is shown in the preview window, and whether the preview fills the screen.
// View state only: nothing of it is stored.
import * as React from "react";

export const PLAY_SIZES = ["fit", "width", "actual"] as const;
export type PlaySize = (typeof PLAY_SIZES)[number];

interface Size {
  width: number;
  height: number;
}

/** Free space around a frame that fits, on each side. */
const MARGIN = 16;

/**
 * Without a choice the whole frame fits the window. A frame more than twice as tall as the window
 * would be too small to read: it fits the width and scrolls. A frame is never enlarged.
 */
export function playScale(frame: Size, space: Size, choice: PlaySize | null): { size: PlaySize; scale: number } {
  const across = Math.min(1, Math.max(1, space.width - 2 * MARGIN) / frame.width);
  const whole = Math.min(across, Math.max(1, space.height - 2 * MARGIN) / frame.height);
  const size = choice ?? (whole < across / 2 ? "width" : "fit");
  return { size, scale: size === "actual" ? 1 : size === "width" ? across : whole };
}

/** Free space of the element with the returned ref, or null while it is not laid out. */
export function useSpace(elementRef: React.RefObject<HTMLElement | null>): [React.RefCallback<HTMLElement>, Size | null] {
  const [space, setSpace] = React.useState<Size | null>(null);
  const ref = React.useCallback((element: HTMLElement | null) => {
    elementRef.current = element;
    if (!element || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const [width, height] = [element.clientWidth, element.clientHeight];
      setSpace((old) => (width < 1 || height < 1 ? null : old?.width === width && old.height === height ? old : { width, height }));
    };
    const observer = new ResizeObserver(read);
    observer.observe(element);
    read();
    return () => {
      observer.disconnect();
      elementRef.current = null;
    };
  }, [elementRef]);
  return [ref, space];
}

export interface FullScreen {
  /** False where the browser has no full screen for pages (iPhone). */
  available: boolean;
  active: boolean;
  toggle: () => void;
  /** Escape is taken by full screen: leave it, or it has just been left with that key. */
  takesEscape: () => boolean;
}

export function useFullScreen(target: React.RefObject<HTMLElement | null>): FullScreen {
  const [active, setActive] = React.useState(false);
  const leftAt = React.useRef(Number.NEGATIVE_INFINITY);
  React.useEffect(() => {
    const onChange = () => {
      const now = window.document.fullscreenElement !== null && window.document.fullscreenElement === target.current;
      if (!now) leftAt.current = performance.now();
      setActive(now);
    };
    window.document.addEventListener("fullscreenchange", onChange);
    return () => window.document.removeEventListener("fullscreenchange", onChange);
  }, [target]);
  const leave = () => void window.document.exitFullscreen().catch(() => undefined);
  return {
    available: window.document.fullscreenEnabled === true,
    active,
    toggle: () => {
      if (window.document.fullscreenElement) leave();
      else void target.current?.requestFullscreen().catch(() => undefined);
    },
    takesEscape: () => {
      if (window.document.fullscreenElement) {
        leave();
        return true;
      }
      return performance.now() - leftAt.current < 300;
    },
  };
}
