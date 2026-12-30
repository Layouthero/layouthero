// V5-F14: the export presets of the design: named lists of rows. Applying one copies its rows; changing or deleting
// a preset changes no layer.
import * as React from "react";
import { Trash2 } from "lucide-react";
import { createId, MAX_EXPORT_PRESET_NAME_LENGTH, MAX_EXPORT_PRESETS, type ExportPreset, type ExportRow } from "@layouthero/core";
import { Button } from "../../components/Button.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { useStateOf } from "../../components/useStateOf.ts";
import { useI18n } from "../../i18n/index.ts";
import { focusSectionAdd } from "./rowModel.ts";

export interface ExportPresetsProps {
  presets: readonly ExportPreset[];
  /** The rows that "save as preset" keeps; empty when there are none to keep. */
  rows: readonly ExportRow[];
  /** How many rows applying a preset would replace. */
  replaces: number;
  disabled: boolean;
  onApply: (rows: ExportRow[]) => void;
  /** The whole list of presets of the design. */
  onChange: (presets: ExportPreset[]) => void;
}

const copyRows = (rows: readonly ExportRow[]): ExportRow[] => rows.map((row) => ({ ...row }));

function PresetName({ preset, disabled, onRename }: { preset: ExportPreset; disabled: boolean; onRename: (name: string) => void }): React.ReactElement {
  const { t } = useI18n();
  const [draft, setDraft] = useStateOf(preset.name, preset.name);
  const commit = (): void => {
    const name = draft.trim();
    if (name && name !== preset.name) onRename(name);
    else setDraft(preset.name);
  };
  return (
    <input
      type="text"
      className="lh-inspector-input"
      aria-label={t("exportPresets.rename", { name: preset.name })}
      value={draft}
      maxLength={MAX_EXPORT_PRESET_NAME_LENGTH}
      disabled={disabled}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) commit();
      }}
    />
  );
}

export function ExportPresets({ presets, rows, replaces, disabled, onApply, onChange }: ExportPresetsProps): React.ReactElement {
  const { t, tCount } = useI18n();
  const [naming, setNaming] = React.useState<string | null>(null);
  const [asked, setAsked] = React.useState<ExportPreset | null>(null);

  const apply = (preset: ExportPreset): void => {
    if (replaces > 0) setAsked(preset);
    else onApply(copyRows(preset.rows));
  };
  const save = (): void => {
    const name = naming?.trim();
    if (!name || rows.length === 0) return;
    onChange([...presets, { id: createId(), name, rows: copyRows(rows) }]);
    setNaming(null);
  };

  return (
    <div className="lh-export-presets" data-testid="export-presets">
      {presets.length > 0 ? (
        <select
          className="lh-inspector-input"
          aria-label={t("exportPresets.apply")}
          value=""
          disabled={disabled}
          data-preset-apply=""
          onChange={(event) => {
            const preset = presets.find((item) => item.id.value === event.currentTarget.value);
            if (preset) apply(preset);
          }}
        >
          <option value="">{t("exportPresets.choose")}</option>
          {presets.map((preset) => (
            <option key={preset.id.value} value={preset.id.value}>
              {preset.name}
            </option>
          ))}
        </select>
      ) : null}
      {naming === null ? (
        rows.length > 0 && presets.length < MAX_EXPORT_PRESETS ? (
          <button type="button" className="lh-inspector-button" disabled={disabled} data-preset-save="" onClick={() => setNaming(t("exportPresets.defaultName", { number: presets.length + 1 }))}>
            {t("exportPresets.save")}
          </button>
        ) : null
      ) : (
        <form
          className="lh-export-preset-new"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <input
            type="text"
            className="lh-inspector-input"
            aria-label={t("exportPresets.name")}
            value={naming}
            maxLength={MAX_EXPORT_PRESET_NAME_LENGTH}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setNaming(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setNaming(null);
            }}
          />
          <button type="submit" className="lh-inspector-button" disabled={!naming.trim()}>
            {t("exportPresets.saveConfirm")}
          </button>
          <button type="button" className="lh-inspector-button" onClick={() => setNaming(null)}>
            {t("exportPresets.cancel")}
          </button>
        </form>
      )}
      {presets.length > 0 ? (
        <details className="lh-export-preset-manage">
          <summary>{t("exportPresets.manage")}</summary>
          <ul>
            {presets.map((preset) => (
              <li key={preset.id.value}>
                <PresetName
                  preset={preset}
                  disabled={disabled}
                  onRename={(name) => onChange(presets.map((item) => (item.id.value === preset.id.value ? { ...item, name } : item)))}
                />
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--icon"
                  aria-label={t("exportPresets.delete", { name: preset.name })}
                  title={t("exportPresets.delete", { name: preset.name })}
                  disabled={disabled}
                  data-preset-delete=""
                  onClick={(event) => {
                    const all = [...(event.currentTarget.closest("ul")?.querySelectorAll<HTMLButtonElement>("[data-preset-delete]") ?? [])];
                    const at = all.indexOf(event.currentTarget);
                    const next = all[at + 1] ?? all[at - 1];
                    if (next) next.focus();
                    else focusSectionAdd(event.currentTarget);
                    onChange(presets.filter((item) => item.id.value !== preset.id.value));
                  }}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
                {rows.length > 0 ? (
                  <button
                    type="button"
                    className="lh-inspector-button lh-export-preset-update"
                    disabled={disabled}
                    onClick={() => onChange(presets.map((item) => (item.id.value === preset.id.value ? { ...item, rows: copyRows(rows) } : item)))}
                  >
                    {t("exportPresets.update")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <ConfirmDialog
        open={asked !== null}
        title={t("exportPresets.replaceTitle", { name: asked?.name ?? "" })}
        onClose={() => setAsked(null)}
        actions={
          <>
            <Button variant="ghost" size="comfortable" data-autofocus onClick={() => setAsked(null)}>
              {t("exportPresets.cancel")}
            </Button>
            <Button
              variant="primary"
              size="comfortable"
              onClick={() => {
                if (asked) onApply(copyRows(asked.rows));
                setAsked(null);
              }}
            >
              {t("exportPresets.replaceAction")}
            </Button>
          </>
        }
      >
        <p>{tCount("exportPresets.replaces", replaces)}</p>
      </ConfirmDialog>
    </div>
  );
}
