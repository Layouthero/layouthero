// V5-F04, 0.2.6: the list of blend modes and the rows of the blurs.
import * as React from "react";
import { Copy, Minus } from "lucide-react";
import { KNOWN_BLEND_MODES, type BlurEffect, type NodeSurface } from "@layouthero/core";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import type { NumberFieldInvalidReason } from "../components/NumberField.tsx";
import type { NumberLimits } from "../components/numberProblem.ts";
import { Cell, NumberField, Tool } from "./SurfaceInspector.tsx";
import { DOWN_THE_LAYER } from "./effectsCommand.ts";

/** The modes of `KNOWN_BLEND_MODES` after "normal", in the groups design tools name them by. */
const BLEND_GROUPS = [
  ["darken", ["darken", "multiply", "color-burn"]],
  ["lighten", ["lighten", "screen", "color-dodge"]],
  ["contrast", ["overlay", "soft-light", "hard-light"]],
  ["difference", ["difference", "exclusion"]],
  ["color", ["hue", "saturation", "color", "luminosity"]],
] as const;

interface BlendSelectProps {
  label: string;
  /** Null for several layers that differ. */
  value: string | null;
  disabled: boolean;
  onChange: (mode: string) => void;
}

export const BlendSelect: React.FC<BlendSelectProps> = ({ label, value, disabled, onChange }) => {
  const { t } = useI18n();
  const known = value === null || (KNOWN_BLEND_MODES as readonly string[]).includes(value);
  const option = (mode: string) => (
    <option key={mode} value={mode}>
      {t(`surface.blend.${mode}` as MessageKey)}
    </option>
  );
  return (
    <select className="lh-inspector-input" aria-label={label} value={value ?? ""} disabled={disabled} onChange={(event) => onChange(event.currentTarget.value)}>
      {value === null ? (
        <option value="" disabled>
          {t("multi.mixed")}
        </option>
      ) : null}
      {option("normal")}
      {BLEND_GROUPS.map(([group, modes]) => (
        <optgroup key={group} label={t(`surface.blend.group.${group}` as MessageKey)}>
          {modes.map(option)}
        </optgroup>
      ))}
      {/* A word of another program stays selectable, so opening a file does not rewrite it. */}
      {known ? null : <option value={value}>{value}</option>}
    </select>
  );
};

/** The blur and the further blurs, as one list in the order they are applied. */
export const blursOfSurface = (surface: NodeSurface): BlurEffect[] => (surface.blur ? [surface.blur, ...(surface.more_blur ?? [])] : []);

export function setBlurs(surface: NodeSurface, blurs: readonly BlurEffect[]): void {
  surface.blur = blurs[0] ?? null;
  if (blurs.length > 1) surface.more_blur = blurs.slice(1);
  else delete surface.more_blur;
}

const MOST_BLURS = 4;
/** The two points of a progressive blur: the key, its name, and the axis and number of its short sign. */
const POINTS = [
  ["x0", "surface.blur.x0", "surface.shadow.xShort", 1],
  ["y0", "surface.blur.y0", "surface.shadow.yShort", 1],
  ["x1", "surface.blur.x1", "surface.shadow.xShort", 2],
  ["y1", "surface.blur.y1", "surface.shadow.yShort", 2],
] as const;

interface BlurRowsProps {
  surface: NodeSurface;
  /** Letters cannot blur what is behind them. */
  behindToo: boolean;
  disabled: boolean;
  onChange: (blurs: BlurEffect[]) => boolean;
  onInvalid: (reason: NumberFieldInvalidReason, limits: NumberLimits) => void;
  /** V5-F11: copy one blur. Omitted: no button. */
  onCopy?: ((index: number) => void) | undefined;
}

export const BlurRows: React.FC<BlurRowsProps> = ({ surface, behindToo, disabled, onChange, onInvalid, onCopy }) => {
  const { t } = useI18n();
  const blurs = blursOfSurface(surface);
  const kinds: BlurEffect["kind"][] = behindToo ? ["background", "layer"] : ["layer"];
  const patch = (index: number, next: BlurEffect) => onChange(blurs.map((blur, i) => (i === index ? next : blur)));
  const number = (label: string, value: number, commit: (value: number) => boolean, limits?: NumberLimits) => (
    <NumberField label={label} value={value} step={undefined} {...limits} disabled={disabled} onInvalid={onInvalid} onCommit={commit} />
  );
  return (
    <>
      {(blurs.length > 0 ? blurs : [null]).map((blur, index) => {
        const n = index + 1;
        const progressive = blur?.progressive;
        return (
          <div key={index} className="lh-surface-item" data-blur={n}>
            <div className="lh-surface-row">
              <select
                className="lh-inspector-input"
                aria-label={index === 0 ? t("surface.blur.kind") : t("surface.blur.nthKind", { n })}
                value={blur?.kind ?? "none"}
                disabled={disabled}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (value === "none") onChange([]);
                  else {
                    const kind = value as BlurEffect["kind"];
                    if (blur) patch(index, { ...blur, kind });
                    else onChange([{ kind, radius: 8 }]);
                  }
                }}
              >
                {index === 0 && blurs.length < 2 ? <option value="none">{t("surface.blur.none")}</option> : null}
                {kinds.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`surface.blur.${kind}` as MessageKey)}
                  </option>
                ))}
              </select>
              {blur ? (
                <Cell short={t("surface.blur.radiusShort")}>
                  {number(index === 0 ? t("surface.blur.radius") : t("surface.blur.nthRadius", { n }), blur.radius, (radius) => patch(index, { ...blur, radius }), { min: 0 })}
                </Cell>
              ) : null}
              {blur && onCopy ? <Tool label={t("copyLook.blur", { n })} icon={Copy} disabled={disabled} onClick={() => onCopy(index)} /> : null}
              {blurs.length > 1 ? (
                <Tool label={t("surface.blur.remove", { n })} icon={Minus} disabled={disabled} onClick={() => onChange(blurs.filter((_, i) => i !== index))} />
              ) : null}
            </div>
            {blur ? (
              <label className="lh-surface-check">
                <input
                  type="checkbox"
                  checked={progressive !== undefined}
                  disabled={disabled}
                  aria-label={t("surface.blur.progressiveNth", { n })}
                  onChange={(event) => {
                    const { progressive: _was, ...plain } = blur;
                    patch(index, event.currentTarget.checked ? { ...plain, progressive: { ...DOWN_THE_LAYER } } : plain);
                  }}
                />
                {t("surface.blur.progressive")}
              </label>
            ) : null}
            {/* The start radius has a row of its own, so that each of the two points stands on one row. */}
            {blur && progressive ? (
              <>
              <div className="lh-surface-row">
                <Cell short={t("surface.blur.startShort")}>
                  {number(t("surface.blur.start", { n }), progressive.start, (start) => patch(index, { ...blur, progressive: { ...progressive, start } }), { min: 0 })}
                </Cell>
              </div>
              <div className="lh-surface-cells">
                {POINTS.map(([key, label, axis, point]) => (
                  <Cell key={key} short={`${t(axis)}${point}`} unit="%">
                    {number(t(label, { n }), Math.round(progressive[key] * 10_000) / 100, (percent) =>
                      patch(index, { ...blur, progressive: { ...progressive, [key]: percent / 100 } }),
                    )}
                  </Cell>
                ))}
              </div>
              </>
            ) : null}
          </div>
        );
      })}
      {blurs.length > 0 && blurs.length < MOST_BLURS ? (
        <button
          type="button"
          className="lh-inspector-button lh-surface-quiet"
          disabled={disabled}
          // A layer blurred by itself most often gets the blur of what is behind it next, and the other way round.
          onClick={() => onChange([...blurs, { kind: behindToo && blurs[0]!.kind === "layer" ? "background" : "layer", radius: 8 }])}
        >
          {t("surface.blur.add")}
        </button>
      ) : null}
    </>
  );
};
