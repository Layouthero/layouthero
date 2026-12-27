import { StatePanel } from "./StatePanel.tsx";
import { useI18n } from "../i18n/index.ts";
import type { RecoveryInspection } from "../storage/recoveryCopy.ts";

export type RecoveryPromptKind = Exclude<RecoveryInspection, { status: "none" }>;

/**
 * Shown when a project is opened and a close-time recovery copy exists: offer the unsaved changes
 * (with a short summary) or report honestly that they are corrupt or could not be kept. Nothing is
 * applied until the owner chooses; the durable version stays untouched until then.
 */
export function RecoveryPrompt({
  inspection,
  busy = false,
  failed = false,
  onRestore,
  onDiscard,
  onAcknowledge,
}: {
  inspection: RecoveryPromptKind;
  busy?: boolean;
  failed?: boolean;
  onRestore: () => void;
  onDiscard: () => void;
  onAcknowledge: () => void;
}) {
  const { t, tag } = useI18n();
  if (inspection.status === "offer") {
    const time = new Intl.DateTimeFormat(tag, { dateStyle: "short", timeStyle: "short" }).format(
      new Date(inspection.writtenAt),
    );
    return (
      <div className="lh-route">
        <StatePanel
          kind="warning"
          role="alert"
          title={t("recovery.title")}
          testId="recovery-prompt"
          actions={
            <>
              <button
                type="button"
                className="lh-button lh-button--primary lh-button--comfortable"
                disabled={busy}
                data-testid="recovery-restore"
                onClick={onRestore}
              >
                {t("recovery.restore")}
              </button>
              <button
                type="button"
                className="lh-button lh-button--ghost lh-button--comfortable"
                disabled={busy}
                data-testid="recovery-discard"
                onClick={onDiscard}
              >
                {t("recovery.discard")}
              </button>
            </>
          }
        >
          <p>{t("recovery.body")}</p>
          <p data-testid="recovery-summary">{inspection.changedLayers > 0 ? t("recovery.summary", { count: inspection.changedLayers, time }) : t("recovery.summaryElsewhere", { time })}</p>
          {failed && <p role="alert">{t("recovery.restoreFailed")}</p>}
        </StatePanel>
      </div>
    );
  }
  const corrupt = inspection.status === "corrupt";
  const newer = inspection.status === "newer-format";
  return (
    <div className="lh-route">
      <StatePanel
        kind={corrupt ? "error" : "warning"}
        role="alert"
        title={t(newer ? "recovery.newer.title" : corrupt ? "recovery.corrupt.title" : "recovery.skipped.title")}
        testId={newer ? "recovery-newer" : corrupt ? "recovery-corrupt" : "recovery-skipped"}
        actions={
          <button
            type="button"
            className="lh-button lh-button--primary lh-button--comfortable"
            data-testid="recovery-acknowledge"
            onClick={onAcknowledge}
          >
            {t("recovery.acknowledge")}
          </button>
        }
      >
        <p>{t(newer ? "recovery.newer.body" : corrupt ? "recovery.corrupt.body" : "recovery.skipped.body")}</p>
        {inspection.status === "newer-format" && inspection.features.length > 0 ? (
          <p>{t("projects.err.missingFeatures", { features: inspection.features.join(", ") })}</p>
        ) : null}
      </StatePanel>
    </div>
  );
}
