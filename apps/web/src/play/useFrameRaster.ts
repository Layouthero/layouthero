import * as React from "react";
import type { FrameRasterResult } from "./framePreview.ts";

export interface FrameRasterState {
  /** The rendered frame, or null while it is drawn for the first time. */
  result: FrameRasterResult | null;
  /** `result` is missing or belongs to an earlier `draw` or `cacheKey` (other variant values) of this frame. */
  pending: boolean;
}

/**
 * Draws `frameId`, and again whenever `draw` changes. A redraw of the same frame keeps the previous
 * image until the new one is ready, so hotspots stay mounted and keep focus.
 *
 * While a draw is in flight, a newer `draw` does not start a second picture: only the newest request
 * is kept, and it draws when the first one settles. A picture that settles while a newer request
 * waits is still shown, if it is newer than what stands there; an older one never comes after a
 * newer one. With a `cacheKey`, a combination drawn before (a look back at rest, the same variant
 * values) comes from the cache instead of drawing again. A new `draw` means its sources changed
 * (project, fonts, pictures, theme), so the cache is forgotten.
 */
export function useFrameRaster(
  frameId: string | null,
  draw: (frameId: string) => Promise<FrameRasterResult>,
  cacheKey?: string,
): FrameRasterState {
  const [state, setState] = React.useState<{
    frameId: string;
    draw: (frameId: string) => Promise<FrameRasterResult>;
    cacheKey: string | undefined;
    result: FrameRasterResult;
  } | null>(null);
  const cache = React.useRef(new Map<string, FrameRasterResult>());
  const latest = React.useRef({ draw, cacheKey });
  latest.current = { draw, cacheKey };
  const wakeRef = React.useRef<() => void>(() => {});
  // The drawing function the cache was drawn with, and the newest request number.
  const drawSeen = React.useRef(draw);
  const requestSeq = React.useRef(0);
  const shownSeq = React.useRef(-1);
  // A new `draw` wakes an idle loop; a loop mid-draw picks the newest request up when it settles.
  React.useEffect(() => {
    requestSeq.current += 1;
    wakeRef.current();
  }, [draw, cacheKey]);
  React.useEffect(() => {
    if (!frameId) return;
    let cancelled = false;
    const waitForChange = () =>
      new Promise<void>((resolve) => {
        wakeRef.current = resolve;
      });
    const run = async (): Promise<void> => {
      for (;;) {
        if (cancelled) return;
        const { draw: currentDraw, cacheKey: currentKey } = latest.current;
        if (drawSeen.current !== currentDraw) {
          drawSeen.current = currentDraw;
          cache.current.clear();
        }
        const seq = requestSeq.current;
        if (currentKey !== undefined) {
          const hit = cache.current.get(currentKey);
          if (hit) {
            shownSeq.current = seq;
            setState({ frameId, draw: currentDraw, cacheKey: currentKey, result: hit });
            await waitForChange();
            continue;
          }
        }
        setState((previous) => (previous?.frameId === frameId ? previous : null));
        let result: FrameRasterResult;
        try {
          result = await currentDraw(frameId);
        } catch (cause) {
          result = { ok: false, error: cause instanceof Error ? cause.message : "UNEXPECTED" };
        }
        if (cancelled) return;
        if (currentKey !== undefined && result.ok) {
          cache.current.set(currentKey, result);
          // The last 32 pictures of looks: a second hover needs no drawing; older ones go.
          if (cache.current.size > 32) cache.current.delete(cache.current.keys().next().value!);
        }
        // Show it if it is newer than what stands there, even if a newer request waits behind it.
        if (seq >= shownSeq.current) {
          shownSeq.current = seq;
          setState({ frameId, draw: currentDraw, cacheKey: currentKey, result });
        }
        if (latest.current.draw !== currentDraw || latest.current.cacheKey !== currentKey) continue;
        await waitForChange();
      }
    };
    void run();
    return () => {
      cancelled = true;
      wakeRef.current();
    };
  }, [frameId]);
  const current = state && state.frameId === frameId ? state : null;
  return { result: current?.result ?? null, pending: current?.draw !== draw || current.cacheKey !== cacheKey };
}
