import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { OFFLINE_REQUIREMENTS_MESSAGE } from "../offline/offlineSupport.ts";
import { offlineRuntime } from "../offline/registerOffline.ts";
import type { OfflineRuntimeState } from "../offline/registerOffline.ts";
import { useI18n } from "../i18n/index.ts";
import { NoticeDockContext } from "./shellSlots.ts";

function subscribe(listener: () => void): () => void {
  return offlineRuntime.subscribe(listener);
}

function snapshot(): OfflineRuntimeState {
  return offlineRuntime.getState();
}

export function useOfflineRuntimeState(): OfflineRuntimeState {
  return React.useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * What the browser cannot do does not change while the app is open: once read, the note can go.
 * It comes back with the next start of the app. An update to take is never closed this way.
 */
let requirementsRead = false;

export function resetOfflineNoteForTests(): void {
  requirementsRead = false;
}

const RequirementsNote: React.FC<{ text: string }> = ({ text }) => {
  const { t } = useI18n();
  const [read, setRead] = React.useState(requirementsRead);
  if (read) return null;
  return (
    <div className="lh-projects-banner lh-offline-banner" role="status" data-testid="offline-requirements">
      <span>{text}</span>
      <button
        type="button"
        className="lh-icon-btn lh-offline-close"
        aria-label={t("offline.dismiss")}
        title={t("offline.dismiss")}
        onClick={() => {
          requirementsRead = true;
          setRead(true);
        }}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
};

const OfflineNote: React.FC = () => {
  const state = useOfflineRuntimeState();
  const { t } = useI18n();
  if (!state.started) return null;
  if (state.registration === "unsupported" || state.registration === "failed") {
    return <RequirementsNote text={t(OFFLINE_REQUIREMENTS_MESSAGE)} />;
  }
  if (state.waitingVersion) {
    return (
      <div className="lh-projects-banner lh-offline-banner" role="status" data-testid="offline-update">
        <span>{state.notice ? t(state.notice) : null}</span>
        <button
          type="button"
          className="lh-button lh-button--ghost lh-button--compact"
          onClick={() => offlineRuntime.requestUpdate()}
        >
          {t("offline.updateNow")}
        </button>
      </div>
    );
  }
  if (!state.support.supported) {
    return <RequirementsNote text={t(state.support.detail)} />;
  }
  if (state.notice) {
    return (
      <div className="lh-projects-banner lh-offline-banner" role="status" data-testid="offline-notice">
        <span>{state.notice ? t(state.notice) : null}</span>
      </div>
    );
  }
  return null;
};

/** News about the app itself stands over its foot with the notice about the storage, so it never moves the head. */
export const OfflineBanner: React.FC = () => {
  const dock = React.useContext(NoticeDockContext);
  return dock ? createPortal(<OfflineNote />, dock) : <OfflineNote />;
};
