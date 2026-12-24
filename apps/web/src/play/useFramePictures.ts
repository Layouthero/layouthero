import * as React from "react";
import type { FrameRaster, FrameRasterResult } from "./framePreview.ts";

/** Pictures of the frames that came near the window, drawn one after another; leaving stops the rest. */
export function useFramePictures(near: ReadonlySet<string>, draw: (frameId: string) => Promise<FrameRasterResult>) {
  const [pictures, setPictures] = React.useState<Readonly<Record<string, FrameRasterResult>>>({});
  const asked = React.useRef(new Set<string>());
  const last = React.useRef<Promise<void>>(Promise.resolve());
  const shown = React.useRef(false);
  const drawRef = React.useRef(draw);
  drawRef.current = draw;
  React.useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  React.useEffect(() => {
    for (const id of near) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      last.current = last.current.then(async () => {
        if (!shown.current) {
          asked.current.delete(id);
          return;
        }
        const result = await drawRef.current(id).catch((): FrameRasterResult => ({ ok: false, error: "UNEXPECTED" }));
        if (shown.current) setPictures((current) => ({ ...current, [id]: result }));
      });
    }
  }, [near]);
  return pictures;
}

/** The whole frame is shown. Only a page much taller than a phone screen, a thread when whole, is shown from its top. */
export function pictureShape({ width, height }: FrameRaster): { fit: "whole" | "long"; style?: React.CSSProperties } {
  return width / height >= 1 / 2.2 ? { fit: "whole" } : { fit: "long", style: { aspectRatio: String(1 / 2.2) } };
}
