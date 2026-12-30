// AI20: what is remembered about AI work in a project, and its deletion, in the assistant and in Settings.
import * as React from "react";
import type { ProjectMemoryClearReport } from "@layouthero/task-composer";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useProjects } from "../hooks/useProjects.ts";
import { formatMoment } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { useComparisonProjects } from "./aiComparisonRecords.ts";
import { deleteAiRun, useAiMemory } from "./aiMemory.ts";
import { clearAiProjectMemory } from "./aiProjectMemory.ts";

function ClearReport({ report }: { report: ProjectMemoryClearReport }): React.ReactElement {
  const { t } = useI18n();
  const removed = (name: string) => report.categories.find((entry) => entry.category === name)!.removed_count;
  const { exposures_before_clear: sent } = report.remote_deletion;
  const hosts = [...new Set(sent.map((entry) => entry.destination))].join(", ");
  return (
    <div role="status" className="lh-inspector-status" data-testid="ai-memory-report">
      <p>{t("ai.memory.cleared", { decisions: removed("decision_memory") })}</p>
      {sent.length > 0 ? (
        <>
          <p>{t("ai.memory.remote", { count: sent.length, hosts })}</p>
          <ul>
            <li>{t("ai.memory.limit.copies")}</li>
            <li>{t("ai.memory.limit.noRequest")}</li>
            <li>{t("ai.memory.limit.unverified")}</li>
          </ul>
        </>
      ) : (
        <p>{t("ai.memory.noRemote")}</p>
      )}
    </div>
  );
}

export function AiProjectMemory({ projectId, name }: { projectId: string; name: string }): React.ReactElement {
  const { t, locale } = useI18n();
  const memory = useAiMemory();
  const runs = memory.runs.filter((run) => run.projectId === projectId).reverse();
  const decisions = memory.decisions.filter((decision) => decision.scope.project_id === projectId).length;
  const compared = useComparisonProjects().includes(projectId);
  const [asking, setAsking] = React.useState(false);
  const [result, setResult] = React.useState<ReturnType<typeof clearAiProjectMemory> | null>(null);
  const clear = () => {
    setResult(clearAiProjectMemory(projectId));
    setAsking(false);
  };
  return (
    <div data-testid="ai-project-memory" data-project={projectId}>
      <p>{t("ai.memory.count", { name, runs: runs.length, decisions })}</p>
      {compared ? <p>{t("ai.memory.comparison")}</p> : null}
      {runs.length > 0 ? (
        <details className="lh-technical-details">
          <summary>{t("ai.memory.runs", { count: runs.length })}</summary>
          <p className="lh-hint">{t("ai.memory.kept")}</p>
          <ul>
            {runs.map(({ journal, command, destination }) => (
              <li key={journal.run_id}>
                {command} · {journal.model} · {destination} · {formatMoment(journal.updated_at, locale)}{" "}
                <Button variant="ghost" size="compact" aria-label={t("ai.memory.deleteRun", { command })} onClick={() => deleteAiRun(journal.run_id)}>
                  {t("ai.decisions.delete")}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <Button variant="ghost" size="compact" disabled={runs.length + decisions === 0 && !compared} onClick={() => setAsking(true)}>
        {t("ai.memory.clear")}
      </Button>
      {result?.ok ? <ClearReport report={result.report} /> : null}
      {result && !result.ok ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error">
          {t("ai.memory.failed")}
        </p>
      ) : null}
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={t("ai.memory.confirmTitle", { name })}
        tone="danger"
        actions={
          <>
            <Button variant="ghost" data-autofocus="" onClick={() => setAsking(false)}>
              {t("ai.cancel")}
            </Button>
            <Button variant="danger" onClick={clear}>
              {t("ai.memory.confirm")}
            </Button>
          </>
        }
      >
        <p>{t("ai.memory.confirmBody", { runs: runs.length, decisions })}</p>
        {compared ? <p>{t("ai.memory.comparison")}</p> : null}
        <p>{t("ai.memory.limit.copies")}</p>
      </ConfirmDialog>
    </div>
  );
}

function MemoryList({ ids }: { ids: string[] }): React.ReactElement {
  const { t } = useI18n();
  const { summaries, trash, listRead, loading } = useProjects();
  const titles = new Map([...summaries, ...trash].map((project) => [project.projectId, project.title]));
  const fallback = listRead ? "ai.memory.projectDeleted" : loading ? "ai.memory.projectLoading" : "ai.memory.projectUnknown";
  return (
    <>
      {ids.map((id, index) => (
        <AiProjectMemory key={id} projectId={id} name={titles.get(id)?.trim() || t(fallback, { n: index + 1 })} />
      ))}
    </>
  );
}

/** The projects this device remembers AI work of. */
export function useAiMemoryProjects(): string[] {
  const { runs, decisions } = useAiMemory();
  return [...new Set([...runs.map((run) => run.projectId), ...decisions.map((decision) => decision.scope.project_id!), ...useComparisonProjects()])];
}

/** Settings: every project with AI memory on this device, each cleared on its own. */
export function AiMemoryCard(): React.ReactElement {
  const { t } = useI18n();
  const ids = useAiMemoryProjects();
  // A project stays on screen after it was cleared, so its report can be read.
  const [seen, setSeen] = React.useState<string[]>([]);
  const all = [...new Set([...seen, ...ids])];
  React.useEffect(() => {
    if (all.length > seen.length) setSeen(all);
  });
  const headingId = React.useId();
  return (
    <section className="lh-review-card" aria-labelledby={headingId} data-testid="ai-memory-card">
      <h2 id={headingId}>{t("ai.memory.title")}</h2>
      <p>{t("ai.memory.intro")}</p>
      {all.length === 0 ? <p className="lh-hint">{t("ai.memory.empty")}</p> : <MemoryList ids={all} />}
    </section>
  );
}
