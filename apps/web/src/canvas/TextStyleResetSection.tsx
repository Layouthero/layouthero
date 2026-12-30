// V5-F11 (0.4.10): reset to text style. When something stands over the typography variable of a layer, one line
// says how many differences there are, opens a short list, and one button takes them all away in one undo step.

import * as React from "react";
import { resetToTextStyle, styleFamilyName, textStyleDeviations, weightStyleName, type Batch, type Document, type Node, type ProjectFont, type TextStyleDeviation, type TextStyleDeviationField } from "@layouthero/core";
import { formatLocaleNumber, type LocaleId } from "../i18n/format.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { insideInstance } from "./insideInstance.ts";
import { WidthTextContext } from "./widthTextContext.ts";

export interface TextStyleResetSectionProps {
  /** The stored document: deviations are read from what is stored, not from what is drawn. */
  document: Document;
  node: Node;
  /** The layers of the node's page, to tell a layer inside an instance. */
  pageNodes: readonly Node[];
  disabled: boolean;
  apply: (batch: Batch, message: string) => boolean;
}

// The words of the inspector, not a second set for this list.
const FIELD_KEYS: Record<TextStyleDeviationField, MessageKey> = {
  font_family: "inspector.fontFamily",
  font_weight: "inspector.fontWeight",
  italic: "textStyle.italic",
  font_size: "inspector.fontSize",
  line_height: "inspector.lineHeight",
  letter_spacing: "inspector.letterSpacing",
};

/** The first words of a part of the text, at most 24 characters; a single long word is cut at a letter pair. */
export function firstWords(text: string): string {
  const words = text.split(/\s+/).filter((part) => part.length > 0);
  let out = "";
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > 24) break;
    out = next;
  }
  if (out) return out;
  const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("und", { granularity: "grapheme" }) : null;
  return segmenter ? [...segmenter.segment(text)].slice(0, 24).map((part) => part.segment).join("") : [...text].slice(0, 24).join("");
}

/** A value as a person reads it in the inspector: a size with its unit, a weight with the name of its
 * choice, a font by its family name, a number in the language of the interface. Never an object, an id
 * or the word "unknown": anything that does not fit the field reads as not set. */
export function deviationValueText(
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
  field: TextStyleDeviationField,
  value: unknown,
  locale: LocaleId,
  fonts?: readonly ProjectFont[],
): string {
  if (value === null || value === undefined) return t("reset.valueNone");
  if (field === "italic") return typeof value === "boolean" ? t(value ? "reset.yes" : "reset.no") : t("reset.valueNone");
  if (field === "font_family") return typeof value === "string" ? styleFamilyName(value, fonts) : t("reset.valueNone");
  if (field === "font_weight") {
    if (typeof value !== "number") return t("reset.valueNone");
    const name = weightStyleName(value);
    return name === String(value) ? formatLocaleNumber(value, locale) : `${formatLocaleNumber(value, locale)}\u00a0${name}`;
  }
  return typeof value === "number" ? `${formatLocaleNumber(value, locale)}\u00a0px` : t("reset.valueNone");
}

export function TextStyleResetSection({ document, node, pageNodes, disabled, apply }: TextStyleResetSectionProps) {
  const { t, tCount, locale } = useI18n();
  const [open, setOpen] = React.useState(false);
  // While a width range is edited the panel shows the layer as that range draws it; what is stored is read here.
  const stored = React.useContext(WidthTextContext)?.base(node.id.value) ?? node;
  const deviations = textStyleDeviations(document, stored);
  const rangeNames = (ids: readonly string[]) => ids.map((id) => document.manifest.breakpoints?.find((range) => range.id.value === id)?.name ?? "").join(", ");
  if (disabled || node.locked || deviations.length === 0 || insideInstance(pageNodes, node)) return null;

  const reset = () => {
    const built = resetToTextStyle(document, stored);
    if (built.batch.operations.length === 0) return;
    apply(built.batch, t("reset.done"));
  };

  return (
    <div className="lh-text-reset">
      <button type="button" className="lh-inspector-button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {tCount("reset.line", deviations.length)}
      </button>
      {open ? (
        <ul className="lh-text-reset-list">
          {deviations.map((deviation: TextStyleDeviation, index: number) => (
            <li className="lh-text-reset-item" key={`${deviation.field}-${deviation.source}-${deviation.range?.join("-") ?? index}`}>
              <span className="lh-text-reset-field">{t(FIELD_KEYS[deviation.field])}</span>
              <span className="lh-text-reset-detail">
                {deviation.source === "run" && deviation.range ? <span className="lh-text-reset-part">{t("reset.quoteOpen")}{firstWords([...(stored.text?.characters ?? "")].slice(deviation.range[0], deviation.range[1]).join(""))}{t("reset.quoteClose")}</span> : <span>{deviation.source === "range" ? t("reset.range", { name: rangeNames(deviation.rangeIds!) }) : t("reset.binding")}</span>}
                {deviation.same ? (
                  <span className="lh-text-reset-same"> — {t("reset.same")}</span>
                ) : (
                  <span className="lh-text-reset-values"> — {deviationValueText(t, deviation.field, deviation.seen, locale, document.fonts)} → {deviationValueText(t, deviation.field, deviation.style, locale, document.fonts)}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" className="lh-inspector-button" onClick={reset}>
        {t("reset.button")}
      </button>
    </div>
  );
}
