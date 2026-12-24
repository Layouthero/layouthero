import * as React from "react";
import { TriangleAlert } from "lucide-react";
import { createPortal } from "react-dom";
import { matchPath, useLocation } from "react-router-dom";
import { StorageStatusLine } from "../editor/StorageStatusLine.tsx";
import { addOn } from "../extension/addOn.ts";
import { useI18n } from "../i18n/index.ts";
import type { ProjectSessionState } from "../storage/index.ts";
import { LocalProjectContext } from "./LocalProjectContext.ts";
import { NoticeDockContext, StatusBarSlotContext } from "./shellSlots.ts";
import { SaveProblemBar } from "./StorageRecovery.tsx";
import {
  showStorageNotice,
  useStorageCapabilityState,
  useStorageNoticeDismissed,
} from "./StorageCompatibilityBanner.tsx";
import { storageCapabilityStore } from "../storage/storageCapabilityStore.ts";

/**
 * Renders `children` in the shell status bar when one is mounted, otherwise in place.
 * The Design route uses it so the real StorageStatusLine lives in the bar, not in the page body.
 */
export const StatusBarPortal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const slot = React.useContext(StatusBarSlotContext);
  return slot ? createPortal(children, slot) : <>{children}</>;
};

function useSessionState(session: { getState(): ProjectSessionState | null; subscribe(l: (s: ProjectSessionState) => void): () => void }) {
  const [state, setState] = React.useState<ProjectSessionState | null>(() => session.getState());
  React.useEffect(() => {
    setState(session.getState());
    return session.subscribe(setState);
  }, [session]);
  return state;
}

/** Save status for project routes other than Design (Design portals its own line into the slot). */
const ProjectSaveStatus: React.FC = () => {
  const project = React.useContext(LocalProjectContext);
  if (!project) return null;
  return <SessionStatus session={project.session} projectId={project.opened.projectId} />;
};

const SessionStatus: React.FC<{ session: NonNullable<React.ContextType<typeof LocalProjectContext>>["session"]; projectId: string }> = ({ session, projectId }) => {
  const state = useSessionState(session);
  const dock = React.useContext(NoticeDockContext);
  const failed = state?.status === "error" || state?.status === "conflict";
  // The status line stays one line high; the actions (the same bar as on the Design route) sit in the notice strip above the bar.
  const actions = failed ? <SaveProblemBar session={session} projectId={projectId} state={state} testId="storage-recovery" /> : null;
  return (
    <>
      <StorageStatusLine state={state} />
      {actions && (dock ? createPortal(actions, dock) : actions)}
    </>
  );
};

function StorageIndicator() {
  const { t } = useI18n();
  const capability = useStorageCapabilityState();
  const warning = capability.report?.warning ?? null;
  const dismissed = useStorageNoticeDismissed(storageCapabilityStore, warning);
  if (capability.temporaryMode || !capability.report || !warning) return null;
  const label = t(
    capability.report.indexedDb === "restricted"
      ? "storage.indicator.restricted"
      : "storage.indicator.nonPersistent",
  );
  return (
    <button
      type="button"
      className="lh-statusbar-storage"
      data-testid="storage-indicator"
      aria-label={t("storage.indicator.aria", { label })}
      aria-pressed={!dismissed}
      onClick={() => showStorageNotice(storageCapabilityStore)}
    >
      <span className="lh-statusbar-dot" aria-hidden="true" />
      <TriangleAlert className="lh-statusbar-icon" size={16} aria-hidden="true" />
      <span className="lh-statusbar-word">{label}</span>
    </button>
  );
}

function subscribeOnline(listener: () => void): () => void {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

/** Connectivity as the browser reports it. Only shown when offline: working locally is the normal case. */
export function useOnline(): boolean {
  return React.useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

function OfflineIndicator() {
  const { t } = useI18n();
  const online = useOnline();
  if (online) return null;
  return (
    <span className="lh-statusbar-offline" role="status" data-testid="offline-indicator">
      <span className="lh-statusbar-dot" aria-hidden="true" />
      {t("statusbar.offline")}
    </span>
  );
}

export const StatusBar: React.FC<{ slotRef: (node: HTMLElement | null) => void }> = ({ slotRef }) => {
  const { t } = useI18n();
  const location = useLocation();
  const onDesign = matchPath("/p/:projectId/design/*", location.pathname) !== null;
  return (
    <footer className="lh-statusbar" aria-label={t("statusbar.aria")} data-testid="status-bar">
      <div className="lh-statusbar-save" ref={slotRef}>
        {onDesign ? null : <ProjectSaveStatus />}
      </div>
      {addOn.StatusSigns ? <addOn.StatusSigns /> : null}
      <OfflineIndicator />
      <StorageIndicator />
    </footer>
  );
};
