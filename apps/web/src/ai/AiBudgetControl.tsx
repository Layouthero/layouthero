import * as React from "react";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { resetAiTokenCount, setAiTokenLimit, useAiBudget } from "./aiBudget.ts";

/**
 * M3-04.02: the token limit, what has been counted against it, and an honest cost line. With `needed` it stands under
 * the message of a refused command: only what lets that command through, and the way to repeat it once it would pass.
 */
export function AiBudgetControl({ testId = "ai-budget", needed, repeat }: { testId?: string; needed?: number; repeat?: React.ReactNode } = {}): React.ReactElement {
  const { t, locale } = useI18n();
  const { limit, reported, estimated } = useAiBudget();
  const inputId = React.useId();
  const [draft, setDraft] = React.useState(() => (limit === null ? "" : String(limit)));
  const used = reported + estimated;
  const refused = needed !== undefined;
  // Counting from zero helps only a command that fits the whole limit.
  const resetHelps = used > 0 && (!refused || limit === null || needed <= limit);
  const passes = !refused || limit === null || used + needed <= limit;
  return (
    <div className="lh-inspector-field" data-testid={testId}>
      <label htmlFor={inputId}>{t("ai.budget.limit")}</label>
      <LocaleNumberInput
        id={inputId}
        inputMode="numeric"
        value={draft}
        onChange={(raw) => {
          setDraft(raw);
          const next = numberDraft(raw, locale);
          // An unreadable number keeps the previous limit.
          if (raw.trim() === "") setAiTokenLimit(null);
          else if (next >= 1) setAiTokenLimit(Math.floor(next));
        }}
      />
      {refused ? null : (
        <>
          <p className="lh-inspector-hint" data-testid={`${testId}-used`}>
            {t("ai.budget.used", { used, reported, estimated, limit: limit ?? t("ai.budget.noLimit") })}
          </p>
          <p className="lh-inspector-hint">{t("ai.budget.cost")}</p>
        </>
      )}
      {resetHelps && !(refused && passes) ? (
        <Button
          variant="ghost"
          size="compact"
          onClick={() => {
            resetAiTokenCount();
            // The button goes with the count, so the keyboard stays at the limit.
            document.getElementById(inputId)?.focus();
          }}
        >
          {t("ai.budget.reset")}
        </Button>
      ) : null}
      {passes ? repeat : null}
    </div>
  );
}
