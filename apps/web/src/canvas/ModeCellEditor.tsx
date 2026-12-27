// V5-F05 (0.3.2): the small form of one cell of the table of modes.

import * as React from "react";
import { TOKEN_TEXT_CASES, parseColorValue, type ResolvedToken, type Token } from "@layouthero/core";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ShadowList, shadowDrafts, shadowValue, type ShadowDraft } from "./ShadowList.tsx";
import { hexCode } from "./TokenRow.tsx";
import type { CellInput } from "./modeCell.ts";

const WEIGHTS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"];

export interface ModeCellEditorProps {
  token: Token;
  /** What the cell shows now; the form starts from it. */
  shown: ResolvedToken["typed"] | null;
  /** The token the cell points to, or empty. */
  reference: string;
  /** The tokens the cell may point to. */
  choices: readonly Token[];
  label: string;
  /** The button that gives the cell back to what it inherits; absent when it has nothing to give back. */
  inherit: string | null;
  onSave: (input: CellInput) => void;
  onCancel: () => void;
  onInvalid: (message: string) => void;
}

export function ModeCellEditor({ token, shown, reference, choices, label, inherit, onSave, onCancel, onInvalid }: ModeCellEditorProps) {
  const { t, locale } = useI18n();
  const id = React.useId();
  const kind = token.kind.kind;
  const [alias, setAlias] = React.useState(reference);
  const [text, setText] = React.useState(() => {
    if (!shown) return "";
    if (shown.kind === "color") return hexCode(shown.value);
    if (shown.kind === "number" || shown.kind === "spacing" || shown.kind === "radius") return formatLocaleNumber(shown.value, locale);
    if (shown.kind === "boolean") return shown.value ? "on" : "";
    if (shown.kind === "text" || shown.kind === "font_family" || shown.kind === "text_case" || shown.kind === "font_weight") return String(shown.value);
    return "";
  });
  const [shadows, setShadows] = React.useState<ShadowDraft[]>(() => (shown?.kind === "shadow" ? shadowDrafts(shown.value, locale) : []));
  // A typography is several values at once; its form is in the library. Here it can be pointed or given back.
  const typed = kind !== "typography";

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (alias) return onSave({ alias });
    if (!typed) return onCancel();
    let value: unknown = text;
    if (kind === "color") {
      const parsed = parseColorValue(text);
      if (!parsed.ok) return onInvalid(t("tokens.modes.badColor"));
      value = parsed.value;
    } else if (kind === "number" || kind === "spacing" || kind === "radius") {
      value = numberDraft(text, locale);
      if (!Number.isFinite(value)) return onInvalid(t("library.values.notANumber"));
    } else if (kind === "font_weight") value = Number(text);
    else if (kind === "boolean") value = text === "on";
    else if (kind === "shadow") {
      value = shadowValue(shadows, locale);
      if (value === null) return onInvalid(t("library.values.notANumber"));
    }
    onSave({ value });
  };

  // The button that opened the form is gone; the keyboard goes on from the value.
  const form = React.useRef<HTMLFormElement>(null);
  React.useEffect(() => {
    (form.current?.querySelector<HTMLElement>("[data-cell-value]") ?? form.current?.querySelector<HTMLElement>("select, input, button"))?.focus();
  }, []);

  const field = () => {
    if (kind === "shadow") return <ShadowList id={id} legend={label} shadows={shadows} onChange={setShadows} />;
    if (kind === "boolean") {
      return (
        <label className="lh-library-check">
          <input data-cell-value type="checkbox" checked={text === "on"} onChange={(event) => setText(event.currentTarget.checked ? "on" : "")} />
          {t("tokens.value.on")}
        </label>
      );
    }
    if (kind === "font_weight" || kind === "text_case") {
      const options = kind === "text_case" ? TOKEN_TEXT_CASES : WEIGHTS.includes(text) ? WEIGHTS : [...WEIGHTS, text];
      return (
        <select data-cell-value className="lh-inspector-input" aria-label={label} value={text} onChange={(event) => setText(event.currentTarget.value)}>
          {options.map((option) => (
            <option key={option} value={option}>
              {kind === "text_case" ? t(`textStyle.case.${option}` as MessageKey) : option}
            </option>
          ))}
        </select>
      );
    }
    if (kind === "number" || kind === "spacing" || kind === "radius") return <LocaleNumberInput data-cell-value aria-label={label} value={text} onChange={setText} />;
    return <input data-cell-value className="lh-inspector-input" aria-label={label} value={text} onChange={(event) => setText(event.currentTarget.value)} />;
  };

  return (
    <form
      ref={form}
      className="lh-mode-cell-form"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // The dialog around the table stays open.
        event.preventDefault();
        onCancel();
      }}
    >
      {choices.length > 0 ? (
        <select data-cell-ref className="lh-inspector-input" aria-label={t("tokens.modes.ref")} value={alias} onChange={(event) => setAlias(event.currentTarget.value)}>
          <option value="">{t("tokens.modes.own")}</option>
          {choices.map((choice) => (
            <option key={choice.id.value} value={choice.id.value}>
              {choice.name}
            </option>
          ))}
        </select>
      ) : null}
      {!alias && typed ? field() : null}
      <div className="lh-inspector-actions">
        <button type="submit" className="lh-inspector-button">{t("tokens.modes.save")}</button>
        {inherit ? (
          <button type="button" className="lh-inspector-button" onClick={() => onSave(null)}>{inherit}</button>
        ) : null}
        <button type="button" className="lh-inspector-button" onClick={onCancel}>{t("tokens.modes.cancel")}</button>
      </div>
    </form>
  );
}
