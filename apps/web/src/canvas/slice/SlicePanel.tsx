// V5-F14: what stands in the place of the inspector while the slice tool is in the hand: the export areas of the page,
// and for the chosen one its name, place, size and export rows.
import * as React from "react";
import {
  deleteExportAreaCommand,
  MAX_EXPORT_ROWS,
  updateExportAreaCommand,
  type ApplyResult,
  type CommandResult,
  type Document,
  type ExportArea,
  type ExportAreaRect,
  type ExportRow,
} from "@layouthero/core";
import { NumberField } from "../../components/NumberField.tsx";
import { PrivateLayersNote } from "../../components/PrivateLayersNote.tsx";
import { useStateOf } from "../../components/useStateOf.ts";
import { ExportPresets } from "../../export/rows/ExportPresets.tsx";
import { ExportRows } from "../../export/rows/ExportRows.tsx";
import { nextRow } from "../../export/rows/rowModel.ts";
import { useRowExport, type ExportFiles } from "../../export/rows/useRowExport.ts";
import { coreMessageText } from "../../i18n/coreMessages.ts";
import { useI18n } from "../../i18n/index.ts";
import { InspectorSection } from "../InspectorSection.tsx";
import type { CanvasBatch } from "../types.ts";
import "./slice.css";

export interface SlicePanelProps {
  document: Document;
  pageId: string;
  areaId: string | null;
  onAreaChange: (id: string | null) => void;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** "Area from selection"; absent while nothing is selected. */
  onFromSelection?: (() => void) | undefined;
  files: ExportFiles;
}

const SIZE_ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function SlicePanel({ document, pageId, areaId, onAreaChange, onCommand, onFromSelection, files }: SlicePanelProps): React.ReactElement {
  const { t } = useI18n();
  const areas = document.manifest.pages.find((page) => page.id.value === pageId)?.export_areas ?? [];
  const area = areas.find((item) => item.id.value === areaId) ?? null;
  const [problem, setProblem] = useStateOf<string | null>(areaId, null);
  const exported = useRowExport(document, pageId, files, area && (area.export_settings?.length ?? 0) > 0 ? { kind: "area", area_id: area.id.value } : null);

  const apply = (built: ReturnType<typeof updateExportAreaCommand>): boolean => {
    if (!built.ok) {
      setProblem(coreMessageText(built.message));
      return false;
    }
    const applied = onCommand(built.batch as CanvasBatch);
    setProblem(applied.ok ? null : applied.error.message);
    return applied.ok;
  };
  const update = (change: { name?: string; rect?: ExportAreaRect; export_settings?: readonly ExportRow[] }): boolean =>
    area !== null && apply(updateExportAreaCommand({ document, pageId, areaId: area.id.value, ...change }));
  const rows = area?.export_settings ?? [];
  // Alt and the arrows size the area from here too, where the keyboard is once an area is chosen from the list.
  // Plain arrows are a command of the editor and reach the tool by themselves. Held keys are one step of undo.
  const held = React.useRef<ExportAreaRect | null>(null);
  const size = (event: React.KeyboardEvent): void => {
    const arrow = SIZE_ARROWS[event.key];
    if (!arrow || !area || !event.altKey || event.ctrlKey || event.metaKey) return;
    if ((event.target as Element).matches("input, select, textarea")) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    const from = held.current ?? area.rect;
    held.current = { ...from, width: Math.max(1, from.width + arrow[0] * step), height: Math.max(1, from.height + arrow[1] * step) };
  };
  const sized = (): void => {
    const rect = held.current;
    held.current = null;
    if (rect) update({ rect });
  };

  // Inside the wrapper of the inspector: fields and section headings look as they do there.
  return (
    <div className="lh-inspector-panel">
      <div
        className="lh-inspector lh-slice-panel"
        data-testid="slice-panel"
        onKeyDown={size}
        onKeyUp={(event) => {
          if (SIZE_ARROWS[event.key]) sized();
        }}
        onBlur={sized}
      >
        <h2>{t("slice.title")}</h2>
        <p className="lh-inspector-hint">{t("slice.hint")}</p>
        <button type="button" className="lh-inspector-button" disabled={!onFromSelection} onClick={onFromSelection}>
          {t("slice.fromSelection")}
        </button>
        {areas.length > 0 ? (
          <ul className="lh-slice-list" aria-label={t("slice.list")}>
            {areas.map((item) => (
              <li key={item.id.value}>
                <button type="button" className="lh-inspector-button" aria-pressed={item.id.value === areaId} onClick={() => onAreaChange(item.id.value)}>
                  <span>{item.name}</span>
                  <span>
                    {Math.round(item.rect.width)} × {Math.round(item.rect.height)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="lh-inspector-hint">{t("slice.none")}</p>
        )}
        {area ? (
          <React.Fragment key={area.id.value}>
            <AreaFields area={area} onName={(name) => update({ name })} onRect={(rect) => update({ rect })} />
            <InspectorSection
              id="export-rows"
              title={t("exportRows.title")}
              open
              note={rows.length > 0 ? rows.length : undefined}
              add={{ label: t("exportRows.add"), disabled: rows.length >= MAX_EXPORT_ROWS, onAdd: () => update({ export_settings: [...rows, nextRow(rows)] }) }}
              data-testid="export-section"
            >
              {rows.length > 0 ? (
                <ExportRows
                  rows={rows}
                  disabled={false}
                  area
                  busy={exported.busy}
                  onChange={(next) => update({ export_settings: next })}
                  onExport={(index) => exported.run({ kind: "area", area_id: area.id.value }, rows[index]!, area.name, index)}
                />
              ) : (
                <p className="lh-inspector-hint">{t("exportRows.empty")}</p>
              )}
              <PrivateLayersNote leftOut={exported.left} included={exported.included} onChange={exported.include} />
              <ExportPresets
                presets={document.export_presets ?? []}
                rows={rows}
                replaces={rows.length}
                disabled={false}
                onApply={(applied) => update({ export_settings: applied })}
                onChange={(presets) =>
                  void onCommand({ expected_revision: document.manifest.revision, operations: [{ kind: "SetExportPresets", presets }] })
                }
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
            <button
              type="button"
              className="lh-inspector-button"
              onClick={() => {
                if (apply(deleteExportAreaCommand({ document, pageId, areaId: area.id.value }))) onAreaChange(null);
              }}
            >
              {t("slice.delete")}
            </button>
          </React.Fragment>
        ) : null}
        {problem ? (
          <p role="alert" className="lh-inspector-status lh-inspector-status--error">
            {problem}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function AreaFields({ area, onName, onRect }: { area: ExportArea; onName: (name: string) => boolean; onRect: (rect: ExportAreaRect) => boolean }): React.ReactElement {
  const { t } = useI18n();
  const id = React.useId();
  const [name, setName] = useStateOf(area.name, area.name);
  const commit = (): void => {
    if (name !== area.name && !onName(name)) setName(area.name);
  };
  return (
    <>
      <label className="lh-slice-name-field">
        <span>{t("exportAreas.name")}</span>
        <input
          type="text"
          className="lh-inspector-input"
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") commit();
            else if (event.key === "Escape" && name !== area.name) {
              event.stopPropagation();
              setName(area.name);
            }
          }}
        />
      </label>
      <div className="lh-slice-fields">
        {(["x", "y", "width", "height"] as const).map((field) => (
          <div key={field}>
            <label htmlFor={`${id}-${field}`}>{t(`slice.field.${field}`)}</label>
            <NumberField
              id={`${id}-${field}`}
              ariaLabel={t(`slice.field.${field}`)}
              className="lh-inspector-input"
              value={area.rect[field]}
              {...(field === "width" || field === "height" ? { min: 1 } : {})}
              onCommit={(value) => onRect({ ...area.rect, [field]: value })}
            />
          </div>
        ))}
      </div>
    </>
  );
}
