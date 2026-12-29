import * as React from "react";
import {
  cellAlignment,
  effectiveArtworkTheme,
  MAX_GRID_COLUMNS,
  MAX_GRID_ROWS,
  normalizedGridCell,
  placeAsk,
  placeItems,
  resolveNodeLayout,
  setGridCellBatch,
  type CellAlignment,
  type Document,
  type GridCell,
  type Node,
} from "@layouthero/core";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { GridSpanInspector } from "./GridSpanInspector.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import { newlyUnderLocked, underLockedMessage } from "./gridUnderLocked.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export interface GridCellInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  onInfo?: (message: string) => void;
  onInvalid?: (message: string) => void;
}

const ALIGNMENTS: readonly CellAlignment[] = ["start", "center", "end", "stretch"];

/**
 * A layer in a grid cell (`layout.grid-place.1`): how many rows it takes, a column and a row with
 * Auto, and an alignment in its cell. One validated `SetGridCell` per edit. Shown beside the column
 * span for a child of a grid, and for any layer still carrying a cell so it can be seen and removed.
 * Setting one field from Auto places the layer in the other field at the row or column it stands in
 * now; clearing one field to Auto clears both.
 */
export const GridCellInspector: React.FC<GridCellInspectorProps> = ({ document, node, disabled, apply, onInfo, onInvalid }) => {
  const { t, locale } = useI18n();
  const id = React.useId();
  const parentId = node.parent_id?.value;
  const lists = [...document.manifest.pages.flatMap((p) => p.nodes), ...document.components.flatMap((c) => c.nodes)];
  const parent = parentId ? lists.find((n) => n.id.value === parentId) : undefined;
  const layout = parent ? resolveNodeLayout(document, parent, effectiveArtworkTheme(document)) : null;
  const columns = layout?.kind === "grid" && node.placement == null ? layout.columns : null;
  const stored = normalizedGridCell(node.grid_cell) ?? {};
  const span = node.grid_span?.columns ?? 1;
  if (columns === null && normalizedGridCell(node.grid_cell) === undefined && span === 1) return null;
  const note =
    stored.column !== undefined && stored.row !== undefined
      ? t("gridCell.note", { column: String(stored.column), row: String(stored.row) })
      : t("gridCell.automatic");

  const siblings = parent
    ? parent.children
        .flatMap((childId) => lists.find((item) => item.id.value === childId.value) ?? [])
        .filter((child) => child.visible && child.placement == null)
    : [];
  const standing = columns !== null
    ? (() => {
        const area = placeItems(siblings.map(placeAsk), columns).find((_, index) => siblings[index]!.id.value === node.id.value);
        return area ? { column: area.column + 1, row: area.row + 1 } : { column: stored.column ?? 1, row: stored.row ?? 1 };
      })()
    : { column: stored.column ?? 1, row: stored.row ?? 1 };

  /** Applies one edit of the layer's place, and says when it put the layer under a locked one. */
  const place: GridCellInspectorProps["apply"] = (built) => {
    if (!apply(built)) return false;
    if (built.ok && parent && layout?.kind === "grid") {
      const all = parent.children.flatMap((childId) => lists.find((item) => item.id.value === childId.value) ?? []);
      const message = underLockedMessage(locale, newlyUnderLocked({ id: parent.id, layout }, all, built.batch.operations));
      if (message) onInfo?.(message);
    }
    return true;
  };
  const commit = (next: GridCell) => place({ ok: true, batch: setGridCellBatch(document, node.id, next) });
  const setAxis = (axis: "column" | "row", value: number) =>
    commit(axis === "column" ? { ...stored, column: value, ...(stored.row === undefined ? { row: standing.row } : {}) } : { ...stored, row: value, ...(stored.column === undefined ? { column: standing.column } : {}) });
  // Arrows from Auto place the layer one step from where it stands, in the other field too.
  const stepFromAuto = (axis: "column" | "row", delta: number) => {
    const max = axis === "column" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS;
    return setAxis(axis, Math.max(1, Math.min(max, standing[axis] + delta)));
  };
  const clearBoth = () => {
    const { column: _column, row: _row, ...rest } = stored;
    commit(rest);
  };
  const setAlign = (key: "justify" | "align", value: CellAlignment | null) => {
    const next: GridCell = { ...stored };
    if (value === null) delete next[key];
    else next[key] = value;
    commit(next);
  };

  const hint =
    layout?.kind !== "grid" || node.placement != null
      ? t("gridSpan.ignored")
      : stored.column !== undefined && columns !== null && stored.column > columns
        ? t("layoutDiag.cellFlows", { column: String(stored.column), columns: String(columns) })
        : stored.row !== undefined && stored.row + (stored.rows ?? 1) - 1 > MAX_GRID_ROWS
          ? t("gridCell.rowsPast")
          : null;

  const alignSelect = (key: "justify" | "align", label: string, testId: string) => {
    const say = layout?.kind === "grid" ? cellAlignment(node, layout.align)[key] : null;
    return (
      <div className="lh-inspector-field">
        <label htmlFor={`${id}-${key}`}>{label}</label>
        <select
          id={`${id}-${key}`}
          className="lh-inspector-input"
          aria-label={label}
          data-testid={testId}
          value={stored[key] ?? ""}
          disabled={disabled}
          onChange={(event) => setAlign(key, (event.currentTarget.value || null) as CellAlignment | null)}
        >
          <option value="">{say ? t("gridCell.asGrid", { value: t(`gridCell.align.${say}`) }) : t("gridCell.asGridPlain")}</option>
          {ALIGNMENTS.map((alignment) => (
            <option key={alignment} value={alignment}>
              {t(`gridCell.align.${alignment}`)}
            </option>
          ))}
        </select>
      </div>
    );
  };

  const axisField = (axis: "column" | "row", testId: string) => (
    <div className="lh-inspector-field">
      <NumberField
        key={node.id.value}
        id={`${id}-${axis}`}
        label={t(`gridCell.${axis}`)}
        integer
        min={1}
        max={axis === "column" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS}
        value={stored[axis] ?? null}
        mixedPlaceholder={t("gridCell.auto")}
        data={{ "data-testid": testId }}
        disabled={disabled}
        onCommit={(next) => setAxis(axis, next)}
        onDelta={(delta) => stepFromAuto(axis, delta)}
        onInvalid={() => onInvalid?.(t("gridSpan.invalid", { max: String(axis === "column" ? MAX_GRID_COLUMNS : MAX_GRID_ROWS) }))}
      />
    </div>
  );

  return (
    <InspectorSection
      id="grid-cell"
      title={t("gridCell.sectionTitle")}
      open={columns !== null}
      note={note}
      data-testid="grid-cell-section"
    >
      <div className="lh-inspector-grid" dir="ltr">
        {axisField("column", "grid-cell-column")}
        {axisField("row", "grid-cell-row")}
        <GridSpanInspector document={document} node={node} disabled={disabled} apply={place} onInvalid={onInvalid} />
        <div className="lh-inspector-field">
          <NumberField
            key={node.id.value}
            id={`${id}-rows`}
            label={t("gridCell.rowsLabel")}
            min={1}
            max={MAX_GRID_ROWS}
            integer
            value={stored.rows ?? 1}
            data={{ "data-testid": "grid-cell-rows" }}
            disabled={disabled}
            onCommit={(next) => commit({ ...stored, rows: next })}
            onInvalid={() => onInvalid?.(t("gridSpan.invalid", { max: String(MAX_GRID_ROWS) }))}
          />
        </div>
      </div>
      {stored.column !== undefined && stored.row !== undefined ? (
        <button
          type="button"
          className="lh-inspector-button lh-inspector-button--block"
          data-testid="grid-cell-back-to-auto"
          disabled={disabled}
          onClick={() => {
            clearBoth();
            // After the button that held it is gone, the focus goes to the column field.
            window.setTimeout(() => window.document.getElementById(`${id}-column`)?.focus(), 0);
          }}
        >
          {t("gridCell.backToAuto")}
        </button>
      ) : null}
      <div className="lh-inspector-field" role="group" aria-labelledby={`${id}-in-cell`}>
        <p id={`${id}-in-cell`} className="lh-inspector-group-label">
          {t("gridCell.inCell")}
        </p>
        {/* One under the other: half of the panel cuts "As the grid (Center)" short. */}
        <div className="lh-inspector-grid lh-inspector-grid--stacked">
          {alignSelect("justify", t("gridCell.across"), "grid-cell-across")}
          {alignSelect("align", t("gridCell.down"), "grid-cell-down")}
        </div>
      </div>
      {hint ? (
        <p className="lh-inspector-hint" data-testid="grid-cell-hint">
          {hint}
        </p>
      ) : null}
    </InspectorSection>
  );
};
