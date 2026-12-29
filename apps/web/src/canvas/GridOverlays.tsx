// V5-F08: the layout grids and guides drawn over the canvas. Editor only, and no pointer target.
import { worldToScreen } from "./camera.ts";
import type { GuideRef } from "./guideEdit.ts";
import type { GuideLine } from "./guideLines.ts";
import { squareGridShows, type FrameGridOverlay, type Turn } from "./layoutGrid.ts";
import type { Camera } from "./types.ts";

/** Turns a layer of the canvas overlay with its frame. */
export function turnStyle(turn: Turn | undefined, camera: Camera): React.CSSProperties | undefined {
  if (!turn) return undefined;
  const middle = worldToScreen(camera, turn.x, turn.y);
  return { transform: `rotate(${turn.degrees}deg)`, transformOrigin: `${middle.x}px ${middle.y}px` };
}

export function LayoutGridOverlays({ grids, camera }: { grids: readonly FrameGridOverlay[]; camera: Camera }) {
  return grids.map((grid) => (
    <div
      key={`layout-grid-${grid.nodeId}-${grid.gridId}`}
      className="lh-canvas-layout-grid"
      data-layout-grid-node={grid.nodeId}
      data-layout-grid-id={grid.gridId}
      data-layout-grid-kind={grid.kind}
      data-layout-grid-col-width={grid.kind === "columns" ? String(Math.round(grid.size * 1000) / 1000) : undefined}
      style={turnStyle(grid.turn, camera)}
    >
      {grid.kind === "square"
        ? squareGridShows(grid.size, camera.zoom) && (
            <div
              className="lh-canvas-layout-grid-square"
              style={{
                left: worldToScreen(camera, grid.box.x, grid.box.y).x,
                top: worldToScreen(camera, grid.box.x, grid.box.y).y,
                width: grid.box.width * camera.zoom,
                height: grid.box.height * camera.zoom,
                backgroundSize: `${grid.size * camera.zoom}px ${grid.size * camera.zoom}px`,
              }}
            />
          )
        : grid.tracks.map((track) => {
            const topLeft = worldToScreen(camera, track.x, track.y);
            const column = grid.kind === "columns";
            return (
              <div
                key={track.index}
                className={column ? "lh-canvas-layout-grid-col" : "lh-canvas-layout-grid-row"}
                data-layout-grid-col={column ? String(track.index) : undefined}
                data-layout-grid-row={column ? undefined : String(track.index)}
                style={{
                  left: topLeft.x,
                  top: topLeft.y,
                  width: Math.max(1, track.width * camera.zoom),
                  height: Math.max(1, track.height * camera.zoom),
                }}
              />
            );
          })}
    </div>
  ));
}

export function GuideOverlay({ lines, camera, view, selected = null }: { lines: readonly GuideLine[]; camera: Camera; view: { width: number; height: number }; selected?: GuideRef | null }) {
  if (lines.length === 0) return null;
  return (
    <svg className="lh-canvas-guides" aria-hidden="true">
      {lines.map((guide) => {
        const vertical = guide.axis === "x";
        const at = worldToScreen(camera, vertical ? guide.position : 0, vertical ? 0 : guide.position);
        const across = vertical ? at.x : at.y;
        const [from, to] = guide.span
          ? guide.span.map((value) => worldToScreen(camera, value, value)[vertical ? "y" : "x"])
          : [0, vertical ? view.height : view.width];
        const centre = guide.turn ? worldToScreen(camera, guide.turn.x, guide.turn.y) : null;
        return (
          <line
            key={`${guide.owner ?? ""}:${guide.id}`}
            x1={vertical ? across : from}
            y1={vertical ? from : across}
            x2={vertical ? across : to}
            y2={vertical ? to : across}
            transform={centre && guide.turn ? `rotate(${guide.turn.degrees} ${centre.x} ${centre.y})` : undefined}
            style={guide.color ? { stroke: guide.color } : undefined}
            data-guide-id={guide.id}
            data-guide-owner={guide.owner ?? ""}
            data-guide-axis={guide.axis}
            data-guide-position={guide.position}
            data-guide-selected={selected && selected.owner === guide.owner && selected.id === guide.id ? "" : undefined}
          />
        );
      })}
    </svg>
  );
}
