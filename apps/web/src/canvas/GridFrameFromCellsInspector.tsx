// V5-W02, frame from cells: the same action as the canvas drag, as four number fields, for people
// who cannot drag. Ends in the one core function; a refusal is reported, never stored. The marking
// button switches the canvas into marking mode, and the marked cells fill the four fields.
import * as React from "react";
import { MAX_GRID_COLUMNS, MAX_GRID_ROWS, type Document, type Node } from "@layouthero/core";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { buildFrameFromCellsJudged, escapeFrameFromCellsMarking, frameFromCellsDone, frameFromCellsName, frameFromCellsRefusal, setFrameFromCellsMarking, setFrameFromCellsRectangle, useFrameFromCellsMarking } from "./frameFromCellsUi.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";

export interface GridFrameFromCellsInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  onInfo?: (message: string) => void;
  onInvalid?: (message: string) => void;
}

export const GridFrameFromCellsInspector: React.FC<GridFrameFromCellsInspectorProps> = ({ document, node, disabled, apply, onInfo, onInvalid }) => {
  const { t, locale } = useI18n();
  const id = React.useId();
  const marking = useFrameFromCellsMarking();
  const markingOn = marking.on && marking.gridId === node.id.value;
  const columns = node.layout.kind === "grid" ? node.layout.columns : 1;
  const [fromColumn, setFromColumn] = React.useState(1);
  const [fromRow, setFromRow] = React.useState(1);
  const [width, setWidth] = React.useState(Math.min(2, columns));
  const [height, setHeight] = React.useState(1);

  // The number of columns follows the grid when it gets fewer columns: a typed count
  // past the grid still refuses in the core, so only a shrinking grid clamps the field.
  const previousColumns = React.useRef(columns);
  React.useEffect(() => {
    if (columns < previousColumns.current && width > columns) setWidth(columns);
    previousColumns.current = columns;
  }, [columns, width]);

  // Cells marked on the canvas fill the fields.
  React.useEffect(() => {
    if (!markingOn || !marking.rectangle) return;
    setFromColumn(marking.rectangle.column);
    setFromRow(marking.rectangle.row);
    setWidth(marking.rectangle.columns);
    setHeight(marking.rectangle.rows);
  }, [markingOn, marking.rectangle]);

  if (node.layout.kind !== "grid") return null;

  const frame = async () => {
    const page = document.manifest.pages.find((item) => item.nodes.some((item) => item.id.value === node.id.value));
    if (!page) return;
    const name = frameFromCellsName(t, page);
    const built = await buildFrameFromCellsJudged(document, page.id.value, node.id.value, {
      column: fromColumn, row: fromRow, columns: width, rows: height,
    }, name);
    if (!built.ok) {
      onInvalid?.(frameFromCellsRefusal(t, built.refusal));
      return;
    }
    if (apply({ ok: true, batch: built.batch })) onInfo?.(frameFromCellsDone(t, locale, name, built.stayed, built.fixedTracks, built.fixedParentTracks));
  };

  /** Sets one field, and the marked rectangle with it while the marking mode is on. */
  const field = (key: string, label: string, value: number, max: number, commit: (next: number) => void) => (
    <div className="lh-inspector-row" key={key}>
      <NumberField
        id={`${id}-${key}`}
        label={label}
        integer
        min={1}
        max={max}
        value={value}
        disabled={disabled}
        data={{ "data-testid": `grid-frame-${key}` }}
        onCommit={(next) => { commit(next); return true; }}
        onInvalid={() => onInvalid?.(t("gridFrame.invalid"))}
      />
    </div>
  );
  const markRectangle = (next: { column: number; row: number; columns: number; rows: number }) => {
    if (markingOn) setFrameFromCellsRectangle(next, node.id.value);
  };

  return (
    <InspectorSection id="grid-frame" title={t("gridFrame.action")} open data-testid="grid-frame-section">
      <div className="lh-inspector-rows">
        {field("from-column", t("gridFrame.fromColumn"), fromColumn, MAX_GRID_COLUMNS, (next) => { setFromColumn(next); markRectangle({ column: next, row: fromRow, columns: width, rows: height }); })}
        {field("from-row", t("gridFrame.fromRow"), fromRow, MAX_GRID_ROWS, (next) => { setFromRow(next); markRectangle({ column: fromColumn, row: next, columns: width, rows: height }); })}
        {field("columns", t("gridFrame.columns"), width, MAX_GRID_COLUMNS, (next) => { setWidth(next); markRectangle({ column: fromColumn, row: fromRow, columns: next, rows: height }); })}
        {field("rows", t("gridFrame.rows"), height, MAX_GRID_ROWS, (next) => { setHeight(next); markRectangle({ column: fromColumn, row: fromRow, columns: width, rows: next }); })}
      </div>
      {/* A region that stays, so that a screen reader hears the words when they come. */}
      <p className="lh-inspector-hint" role="status">{t(!markingOn || !marking.blocked ? "gridFrame.hint" : marking.blocked === "small" ? "gridFrame.tooSmall" : "gridFrame.ownWidth")}</p>
      <button
        type="button"
        className="lh-inspector-button lh-inspector-button--block lh-inspector-button--toggle"
        data-testid="grid-frame-mark-cells"
        aria-pressed={markingOn}
        disabled={disabled}
        onClick={(event) => {
          if (markingOn) return setFrameFromCellsMarking(false);
          setFrameFromCellsMarking(true, node.id.value);
          // The hint speaks of the arrows and Enter, which the canvas takes. In a sheet that stands over the canvas
          // (a phone) the focus stays: it must not go behind an open modal.
          if (event.currentTarget.closest('[aria-modal="true"]')) return;
          window.document.querySelector<HTMLElement>(".lh-canvas-view")?.focus();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !markingOn || !escapeFrameFromCellsMarking()) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {t("gridFrame.markCells")}
      </button>
      <button type="button" className="lh-inspector-button lh-inspector-button--block" data-testid="grid-frame-from-cells" disabled={disabled} onClick={() => void frame()}>
        {t("gridFrame.action")}
      </button>
    </InspectorSection>
  );
};
