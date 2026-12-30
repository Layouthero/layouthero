// AI08: where each part of the request comes from.
import * as React from "react";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import type { AiContextSummary } from "./aiContext.ts";
import { names } from "./AiRequestContext.tsx";

/** AI08: every origin of the request, whether it may instruct the model, and entries that read like commands. */
export function AiContextSources({ summary }: { summary: AiContextSummary }): React.ReactElement {
  const { t } = useI18n();
  return (
    <>
      <h4>{t("ai.sources.heading")}</h4>
      <ul className="lh-ai-sources" data-testid="ai-context-sources">
        {summary.sources.map((source) => (
          <li key={source.id} data-source={source.id} data-role={source.role}>
            {t(`ai.sources.${source.id}` as MessageKey, { count: source.count })}
            {" · "}
            {t(source.role === "instruction" ? "ai.sources.instruction" : "ai.sources.data")}
            {" · "}
            {t("ai.tokens.estimated", { n: source.tokens })}
            {source.commandLike.length > 0 ? <strong> {t("ai.sources.commandLike", { names: names(source.commandLike) })}</strong> : null}
          </li>
        ))}
      </ul>
      <p className="lh-hint">{t("ai.sources.never")}</p>
    </>
  );
}
