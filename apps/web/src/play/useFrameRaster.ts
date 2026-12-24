import * as React from "react";
import type { FrameRasterResult } from "./framePreview.ts";

export interface FrameRasterState {
  /** The rendered frame, or null while it is drawn for the first time. */
  result: FrameRasterResult | null;
  /** `result` is missing or belongs to an earlier `draw` (other variant values) of this frame. */
  pending: boolean;
}

/**
 * Draws `frameId`, and again whenever `draw` changes. A redraw of the same frame keeps the previous
 * image until the new one is ready, so hotspots stay mounted and keep focus.
 */
export function useFrameRaster(
  frameId: string | null,
  draw: (frameId: string) => Promise<FrameRasterResult>,
): FrameRasterState {
  const [state, setState] = React.useState<{
    frameId: string;
    draw: (frameId: string) => Promise<FrameRasterResult>;
    result: FrameRasterResult;
  } | null>(null);
  React.useEffect(() => {
    if (!frameId) return;
    let cancelled = false;
    setState((previous) => (previous?.frameId === frameId ? previous : null));
    draw(frameId).then(
      (result) => {
        if (!cancelled) setState({ frameId, draw, result });
      },
      (cause: unknown) => {
        if (!cancelled) {
          setState({ frameId, draw, result: { ok: false, error: cause instanceof Error ? cause.message : "UNEXPECTED" } });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [frameId, draw]);
  const current = state && state.frameId === frameId ? state : null;
  return { result: current?.result ?? null, pending: current?.draw !== draw };
}
