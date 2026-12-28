import * as React from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { X } from "lucide-react";
import {
  editingGate,
  storageCapabilityStore,
  type StorageCapabilityState,
  type StorageCapabilityStore,
} from "../storage/storageCapabilityStore.ts";
import {
  describeStorageDetail,
  STORAGE_DENIED_MESSAGE,
  STORAGE_DURABILITY_WARNING,
  STORAGE_EDIT_BLOCKED,
  STORAGE_PROBE_PENDING,
  STORAGE_RESTRICTED_WARNING,
  STORAGE_TEMP_MODE_NOTICE,
} from "../storage/compatibility.ts";
import { useI18n } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/pl.ts";
import { downloadRecovery } from "../editor/recoveryDownload.ts";
import { downloadLhproj } from "../editor/lhprojDownload.ts";
import { createPortal } from "react-dom";
import { afterPointerRests } from "./pointerRest.ts";
import { NoticeDockContext } from "./shellSlots.ts";
import { LocalProjectContext } from "./LocalProjectContext.ts";
import { StatePanel } from "./StatePanel.tsx";
import { useMediaQuery } from "./useMediaQuery.ts";
import { Menu } from "./Menu.tsx";
import { useProjectCopies, type ProjectCopies } from "../projects/projectCopies.ts";
import { StorageUpgradeNotice, useStorageUpgradePending } from "./StorageUpgradeNotice.tsx";

/**
 * Dismissal of the non-blocking durability notice. Kept per capability store (the app has one)
 * and per warning, in memory only: a reload shows the notice again, the status bar indicator
 * stays visible either way and re-opens it.
 */
const dismissedWarnings = new WeakMap<StorageCapabilityStore, string>();
const dismissListeners = new Set<() => void>();

function emitDismissChange(): void {
  for (const listener of dismissListeners) listener();
}

export function dismissStorageNotice(store: StorageCapabilityStore, warning: string): void {
  dismissedWarnings.set(store, warning);
  emitDismissChange();
}

export function showStorageNotice(store: StorageCapabilityStore): void {
  dismissedWarnings.delete(store);
  emitDismissChange();
}

/** The same warnings in one line of a phone. */
const SHORT_WARNING: Partial<Record<MessageKey, MessageKey>> = {
  [STORAGE_DURABILITY_WARNING]: "storage.durabilityWarning.short",
  [STORAGE_RESTRICTED_WARNING]: "storage.restrictedWarning.short",
};

/** Time the notice stays expanded the first time a project is opened in a session. */
export const STORAGE_NOTICE_AUTO_COLLAPSE_MS = 8000;

/**
 * The notice goes away by itself and the page grows by its height. At the end of a scrolled page everything would
 * jump down by as much, under the pointer. The end gets that much room, until the page is scrolled back a little.
 */
function keepPlace(dock: HTMLElement | null): void {
  const main = document.getElementById("main");
  if (!dock || !main || main.scrollTop === 0) return;
  const below = () => main.scrollHeight - main.clientHeight - main.scrollTop;
  const room = Math.ceil(dock.getBoundingClientRect().height - below());
  if (room <= 0) return;
  main.style.paddingBottom = `${parseFloat(getComputedStyle(main).paddingBottom) + room}px`;
  const release = () => {
    if (main.scrollTop > 0 && below() < room) return;
    main.style.removeProperty("padding-bottom");
    main.removeEventListener("scroll", release);
  };
  main.addEventListener("scroll", release, { passive: true });
}

/** Project keys (per capability store) whose notice already auto-expanded once in this session. */
const autoExpanded = new WeakMap<StorageCapabilityStore, Set<string>>();

export function useStorageNoticeDismissed(
  store: StorageCapabilityStore,
  warning: string | null,
): boolean {
  const subscribe = React.useCallback((listener: () => void) => {
    dismissListeners.add(listener);
    return () => {
      dismissListeners.delete(listener);
    };
  }, []);
  const snapshot = React.useCallback(
    () => warning !== null && dismissedWarnings.get(store) === warning,
    [store, warning],
  );
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function useStorageCapabilityState(
  store: StorageCapabilityStore = storageCapabilityStore,
): StorageCapabilityState {
  const subscribe = React.useCallback((listener: () => void) => store.subscribe(listener), [store]);
  const snapshot = React.useCallback(() => store.getState(), [store]);
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** On the project list the warning hands out the copy itself: of the one project, or of the one picked by name. */
const CopyFromList: React.FC<{ copies: ProjectCopies }> = ({ copies }) => {
  const { t } = useI18n();
  const [only, ...others] = copies.projects;
  if (!only) return null;
  if (others.length === 0)
    return (
      <button type="button" className="lh-button lh-button--ghost lh-button--compact" data-testid="storage-copy" onClick={() => copies.download(only.id)}>
        {t("storage.notice.downloadRecovery")}
      </button>
    );
  const several = `${t("storage.notice.downloadRecovery")}…`;
  return (
    <Menu
      label={several}
      triggerTestId="storage-copy"
      triggerClassName="lh-button lh-button--ghost lh-button--compact"
      triggerContent={several}
      items={copies.projects.map((project) => ({ id: project.id, label: project.title, onSelect: () => copies.download(project.id) }))}
    />
  );
};

/** Non-blocking, dismissible notice for the durability / quota warning. Editing is never gated by it. */
const StorageWarningNotice: React.FC<{
  store: StorageCapabilityStore;
  warning: MessageKey;
  role: "alert" | "status";
  detail: string;
}> = ({ store, warning, role, detail }) => {
  const { t } = useI18n();
  const project = React.useContext(LocalProjectContext);
  // Offered by the project list while it is open.
  const copies = useProjectCopies();
  const inRouter = useInRouterContext();
  const dock = React.useContext(NoticeDockContext);
  const dismissed = useStorageNoticeDismissed(store, warning);
  const [recoveryFailed, setRecoveryFailed] = React.useState(false);
  const [exportFailed, setExportFailed] = React.useState(false);
  const projectKey = project?.opened.projectId ?? "";
  // Expanded once per project per session; then it collapses into the status bar indicator,
  // which re-opens it on demand (an explicit re-open stays until dismissed).
  const timer = React.useRef<(() => void) | null>(null);
  const autoActive = React.useRef(false);
  const disarm = React.useCallback(() => {
    timer.current?.();
    timer.current = null;
  }, []);
  const markSeen = React.useCallback(() => {
    let seen = autoExpanded.get(store);
    if (!seen) {
      seen = new Set();
      autoExpanded.set(store, seen);
    }
    seen.add(projectKey);
  }, [store, projectKey]);
  const collapse = React.useCallback(() => {
    autoActive.current = false;
    disarm();
    markSeen();
    dismissStorageNotice(store, warning);
  }, [disarm, markSeen, store, warning]);
  const arm = React.useCallback(() => {
    disarm();
    if (!autoActive.current) return;
    // The page grows by the strip, and in Design the tools move down by it: not under a press.
    timer.current = afterPointerRests(() => {
      keepPlace(dock);
      collapse();
    }, STORAGE_NOTICE_AUTO_COLLAPSE_MS);
  }, [disarm, collapse, dock]);
  React.useEffect(() => {
    // Marked as seen only when collapsed, so a StrictMode re-run of this effect still arms the timer.
    if (autoExpanded.get(store)?.has(projectKey)) return undefined;
    autoActive.current = true;
    showStorageNotice(store);
    arm();
    return disarm;
  }, [store, projectKey, arm, disarm]);
  // A phone shows one line first: the words and the copies would cover a fifth of the screen.
  const phone = useMediaQuery("(max-width: 600px)", false);
  const [asked, setAsked] = React.useState(false);
  if (dismissed) return null;
  const short = phone && !asked;
  const downloadAction = project ? (
    <button
      type="button"
      className="lh-button lh-button--ghost lh-button--compact"
      onClick={async () => {
        setRecoveryFailed(!(await downloadRecovery(project.session, project.opened.projectId)));
      }}
    >
      {t("storage.notice.downloadRecovery")}
    </button>
  ) : copies ? (
    <CopyFromList copies={copies} />
  ) : inRouter ? (
    // Without an open project a copy comes from the project list.
    <Link to="/projects" className="lh-button lh-button--ghost lh-button--compact">
      {t("storage.notice.openProjects")}
    </Link>
  ) : (
    <a href="/projects" className="lh-button lh-button--ghost lh-button--compact">
      {t("storage.notice.openProjects")}
    </a>
  );
  const notice = (
    <aside
      className={short ? "lh-storage-notice lh-storage-notice--short" : "lh-storage-notice"}
      role={role}
      aria-label={t("storage.notice.aria")}
      data-testid="storage-warning"
      data-place={!project && copies ? "list" : undefined}
      onMouseEnter={disarm}
      onMouseLeave={arm}
      onFocus={disarm}
      onBlur={arm}
    >
      <p className="lh-storage-notice-text">{t(short ? SHORT_WARNING[warning] ?? warning : warning)}</p>
      <div className="lh-storage-notice-actions">
        {short ? (
          <>
          {/* On the list the copy the line asks for is at hand also before "more". */}
          {!project && copies ? <CopyFromList copies={copies} /> : null}
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            aria-expanded={false}
            onClick={() => {
              // Whoever asked reads on: it no longer closes by itself.
              autoActive.current = false;
              disarm();
              setAsked(true);
            }}
          >
            {t("storage.notice.more")}
          </button>
          </>
        ) : (
        <>
        {downloadAction}
        {project ? (
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            data-testid="storage-export-lhproj"
            onClick={async () => {
              setExportFailed(!(await downloadLhproj(project)));
            }}
          >
            {t("storage.notice.exportLhproj")}
          </button>
        ) : null}
        <details className="lh-technical-details">
          <summary>{t("state.technicalDetails")}</summary>
          <span className="lh-storage-facts">{detail}</span>
        </details>
        {recoveryFailed && <span role="alert">{t("storage.notice.recoveryFailed")}</span>}
        {exportFailed && <span role="alert">{t("storage.notice.exportFailed")}</span>}
        </>
        )}
      </div>
      <button
        type="button"
        className="lh-icon-btn lh-storage-notice-close"
        aria-label={t("storage.notice.dismiss")}
        onClick={collapse}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </aside>
  );
  return dock ? createPortal(notice, dock) : <div className="lh-notice-dock">{notice}</div>;
};

export interface StorageCompatibilityBannerProps {
  store?: StorageCapabilityStore;
  reload?: () => void;
}

export const StorageCompatibilityBanner: React.FC<StorageCompatibilityBannerProps> = ({
  store = storageCapabilityStore,
  reload = () => window.location.reload(),
}) => {
  const state = useStorageCapabilityState(store);
  const { t, locale } = useI18n();
  const upgraded = useStorageUpgradePending();
  if (!state.started) return null;
  if (!state.temporaryMode && !state.report) {
    return (
      <div className="lh-projects-banner lh-storage-banner" role="status" data-testid="storage-probe-pending">
        <span>{t(STORAGE_PROBE_PENDING)}</span>
      </div>
    );
  }
  if (state.temporaryMode) {
    return (
      <div className="lh-projects-banner lh-storage-banner" role="status" data-testid="temporary-mode-notice">
        <span>{t(STORAGE_TEMP_MODE_NOTICE)}</span>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          onClick={() => {
            store.disableTemporaryMode();
            reload();
          }}
        >
          {t("storage.disableTemporary")}
        </button>
      </div>
    );
  }
  const report = state.report;
  if (!report) return null;
  if (report.indexedDb === "denied" || report.indexedDb === "unavailable") {
    return (
      <div
        className="lh-projects-banner lh-banner--error lh-storage-banner"
        role="alert"
        data-testid="storage-unavailable"
      >
        <span>{t(STORAGE_DENIED_MESSAGE)}</span>
        <button
          type="button"
          className="lh-button lh-button--primary lh-button--compact"
          onClick={() => {
            store.enableTemporaryMode();
            reload();
          }}
        >
          {t("storage.enableTemporary")}
        </button>
      </div>
    );
  }
  // One notice at a time: this one is shown once, the other one stays behind the status bar.
  if (upgraded) return <StorageUpgradeNotice />;
  if (report.warning) {
    return (
      <StorageWarningNotice
        store={store}
        warning={report.warning}
        role={report.indexedDb === "restricted" ? "alert" : "status"}
        detail={describeStorageDetail(report, locale)}
      />
    );
  }
  return null;
};

export const StorageEditingGate: React.FC<{
  store?: StorageCapabilityStore;
  children?: React.ReactNode;
}> = ({ store = storageCapabilityStore, children }) => {
  const state = useStorageCapabilityState(store);
  const { t } = useI18n();
  const gate = editingGate(state);
  const inRouter = useInRouterContext();
  // The banner above (role=status / role=alert) already announces both states; the panel is
  // deliberately not a second live region.
  if (gate === "pending") {
    return (
      <div className="lh-route">
        <StatePanel kind="loading" title={t("storage.gate.pendingTitle")} testId="storage-edit-pending">
          <p>{t("storage.gate.pendingBody")}</p>
        </StatePanel>
      </div>
    );
  }
  if (gate === "blocked") {
    const toProjects = inRouter ? (
      <Link to="/projects" className="lh-button lh-button--ghost lh-button--comfortable">
        {t("app.backToProjects")}
      </Link>
    ) : (
      <a href="/projects" className="lh-button lh-button--ghost lh-button--comfortable">
        {t("app.backToProjects")}
      </a>
    );
    return (
      <div className="lh-route">
        <StatePanel
          kind="warning"
          title={t("storage.gate.blockedTitle")}
          testId="storage-edit-blocked"
          actions={toProjects}
        >
          <p>{t(STORAGE_EDIT_BLOCKED)}</p>
          <p className="lh-state__hint">{t("storage.gate.blockedHint")}</p>
        </StatePanel>
      </div>
    );
  }
  return <>{children}</>;
};
