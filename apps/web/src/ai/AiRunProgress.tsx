import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { AI_REQUEST_TIMEOUT_MS, type AiRunStage } from "./aiPipeline.ts";

/** Seconds of waiting before the limit is worth a word. */
const LIMIT_MATTERS_AFTER = 15;

/** M3-04.03: the real stage of a run and the seconds waited. No percentage: the model reports none. */
export function AiRunProgress({ stage }: { stage: AiRunStage }): React.ReactElement {
  const { t } = useI18n();
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span data-testid="ai-progress" data-stage={stage}>
      {t(`ai.stage.${stage}`)}{" "}
      {/* The clock is not announced every second; the stage change is. */}
      <span aria-hidden="true">{seconds === 0 ? null : t(seconds < LIMIT_MATTERS_AFTER ? "ai.stage.elapsed" : "ai.stage.elapsedLimit", { seconds, limit: AI_REQUEST_TIMEOUT_MS / 1000 })}</span>
    </span>
  );
}
