import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useI18n } from "../i18n/index.ts";
import { useProjects } from "../hooks/useProjects.ts";
import { StatePanel } from "./StatePanel.tsx";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { createCheckpointRepository, type IndexedDbCheckpointRepository, type StorageError } from "../storage/index.ts";
import { downloadRecoveryJson } from "../editor/recoveryDownload.ts";

/**
 * `/p/:id/...` with an id the local repository does not know: the project is gone from this
 * browser profile (deleted, saved in another browser, or a wrong link). Recovery is real: back to
 * the project list, or load a recovery copy (.json) / project archive (.lhproj) right here. An
 * imported archive opens straight away; a restored copy lands in the gallery with its notice.
 */
export function ProjectNotFound({ projectId, repository }: { projectId: string; repository?: IndexedDbCheckpointRepository }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const projects = useProjects({ repository });
  const recoveryInput = React.useRef<HTMLInputElement>(null);
  const archiveInput = React.useRef<HTMLInputElement>(null);
  const [restored, setRestored] = React.useState(false);
  const busy = projects.status === "saving";

  React.useEffect(() => {
    if (restored && projects.status === "idle" && !projects.error) {
      navigate("/projects", { state: { notice: t("app.notFound.restored") } });
    }
  }, [restored, projects.status, projects.error, navigate, t]);

  return (
    <div className="lh-route">
      <StatePanel
        kind="error"
        role="alert"
        title={t("app.notFound.title")}
        testId="project-not-found"
        actions={
          <>
            <Link to="/projects" className="lh-button lh-button--primary lh-button--comfortable">
              {t("app.backToProjects")}
            </Link>
            <button
              type="button"
              className="lh-button lh-button--ghost lh-button--comfortable"
              disabled={busy}
              data-testid="not-found-restore-copy"
              onClick={() => recoveryInput.current?.click()}
            >
              {t("app.notFound.restoreCopy")}
            </button>
            <button
              type="button"
              className="lh-button lh-button--ghost lh-button--comfortable"
              disabled={busy}
              data-testid="not-found-import-archive"
              onClick={() => archiveInput.current?.click()}
            >
              {t("app.notFound.importArchive")}
            </button>
          </>
        }
      >
        <p>{t("app.notFound.body")}</p>
        <p className="lh-state__hint">{t("app.notFound.recoverHint")}</p>
        <p className="lh-state__meta">
          {t("app.notFound.id")} <code>{projectId}</code>
        </p>
        {busy ? (
          <p role="status" className="lh-state__hint">
            {t("app.notFound.working")}
          </p>
        ) : null}
        {projects.error ? (
          <p className="lh-alert lh-alert--error lh-state__error" role="alert" data-testid="not-found-error">
            {projects.error}
          </p>
        ) : null}
      </StatePanel>
      <input
        ref={recoveryInput}
        hidden
        type="file"
        accept=".json,application/json"
        aria-label={t("projects.recoveryFileAria")}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          void projects.restoreCopy(file).then(() => setRestored(true));
        }}
      />
      <input
        ref={archiveInput}
        hidden
        type="file"
        accept=".lhproj"
        aria-label={t("projects.archiveFileAria")}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          void projects.importArchive(file).then((imported) => {
            if (imported) navigate(`/p/${imported.projectId}`);
          });
        }}
      />
    </div>
  );
}

/** The stored project needs a newer build; nothing was read into the editor or written. */
export function ProjectNewerFormat({ features = [] }: { features?: readonly string[] }) {
  const { t } = useI18n();
  return (
    <div className="lh-route">
      <StatePanel
        kind="error"
        role="alert"
        title={t("app.openFailed.title")}
        testId="project-newer-format"
        actions={
          <Link to="/projects" className="lh-button lh-button--primary lh-button--comfortable">
            {t("app.backToProjects")}
          </Link>
        }
      >
        <p>{t("projects.err.plikUtworzonyWNowszejWersji")}</p>
        {features.length > 0 ? <p>{t("projects.err.missingFeatures", { features: features.join(", ") })}</p> : null}
      </StatePanel>
    </div>
  );
}

/** The project exists but the local store refused to read it: retry, or leave. */
export function ProjectOpenFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="lh-route">
      <StatePanel
        kind="error"
        role="alert"
        title={t("app.openFailed.title")}
        testId="project-open-failed"
        actions={
          <>
            <button type="button" className="lh-button lh-button--primary lh-button--comfortable" onClick={onRetry}>
              {t("app.openFailed.retry")}
            </button>
            <Link to="/projects" className="lh-button lh-button--ghost lh-button--comfortable">
              {t("app.backToProjects")}
            </Link>
          </>
        }
      >
        <p>{t("app.openFailed.body")}</p>
      </StatePanel>
    </div>
  );
}

/**
 * RS02: the stored record of this project is damaged. The journal and the checkpoints still hold its last
 * good state: open that as a new project, or download it. Nothing here writes to the damaged project.
 */
export function ProjectDamaged({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const repository = React.useMemo(() => createCheckpointRepository(), []);
  React.useEffect(() => () => void repository.close(), [repository]);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const run = async (work: () => Promise<StorageError | null>) => {
    setBusy(true);
    setError(null);
    const failure = await work();
    setBusy(false);
    if (failure) setError(storageErrorMessage(failure));
  };
  const openCopy = () =>
    run(async () => {
      const copied = await repository.copyLastGoodVersion(projectId, t("app.damaged.copyLabel"));
      if (!copied.ok) return copied.error;
      navigate(`/p/${copied.value.project.projectId}`);
      return null;
    });
  const download = () =>
    run(async () => {
      const exported = await repository.exportBackup({ projectId });
      if (!exported.ok) return exported.error;
      downloadRecoveryJson(exported.value.json, projectId);
      return null;
    });

  return (
    <div className="lh-route">
      <StatePanel
        kind="error"
        role="alert"
        title={t("app.openFailed.title")}
        testId="project-damaged"
        actions={
          <>
            <button type="button" className="lh-button lh-button--primary lh-button--comfortable" disabled={busy} onClick={() => void openCopy()}>
              {t("app.damaged.openCopy")}
            </button>
            <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" disabled={busy} onClick={() => void download()}>
              {t("storage.notice.downloadRecovery")}
            </button>
            <Link to="/projects" className="lh-button lh-button--ghost lh-button--comfortable">
              {t("app.backToProjects")}
            </Link>
          </>
        }
      >
        <p>{t("app.damaged.body")}</p>
        {error ? (
          <p className="lh-alert lh-alert--error lh-state__error" role="alert" data-testid="damaged-error">
            {error}
          </p>
        ) : null}
      </StatePanel>
    </div>
  );
}

export function ProjectOpening() {
  const { t } = useI18n();
  return (
    <div className="lh-route">
      <StatePanel
        kind="loading"
        role="status"
        title={t("app.opening.title")}
        testId="project-opening"
      >
        <p>{t("app.opening.body")}</p>
      </StatePanel>
    </div>
  );
}
