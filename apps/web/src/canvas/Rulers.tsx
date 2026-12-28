// M6-10.03: rulers along the top and left of the canvas, in project units (document px).
import * as React from "react";
import { worldToScreen } from "./camera.ts";
import type { Camera, Rect } from "./types.ts";

export const RULER_SIZE = 20;
const MIN_LABEL_PX = 56;

/** The smallest 1/2/5 × 10ⁿ step whose labels stay at least MIN_LABEL_PX apart on screen. */
export function rulerStep(zoom: number): number {
  const min = MIN_LABEL_PX / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);
  const base = 10 ** Math.floor(Math.log10(min));
  return [1, 2, 5, 10].map((m) => m * base).find((step) => step >= min)!;
}

export function rulerTicks(offset: number, zoom: number, length: number): Array<{ value: number; screen: number }> {
  const step = rulerStep(zoom);
  const ticks: Array<{ value: number; screen: number }> = [];
  // screen = offset + value * zoom, where the offset is the place of 0 on the screen.
  for (let i = Math.ceil(-offset / zoom / step); ticks.length < 500; i++) {
    const value = Number((i * step).toPrecision(12));
    const screen = offset + value * zoom;
    if (screen > length) break;
    ticks.push({ value, screen });
  }
  return ticks;
}

export const Rulers: React.FC<{
  camera: Camera;
  viewSize: { width: number; height: number };
  selection: Rect | null;
}> = ({ camera, viewSize, selection }) => {
  const width = Math.max(1, Math.round(viewSize.width));
  const height = Math.max(1, Math.round(viewSize.height));
  // Where 0 stands on the screen: the camera is kept in document px, so its own numbers are no offset.
  const zero = worldToScreen(camera, 0, 0);
  return (
    <svg className="lh-canvas-rulers" data-testid="canvas-rulers" aria-hidden="true" width={width} height={height}>
      <rect className="lh-canvas-ruler-bg" x={0} y={0} width={width} height={RULER_SIZE} />
      <rect className="lh-canvas-ruler-bg" x={0} y={0} width={RULER_SIZE} height={height} />
      {selection ? (
        <>
          <rect
            className="lh-canvas-ruler-selection"
            data-ruler-selection="x"
            x={zero.x + selection.x * camera.zoom}
            y={0}
            width={selection.width * camera.zoom}
            height={RULER_SIZE}
          />
          <rect
            className="lh-canvas-ruler-selection"
            data-ruler-selection="y"
            x={0}
            y={zero.y + selection.y * camera.zoom}
            width={RULER_SIZE}
            height={selection.height * camera.zoom}
          />
        </>
      ) : null}
      {rulerTicks(zero.x, camera.zoom, width).map((tick) => (
        <g key={`x${tick.value}`} data-ruler-x={tick.value}>
          <line x1={tick.screen} y1={RULER_SIZE - 6} x2={tick.screen} y2={RULER_SIZE} />
          <text x={tick.screen + 3} y={11}>{tick.value}</text>
        </g>
      ))}
      {rulerTicks(zero.y, camera.zoom, height).map((tick) => (
        <g key={`y${tick.value}`} data-ruler-y={tick.value}>
          <line x1={RULER_SIZE - 6} y1={tick.screen} x2={RULER_SIZE} y2={tick.screen} />
          <text transform={`translate(11 ${tick.screen - 3}) rotate(-90)`}>{tick.value}</text>
        </g>
      ))}
    </svg>
  );
};
