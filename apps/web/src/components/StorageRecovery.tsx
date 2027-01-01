import * as React from "react";
import { ChevronDown, CircleAlert, CircleCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import type { LocalProject } from "./LocalProjectContext";
import { downloadRecovery } from "../editor/recoveryDownload.ts";
import { useI18n } from "../i18n/index.ts";
import { layerWords } from "../i18n/shownName.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import type { ConflictNodeDifference, ProjectSessionState } from "../storage/index.ts";

/**
 * The real recovery actions for a failed save or a save conflict. One implementation, used by the
 * Design route and by the global status bar (every other project route): same session calls, same
 * texts, same confirmation. Nothing here changes the storage API.
 */
type Session = LocalProject["session"];

function nodeNames(nodes: readonly ConflictNodeDifference[]): string {
  return layerWords(nodes);
}

function problemText(state: ProjectSessionState): "projectDesign.problem.conflict" | "projectDesign.problem.behind" | "projectDesign.problem.quota" | "projectDesign.problem.failed" {
  if (state.status === "conflict") return state.dirty ? "projectDesign.problem.conflict" : "projectDesign.problem.behind";
  return state.lastError?.code === "QUOTA_EXCEEDED" ? "projectDesign.problem.quota" : "projectDesign.problem.failed";
}

const ConflictComparison: React.FC<{ comparison: ProjectSessionState["conflictComparison"] }> = ({ comparison }) => {
  const { t } = useI18n();
  const none = t("projectDesign.none");
  return (
    <section className="lh-conflict-compare" aria-label={t("projectDesign.conflictCompareAria")}>
      {comparison ? (
        <>
          {comparison.durableOnlyNodes.length > 0 && <p>{t("projectDesign.conflict.durableOnly", { nodes: nodeNames(comparison.durableOnlyNodes) })}</p>}
          {comparison.localOnlyNodes.length > 0 && <p>{t("projectDesign.conflict.localOnly", { nodes: nodeNames(comparison.localOnlyNodes) })}</p>}
          {comparison.changedNodes.length > 0 && <p>{t("projectDesign.conflict.changedBoth", { nodes: nodeNames(comparison.changedNodes) })}</p>}
          {comparison.titleChanged && (
            <p>
              {t("projectDesign.conflict.titleChanged", { durable: comparison.durable.title, local: comparison.local.title })}
            </p>
          )}
          <p className="lh-conflict-revisions">
            {t("projectDesign.conflict.activeVersion", {
              durableStorage: comparison.durable.storageRevision,
              durableDocument: comparison.durable.documentRevision,
              localBase: comparison.local.baseStorageRevision ?? none,
              localDocument: comparison.local.documentRevision,
            })}
          </p>
        </>
      ) : (
        <p role="status">{t("projectDesign.conflict.comparing")}</p>
      )}
    </section>
  );
};

/**
 * What happened to the save and what can be done, in one line: the reason, the actions, and the details behind a
 * button. A failed save offers a retry; a conflict offers a copy of the local changes or the latest version.
 */
export const SaveProblemBar: React.FC<{
  session: Session;
  projectId: string;
  state: ProjectSessionState | null;
  testId: string;
  /** Defaults to `session.save()`; the Design route passes its editor save (same session call, plus its notices). */
  onRetry?: () => void;
  /** Facts about the stored version, shown with the details. */
  facts?: React.ReactNode;
}> = ({ session, projectId, state, testId, onRetry, facts }) => {
  const { t } = useI18n();
  const navigate = useNavigate();
  const detailsId = React.useId();
  const [details, setDetails] = React.useState(false);
  const [recoveryError, setRecoveryError] = React.useState(false);
  const [conflictAction, setConflictAction] = React.useState<
    | { kind: "idle" }
    | { kind: "confirmLoad" }
    | { kind: "copied"; projectId: string; pageId: string; title: string; revision: number; droppedSiteUrl: boolean }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const conflict = state?.status === "conflict";
  // This tab has no change of its own: there is nothing to keep, only a newer version to load.
  const behind = conflict && !state.dirty;
  if (!state || (!conflict && state.status !== "error")) return null;

  const revision = state.documentRevision;
  const saveCopy = async () => {
    const result = await session.saveLocalAsCopy(t("projectDesign.conflict.copyLabel"));
    const pageId = result.ok ? result.value.project.document.manifest.pages[0]?.id.value : undefined;
    setConflictAction(
      result.ok && pageId
        ? { kind: "copied", projectId: result.value.project.projectId, pageId, title: result.value.project.title, revision, droppedSiteUrl: result.value.droppedSiteUrl }
        : {
            kind: "error",
            message: t("projectDesign.conflict.saveCopyFailed", { message: result.ok ? "" : storageErrorMessage(result.error) }),
          },
    );
  };
  // The copy holds everything until the next edit here; from then on there is again something to lose.
  const copied = conflict && conflictAction.kind === "copied" && conflictAction.revision === revision ? conflictAction : null;
  const loadLatest = async () => {
    const result = await session.reopen({ discardUnsaved: true });
    // The command store is built once per page load; a reload re-opens the newest durable revision.
    if (result.ok) window.location.reload();
    else setConflictAction({ kind: "error", message: t("projectDesign.conflict.loadLatestFailed") });
  };

  return (
    <div className={copied ? "lh-save-problem lh-save-problem--done" : "lh-save-problem"} data-testid={testId}>
      <div className="lh-save-problem-row">
        {copied ? (
          <CircleCheck className="lh-save-problem-icon lh-save-problem-icon--done" size={16} aria-hidden="true" />
        ) : (
          <CircleAlert className="lh-save-problem-icon" size={16} aria-hidden="true" />
        )}
        <p className="lh-save-problem-text" role={copied ? "status" : undefined}>
          {copied ? t(copied.droppedSiteUrl ? "projectDesign.conflict.saveCopyDoneNoSiteUrl" : "projectDesign.conflict.saveCopyDone", { title: copied.title }) : t(problemText(state))}
        </p>
        <div className="lh-save-problem-actions">
          {state.status === "error" && state.dirty && (
            <Button
              size="compact"
              variant="primary"
              data-testid="storage-retry-save"
              onClick={() => (onRetry ? onRetry() : void session.save())}
            >
              {t("projectDesign.retrySave")}
            </Button>
          )}
          {copied && (
            <Button size="compact" variant="primary" onClick={() => navigate(`/p/${copied.projectId}/design/${copied.pageId}`)}>
              {t("projectDesign.conflict.openCopy")}
            </Button>
          )}
          {conflict && (
            <>
              {copied || behind ? null : (
                <Button size="compact" variant="primary" data-testid="conflict-save-copy" onClick={saveCopy}>
                  {t("projectDesign.conflict.saveCopy")}
                </Button>
              )}
              <Button
                size="compact"
                variant={behind && !copied ? "primary" : "ghost"}
                data-testid="conflict-load-latest"
                onClick={() => (copied || behind ? void loadLatest() : setConflictAction({ kind: "confirmLoad" }))}
              >
                {t("projectDesign.conflict.loadLatest")}
              </Button>
            </>
          )}
          {state.dirty && !copied && (
            <Button
              size="compact"
              variant="ghost"
              data-testid="storage-download-recovery"
              onClick={async () => {
                setRecoveryError(!(await downloadRecovery(session, projectId)));
              }}
            >
              {t("projectDesign.downloadRecovery")}
            </Button>
          )}
          {conflict || facts ? (
            <Button
              size="compact"
              variant="ghost"
              className="lh-save-problem-more"
              data-testid="save-problem-details"
              aria-expanded={details}
              aria-controls={detailsId}
              onClick={() => setDetails((value) => !value)}
            >
              {t("projectDesign.problem.details")}
              <ChevronDown size={13} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>
      {recoveryError && <p role="alert">{t("projectDesign.recoveryError")}</p>}
      {conflictAction.kind === "error" && <p role="alert">{conflictAction.message}</p>}
      {conflict || facts ? (
        <div id={detailsId} className="lh-save-problem-details" hidden={!details}>
          {conflict ? <ConflictComparison comparison={state.conflictComparison} /> : null}
          {facts}
        </div>
      ) : null}
      <ConfirmDialog
        open={conflict && conflictAction.kind === "confirmLoad"}
        onClose={() => setConflictAction({ kind: "idle" })}
        title={t("projectDesign.conflict.loadLatest")}
        tone="danger"
        actions={
          <>
            <Button size="compact" variant="ghost" data-autofocus onClick={() => setConflictAction({ kind: "idle" })}>
              {t("projectDesign.conflict.loadLatestCancel")}
            </Button>
            <Button
              size="compact"
              variant="primary"
              onClick={() => void loadLatest()}
            >
              {t("projectDesign.conflict.loadLatestConfirm")}
            </Button>
          </>
        }
      >
        <p>{t("projectDesign.conflict.loadLatestWarn")}</p>
      </ConfirmDialog>
    </div>
  );
};
