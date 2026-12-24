// AI05: runs of this project that a reload or a closed tab interrupted: the last confirmed stage, what is
// known about the provider, and the one safe next step.
import * as React from "react";
import { Link, useInRouterContext } from "react-router-dom";
import type { Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { formatMoment } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { deleteAiRun, type StoredAiRun } from "./aiMemory.ts";
import { useAiProfiles } from "./aiProfiles.ts";
import { useUnfinishedAiRuns, type UnfinishedAiRun } from "./aiRuns.ts";

/** The newest ones; the others are one click away, so the list does not fill the window. */
const SHOWN = 2;

export interface AiUnfinishedRunsProps {
  projectId: string;
  disabled: boolean;
  /** Open the saved answer: nothing is sent. */
  onOpen: (run: StoredAiRun) => void;
  /** Send the request (again). The person has just agreed to that. */
  onSend: (run: StoredAiRun) => void;
}

export function AiUnfinishedRuns({ projectId, disabled, onOpen, onSend }: AiUnfinishedRunsProps): React.ReactElement | null {
  const { t, locale } = useI18n();
  const { profiles } = useAiProfiles();
  const headingId = React.useId();
  const runs = useUnfinishedAiRuns(projectId);
  if (runs.length === 0) return null;
  const row = ({ run, stage }: UnfinishedAiRun) => {
    const { journal } = run;
    const saved = stage === "waiting" || stage === "answered";
    const profile = profiles.find((entry) => entry.id === journal.provider_id && entry.model === journal.model);
    return (
      <li key={journal.run_id} data-testid="ai-unfinished-run" data-stage={stage}>
        <p className="lh-ai-unfinished-command" title={run.command}>
          {run.command}
        </p>
        <p className="lh-hint">
          {t("ai.unfinished.meta", { model: journal.model, date: formatMoment(journal.updated_at, locale) })}
        </p>
        <p>{t(`ai.unfinished.stage.${stage}`)}</p>
        {!saved && !profile ? <p className="lh-hint">{t("ai.unfinished.noProfile")}</p> : null}
        <div className="lh-editor-actions">
          <Button variant="ghost" size="compact" disabled={disabled || (!saved && !profile)} onClick={() => (saved ? onOpen(run) : onSend(run))}>
            {t(saved ? "ai.unfinished.open" : stage === "not_sent" ? "ai.unfinished.send" : "ai.unfinished.sendAgain")}
          </Button>
          <Button variant="ghost" size="compact" onClick={() => deleteAiRun(journal.run_id)}>
            {t("ai.unfinished.delete")}
          </Button>
        </div>
      </li>
    );
  };
  return (
    <section className="lh-ai-unfinished" aria-labelledby={headingId} data-testid="ai-unfinished">
      <h3 id={headingId}>{t("ai.unfinished.heading", { count: runs.length })}</h3>
      <ul>{runs.slice(0, SHOWN).map(row)}</ul>
      {runs.length > SHOWN ? (
        <details>
          <summary>{t("ai.unfinished.more", { count: runs.length - SHOWN })}</summary>
          <ul>{runs.slice(SHOWN).map(row)}</ul>
        </details>
      ) : null}
    </section>
  );
}

/** Explore and Review point to the one place that opens these runs. */
export function AiUnfinishedPointer({ document, hidden = [] }: { document: Document; hidden?: readonly string[] }): React.ReactElement | null {
  const { t } = useI18n();
  const inRouter = useInRouterContext();
  const projectId = document.manifest.project_id.value;
  const pageId = document.manifest.pages[0]?.id.value;
  const count = useUnfinishedAiRuns(projectId).filter(({ run }) => !hidden.includes(run.journal.run_id)).length;
  if (count === 0) return null;
  return (
    <p className="lh-hint" data-testid="ai-unfinished-pointer">
      {t("ai.unfinished.pointer", { count })} {inRouter && pageId ? <Link to={`/p/${projectId}/design/${pageId}`}>{t("ai.unfinished.pointerLink")}</Link> : null}
    </p>
  );
}
