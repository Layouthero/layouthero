// V5-F08, 0.4.7: "make a grid" without a drag: columns, rows and the gap, then a button.
import * as React from "react";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";

export function RepeatFields({ onRepeat, disabled }: { onRepeat: (columns: number, rows: number, gap: number) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const id = React.useId();
  const [values, setValues] = React.useState({ columns: "3", rows: "1", gap: "16" });
  const field = (name: keyof typeof values, label: string, min: number) => (
    <div className="lh-repeat-field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <input
        id={`${id}-${name}`}
        className="lh-inspector-input"
        type="number"
        inputMode="numeric"
        min={min}
        value={values[name]}
        disabled={disabled}
        onChange={(event) => setValues({ ...values, [name]: event.currentTarget.value })}
      />
    </div>
  );
  const number = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));
  return (
    <form
      className="lh-repeat"
      onSubmit={(event) => {
        event.preventDefault();
        onRepeat(number(values.columns), number(values.rows), number(values.gap));
      }}
    >
      {field("columns", t("repeat.columns"), 1)}
      {field("rows", t("repeat.rows"), 1)}
      {field("gap", t("repeat.gap"), 0)}
      <Button variant="ghost" size="compact" type="submit" disabled={disabled}>{t("repeat.make")}</Button>
    </form>
  );
}
