import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { downloadProjectCopies } from "../editor/allProjectsDownload.ts";
import { createCheckpointRepository, type IndexedDbCheckpointRepository } from "../storage/index.ts";
import { dismissStorageUpgrade, onStorageUpgradeChange, storageUpgradePending } from "../storage/upgradeNotice.ts";
import { NoticeDockContext } from "./shellSlots.ts";

export const useStorageUpgradePending = (): boolean =>
  React.useSyncExternalStore(onStorageUpgradeChange, storageUpgradePending, () => false);

/** Shown once after the database was raised to a newer version: an older app no longer opens these projects. */
export const StorageUpgradeNotice: React.FC<{ repository?: IndexedDbCheckpointRepository }> = ({ repository }) => {
  const { t } = useI18n();
  const dock = React.useContext(NoticeDockContext);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setResult(null);
    setProblem(null);
    const repo = repository ?? createCheckpointRepository();
    const done = await downloadProjectCopies(repo);
    if (!repository) await repo.close();
    if (done && done.saved > 0) setResult(t("storage.upgrade.saved", { count: done.saved }));
    if (!done) setProblem(t("storage.upgrade.failed"));
    else if (done.failed.length > 0) setProblem(t("storage.upgrade.incomplete", { names: done.failed.join(", ") }));
    setBusy(false);
  };

  const notice = (
    <aside className="lh-storage-notice" role="status" aria-label={t("storage.notice.aria")} data-testid="storage-upgrade">
      <p className="lh-storage-notice-text">{t("storage.upgrade.text")}</p>
      <div className="lh-storage-notice-actions">
        <button type="button" className="lh-button lh-button--ghost lh-button--compact" disabled={busy} onClick={() => void download()}>
          {t(busy ? "storage.upgrade.busy" : "storage.upgrade.download")}
        </button>
        <details className="lh-technical-details">
          <summary>{t("storage.upgrade.what")}</summary>
          <span className="lh-storage-facts">{t("storage.upgrade.contents")}</span>
        </details>
        {result ? <span>{result}</span> : null}
        {problem ? <span role="alert">{problem}</span> : null}
      </div>
      <button type="button" className="lh-icon-btn lh-storage-notice-close" aria-label={t("storage.notice.dismiss")} onClick={dismissStorageUpgrade}>
        <X size={16} aria-hidden="true" />
      </button>
    </aside>
  );
  return dock ? createPortal(notice, dock) : <div className="lh-notice-dock">{notice}</div>;
};
