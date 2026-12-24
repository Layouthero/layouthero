import * as React from "react";
import { formatLocaleNumber, parseLocaleNumber, type LocaleId } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";

/** A draft as a number in the chosen language, or NaN when it is empty, invalid or ambiguous. */
export function numberDraft(raw: string, locale: LocaleId): number {
  const parsed = parseLocaleNumber(raw, locale);
  return parsed.ok ? parsed.value : Number.NaN;
}

type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onChange: (raw: string) => void;
  /** False when the form already reports unreadable text in its own alert. */
  inlineError?: boolean;
};

/**
 * Text draft of a number for forms that save on a button (GO03). The text is kept as typed; what
 * cannot be read in the chosen language is explained next to the field, and the form reads it with
 * `numberDraft`, so nothing is saved from it. Switching language rewrites a readable draft.
 */
export const LocaleNumberInput: React.FC<Props> = ({ value, onChange, inlineError = true, className = "lh-inspector-input", ...rest }) => {
  const { locale, t } = useI18n();
  const errorId = React.useId();
  const previous = React.useRef(locale);
  React.useEffect(() => {
    const before = previous.current;
    previous.current = locale;
    if (before === locale) return;
    const parsed = parseLocaleNumber(value, before);
    if (parsed.ok) onChange(formatLocaleNumber(parsed.value, locale));
  }, [locale, value, onChange]);
  const parsed = value.trim() === "" ? null : parseLocaleNumber(value, locale);
  const error = inlineError && parsed && !parsed.ok ? t(parsed.reason === "ambiguous" ? "number.ambiguous" : "number.invalid") : null;
  return (
    <>
      <input
        {...rest}
        className={className}
        type="text"
        inputMode={rest.inputMode ?? "decimal"}
        value={value}
        aria-invalid={error ? true : rest["aria-invalid"]}
        aria-describedby={[rest["aria-describedby"], error ? errorId : null].filter(Boolean).join(" ") || undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {error ? (
        <span id={errorId} role="alert" className="lh-inspector-status lh-inspector-status--error">
          {error}
        </span>
      ) : null}
    </>
  );
};
