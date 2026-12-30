import * as React from "react";
import type { Page } from "@layouthero/core";
import { worldToScreen } from "./camera.ts";
import { marginBand, marginBandRotationCenter } from "./marginBand.ts";
import type { Camera, Rect } from "./types.ts";

/**
 * The margin of the one chosen item, as a pale band around it. The layer inside the
 * layout keeps its room; the band shows what the margin adds. No handles: the number
 * fields of "In this layout" change it.
 */
export const MarginBand: React.FC<{
  page: Page;
  camera: Camera;
  selection: readonly string[];
  boxForNode: (id: string) => Rect | null;
  rotationForNode: (id: string) => number;
}> = ({ page, camera, selection, boxForNode, rotationForNode }) => {
  if (selection.length !== 1) return null;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const node = byId.get(selection[0]!);
  const parent = node?.parent_id ? byId.get(node.parent_id.value) : undefined;
  if (!node || !parent || parent.layout.kind === "none" || node.placement != null) return null;
  const box = boxForNode(node.id.value);
  if (!box) return null;
  const band = marginBand(node, box, parent.layout);
  if (!band) return null;
  const { x, y } = worldToScreen(camera, band.x, band.y);
  const width = band.width * camera.zoom;
  const height = band.height * camera.zoom;
  // The layer turns around the middle of its own box; the band must turn around
  // the same point, or uneven margins put it in the wrong place.
  const center = marginBandRotationCenter(box);
  const { x: centerX, y: centerY } = worldToScreen(camera, center.x, center.y);
  return (
    <svg className="lh-canvas-margin-band" data-testid="canvas-margin-band" aria-hidden="true">
      <rect
        className="lh-canvas-margin-band-rect"
        x={x}
        y={y}
        width={width}
        height={height}
        transform={`rotate(${rotationForNode(node.id.value)} ${centerX} ${centerY})`}
      />
    </svg>
  );
};
