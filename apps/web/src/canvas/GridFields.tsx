// V5-F08: one layout grid of a frame, edited where it stands, and the grids that new frames of this computer get.
import * as React from "react";
import {
  computeColumnGridMetrics,
  MAX_LAYOUT_GRID_COLUMNS,
  MAX_SQUARE_GRID_SIZE,
  MIN_SQUARE_GRID_SIZE,
  type FrameLayoutGrid,
} from "@layouthero/core";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { setViewPreferences, useViewPreferences } from "./viewPreferences.ts";

export type GridKind = FrameLayoutGrid["kind"];
export const GRID_KINDS: readonly GridKind[] = ["columns", "rows", "square"];

/** The grid as another kind: what both kinds have is kept, the rest starts as a new grid of that kind does. */
export function asKind(grid: FrameLayoutGrid, kind: GridKind): FrameLayoutGrid {
  const { id, visible } = grid;
  if (kind === grid.kind) return grid;
  if (kind === "square") return { id, kind, size: 8, visible };
  if (grid.kind === "square") return { id, kind, count: 4, margin: 0, gutter: 16, visible };
  return { ...grid, kind };
}

export function GridCard({
  grid,
  index,
  frame,
  disabled,
  onChange,
  onRemove,
}: {
  grid: FrameLayoutGrid;
  /** From 1, the place of the grid in the frame. */
  index: number;
  frame: { width: number; height: number };
  disabled: boolean;
  onChange: (next: FrameLayoutGrid) => boolean;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const id = React.useId();
  let size: string | null = null;
  if (grid.kind !== "square") {
    const rows = grid.kind === "rows";
    const metrics = computeColumnGridMetrics(rows ? frame.height : frame.width, grid);
    const each = Math.round(metrics.columnWidth * 100) / 100;
    size = rows
      ? t(metrics.ok ? "inspector.gridRowOk" : "inspector.gridRowBad", { height: each })
      : t(metrics.ok ? "inspector.gridColumnOk" : "inspector.gridColumnBad", { width: each });
  }
  const field = (name: "count" | "margin" | "gutter" | "size", label: string, value: number, limits: { min: number; max?: number; integer?: boolean }) => (
    <div className="lh-inspector-field">
      <span aria-hidden="true">{label}</span>
      <NumberField
        id={`${id}-${name}`}
        ariaLabel={t("inspector.grid.fieldOf", { index, field: label })}
        value={value}
        {...limits}
        disabled={disabled}
        onCommit={(next) => onChange({ ...grid, [name]: next } as FrameLayoutGrid)}
      />
    </div>
  );
  return (
    <div className="lh-inspector-grid-card" data-grid-id={grid.id.value}>
      <div className="lh-inspector-grid-card-head">
        <select
          className="lh-inspector-input"
          aria-label={t("inspector.grid.kindOf", { index })}
          value={grid.kind}
          disabled={disabled}
          onChange={(event) => onChange(asKind(grid, event.currentTarget.value as GridKind))}
        >
          {GRID_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`inspector.grid.kind.${kind}`)}
            </option>
          ))}
        </select>
        {size ? <span>{size}</span> : null}
      </div>
      <div className="lh-inspector-grid-card-fields">
        {grid.kind === "square" ? (
          field("size", t("inspector.grid.size"), grid.size, { min: MIN_SQUARE_GRID_SIZE, max: MAX_SQUARE_GRID_SIZE, integer: true })
        ) : (
          <>
            {field("count", t(grid.kind === "rows" ? "inspector.grid.rows" : "inspector.grid.columns"), grid.count, { min: 1, max: MAX_LAYOUT_GRID_COLUMNS, integer: true })}
            {field("margin", t("inspector.grid.margin"), grid.margin, { min: 0 })}
            {field("gutter", t("inspector.grid.gutter"), grid.gutter, { min: 0 })}
          </>
        )}
      </div>
      <div className="lh-inspector-actions">
        <button type="button" className="lh-inspector-button" disabled={disabled} onClick={() => onChange({ ...grid, visible: !grid.visible })}>
          {grid.visible ? t("inspector.hideGrid") : t("inspector.showGrid")}
        </button>
        <button
          type="button"
          className="lh-inspector-button lh-inspector-button--danger"
          aria-label={t("inspector.removeGridAria", { index })}
          disabled={disabled}
          onClick={onRemove}
        >
          {t("inspector.removeGrid")}
        </button>
      </div>
    </div>
  );
}

/** Saves the grids of this frame for new frames of this computer, or forgets the saved ones. */
export function NewFrameGrids({ grids }: { grids: readonly FrameLayoutGrid[] }) {
  const { t } = useI18n();
  const saved = useViewPreferences().newFrameGrids;
  if (grids.length === 0 && saved.length === 0) return null;
  return (
    <div className="lh-new-frame-grids">
      <p className="lh-inspector-hint" role="status">
        {saved.length > 0 ? t("inspector.grid.newFrames", { count: saved.length }) : t("inspector.grid.newFramesNone")}
      </p>
      <div className="lh-inspector-actions">
        {grids.length > 0 ? (
          <button type="button" className="lh-inspector-button" onClick={() => setViewPreferences({ newFrameGrids: [...grids] })}>
            {t("inspector.grid.useForNewFrames")}
          </button>
        ) : null}
        {saved.length > 0 ? (
          <button type="button" className="lh-inspector-button" onClick={() => setViewPreferences({ newFrameGrids: [] })}>
            {t("inspector.grid.forgetNewFrames")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
