// V5-F14: "Export" in the inspector: the rows of one layer, or what can be done to the rows of several at once.
import * as React from "react";
import { exportRowsOf, MAX_EXPORT_ROWS, type Document, type ExportPreset, type ExportRow, type Node, type Operation } from "@layouthero/core";
import { InspectorSection } from "../../canvas/InspectorSection.tsx";
import type { NodeCommandResult } from "../../canvas/nodeCommand.ts";
import { useI18n } from "../../i18n/index.ts";
import { PrivateLayersNote } from "../../components/PrivateLayersNote.tsx";
import { ExportPresets } from "./ExportPresets.tsx";
import { ExportRows } from "./ExportRows.tsx";
import { nextRow } from "./rowModel.ts";
import { useRowExport, type ExportFiles } from "./useRowExport.ts";

export interface ExportSectionProps {
  document: Document;
  pageId: string;
  /** The selected layers, in the order of the page. */
  nodes: readonly Node[];
  disabled: boolean;
  apply: (built: NodeCommandResult) => boolean;
  files: ExportFiles;
}

/** One batch of these operations, as one step of undo. */
const batchOf = (document: Document, operations: Operation[]): NodeCommandResult => ({
  ok: true,
  batch: { expected_revision: document.manifest.revision, operations },
});

export function ExportSection({ document, pageId, nodes, disabled, apply, files }: ExportSectionProps): React.ReactElement | null {
  const { t } = useI18n();
  const node = nodes.length === 1 ? nodes[0]! : null;
  const shown = node && exportRowsOf(document, node).length > 0 ? { kind: "layers" as const, layer_ids: [node.id.value] } : null;
  const exported = useRowExport(document, pageId, files, shown);
  if (nodes.length === 0) return null;
  const rowsOf = (item: Node): readonly ExportRow[] => exportRowsOf(document, item);
  const own = node?.export_settings ?? [];
  const rows = node ? rowsOf(node) : [];
  const inherited = node !== null && own.length === 0 && rows.length > 0;

  const write = (changes: ReadonlyArray<{ node: Node; rows: readonly ExportRow[] }>): void => {
    apply(batchOf(document, changes.map((change) => ({ kind: "UpdateNode", id: change.node.id, patch: { export_settings: change.rows.length > 0 ? [...change.rows] : null } }))));
  };
  const setPresets = (presets: ExportPreset[]): void => void apply(batchOf(document, [{ kind: "SetExportPresets", presets }]));
  const addable = nodes.filter((item) => rowsOf(item).length < MAX_EXPORT_ROWS);
  const add = (): void => write(addable.map((item) => ({ node: item, rows: [...rowsOf(item), nextRow(rowsOf(item))] })));
  const withRows = nodes.filter((item) => rowsOf(item).length > 0).length;

  return (
    <InspectorSection
      id="export-rows"
      title={t("exportRows.title")}
      open={withRows > 0}
      note={node ? (rows.length > 0 ? rows.length : undefined) : withRows > 0 ? `${withRows}/${nodes.length}` : undefined}
      add={{ label: t(node ? "exportRows.add" : "exportRows.multi.add"), disabled: disabled || addable.length === 0, onAdd: add }}
      data-testid="export-section"
    >
      {node ? (
        <>
          {inherited ? (
            <p className="lh-inspector-hint" data-testid="export-rows-inherited">
              {t("exportRows.inherited")}
            </p>
          ) : null}
          {rows.length > 0 ? (
            <ExportRows
              rows={rows}
              // The rows of a component are changed on the component, or first taken over by this layer.
              disabled={disabled || inherited}
              frame={node.kind === "frame"}
              busy={exported.busy}
              onChange={(next) => write([{ node, rows: next }])}
              onExport={(index) => exported.run({ kind: "layers", layer_ids: [node.id.value] }, rows[index]!, node.name, index)}
            />
          ) : (
            <p className="lh-inspector-hint">{t("exportRows.empty")}</p>
          )}
          {inherited ? (
            <button type="button" className="lh-inspector-button" disabled={disabled} onClick={() => write([{ node, rows }])}>
              {t("exportRows.override")}
            </button>
          ) : node.kind === "instance" && own.length > 0 && exportRowsOf(document, { ...node, export_settings: [] }).length > 0 ? (
            <button type="button" className="lh-inspector-button" disabled={disabled} onClick={() => write([{ node, rows: [] }])}>
              {t("exportRows.inheritAgain")}
            </button>
          ) : null}
        </>
      ) : (
        <>
          <p className="lh-inspector-hint">{t("exportRows.multi", { count: withRows, total: nodes.length })}</p>
          {nodes.some((item) => item.export_settings?.length) ? (
            <button type="button" className="lh-inspector-button" disabled={disabled} onClick={() => write(nodes.filter((item) => item.export_settings?.length).map((item) => ({ node: item, rows: [] })))}>
              {t("exportRows.multi.clear")}
            </button>
          ) : null}
        </>
      )}
      <PrivateLayersNote leftOut={exported.left} included={exported.included} onChange={exported.include} />
      <ExportPresets
        presets={document.export_presets ?? []}
        rows={rows}
        replaces={nodes.reduce((sum, item) => sum + rowsOf(item).length, 0)}
        disabled={disabled}
        onApply={(applied) => write(nodes.map((item) => ({ node: item, rows: applied })))}
        onChange={setPresets}
      />
      {exported.busy !== null ? (
        <button type="button" className="lh-inspector-button" onClick={exported.cancel}>
          {t("picture.cancel")}
        </button>
      ) : null}
      {exported.status ? (
        <p role={exported.status.isError ? "alert" : "status"} className={exported.status.isError ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"}>
          {exported.status.text}
        </p>
      ) : null}
    </InspectorSection>
  );
}
