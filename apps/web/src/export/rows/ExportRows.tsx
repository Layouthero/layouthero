// V5-F14: the export rows of one layer or export area: one row, one file. The same list in the inspector, on the
// phone and for an export area. Every change writes the whole list, as one step of undo.
import * as React from "react";
import { Download, Trash2 } from "lucide-react";
import { DEFAULT_PICTURE_QUALITY, EXPORT_ROW_FORMATS, rowSettings, type ExportRow, type PictureFormat, type SvgSettings } from "@layouthero/core";
import { ColourField } from "../../components/ColourField.tsx";
import { NumberField } from "../../components/NumberField.tsx";
import { useStateOf } from "../../components/useStateOf.ts";
import { useI18n } from "../../i18n/index.ts";
import { focusSectionAdd, offeredSuffix, withField } from "./rowModel.ts";
import "./rows.css";

const FORMAT_NAMES: Record<PictureFormat, string> = { png: "PNG", jpg: "JPG", webp: "WebP", avif: "AVIF", svg: "SVG", pdf: "PDF" };

/** A short text that is written when the field is left or Enter is pressed. */
function TextField({ value, label, disabled, onCommit }: { value: string; label: string; disabled: boolean; onCommit: (value: string) => void }): React.ReactElement {
  const [draft, setDraft] = useStateOf(value, value);
  const commit = (): void => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <label className="lh-export-row-text">
      <span>{label}</span>
      <input
        type="text"
        className="lh-inspector-input"
        value={draft}
        maxLength={32}
        disabled={disabled}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape" && draft !== value) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(value);
          }
        }}
      />
    </label>
  );
}

export interface ExportRowsProps {
  rows: readonly ExportRow[];
  disabled: boolean;
  /** An export area grows for shadows only. */
  area?: boolean;
  /** Whether there is a frame whose fill can be left out. */
  frame?: boolean;
  /** Which row is being drawn now. */
  busy: number | null;
  onChange: (rows: ExportRow[]) => void;
  onExport: (index: number) => void;
}

export function ExportRows({ rows, disabled, area, frame, busy, onChange, onExport }: ExportRowsProps): React.ReactElement {
  const { t } = useI18n();
  const id = React.useId();
  const list = React.useRef<HTMLOListElement>(null);
  /** The row whose remove button takes the focus after a row is gone. */
  const [focusAfter, setFocusAfter] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (focusAfter === null) return;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-remove-row]") ?? [];
    buttons[Math.min(focusAfter, buttons.length - 1)]?.focus();
    setFocusAfter(null);
  }, [focusAfter, rows.length]);

  return (
    <ol ref={list} className="lh-export-rows" data-testid="export-rows">
      {rows.map((row, index) => {
        const all = rowSettings(row);
        const number = index + 1;
        const offered = offeredSuffix(row);
        const set = (change: Partial<ExportRow>): void => onChange(rows.map((item, at) => (at === index ? withField(item, change) : item)));
        const check = (label: string, checked: boolean, change: (next: boolean) => void): React.ReactElement => (
          <label className="lh-export-row-check">
            <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => change(event.currentTarget.checked)} />
            <span>{label}</span>
          </label>
        );
        const color = all.background === "transparent" ? { r: 255, g: 255, b: 255 } : all.background;
        const svg = all.format === "svg";
        const pdf = all.format === "pdf";
        const hasQuality = all.format !== "png" && !svg && !pdf && !(all.format === "webp" && all.lossless);
        const inside = all.svg ?? all.pdf;
        /** The settings of the row's own format, with the change; the row keeps only what differs from the usual. */
        const setInside = (change: Partial<SvgSettings>): void => set(svg ? { svg: { ...all.svg, ...change } } : { pdf: { ...all.pdf!, ...change } });
        return (
          <li key={index} data-export-row={index}>
            <div className="lh-export-row-main" role="group" aria-label={t("exportRows.row", { number })}>
              <select
                className="lh-inspector-input"
                aria-label={t("picture.format")}
                value={all.format}
                disabled={disabled}
                data-row-format=""
                onChange={(event) => set({ format: event.currentTarget.value as PictureFormat })}
              >
                {EXPORT_ROW_FORMATS.map((format) => (
                  <option key={format} value={format}>
                    {FORMAT_NAMES[format]}
                  </option>
                ))}
              </select>
              {svg ? null : (
                <>
                  <select
                    className="lh-inspector-input"
                    aria-label={t("picture.size")}
                    value={all.size.by}
                    disabled={disabled}
                    data-row-size-by=""
                    onChange={(event) => {
                      const by = event.currentTarget.value as typeof all.size.by;
                      set({ size: { by, value: by === "scale" ? 1 : 1000 } });
                    }}
                  >
                    <option value="scale">{t("picture.by.scale")}</option>
                    <option value="width">{t("picture.by.width")}</option>
                    <option value="height">{t("picture.by.height")}</option>
                  </select>
                  <NumberField
                    id={`${id}-size-${index}`}
                    ariaLabel={t(`picture.value.${all.size.by}`)}
                    className="lh-inspector-input"
                    value={all.size.value}
                    min={all.size.by === "scale" ? 0.01 : 1}
                    max={all.size.by === "scale" ? 64 : 1_000_000}
                    integer={all.size.by !== "scale"}
                    disabled={disabled}
                    data={{ "data-row-size": "" }}
                    onCommit={(value) => set({ size: { by: all.size.by, value } })}
                  />
                </>
              )}
            </div>
            <div className="lh-export-row-end">
              <TextField value={all.suffix} label={t("exportRows.suffix")} disabled={disabled} onCommit={(suffix) => set({ suffix })} />
              <button
                type="button"
                className="lh-inspector-button lh-inspector-button--icon"
                aria-label={t("exportRows.exportLabel", { number })}
                title={t("exportRows.exportLabel", { number })}
                aria-busy={busy === index}
                disabled={busy !== null}
                data-export-one=""
                onClick={() => onExport(index)}
              >
                <Download size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="lh-inspector-button lh-inspector-button--icon"
                aria-label={t("exportRows.remove", { number })}
                title={t("exportRows.remove", { number })}
                disabled={disabled}
                data-remove-row=""
                onClick={(event) => {
                  if (rows.length === 1) focusSectionAdd(event.currentTarget);
                  setFocusAfter(Math.max(0, index - 1));
                  onChange(rows.filter((_, at) => at !== index));
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
              </button>
            </div>
            {offered ? (
              <button type="button" className="lh-inspector-button lh-export-row-offer" disabled={disabled} onClick={() => set({ suffix: offered })}>
                {t("exportRows.addSuffix", { suffix: offered })}
              </button>
            ) : null}
            <details className="lh-export-row-more">
              <summary>{t("picture.more")}</summary>
              <TextField value={all.prefix} label={t("exportRows.prefix")} disabled={disabled} onCommit={(prefix) => set({ prefix })} />
              {hasQuality ? (
                <div className="lh-export-row-text">
                  <label htmlFor={`${id}-quality-${index}`}>{t("picture.quality")}</label>
                  <NumberField
                    id={`${id}-quality-${index}`}
                    ariaLabel={t("picture.quality")}
                    className="lh-inspector-input"
                    value={row.quality ?? DEFAULT_PICTURE_QUALITY}
                    min={1}
                    max={100}
                    integer
                    disabled={disabled}
                    onCommit={(quality) => set({ quality })}
                  />
                </div>
              ) : null}
              {all.format === "webp" ? check(t("picture.lossless"), all.lossless, (lossless) => set({ lossless })) : null}
              {all.svg ? (
                <>
                  <label className="lh-export-row-text">
                    <span>{t("picture.svgText")}</span>
                    <select
                      className="lh-inspector-input"
                      value={all.svg.text}
                      disabled={disabled}
                      onChange={(event) => setInside({ text: event.currentTarget.value as SvgSettings["text"] })}
                    >
                      <option value="outlines">{t("picture.svgText.outlines")}</option>
                      <option value="text">{t("picture.svgText.text")}</option>
                    </select>
                  </label>
                  {all.svg.text === "text" ? <p className="lh-hint">{t("picture.svgFonts")}</p> : null}
                  {check(t("picture.layerIds"), all.svg.layer_ids, (layer_ids) => setInside({ layer_ids }))}
                </>
              ) : null}
              {inside ? (
                <>
                  {check(t(pdf ? "picture.pictures.pdf" : "picture.pictures"), inside.pictures, (pictures) => setInside({ pictures }))}
                  {inside.pictures ? (
                    <label className="lh-export-row-text">
                      <span>{t("picture.pictureScale")}</span>
                      <select className="lh-inspector-input" value={inside.picture_scale} disabled={disabled} onChange={(event) => setInside({ picture_scale: Number(event.currentTarget.value) })}>
                        {/* A scale set by hand in a file stands here too. */}
                        {[...new Set([1, 2, 3, 4, inside.picture_scale])].sort((a, b) => a - b).map((scale) => (
                          <option key={scale} value={scale}>{`${scale}×`}</option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </>
              ) : null}
              {all.format !== "jpg"
                ? check(t("picture.opaque"), all.background !== "transparent", (opaque) => set({ background: opaque ? color : "transparent" }))
                : null}
              {all.background !== "transparent" ? (
                <ColourField
                  ariaLabel={t("picture.color")}
                  name={t("picture.color")}
                  value={{ ...color, a: 255 }}
                  disabled={disabled}
                  onChange={({ r, g, b }) => set({ background: { r, g, b } })}
                />
              ) : null}
              <label className="lh-export-row-text">
                <span>{t("picture.resampling")}</span>
                <select
                  className="lh-inspector-input"
                  value={all.resampling}
                  disabled={disabled}
                  onChange={(event) => set({ resampling: event.currentTarget.value as typeof all.resampling })}
                >
                  <option value="smooth">{t("picture.resampling.smooth")}</option>
                  <option value="sharp">{t("picture.resampling.sharp")}</option>
                  <option value="pixels">{t("picture.resampling.pixels")}</option>
                </select>
              </label>
              {check(t(area ? "exportAreas.includeShadows" : "picture.outside"), all.outside, (outside) => set({ outside }))}
              {frame ? check(t("picture.frameFill"), all.frame_fill, (fill) => set({ frame_fill: fill })) : null}
            </details>
          </li>
        );
      })}
    </ol>
  );
}
