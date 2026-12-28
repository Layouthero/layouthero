// The picture of a frame for exactly the pixels it takes on the screen. The first picture has a fixed scale and
// comes at once; when the size has settled, the engine draws the frame again and the browser changes no pixel of it.
import * as React from "react";
import type { FrameRaster } from "./framePreview.ts";
import type { ExactPicture } from "./useFrameRenderer.ts";

export type DrawExact = (frameId: string, width: number) => Promise<ExactPicture>;

/** A window that is being resized asks for a picture only when it rests. */
const REST_MS = 120;

export interface SharpPicture {
  src: string;
  /** CSS size at which one pixel of the picture is one pixel of the screen. */
  width: number;
  height: number;
  /** Pixels of the picture for one pixel of the frame. */
  scale: number;
}

/**
 * `shownWidth` is in CSS px. Null while there is no such picture: the first one is shown then. While `pending`, `raster`
 * is about to be replaced by another state of the frame: its sharp picture stays, and no new one is drawn for it.
 */
export function useSharpPicture(raster: FrameRaster | null, shownWidth: number | null, draw: DrawExact | null, pending = false): SharpPicture | null {
  const ratio = window.devicePixelRatio || 1;
  const width = shownWidth === null ? null : Math.round(shownWidth * ratio);
  const [state, setState] = React.useState<{ raster: FrameRaster; width: number; picture: NonNullable<ExactPicture> } | null>(null);
  const exact = raster !== null && width !== null && Math.abs(raster.width * raster.scale - width) < 0.5;
  React.useEffect(() => {
    if (!raster || !width || !draw || exact || pending) return;
    let left = false;
    const timer = window.setTimeout(() => {
      draw(raster.frameId, width).then(
        (picture) => {
          if (!left && picture) setState({ raster, width, picture });
        },
        // The first picture stays: it shows the same frame, only softer.
        () => undefined,
      );
    }, REST_MS);
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [raster, width, draw, exact, pending]);
  if (!state || state.raster !== raster || state.width !== width) return null;
  return { src: state.picture.src, width: state.picture.width / ratio, height: state.picture.height / ratio, scale: state.picture.width / raster.width };
}
