/** F232: the two steps of the arrow keys, set where the arrow keys are listed. */
import * as React from "react";
import { LocaleNumberInput } from "../components/LocaleNumberInput.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { formatLocaleNumber, parseLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { setNudge, useNudge } from "../preferences.ts";
import { MAX_NUDGE, MIN_NUDGE, type NudgeSteps } from "./nudgeSteps.ts";

/**
 * A step is stored when the field is left, or on Enter. A number is put into the range; what cannot be read leaves the
 * step as it was and says why, also a comma or a point that the language does not use.
 */
const StepField: React.FC<{ size: keyof NudgeSteps; label: string }> = ({ size, label }) => {
  const { locale, t } = useI18n();
  const steps = useNudge();
  const stored = formatLocaleNumber(steps[size], locale);
  const [draft, setDraft] = useStateOf<string | null>(stored, null);
  const [problem, setProblem] = React.useState<"invalid" | "ambiguous" | null>(null);
  const problemId = React.useId();
  const type = (next: string | null) => {
    setDraft(next);
    setProblem(null);
  };
  const commit = () => {
    if (draft === null) return;
    const parsed = draft.trim() === "" ? null : parseLocaleNumber(draft, locale);
    if (parsed?.ok) setNudge({ ...steps, [size]: Math.min(MAX_NUDGE, Math.max(MIN_NUDGE, parsed.value)) });
    setProblem(parsed && !parsed.ok ? parsed.reason : null);
    setDraft(null);
  };
  return (
    <>
      <label className="lh-nudge-step">
        <span>{label}</span>
        <LocaleNumberInput
          value={draft ?? stored}
          onChange={type}
          inlineError={false}
          aria-describedby={problem ? problemId : undefined}
          data-testid={`nudge-${size}-step`}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            else if (event.key === "Escape") type(null);
          }}
        />
      </label>
      {problem ? (
        <p id={problemId} role="alert" className="lh-nudge-problem lh-inspector-status lh-inspector-status--error">
          {t(problem === "ambiguous" ? "number.ambiguous" : "number.invalid")}
        </p>
      ) : null}
    </>
  );
};

export const NudgeSettings: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="lh-nudge-steps" role="group" aria-label={t("prefs.nudge.title")}>
      <StepField size="small" label={t("prefs.nudge.small")} />
      <StepField size="big" label={t("prefs.nudge.big")} />
      <p>{t("prefs.nudge.body")}</p>
    </div>
  );
};
