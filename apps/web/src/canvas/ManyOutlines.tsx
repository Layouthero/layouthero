import * as React from "react";
import { worldToScreen } from "./camera.ts";
import type { Camera, Rect } from "./types.ts";

/**
 * The thin frames around thousands of chosen layers as one drawing. An element for each would make the browser style
 * them all again on every press of an arrow key, which costs more than the picture (0.5 s with 9,000 layers).
 */
export function ManyOutlines({ boxes, camera }: { boxes: ReadonlyArray<{ rect: Rect; rotation: number }>; camera: Camera }): React.ReactElement {
  const round = (value: number) => Math.round(value * 100) / 100;
  const path = boxes.map(({ rect, rotation }) => {
    const { x, y } = worldToScreen(camera, rect.x, rect.y);
    const w = Math.max(1, rect.width * camera.zoom);
    const h = Math.max(1, rect.height * camera.zoom);
    if (rotation === 0) return `M${round(x)} ${round(y)}h${round(w)}v${round(h)}h${round(-w)}z`;
    const turn = (rotation * Math.PI) / 180;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const corner = (dx: number, dy: number) => `${round(x + w / 2 + dx * cos - dy * sin)} ${round(y + h / 2 + dx * sin + dy * cos)}`;
    return `M${corner(-w / 2, -h / 2)}L${corner(w / 2, -h / 2)}L${corner(w / 2, h / 2)}L${corner(-w / 2, h / 2)}z`;
  }).join("");
  return <svg className="lh-canvas-outlines" data-outlines={boxes.length} aria-hidden="true"><path d={path} /></svg>;
}
