// What a pending 429/503 wait looks like. Put it inside an existing polite live region: the hidden
// sentence is read once per wait, the visible countdown is not re-read every second.
import * as React from "react";
import type { BackoffWait } from "@layouthero/provider";
import { useI18n } from "../i18n/index.ts";

export function AiBackoffText({ wait }: { wait: BackoffWait }) {
  const { t } = useI18n();
  const total = Math.ceil(wait.delayMs / 1000);
  const [left, setLeft] = React.useState(total);
  React.useEffect(() => {
    const until = Date.now() + wait.delayMs;
    const tick = () => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [wait]);
  const text = (seconds: number) => t("ai.backoff.wait", { attempt: wait.attempt, max: wait.maxRetries, seconds });
  return (
    <>
      <span className="lh-sr-only">{text(total)}</span>
      <span aria-hidden="true" data-testid="ai-backoff">{text(left)}</span>
    </>
  );
}
