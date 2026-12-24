// Canvas overlay for prototype links: a hotspot outline on every link source and an arrow to its
// target frame. Drawn only while the inspector's "Prototype" section is open. Pointer-transparent;
// CanvasViewport only mounts it.
import * as React from "react";
import type { Page } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { worldToScreen } from "./camera.ts";
import { usePrototypeSectionOpen } from "./prototypeUiState.ts";
import type { Camera, Rect } from "./types.ts";
import "./prototype.css";

export interface PrototypeOverlayShape {
  linkId: string;
  sourceId: string;
  /** Source box in world space; null when the source layer is gone. */
  source: Rect | null;
  /** Target frame box in world space; null when the target is gone (dangling). */
  target: Rect | null;
  /** A close_overlay or set_variant link: its target is the source's own frame, so no arrow is drawn. */
  closes: boolean;
}

/** Link geometry in world space. Pure. */
export function prototypeOverlayShapes(page: Page, boxForNode: (id: string) => Rect | null): PrototypeOverlayShape[] {
  return (page.prototype?.links ?? []).map((link) => ({
    linkId: link.id.value,
    sourceId: link.source_node_id.value,
    source: boxForNode(link.source_node_id.value),
    target: page.nodes.some((node) => node.id.value === link.target_frame_id.value) ? boxForNode(link.target_frame_id.value) : null,
    closes: link.action === "close_overlay" || link.action === "set_variant",
  }));
}

/** Point on the border of `box` facing `toward`. */
export function borderPointToward(box: Rect, toward: { x: number; y: number }): { x: number; y: number } {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scale = Math.min(
    dx === 0 ? Infinity : box.width / 2 / Math.abs(dx),
    dy === 0 ? Infinity : box.height / 2 / Math.abs(dy),
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

export interface PrototypeOverlayProps {
  page: Page | null;
  camera: Camera;
  boxForNode: (id: string) => Rect | null;
  selection: readonly string[];
}

export const PrototypeOverlay: React.FC<PrototypeOverlayProps> = ({ page, camera, boxForNode, selection }) => {
  const open = usePrototypeSectionOpen();
  const { t } = useI18n();
  const markerId = React.useId();
  if (!open || !page?.prototype || page.prototype.links.length === 0) return null;
  const shapes = prototypeOverlayShapes(page, boxForNode);
  return (
    <svg className="lh-prototype-overlay" role="img" aria-label={t("proto.overlayAria")} data-testid="prototype-overlay">
      <defs>
        <marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" className="lh-prototype-arrow-head" />
        </marker>
      </defs>
      {shapes.map((shape) => {
        if (!shape.source) return null;
        const topLeft = worldToScreen(camera, shape.source.x, shape.source.y);
        const width = Math.max(1, shape.source.width * camera.zoom);
        const height = Math.max(1, shape.source.height * camera.zoom);
        const selected = selection.includes(shape.sourceId);
        const dangling = shape.target === null;
        const from = { x: topLeft.x + width / 2, y: topLeft.y + height / 2 };
        let arrow: React.ReactNode = null;
        if (shape.target && !shape.closes) {
          const t0 = worldToScreen(camera, shape.target.x, shape.target.y);
          const targetScreen = { x: t0.x, y: t0.y, width: shape.target.width * camera.zoom, height: shape.target.height * camera.zoom };
          const targetCenter = { x: targetScreen.x + targetScreen.width / 2, y: targetScreen.y + targetScreen.height / 2 };
          const start = borderPointToward({ x: topLeft.x, y: topLeft.y, width, height }, targetCenter);
          const end = borderPointToward(targetScreen, from);
          arrow = (
            <line
              className="lh-prototype-arrow"
              x1={start.x}
              y1={start.y}
              x2={end.x}
              y2={end.y}
              markerEnd={`url(#${markerId})`}
              data-link-arrow={shape.linkId}
            />
          );
        }
        return (
          <g key={shape.linkId} data-link-id={shape.linkId} data-dangling={dangling ? "true" : undefined}>
            <rect
              className={[
                "lh-prototype-hotspot",
                selected ? "lh-prototype-hotspot--selected" : "",
                dangling ? "lh-prototype-hotspot--dangling" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              x={topLeft.x}
              y={topLeft.y}
              width={width}
              height={height}
              data-link-hotspot={shape.linkId}
            />
            {arrow}
          </g>
        );
      })}
    </svg>
  );
};
