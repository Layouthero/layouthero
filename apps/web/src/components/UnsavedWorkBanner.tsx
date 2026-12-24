import * as React from "react";
import type { ProjectSessionState, ProjectStorageSession } from "../storage/index";
import { useI18n } from "../i18n/index.ts";

/** A project that was left while its last save failed. Its session stays alive until the write lands. */
export interface AbandonedProject {
  id: string;
  title: string;
  session: ProjectStorageSession;
  close: () => Promise<unknown>;
}

function useSessionState(session: ProjectStorageSession | null): ProjectSessionState | null {
  const [state, setState] = React.useState<ProjectSessionState | null>(() => session?.getState() ?? null);
  React.useEffect(() => {
    setState(session?.getState() ?? null);
    return session ? session.subscribe(setState) : undefined;
  }, [session]);
  return state;
}

/**
 * Save failure outside the editor. Design shows the failure in its status line and Plan in its brief
 * card; on Review, Explore and Deliver (and after leaving a project) nothing else would tell the user
 * that the last change is not stored.
 */
export function UnsavedWorkBanner({
  current,
  showCurrent,
  abandoned,
  onResolved,
}: {
  current: ProjectStorageSession | null;
  showCurrent: boolean;
  abandoned: AbandonedProject[];
  onResolved: (entry: AbandonedProject) => void;
}) {
  const { t } = useI18n();
  const state = useSessionState(current);
  const currentFailed = showCurrent && state?.status === "error";
  if (!currentFailed && abandoned.length === 0) return null;
  const retryAbandoned = async (entry: AbandonedProject) => {
    const result = await entry.session.save();
    if (!result.ok) return;
    await entry.close();
    onResolved(entry);
  };
  return (
    <div className="lh-notice-dock">
      {currentFailed && current ? (
        <div className="lh-projects-banner lh-banner--error lh-storage-banner" role="alert" data-testid="save-error-banner">
          <span>{t("app.saveFailed")}</span>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--compact"
            onClick={() => void current.save()}
          >
            {t("app.saveRetry")}
          </button>
        </div>
      ) : null}
      {abandoned.map((entry) => (
        <div
          key={entry.id}
          className="lh-projects-banner lh-banner--error lh-storage-banner"
          role="alert"
          data-testid="unsaved-left-banner"
        >
          <span>{t("app.leftUnsaved", { title: entry.title })}</span>
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--compact"
            onClick={() => void retryAbandoned(entry)}
          >
            {t("app.saveRetry")}
          </button>
        </div>
      ))}
    </div>
  );
}
