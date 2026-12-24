// The end of a run whose results are branches of one board: choose changes, apply them as one undoable change.
import * as React from "react";
import { snapshotView, type BriefDocument, type Document } from "@layouthero/core";
import type { ExplorationBoard, MergeSelectionPart } from "@layouthero/proposal";
import type { PreviewAssetLoader, PreviewRendererLoader } from "../ai/explorePreview.ts";
import { Button } from "../components/Button";
import type { LocalProject } from "../components/LocalProjectContext";
import { TechnicalDetails } from "../components/TechnicalDetails";
import { proposalErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { AppliedPicture, MergePanel, type MergeBranch } from "./ExploreMerge.tsx";

export function BranchMerge({
  commands,
  board,
  branches,
  baseRevision,
  frameId,
  document,
  brief,
  selectAll = false,
  testId,
  onDocumentChange,
  onApplied,
  onUndone,
  loadRenderer,
  loadAssets,
}: {
  commands: LocalProject["commands"];
  board: ExplorationBoard;
  branches: readonly MergeBranch[];
  baseRevision: number;
  /** The page with this frame is drawn in the preview. */
  frameId: string;
  document: Document;
  brief: BriefDocument | null | undefined;
  selectAll?: boolean;
  testId: string;
  onDocumentChange: (next: Document) => void;
  onApplied: () => void;
  onUndone?: () => void;
  loadRenderer?: PreviewRendererLoader;
  loadAssets?: PreviewAssetLoader;
}): React.ReactElement | null {
  const { t } = useI18n();
  const [applied, setApplied] = React.useState<{ proposalId: string; revision: number } | null>(null);
  const [notice, setNotice] = React.useState<{ text: string; detail: string } | null>(null);
  const merging = React.useRef(false);
  const { revision } = document.manifest;

  const merge = async (selections: MergeSelectionPart[]) => {
    if (merging.current) return;
    merging.current = true;
    try {
      for (const part of selections) board.approveBranch(part.branch_id);
      const merged = await board.mergeSelected(commands, selections, baseRevision, "owner-1");
      if (!merged.ok) return setNotice({ text: t("explore.apply.failed", { message: proposalErrorText(merged.error) }), detail: merged.error.message });
      setNotice(null);
      setApplied({ proposalId: merged.value.proposal.id, revision: merged.value.merge.revision });
      onDocumentChange(snapshotView(commands.getSnapshot()));
      onApplied();
    } finally {
      merging.current = false;
    }
  };
  const undo = () => {
    if (!applied) return;
    const undone = board.undoMerge(commands, applied.proposalId);
    if (!undone.ok) return setNotice({ text: t("explore.undoFailed", { message: proposalErrorText(undone.error) }), detail: undone.error.message });
    onDocumentChange(snapshotView(commands.getSnapshot()));
    setApplied(null);
    onUndone?.();
  };

  const pageId = document.manifest.pages.find((page) => page.nodes.some((node) => node.id.value === frameId))?.id.value ?? null;

  return (
    <>
      {notice ? (
        <div role="alert" className="lh-inspector-status lh-inspector-status--error">
          {notice.text}
          <TechnicalDetails text={notice.detail} />
        </div>
      ) : null}
      {applied ? (
        <div data-testid={testId}>
          <p role="status">{t("explore.merge.applied", { revision: applied.revision })}</p>
          {revision === applied.revision ? (
            <AppliedPicture document={document} revision={revision} pageId={pageId} {...(loadRenderer ? { loadRenderer } : {})} {...(loadAssets ? { loadAssets } : {})} />
          ) : null}
          <Button variant="ghost" size="compact" onClick={undo} disabled={revision !== applied.revision}>
            {t("explore.undo")}
          </Button>
        </div>
      ) : branches.length > 0 ? (
        <>
          <MergePanel
            runId={0}
            board={board}
            branches={branches}
            selectAll={selectAll}
            pageId={pageId}
            stale={baseRevision !== revision}
            brief={brief}
            onApply={(selections) => void merge(selections)}
            {...(loadRenderer ? { loadRenderer } : {})}
            {...(loadAssets ? { loadAssets } : {})}
          />
          {baseRevision !== revision ? <p role="alert">{t("ai.stale", { base: baseRevision, current: revision })}</p> : null}
        </>
      ) : null}
    </>
  );
}
