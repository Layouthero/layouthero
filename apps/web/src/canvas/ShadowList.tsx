import { Fieldset } from "../components/Fieldset.tsx";
// V5-F05 (0.3.1): the shadows of a shadow token, edited together: one token is one list.

import { Minus, Plus } from "lucide-react";
import { colorValueToHex, parseColorValue, type TokenShadow } from "@layouthero/core";
import { ColourField } from "../components/ColourField.tsx";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type Locale } from "../i18n/index.ts";

/** A shadow as it stands in the form: the numbers and the color as they were typed. */
export interface ShadowDraft {
  kind: TokenShadow["kind"];
  color: string;
  offset_x: string;
  offset_y: string;
  blur: string;
  spread: string;
}

const SIZES = [
  ["offset_x", "surface.shadow.xShort"],
  ["offset_y", "surface.shadow.yShort"],
  ["blur", "surface.shadow.blurShort"],
  ["spread", "surface.shadow.spreadShort"],
] as const;

export const newShadowDraft = (): ShadowDraft => ({ kind: "outer", color: "#00000040", offset_x: "0", offset_y: "4", blur: "12", spread: "0" });

export function shadowDrafts(value: unknown, locale: Locale): ShadowDraft[] {
  if (!Array.isArray(value)) return [];
  return (value as TokenShadow[]).map((shadow) => ({
    kind: shadow.kind,
    color: colorValueToHex(shadow.color).toUpperCase(),
    offset_x: formatLocaleNumber(shadow.offset_x, locale),
    offset_y: formatLocaleNumber(shadow.offset_y, locale),
    blur: formatLocaleNumber(shadow.blur, locale),
    spread: formatLocaleNumber(shadow.spread, locale),
  }));
}

/** The value to store, or nothing when a number or a color cannot be read. */
export function shadowValue(drafts: readonly ShadowDraft[], locale: Locale): TokenShadow[] | null {
  const value: TokenShadow[] = [];
  for (const draft of drafts) {
    const color = parseColorValue(draft.color);
    const [offset_x, offset_y, blur, spread] = SIZES.map(([key]) => numberDraft(draft[key], locale));
    if (!color.ok || ![offset_x, offset_y, blur, spread].every(Number.isFinite) || blur! < 0 || spread! < 0) return null;
    value.push({ kind: draft.kind, offset_x: offset_x!, offset_y: offset_y!, blur: blur!, spread: spread!, color: color.value });
  }
  return value;
}

export interface ShadowListProps {
  id: string;
  legend: string;
  shadows: readonly ShadowDraft[];
  onChange: (next: ShadowDraft[]) => void;
}

export function ShadowList({ id, legend, shadows, onChange }: ShadowListProps) {
  const { t } = useI18n();
  const patch = (index: number, change: Partial<ShadowDraft>) => onChange(shadows.map((shadow, at) => (at === index ? { ...shadow, ...change } : shadow)));
  return (
    <Fieldset className="lh-token-shadows">
      <legend>{legend}</legend>
      {shadows.map((shadow, index) => {
        const n = index + 1;
        const color = parseColorValue(shadow.color);
        return (
          <div key={index} className="lh-token-shadow">
            <div className="lh-surface-row">
              <ColourField
                id={`${id}-${index}-color`}
                name={t("surface.shadow.color", { n })}
                value={color.ok ? color.value : null}
                alphaInCode
                text={shadow.color}
                onText={(text) => patch(index, { color: text })}
                onChange={(next) => patch(index, { color: colorValueToHex(next).toUpperCase() })}
              />
              <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool" title={t("surface.shadow.remove", { n })} onClick={() => onChange(shadows.filter((_, at) => at !== index))}>
                <Minus size={14} aria-hidden="true" />
                <span className="lh-sr-only">{t("surface.shadow.remove", { n })}</span>
              </button>
            </div>
            <select className="lh-inspector-input" aria-label={t("surface.shadow.kind", { n })} value={shadow.kind} onChange={(event) => patch(index, { kind: event.currentTarget.value as TokenShadow["kind"] })}>
              <option value="outer">{t("surface.shadow.outer")}</option>
              <option value="inner">{t("surface.shadow.inner")}</option>
            </select>
            <div className="lh-surface-cells">
              {SIZES.map(([key, short]) => (
                <label key={key} className="lh-inspector-field">
                  <span aria-hidden="true">{t(short)}</span>
                  <LocaleNumberInput id={`${id}-${index}-${key}`} aria-label={t(`surface.shadow.${key}`, { n })} value={shadow[key]} onChange={(text) => patch(index, { [key]: text })} />
                </label>
              ))}
            </div>
          </div>
        );
      })}
      <button type="button" className="lh-library-add" onClick={() => onChange([...shadows, newShadowDraft()])}>
        <Plus size={15} aria-hidden="true" />
        {t("tokens.shadow.add")}
      </button>
    </Fieldset>
  );
}
