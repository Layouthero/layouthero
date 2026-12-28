import * as React from "react";
import { MotionClock } from "./motionClock.ts";
import { prefersReducedMotion } from "./useDissolve.ts";

export type PlayMotion = (paint: (elapsed: number) => void) => () => void;

export function usePlayMotion(screen: string | null, restart: number) {
  const [paused, setPaused] = React.useState(prefersReducedMotion);
  const [active, setActive] = React.useState(false);
  const painters = React.useRef(new Set<(elapsed: number) => void>());
  const [clock] = React.useState(() => new MotionClock());
  const wakeRef = React.useRef<() => void>(() => {});
  const register: PlayMotion = React.useCallback((paint) => {
    painters.current.add(paint);
    setActive(true);
    wakeRef.current();
    return () => {
      painters.current.delete(paint);
      if (painters.current.size === 0) setActive(false);
    };
  }, []);
  const toggle = React.useCallback(() => setPaused((before) => !before), []);

  React.useLayoutEffect(() => clock.restart(), [clock, screen, restart]);

  React.useEffect(() => {
    if (!active) return;
    let request = 0;
    const run = (now: number) => {
      if (document.hidden) {
        request = 0;
        return;
      }
      const elapsed = clock.tick(now, paused);
      if (elapsed !== null) for (const paint of painters.current) paint(elapsed);
      if (!paused || elapsed === null) request = requestAnimationFrame(run);
      else request = 0;
    };
    const wake = () => {
      if (!request && !document.hidden) request = requestAnimationFrame(run);
    };
    const visibility = () => {
      clock.suspend();
      if (document.hidden) {
        cancelAnimationFrame(request);
        request = 0;
      } else wake();
    };
    const key = (event: KeyboardEvent) => {
      if (
        (event.code !== "KeyM" && event.key.toLowerCase() !== "m") || event.defaultPrevented || event.repeat || event.isComposing ||
        !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest("input, select, textarea")))
      ) return;
      event.preventDefault();
      toggle();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("keydown", key);
    // While paused, repaint only when the visible part changes.
    if (paused) {
      window.addEventListener("scroll", wake, true);
      window.addEventListener("resize", wake);
    }
    wakeRef.current = wake;
    wake();
    return () => {
      wakeRef.current = () => {};
      cancelAnimationFrame(request);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("keydown", key);
      window.removeEventListener("scroll", wake, true);
      window.removeEventListener("resize", wake);
      clock.suspend();
    };
  }, [active, clock, paused, toggle, screen, restart]);

  return { register, paused, active, toggle };
}
