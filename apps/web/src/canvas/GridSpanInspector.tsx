import * as React from "react";
import {
  effectiveArtworkTheme,
  MAX_GRID_COLUMNS,
  resolveNodeLayout,
  setGridSpanBatch,
  type Document,
  type Node,
} from "@layouthero/core";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export interface GridSpanInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  onInvalid?: (message: string) => void;
}

/**
 * Column span of a grid child (`layout.grid-span.1`), one validated `SetGridSpan` per edit. Shown
 * for a child of a grid, and for any layer still carrying a span so it can be seen and removed.
 */
export const GridSpanInspector: React.FC<GridSpanInspectorProps> = ({ document, node, disabled, apply, onInvalid }) => {
  const { t } = useI18n();
  const id = React.useId();
  const parentId = node.parent_id?.value;
  const parent = parentId
    ? [...document.manifest.pages.flatMap((p) => p.nodes), ...document.components.flatMap((c) => c.nodes)].find(
        (n) => n.id.value === parentId,
      )
    : undefined;
  const layout = parent ? resolveNodeLayout(document, parent, effectiveArtworkTheme(document)) : null;
  const columns = layout?.kind === "grid" && node.placement == null ? layout.columns : null;
  const span = node.grid_span?.columns ?? 1;
  if (layout?.kind !== "grid" && span === 1) return null;
  const hint =
    span > 1 && columns === null
      ? t("gridSpan.ignored")
      : columns !== null && span > columns
        ? t("gridSpan.clamped", { columns: String(columns) })
        : null;

  return (
    <div className="lh-inspector-field" data-testid="grid-span-section">
      <NumberField
        key={node.id.value}
        id={id}
        label={t("gridSpan.label")}
        min={1}
        max={MAX_GRID_COLUMNS}
        integer
        value={span}
        data={{ "data-testid": "grid-span" }}
        onCommit={(next) => apply({ ok: true, batch: setGridSpanBatch(document, node.id, next) })}
        onInvalid={() => onInvalid?.(t("gridSpan.invalid", { max: String(MAX_GRID_COLUMNS) }))}
        disabled={disabled}
      />
      {hint ? (
        <p className="lh-inspector-hint" data-testid="grid-span-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
};
