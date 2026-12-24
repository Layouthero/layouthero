import * as React from "react";
import { createPortal } from "react-dom";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import type { ViewScope } from "../components/viewSafeMode";
import { downloadText } from "./downloadText";
import { useI18n } from "../i18n/index.ts";
import {
  discardCrashDraft,
  draftCrashReport,
  keepCrashReport,
  keptCrashReports,
  withdrawCrashConsent,
  type CrashReportDraft,
} from "./crashDiagnostics";

/** SE07: the exact content first, then consent, then a file. Mounted only while open. */
export function CrashReportDialog({ error, view, onClose }: { error: Error; view: ViewScope; onClose: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState<CrashReportDraft | null>(null);
  const [agreed, setAgreed] = React.useState(false);
  const [status, setStatus] = React.useState<"saved" | "savedNotKept" | "withdrawn" | "withdrawFailed" | null>(null);
  const [kept, setKept] = React.useState(() => keptCrashReports().length);

  React.useEffect(() => {
    let active = true;
    void draftCrashReport(error, view).then((built) => {
      if (active) setDraft(built);
      else discardCrashDraft(built.report.id);
    });
    return () => {
      active = false;
    };
  }, [error, view]);

  const close = () => {
    if (draft && status === null) discardCrashDraft(draft.report.id);
    onClose();
  };
  const save = () => {
    if (!draft || !agreed) return;
    const stored = keepCrashReport(draft);
    downloadText(draft.fileName, draft.text, "application/json");
    setStatus(stored ? "saved" : "savedNotKept");
    setKept(keptCrashReports().length);
  };
  const withdraw = () => {
    const removed = withdrawCrashConsent();
    setStatus(removed ? "withdrawn" : "withdrawFailed");
    setAgreed(false);
    setKept(keptCrashReports().length);
  };

  return createPortal(
    <ConfirmDialog
      open
      size="medium"
      onClose={close}
      title={t("crash.title")}
      actions={
        <>
          {kept > 0 ? (
            <Button variant="danger" onClick={withdraw}>
              {t("crash.withdraw", { count: kept })}
            </Button>
          ) : null}
          <Button variant="ghost" data-autofocus onClick={close}>
            {status === null ? t("crash.cancel") : t("crash.close")}
          </Button>
          <Button variant="primary" onClick={save} disabled={!draft || !agreed}>
            {t("crash.save")}
          </Button>
        </>
      }
    >
      <p>{t("crash.notSent")}</p>
      <p>{t("crash.contains")}</p>
      {draft ? (
        <pre className="lh-support-preview" tabIndex={0} aria-label={t("crash.previewLabel")} data-testid="crash-preview">
          {draft.text}
        </pre>
      ) : (
        <p role="status">{t("crash.preparing")}</p>
      )}
      <label className="lh-checkbox-row">
        <input type="checkbox" checked={agreed} disabled={!draft} onChange={(event) => setAgreed(event.target.checked)} />
        <span>{t("crash.consent")}</span>
      </label>
      <p role="status" data-testid="crash-status">
        {status === "saved" ? t("crash.saved", { file: draft?.fileName ?? "" }) : null}
        {status === "savedNotKept" ? t("crash.savedNotKept", { file: draft?.fileName ?? "" }) : null}
        {status === "withdrawn" ? t("crash.withdrawn") : null}
        {status === "withdrawFailed" ? t("crash.withdrawFailed") : null}
      </p>
    </ConfirmDialog>,
    document.body,
  );
}
