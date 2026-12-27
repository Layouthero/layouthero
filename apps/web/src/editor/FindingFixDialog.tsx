import * as React from "react";
import type { ApplyResult, CommandResult, Document } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../components/Button.tsx";
import { LeftOutNote } from "../components/LeftOutNote.tsx";
import type { CanvasBatch } from "../canvas/types.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { EditorDialog } from "./EditorDialog.tsx";
import { proposeFindingFix, renderFixPictures, type FindingFix, type FixPictures } from "./findingFix.ts";

/**
 * AI14: one finding's safe fix with a picture of before and after. Nothing changes until the person
 * confirms; applying is one batch, so one undo step, and the edit audit runs again.
 */
export const FindingFixDialog: React.FC<{
  issue: QualityIssue;
  document: Document;
  message: string;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onApplied: (revision: number) => void;
  onClose: () => void;
  loadRenderer?: () => Promise<RustRenderer>;
}> = ({ issue, document, message, onCommand, onApplied, onClose, loadRenderer }) => {
  const { t } = useI18n();
  const [error, setError] = React.useState<string | null>(null);
  const [offer, setOffer] = React.useState<{ fix: FindingFix; pictures: FixPictures | null } | null>(null);
  // Computed once for the document the dialog was opened on; a later edit makes apply conflict.
  // The renderer is loaded only now and freed as soon as the pictures exist.
  const openedRef = React.useRef({ document, issue, loadRenderer });
  React.useEffect(() => {
    let cancelled = false;
    const opened = openedRef.current;
    void (opened.loadRenderer ?? loadCanvasRenderer)().then(
      (renderer) => {
        let fix: FindingFix = { kind: "none" };
        let pictures: FixPictures | null = null;
        try {
          if (!cancelled) {
            fix = proposeFindingFix(opened.document, opened.issue, renderer);
            if (fix.kind === "fix") pictures = renderFixPictures(opened.document, opened.issue, fix, renderer);
          }
        } catch {
          fix = { kind: "none" };
        } finally {
          renderer.dispose();
        }
        if (!cancelled) setOffer({ fix, pictures });
      },
      () => {
        if (!cancelled) setOffer({ fix: { kind: "none" }, pictures: null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const apply = () => {
    if (offer?.fix.kind !== "fix") return;
    const done = onCommand({ expected_revision: offer.fix.baseRevision, operations: offer.fix.operations });
    if (!done.ok) {
      setError(done.error.message);
      return;
    }
    onApplied(done.value.revision);
    onClose();
  };

  return (
    <EditorDialog open title={t("audit.fix.title")} onClose={onClose}>
          <div data-testid="edit-audit-dialog">
            <h2>{t("audit.fix.title")}</h2>
            <p>{message}</p>
            {!offer ? <p role="status">{t("audit.fix.preparing")}</p> : null}
            {offer?.fix.kind === "none" ? <p>{t("audit.fix.none")}</p> : null}
            {offer?.fix.kind === "locked" ? (
              <p data-testid="edit-audit-manual">
                {t("audit.fix.locked", { layers: offer.fix.lockedNames.join(", ") })}
                {offer.fix.move ? ` ${t("audit.fix.lockedMove", { name: offer.fix.move.name, y: Math.ceil(offer.fix.move.y) })}` : ""}
              </p>
            ) : null}
            {offer?.fix.kind === "fix" ? (
              <>
                <ul>
                  {offer.fix.changes.map((change, index) => (
                    <li key={index}>
                      {change.nodeName || t("review.layer.unnamed")}: {t(`review.fix.prop.${change.property}` as MessageKey)}{" "}
                      {change.before || t("review.fix.empty")} → {change.after}
                    </li>
                  ))}
                </ul>
                {offer.pictures ? (
                  <div className="lh-edit-audit-pictures">
                    {(["before", "after"] as const).map((side) => (
                      <figure key={side}>
                        <figcaption>{t(`audit.fix.${side}`, { width: offer.pictures!.width })}</figcaption>
                        <img src={offer.pictures![side]} alt={t(`audit.fix.${side}`, { width: offer.pictures!.width })} data-testid={`edit-audit-${side}`} />
                      </figure>
                    ))}
                    <LeftOutNote names={offer.pictures.leftOut} />
                  </div>
                ) : (
                  <p>{t("audit.fix.noPicture")}</p>
                )}
              </>
            ) : null}
            {error ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{error}</p> : null}
            <div className="lh-editor-actions">
              {offer?.fix.kind === "fix" ? (
                <Button size="compact" data-testid="edit-audit-apply" disabled={!offer.pictures} onClick={apply}>
                  {t("audit.fix.apply")}
                </Button>
              ) : null}
              <Button variant="ghost" size="compact" data-autofocus onClick={onClose}>
                {t("audit.fix.cancel")}
              </Button>
            </div>
          </div>
    </EditorDialog>
  );
};
