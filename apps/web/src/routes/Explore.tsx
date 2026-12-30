import * as React from "react";
import { Columns2, LayoutGrid, ListChecks, Maximize2, MessageSquareText, SquareStack, TableProperties, type LucideIcon } from "lucide-react";
import { flushSync } from "react-dom";
import { Link } from "react-router-dom";
import { snapshotView, type Document } from "@layouthero/core";
import type { ExplorationBoard, ExplorationComparison, MergeSelectionPart } from "@layouthero/proposal";
import { StageLayout, type StageNavItem } from "../components/StageLayout";
import { useMediaQuery } from "../components/useMediaQuery";
import { Button } from "../components/Button";
import { PagePicture, usePagePicture } from "../components/PagePicture.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { activeAiProfile, useAiProfiles } from "../ai/aiProfiles.ts";
import { operationTargetName, subjectName } from "../ai/changeNames.ts";
import { AiOperationText } from "../ai/AiOperationText.tsx";
import { AiKeptTexts } from "../ai/AiKeptTexts.tsx";
import { onlyChangedFrames, sideBySide, withCounterparts } from "../ai/changedFrames.ts";
import { layerDifferences } from "../ai/layerDiff.ts";
import { useHarderToRead } from "../ai/readability.ts";
import { ReadabilityNote } from "../ai/ReadabilityNote.tsx";
import { AiSentSummary } from "../ai/AiSendPreview.tsx";
import { privateRootIds, type AiFailure } from "../ai/aiPipeline.ts";
import { usePreparedAiRequest } from "../ai/AiRequestContext.tsx";
import { AiRequestConflict, AiResultConflicts } from "../ai/AiBriefConflict.tsx";
import { useAiBrief, useAiBriefVerdict, useSessionBriefLoader } from "../ai/aiBrief.ts";
import { AiSentDecisions } from "../ai/AiDecisions.tsx";
import { AiTaskCost } from "../ai/AiTaskCost.tsx";
import { AiUnfinishedPointer } from "../ai/AiUnfinishedRuns.tsx";
import { closeAiRuns } from "../ai/aiRuns.ts";
import { aiFailureDetail, aiFailureText } from "../ai/aiFailureText.ts";
import {
  EXPLORE_DEFAULT_DIRECTIONS,
  EXPLORE_LENSES,
  EXPLORE_MAX_DIRECTIONS,
  EXPLORE_MIN_DIRECTIONS,
  buildDirectionBrief,
  directionId,
  generateExploreDirections,
  narrowExploreDirection,
  retryExploreDirection,
  type ExploreDirection,
  type ExploreDirectionFailure,
  type ExploreDirectionStatus,
  type ExploreSuccess,
} from "../ai/exploreDirections.ts";
import {
  previewPageId,
  useDirectionPreviews,
  type DirectionPreviewState,
  type PreviewAssetLoader,
  type PreviewRendererLoader,
} from "../ai/explorePreview.ts";
import { VaultUnlockPrompt } from "../secrets/VaultUnlockPrompt";
import { proposalErrorText } from "../i18n/commandErrors.ts";
import { AiBackoffText } from "../ai/AiBackoffText.tsx";
import type { BackoffListener, BackoffWait } from "@layouthero/provider";
import { onePiece, useI18n, type MessageKey } from "../i18n/index.ts";
import { useLiveDocument, useOptionalLiveDocument } from "./useLiveDocument.ts";
import { ExploreCompare } from "./ExploreCompare.tsx";
import { ExploreTasks } from "./ExploreTasks.tsx";
import { ChangeValue, valueOf } from "./ChangeValue.tsx";
import { DirectionChanges } from "./DirectionChanges.tsx";
import { AppliedPicture, MergePanel, PreviewImage, nameLookup, useFieldLabel, PreviewLeftOut } from "./ExploreMerge.tsx";
import { ExploreViewer, ViewerSwitch, type ViewerItem } from "./ExploreViewer.tsx";
import { ReviewPart } from "./ReviewPart.tsx";

/**
 * Explore: N design directions from the user's saved AI profile, side by side. Each direction is a
 * validated proposal (see ai/exploreDirections.ts) drawn with the WASM renderer. The document is
 * read-only here until "apply", which is ONE batch (one revision) through the proposal engine and can
 * be undone. Without a profile the only content is the call to action for Settings.
 */
export interface ExploreProps {
  /** Tests inject a renderer; production loads the WASM renderer. */
  loadRenderer?: PreviewRendererLoader;
}

export const Explore: React.FC<ExploreProps> = ({ loadRenderer }) => {
  const { t } = useI18n();
  const project = React.useContext(LocalProjectContext);
  const saved = useAiProfiles();
  const profile = activeAiProfile(saved);
  const count = saved.profiles.length;
  const [parts, setParts] = React.useState<readonly ExplorePart[]>([]);
  // Always the same four places: what is not on the page yet stays and says why.
  const why = (part: ExplorePart) => (!profile || !project ? (part === "task" ? "model" : "generate") : parts.length === 0 ? "mode" : parts.includes("directions") ? "none" : "generate");
  const nav: StageNavItem[] = (Object.keys(PART_ID) as ExplorePart[]).map((part) => ({
    targetId: PART_ID[part],
    label: t(`explore.nav.${part}`),
    icon: PART_ICON[part],
    ...(parts.includes(part) ? {} : { off: t(`explore.nav.off.${why(part)}`), ...(why(part) === "generate" ? { offGroup: t("explore.nav.off.generateAll") } : {}) }),
  }));
  return (
    <StageLayout name="explore" title={t("explore.title")} subtitle={t("explore.subtitle")} nav={nav}>
      {!profile ? (
        <section className="lh-explore-intro" aria-labelledby="explore-noprovider-heading" data-testid="explore-no-provider">
          <div className="lh-explore-intro-head">
            <div>
              <h2 id="explore-noprovider-heading">{t(count > 0 ? "ai.noChoice.title" : "explore.noProviderTitle")}</h2>
              <p>{count > 0 ? t("ai.noChoice.body", { count }) : t("explore.noProviderBody")}</p>
            </div>
            <Link className="lh-button lh-button--primary lh-button--comfortable" to="/settings/connections" data-testid="explore-connections-link">
              {t("explore.noProviderLink")}
            </Link>
          </div>
          <ExploreLenses count={EXPLORE_DEFAULT_DIRECTIONS} />
          {project ? <ExploreStart project={project} {...(loadRenderer ? { loadRenderer } : {})} /> : null}
        </section>
      ) : !project ? (
        <section
          className="lh-empty-state lh-projects-empty lh-explore-empty"
          aria-labelledby="explore-noproject-heading"
          data-testid="explore-no-project"
        >
          <span className="lh-empty-mark" aria-hidden="true" />
          <h2 id="explore-noproject-heading" className="lh-empty-title">
            {t("explore.noProjectTitle")}
          </h2>
          <p className="lh-empty-hint">{t("explore.noProjectBody")}</p>
          <Link className="lh-button lh-button--ghost lh-button--comfortable" to="/projects">
            {t("nav.allProjects")}
          </Link>
        </section>
      ) : (
        <ExploreWorkspace project={project} onParts={setParts} {...(loadRenderer ? { loadRenderer } : {})} />
      )}
    </StageLayout>
  );
};

/** What each direction will be asked for, a part of the form: as many as the count says. */
function ExploreLenses({ count }: { count: number }) {
  const { t } = useI18n();
  return (
    <ol className="lh-explore-lenses" aria-label={t("explore.outline.aria")}>
      {EXPLORE_LENSES.slice(0, count).map((lens, index) => (
        <li key={lens.id}>
          <strong><span aria-hidden="true">{index + 1}</span> {t(LENS_KEY(lens.id))}</strong>
          <span>{t(`explore.lens.${lens.id}.body` as MessageKey)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Before there are results: the page of the project now, named as where every direction starts from. */
function ExploreStart({ project, loadRenderer }: { project: LocalProject; loadRenderer?: PreviewRendererLoader }) {
  const [document] = useOptionalLiveDocument(project);
  return document ? <StartPicture project={project} document={document} {...(loadRenderer ? { loadRenderer } : {})} /> : null;
}

function StartPicture({ project, document, loadRenderer }: { project: LocalProject; document: Document; loadRenderer?: PreviewRendererLoader }) {
  const { t } = useI18n();
  const page = document.manifest.pages[0] ?? null;
  const drawn = usePagePicture(project, document, page?.id.value ?? null, loadRenderer);
  const headingId = React.useId();
  return (
    <section className="lh-explore-start" aria-labelledby={headingId} data-testid="explore-start">
      <PagePicture picture={drawn.picture} failed={drawn.failed} label={t("explore.preview.baseAlt")} note={t("review.picture.none")} />
      <h2 id={headingId}>{t("explore.base.start")}</h2>
      <p>{t("explore.base.title")} · {onePiece(page?.name.trim() || t("ai.subject.unnamedPage"))}</p>
    </section>
  );
}

/** The parts of the page. The task is there from the start; the others come with the results. */
/** The shape of a place for a picture before any is drawn, width to height. */
const SHAPE = 1.75;

type ExplorePart = "task" | "directions" | "compare" | "merge";
const PART_ID: Record<ExplorePart, string> = { task: "explore-task", directions: "explore-results-heading", compare: "explore-compare-heading", merge: "explore-merge-heading" };
const PART_ICON: Record<ExplorePart, LucideIcon> = { task: MessageSquareText, directions: LayoutGrid, compare: TableProperties, merge: SquareStack };

const EXPLORE_MODES = ["directions", "tasks", "compare"] as const;
const MODE_ICON: Record<(typeof EXPLORE_MODES)[number], LucideIcon> = { directions: LayoutGrid, tasks: ListChecks, compare: Columns2 };
type ExploreMode = (typeof EXPLORE_MODES)[number];

type RunState =
  | { kind: "idle" }
  | { kind: "running"; statuses: Record<string, ExploreDirectionStatus>; total: number }
  | { kind: "failed"; failure: AiFailure }
  | { kind: "cancelled" }
  | { kind: "results"; runId: number; result: ExploreSuccess; total: number }
  | { kind: "discarded" }
  | { kind: "applied"; runId: number; message: { direction: number; lens: string } | "merge"; undo: () => UndoOutcome; revision: number; pageId: string | null };

type UndoOutcome = ReturnType<ExploreSuccess["engine"]["undoProposal"]>;

/** The picture belongs to the content: a direction reduced to what the brief allows is drawn again. */
const previewKeyOf = (runId: number, direction: ExploreDirection) => `${runId}:${direction.id}:${direction.branch.content_hash}`;

const LENS_KEY = (id: string) => `explore.lens.${id}` as MessageKey;

function rootFrames(document: Document, unnamed: string): Array<{ id: string; name: string }> {
  const hidden = new Set(privateRootIds(document));
  const out: Array<{ id: string; name: string }> = [];
  for (const page of document.manifest.pages) {
    for (const rootId of page.ordered_root_ids) {
      if (hidden.has(rootId.value)) continue;
      const node = page.nodes.find((entry) => entry.id.value === rootId.value);
      if (node) out.push({ id: node.id.value, name: node.name.trim() || unnamed });
    }
  }
  return out;
}

function ExploreWorkspace({
  project,
  onParts,
  loadRenderer,
}: {
  project: LocalProject;
  /** Tells the frame of the page which parts there are, for its menu. */
  onParts: (parts: readonly ExplorePart[]) => void;
  loadRenderer?: PreviewRendererLoader;
}) {
  const { t } = useI18n();
  const { commands, session } = project;
  const profile = activeAiProfile(useAiProfiles())!;
  const [document, refreshDocument] = useLiveDocument(project);
  const [brief, setBrief] = React.useState("");
  const [frameId, setFrameId] = React.useState("");
  const [count, setCount] = React.useState(EXPLORE_DEFAULT_DIRECTIONS);
  const [run, setRun] = React.useState<RunState>({ kind: "idle" });
  const loadBrief = useSessionBriefLoader(session);
  const projectBrief = useAiBrief(loadBrief);
  const [picked, setPicked] = React.useState<string | null>(null);
  const [discarded, setDiscarded] = React.useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = React.useState<{ text: string; error: boolean; detail?: string } | null>(null);
  const [retrying, setRetrying] = React.useState<ReadonlySet<string>>(new Set());
  const [backoffs, setBackoffs] = React.useState<Record<string, BackoffWait | null>>({});
  const noteBackoff = React.useCallback((id: string, wait: BackoffWait | null) => setBackoffs((previous) => ({ ...previous, [id]: wait })), []);
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const retryRef = React.useRef(new Map<string, AbortController>());
  const mergingRef = React.useRef(false);
  const abortRetries = React.useCallback(() => {
    for (const controller of retryRef.current.values()) controller.abort();
    retryRef.current.clear();
    setRetrying(new Set());
  }, []);
  const runCounter = React.useRef(0);
  // After a run the task is one line, so the results are seen first; "Change" brings the form back.
  const [editing, setEditing] = React.useState(false);
  const briefField = React.useRef<HTMLTextAreaElement>(null);
  const [mode, chooseMode] = React.useState<ExploreMode>("directions");
  const [opened, setOpened] = React.useState<ReadonlySet<ExploreMode>>(new Set(["directions"]));
  const setMode = (next: ExploreMode) => {
    chooseMode(next);
    setOpened((previous) => new Set([...previous, next]));
  };
  const modeId = React.useId();
  const briefId = React.useId();
  const frameSelectId = React.useId();
  const countId = React.useId();
  const frames = React.useMemo(() => rootFrames(document, t("review.layer.unnamed")), [document, t]);
  const selectionIds = React.useMemo(() => (frameId && frames.some((frame) => frame.id === frameId) ? [frameId] : []), [frameId, frames]);

  // Leaving the route cancels in-flight requests.
  React.useEffect(() => {
    const retries = retryRef.current;
    return () => {
      abortRef.current?.abort();
      for (const controller of retries.values()) controller.abort();
    };
  }, []);

  // A retried card replaces the failed one (and its focused button): move focus to it.
  React.useEffect(() => {
    if (!focusId) return;
    window.document.querySelector<HTMLElement>(`[data-testid="explore-card-${focusId}"]`)?.focus();
    setFocusId(null);
  }, [focusId]);

  // The user sees exactly what the model will receive (same builder the pipeline uses). The directions
  // differ only by their lens, so the longest of the commands stands for all of them.
  const revision = document.manifest.revision;
  const longestBrief = React.useMemo(
    () => Array.from({ length: count }, (_unused, index) => buildDirectionBrief(brief, index, count)).reduce((a, b) => (b.length > a.length ? b : a)),
    [brief, count],
  );
  const context = usePreparedAiRequest(profile, longestBrief, document, selectionIds);

  const persistDocument = React.useCallback(
    (next: Document) => {
      const history = commands.exportHistory();
      const points = typeof session.getNamedPoints === "function" ? session.getNamedPoints() : [];
      session.markDirty(next, history, points);
      void session.save();
    },
    [commands, session],
  );

  // Every way out of a set of results is a decision: applied, merged, discarded or replaced by a new run.
  const openTasks = React.useRef<string[]>([]);
  React.useEffect(() => {
    openTasks.current = run.kind === "results" ? run.result.directions.map((direction) => direction.taskId) : [];
  }, [run]);
  const closeResults = React.useCallback(() => closeAiRuns(openTasks.current), []);

  const generate = React.useCallback(async (chosen?: { brief: string }) => {
    if (!brief.trim() || abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const runId = ++runCounter.current;
    const total = count;
    abortRetries();
    closeResults();
    setPicked(null);
    setDiscarded(new Set());
    setNotice(null);
    setEditing(false);
    setRun({ kind: "running", statuses: Object.fromEntries(Array.from({ length: total }, (_unused, i) => [directionId(i), "queued" as ExploreDirectionStatus])), total });
    const result = await generateExploreDirections({
      profile,
      brief: chosen?.brief ?? brief,
      ...(chosen ? { acceptBriefConflict: true } : {}),
      ...(loadBrief ? { loadBrief } : {}),
      document: snapshotView(commands.getSnapshot()),
      selectionIds,
      count: total,
      signal: controller.signal,
      onDirectionBackoff: (id, wait) => {
        if (runCounter.current === runId) noteBackoff(id, wait);
      },
      onDirectionStatus: (id, status) =>
        setRun((previous) => (previous.kind === "running" && runCounter.current === runId ? { ...previous, statuses: { ...previous.statuses, [id]: status } } : previous)),
    });
    if (abortRef.current === controller) abortRef.current = null;
    if (runCounter.current !== runId) return;
    if (!result.ok) {
      setRun(result.failure.kind === "cancelled" ? { kind: "cancelled" } : { kind: "failed", failure: result.failure });
      return;
    }
    setRun({ kind: "results", runId, result, total });
  }, [abortRetries, brief, closeResults, commands, count, loadBrief, noteBackoff, profile, selectionIds]);

  const cancel = React.useCallback(() => abortRef.current?.abort(), []);

  const results = run.kind === "results" ? run : null;
  const baseDocument = React.useMemo(() => (results ? results.result.board.getBaseDocument() : null), [results]);
  const previewFrameIds = results?.result.context?.frameIds ?? [];
  const pageId = baseDocument ? previewPageId(baseDocument, previewFrameIds) : null;
  const loadAssets = React.useMemo<PreviewAssetLoader | undefined>(
    () =>
      typeof session.listAssets === "function"
        ? async () => {
            const listed = await session.listAssets();
            if (!listed.ok) throw new Error(listed.error.message);
            return listed.value.assets.map((asset) => ({ sha256: asset.sha256, mimeType: asset.mimeType, bytes: asset.bytes }));
          }
        : undefined,
    [session],
  );
  const previewItems = React.useMemo(() => {
    if (!results || !baseDocument) return [];
    const { directions } = results.result;
    const documents = [baseDocument, ...directions.map((direction) => direction.branch.document)];
    // Frames that no direction touches would only make the others smaller, but the computer and the phone of one page are looked at together. All pictures show the same frames.
    const changed = new Set(directions.flatMap(({ branch: { diff } }) => [...diff.modified_ids, ...diff.added_ids, ...diff.removed_ids].map((id) => id.value)));
    const pictured = pageId ? sideBySide(onlyChangedFrames(documents, pageId, withCounterparts(baseDocument, pageId, changed)), pageId) : documents;
    return pictured.map((entry, index) => ({ key: index === 0 ? `${results.runId}:base` : previewKeyOf(results.runId, directions[index - 1]!), document: entry }));
  }, [results, baseDocument, pageId]);
  const previews = useDirectionPreviews(previewItems, pageId, {
    ...(loadRenderer ? { loadRenderer } : {}),
    ...(loadAssets ? { loadAssets } : {}),
  });

  const stale = results !== null && results.result.baseRevision !== revision;
  const live = React.useMemo(
    () => (results ? results.result.directions.filter((direction) => !discarded.has(direction.id)) : []),
    [results, discarded],
  );

  const retry = React.useCallback(
    async (index: number) => {
      if (!results) return;
      const id = directionId(index);
      if (retryRef.current.has(id)) return;
      // Never mix base revisions: a moved document needs a new run (the stale notice offers it).
      if (results.result.baseRevision !== commands.getRevision()) {
        refreshDocument();
        return;
      }
      const controller = new AbortController();
      retryRef.current.set(id, controller);
      setRetrying((previous) => new Set([...previous, id]));
      const outcome = await retryExploreDirection({
        run: results.result,
        index,
        profile,
        signal: controller.signal,
        onBackoff: ((wait) => {
          if (retryRef.current.get(id) === controller) noteBackoff(id, wait);
        }) satisfies BackoffListener,
      });
      if (retryRef.current.get(id) !== controller) return;
      retryRef.current.delete(id);
      setRetrying((previous) => new Set([...previous].filter((entry) => entry !== id)));
      setRun((previous) => {
        if (previous.kind !== "results" || previous.runId !== results.runId) return previous;
        const rest = previous.result.failures.filter((entry) => entry.id !== id);
        const result: ExploreSuccess = outcome.ok
          ? {
              ...previous.result,
              directions: [...previous.result.directions, outcome.direction].sort((a, b) => a.lensIndex - b.lensIndex),
              failures: rest,
              comparison: outcome.comparison,
              context: previous.result.context ?? outcome.context,
            }
          : {
              ...previous.result,
              failures: previous.result.failures.map((entry) => (entry.id === id ? { ...entry, failure: outcome.failure, ...(outcome.taskId ? { taskId: outcome.taskId } : {}) } : entry)),
            };
        return { ...previous, result };
      });
      if (outcome.ok) setFocusId(id);
      refreshDocument();
    },
    [commands, profile, refreshDocument, results],
  );
  const cancelRetry = React.useCallback((id: string) => retryRef.current.get(id)?.abort(), []);

  const applyMerge = React.useCallback(
    async (selections: MergeSelectionPart[]) => {
      if (!results || mergingRef.current) return;
      mergingRef.current = true;
      try {
        const { board, baseRevision, engine, directions } = results.result;
        for (const part of selections) board.approveBranch(part.branch_id);
        // mergeSelected refuses a moved document with STALE_CONFLICT.
        const merged = await board.mergeSelected(commands, selections, baseRevision, "owner-1");
        if (!merged.ok) {
          setNotice({ text: t("explore.apply.failed", { message: proposalErrorText(merged.error) }), error: true, detail: merged.error.message });
          refreshDocument();
          return;
        }
        abortRetries();
        closeResults();
        for (const direction of directions) engine.rejectProposal(direction.proposalId);
        persistDocument(snapshotView(commands.getSnapshot()));
        refreshDocument();
        setNotice(null);
        const proposalId = merged.value.proposal.id;
        setRun({ kind: "applied", runId: results.runId, message: "merge", undo: () => board.undoMerge(commands, proposalId), revision: merged.value.merge.revision, pageId });
      } finally {
        mergingRef.current = false;
      }
    },
    [abortRetries, closeResults, commands, pageId, persistDocument, refreshDocument, results, t],
  );

  const pickedDirection = live.find((direction) => direction.id === picked);
  const verdict = useAiBriefVerdict(
    projectBrief,
    pickedDirection && baseDocument ? { id: pickedDirection.proposalId, base: baseDocument, after: pickedDirection.branch.document, operations: pickedDirection.branch.operations } : null,
  );
  const keepCompliant = React.useCallback(async () => {
    if (!results || !pickedDirection || !verdict.compliant) return;
    const narrowed = await narrowExploreDirection(results.result, pickedDirection, verdict.compliant);
    if (!narrowed) return;
    setRun((previous) =>
      previous.kind === "results" && previous.runId === results.runId
        ? {
            ...previous,
            result: { ...previous.result, comparison: narrowed.comparison, directions: previous.result.directions.map((entry) => (entry.id === narrowed.direction.id ? narrowed.direction : entry)) },
          }
        : previous,
    );
  }, [pickedDirection, results, verdict.compliant]);

  const apply = React.useCallback(() => {
    if (!results || !picked) return;
    const direction = results.result.directions.find((entry) => entry.id === picked);
    if (!direction) return;
    // Stale guard first: the engine would also refuse, but the user gets recovery, not an error code.
    if (results.result.baseRevision !== commands.getRevision()) return;
    const applied = results.result.engine.applyProposal(commands, direction.proposalId, "owner-1");
    if (!applied.ok) {
      setNotice({ text: t("explore.apply.failed", { message: proposalErrorText(applied.error) }), error: true, detail: applied.error.message });
      refreshDocument();
      return;
    }
    abortRetries();
    closeResults();
    for (const other of results.result.directions) {
      if (other.id !== direction.id) results.result.engine.rejectProposal(other.proposalId);
    }
    const next = snapshotView(commands.getSnapshot());
    persistDocument(next);
    refreshDocument();
    setNotice(null);
    setRun({
      kind: "applied",
      runId: results.runId,
      message: { direction: direction.lensIndex + 1, lens: direction.lens },
      undo: () => results.result.engine.undoProposal(commands, direction.proposalId),
      revision: applied.value.revision,
      pageId,
    });
  }, [abortRetries, closeResults, commands, pageId, persistDocument, picked, refreshDocument, results, t]);

  const undo = React.useCallback(() => {
    if (run.kind !== "applied") return;
    const undone = run.undo();
    if (!undone.ok) {
      setNotice({ text: t("explore.undoFailed", { message: proposalErrorText(undone.error) }), error: true, detail: undone.error.message });
      refreshDocument();
      return;
    }
    persistDocument(snapshotView(commands.getSnapshot()));
    refreshDocument();
    setNotice({ text: t("explore.undone", { revision: undone.value.revision }), error: false });
    setRun({ kind: "idle" });
  }, [commands, persistDocument, refreshDocument, run, t]);

  const discardAll = React.useCallback(() => {
    if (!results) return;
    abortRetries();
    closeResults();
    for (const direction of results.result.directions) results.result.engine.rejectProposal(direction.proposalId);
    setPicked(null);
    setRun({ kind: "discarded" });
  }, [abortRetries, closeResults, results]);

  const discardOne = React.useCallback(
    (direction: ExploreDirection) => {
      results?.result.engine.rejectProposal(direction.proposalId);
      closeAiRuns([direction.taskId]);
      setDiscarded((previous) => new Set([...previous, direction.id]));
      setPicked((current) => (current === direction.id ? null : current));
    },
    [results],
  );

  const running = run.kind === "running";
  const asked = results !== null && !editing;
  const parts = mode !== "directions" ? "" : ["task", ...(results ? ["directions", ...(results.result.comparison && results.result.directions.length > 0 ? ["compare"] : []), ...(live.length >= 2 ? ["merge"] : [])] : [])].join(" ");
  React.useEffect(() => onParts(parts ? (parts.split(" ") as ExplorePart[]) : []), [onParts, parts]);
  React.useEffect(() => () => onParts([]), [onParts]);
  const lensName = (lens: string) => t(LENS_KEY(lens));
  const mergeBranches = React.useMemo(
    () => live.map((direction) => ({ id: direction.id, name: t("explore.card.title", { n: direction.lensIndex + 1, lens: t(LENS_KEY(direction.lens)) }), document: direction.branch.document })),
    [live, t],
  );
  const lensList = EXPLORE_LENSES.slice(0, count).map((lens) => lensName(lens.id)).join(", ");

  const showDocument = React.useCallback(
    (next: Document) => {
      persistDocument(next);
      refreshDocument();
    },
    [persistDocument, refreshDocument],
  );
  const modeProps = { project, profile, document, frames, brief: projectBrief, loadBrief, onDocumentChange: showDocument, ...(loadRenderer ? { loadRenderer } : {}), ...(loadAssets ? { loadAssets } : {}) };

  const taskPart = (
    <div id={PART_ID.task} className="lh-explore-task" role="group" aria-label={t("explore.setup.title")}>
    {asked ? (
      <section className="lh-review-card lh-explore-asked" data-testid="explore-asked">
        <p className="lh-explore-asked-brief" title={brief}>{brief}</p>
        <p className="lh-explore-asked-scope">
          {t("explore.asked.scope", { scope: frames.find((frame) => frame.id === frameId)?.name ?? t("explore.frame.all"), count: results.total })}
        </p>
        <Button
          variant="ghost"
          size="compact"
          onClick={() => {
            flushSync(() => setEditing(true));
            briefField.current?.focus();
          }}
          data-testid="explore-edit"
        >
          {t("explore.asked.edit")}
        </Button>
      </section>
    ) : null}
    <section hidden={asked} className="lh-review-card lh-explore-setup" aria-labelledby="explore-setup-heading" data-testid="explore-setup">
      <h2 id="explore-setup-heading">{t("explore.setup.title")}</h2>
      <p>{t("explore.setup.intro")} <Link to="/settings/connections" data-testid="explore-connections-link">{t("conn.change")}</Link></p>
      <div className="lh-explore-ask">
      <AiUnfinishedPointer document={document} hidden={run.kind === "results" ? run.result.directions.map((direction) => direction.taskId) : []} />
      <div className="lh-inspector-field">
        <label htmlFor={briefId}>{t("explore.brief.label")}</label>
        <textarea
          id={briefId}
          ref={briefField}
          className="lh-inspector-input lh-explore-brief"
          rows={3}
          value={brief}
          placeholder={t("explore.brief.placeholder")}
          onChange={(event) => setBrief(event.currentTarget.value)}
          disabled={running}
        />
      </div>
      <div className="lh-explore-ask-side">
      <div className="lh-explore-fields">
        <div className="lh-inspector-field">
          <label htmlFor={frameSelectId}>{t("explore.frame.label")}</label>
          <select
            id={frameSelectId}
            className="lh-inspector-input"
            title={frames.find((frame) => frame.id === frameId)?.name ?? t("explore.frame.all")}
            value={frameId}
            onChange={(event) => setFrameId(event.currentTarget.value)}
            disabled={running}
          >
            <option value="">{t("explore.frame.all")}</option>
            {frames.map((frame) => (
              <option key={frame.id} value={frame.id}>
                {onePiece(frame.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="lh-inspector-field">
          <label htmlFor={countId}>{t("explore.count.label")}</label>
          <select
            id={countId}
            className="lh-inspector-input"
            value={count}
            onChange={(event) => setCount(Number(event.currentTarget.value))}
            disabled={running}
          >
            {Array.from({ length: EXPLORE_MAX_DIRECTIONS - EXPLORE_MIN_DIRECTIONS + 1 }, (_unused, i) => EXPLORE_MIN_DIRECTIONS + i).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="lh-editor-actions">
        <Button variant="primary" size="comfortable" disabled={running || brief.trim().length === 0} onClick={() => void generate()} data-testid="explore-generate">
          {run.kind === "results" || run.kind === "failed" || run.kind === "cancelled" ? t("explore.regenerate") : t("explore.generate")}
        </Button>
        {running ? (
          <Button variant="ghost" size="comfortable" onClick={cancel} data-testid="explore-cancel">
            {t("ai.cancel")}
          </Button>
        ) : null}
      </div>
      </div>
      </div>
      <ExploreLenses count={count} />
      <AiSentSummary profiles={[profile]} context={context} document={document} asked={brief.trim().length > 0} testId="explore-sent">
        <p className="lh-inspector-hint" data-testid="explore-sent-lenses">
          {t("explore.sent.lenses", { lenses: lensList })}
        </p>
        <p className="lh-inspector-hint" data-testid="explore-permission">
          {t("ai.permission")}
        </p>
      </AiSentSummary>
    </section>
    </div>
  );

  return (
    <div className="lh-explore-workspace" data-testid="explore-workspace" data-asked={(mode === "directions" && asked) || undefined}>
      <fieldset className="lh-explore-modes">
        <legend className="lh-sr-only">{t("explore.mode.label")}</legend>
        {EXPLORE_MODES.map((entry) => {
          const Icon = MODE_ICON[entry];
          return (
            <label key={entry} className="lh-explore-mode">
              <input type="radio" className="lh-sr-only" name={modeId} value={entry} checked={mode === entry} aria-describedby={`${modeId}-${entry}`} onChange={() => setMode(entry)} />
              <Icon size={17} aria-hidden="true" />
              <strong>{t(`explore.mode.${entry}`)}</strong>
              <span id={`${modeId}-${entry}`} aria-hidden="true">{t(`explore.mode.${entry}.body`)}</span>
            </label>
          );
        })}
      </fieldset>
      {mode === "directions" && (results !== null || run.kind === "applied") ? null : (
        <p className="lh-explore-mode-body" aria-hidden="true">{t(`explore.mode.${mode}.body`)}</p>
      )}
      {/* A mode that was opened stays mounted: its results wait while another mode is looked at. */}
      {opened.has("tasks") ? (
        <div hidden={mode !== "tasks"}>
          <ExploreTasks {...modeProps} />
        </div>
      ) : null}
      {opened.has("compare") ? (
        <div hidden={mode !== "compare"}>
          <ExploreCompare {...modeProps} />
        </div>
      ) : null}
      <div className={mode === "directions" ? "lh-explore-workspace lh-explore-directions" : undefined} hidden={mode !== "directions"}>
      {run.kind === "applied" ? (
        <section className="lh-review-card" aria-labelledby="explore-applied-heading" data-testid="explore-applied">
          <h2 id="explore-applied-heading">{t("explore.apply.title")}</h2>
          <p role="status">{run.message === "merge"
              ? t("explore.merge.applied", { revision: run.revision })
              : t("explore.applied", { n: run.message.direction, lens: lensName(run.message.lens), revision: run.revision })}</p>
          {revision === run.revision ? (
            <AppliedPicture document={document} revision={revision} pageId={run.pageId} {...(loadRenderer ? { loadRenderer } : {})} {...(loadAssets ? { loadAssets } : {})} />
          ) : null}
          <div className="lh-editor-actions">
            <Button variant="ghost" size="comfortable" onClick={undo} disabled={revision !== run.revision} data-testid="explore-undo">
              {t("explore.undo")}
            </Button>
            <Link className="lh-button lh-button--ghost lh-button--comfortable" to="../design" relative="path">
              {t("plan.openScreen")}
            </Link>
          </div>
        </section>
      ) : null}
      {taskPart}

      {run.kind === "idle" ? <ExploreStart project={project} {...(loadRenderer ? { loadRenderer } : {})} /> : null}

      {run.kind === "running" ? <ProgressPanel backoffs={backoffs} statuses={run.statuses} total={run.total} lensName={lensName} /> : null}

      {run.kind === "cancelled" ? (
        <p role="status" className="lh-inspector-status" data-testid="explore-cancelled">
          {t("explore.cancelled")}
        </p>
      ) : null}
      {run.kind === "discarded" ? (
        <p role="status" className="lh-inspector-status" data-testid="explore-discarded">
          {t("explore.discardedAll")}
        </p>
      ) : null}
      {run.kind === "failed" ? <FailureAlert failure={run.failure} testId="explore-error" onUnlocked={() => setRun({ kind: "idle" })} /> : null}
      {run.kind === "failed" && run.failure.briefConflict ? (
        <AiRequestConflict conflict={run.failure.briefConflict} disabled={false} onSend={(command) => void generate({ brief: command ?? brief })} />
      ) : null}
      {notice ? (
        <div role={notice.error ? "alert" : "status"} className={notice.error ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"} data-testid="explore-notice">
          {notice.text}
          {notice.detail ? <TechnicalDetails text={notice.detail} /> : null}
        </div>
      ) : null}

      {results ? (
        <ResultsPanel
          baseDocument={baseDocument!}
          runId={results.runId}
          result={results.result}
          total={results.total}
          previews={previews}
          picked={picked}
          discarded={discarded}
          stale={stale}
          currentRevision={revision}
          onPick={setPicked}
          onDiscard={discardOne}
          onDiscardAll={discardAll}
          onApply={apply}
          blocked={verdict.blocked}
          briefConflicts={<AiResultConflicts verdict={verdict} onVariant={() => void keepCompliant()} />}
          onRegenerate={() => void generate()}
          onUnlocked={() => setRun({ kind: "idle" })}
          lensName={lensName}
          liveCount={live.length}
          retrying={retrying}
          backoffs={backoffs}
          onRetry={(index) => void retry(index)}
          onCancelRetry={cancelRetry}
          merge={
            live.length >= 2 ? (
              <MergePanel
                key={results.runId}
                titled={false}
                runId={results.runId}
                board={results.result.board}
                branches={mergeBranches}
                pageId={pageId}
                stale={stale}
                pictures={Object.fromEntries(live.map((direction) => [direction.id, previews[previewKeyOf(results.runId, direction)]]))}
                brief={projectBrief}
                onApply={(selections) => void applyMerge(selections)}
                {...(loadRenderer ? { loadRenderer } : {})}
                {...(loadAssets ? { loadAssets } : {})}
              />
            ) : null
          }
        />
      ) : null}
      </div>
    </div>
  );
}

function FailureAlert({ failure, testId, onUnlocked }: { failure: AiFailure; testId: string; onUnlocked?: () => void }) {
  const { t } = useI18n();
  const detail = aiFailureDetail(failure);
  return (
    <>
      <div
        role={failure.kind === "cancelled" ? "status" : "alert"}
        data-testid={testId}
        data-failure={failure.kind}
        className={failure.kind === "cancelled" ? "lh-inspector-status" : "lh-inspector-status lh-inspector-status--error"}
      >
        {aiFailureText(t, failure)}
        {failure.kind !== "cancelled" && detail ? <TechnicalDetails text={detail} /> : null}
      </div>
      {failure.kind === "vault_locked" ? <VaultUnlockPrompt {...(onUnlocked ? { onUnlocked } : {})} /> : null}
    </>
  );
}

function ProgressPanel({
  backoffs,
  statuses,
  total,
  lensName,
}: {
  backoffs: Record<string, BackoffWait | null>;
  statuses: Record<string, ExploreDirectionStatus>;
  total: number;
  lensName: (lens: string) => string;
}) {
  const { t } = useI18n();
  const done = Object.values(statuses).filter((status) => status === "done").length;
  return (
    <section className="lh-review-card" aria-labelledby="explore-progress-heading" data-testid="explore-running">
      <h2 id="explore-progress-heading">{t("explore.progress.title")}</h2>
      <p role="status" className="lh-inspector-status" data-testid="explore-progress-summary">
        {t("explore.progress.summary", { done, total })}
      </p>
      <ul className="lh-explore-progress" aria-label={t("explore.progress.aria")}>
        {Array.from({ length: total }, (_unused, index) => {
          const id = directionId(index);
          const status = statuses[id] ?? "queued";
          return (
            <li key={id} data-direction={id} data-status={status}>
              <strong>{t("explore.card.title", { n: index + 1, lens: lensName(EXPLORE_LENSES[index % EXPLORE_LENSES.length]!.id) })}</strong>
              {" · "}
              <span>{t(`explore.status.${status}` as MessageKey)}</span>
              <span role="status" data-testid={`explore-backoff-${id}`}>
                {status === "running" && backoffs[id] ? <> {"· "}<AiBackoffText wait={backoffs[id]!} /></> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const STATUS_KEY = {
  unchanged: "explore.compare.unchanged",
  added: "explore.compare.added",
  removed: "explore.compare.removed",
  modified: "explore.compare.modified",
} as const;

/** One row for each changed field: its value in the document now and in every direction. */
function ComparisonTable({ board, comparison, directions, lensName, base }: { board: ExplorationBoard; comparison: ExplorationComparison; directions: ExploreDirection[]; lensName: (lens: string) => string; base: Document }) {
  const { t } = useI18n();
  const names = React.useMemo(() => nameLookup([base, ...directions.map((direction) => direction.branch.document)]), [base, directions]);
  const fieldLabel = useFieldLabel(base);
  const changed = React.useMemo(() => new Map(directions.map((direction) => [direction.id, board.listBranchChanges(direction.id)])), [board, directions]);
  const rows = [...comparison.nodes, ...comparison.tokens]
    .filter((row) => row.changed_by.length > 0)
    .flatMap((row) => {
      const fields = new Set([...changed.values()].flatMap((list) => list.filter((change) => change.target_id === row.id).map((change) => change.field)));
      return (fields.size > 0 ? [...fields] : [null]).map((field) => ({ row, field }));
    });
  const rowKeys = new Set(rows.map(({ row, field }) => `${row.id}#${field}`));
  const otherChanges = new Map([...changed.values()].flat()
    .filter((change) => !rowKeys.has(`${change.target_id}#${change.field}`))
    .map((change) => [change.key, change]));
  if (rows.length === 0 && otherChanges.size === 0) return <p className="lh-inspector-hint">{t("explore.compare.empty")}</p>;
  const now = (row: (typeof rows)[number]["row"], field: string | null) => {
    const value = field ? valueOf(t, base, row.id, field) : null;
    return value ? <ChangeValue value={value} /> : t("explore.compare.now");
  };
  return (
    <div className="lh-explore-table-wrap">
      <table className="lh-explore-table" data-testid="explore-compare-table">
        <caption>{t("explore.compare.caption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("explore.compare.element")}</th>
            <th scope="col">{t("explore.compare.before")}</th>
            {directions.map((direction) => (
              <th scope="col" key={direction.id}>
                {t("explore.card.title", { n: direction.lensIndex + 1, lens: lensName(direction.lens) })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, field }) => (
            <tr key={`${row.kind}:${row.id}:${field}`} data-row-id={row.id} data-field={field ?? undefined}>
              <th scope="row">
                <span className="lh-explore-name">{subjectName(t, names, row.id, row.kind === "node" ? "layer" : row.kind)}</span>{" "}
                <span className="lh-explore-kind">{field && !field.startsWith("*") ? fieldLabel(field) : t(`explore.compare.kind.${row.kind}` as MessageKey)}</span>
              </th>
              <td data-label={t("explore.compare.before")} data-status="before">{now(row, field)}</td>
              {directions.map((direction) => {
                const touched = !field || (changed.get(direction.id) ?? []).some((change) => change.target_id === row.id && change.field === field);
                const status = touched ? (row.branches[direction.id]?.status ?? "unchanged") : "unchanged";
                const value = field && status !== "unchanged" && status !== "removed" ? valueOf(t, direction.branch.document, row.id, field) : null;
                return (
                  <td key={direction.id} data-status={status} data-label={t("explore.card.title", { n: direction.lensIndex + 1, lens: lensName(direction.lens) })}>
                    {value && !field?.startsWith("*") ? <ChangeValue value={value} /> : t(STATUS_KEY[status])}
                  </td>
                );
              })}
            </tr>
          ))}
          {[...otherChanges.values()].map((change) => {
            const operation = change.operations[0];
            const name = names.get(change.target_id) || (operation && operationTargetName(t, operation, names, base)) || subjectName(t, names, change.target_id);
            return (
              <tr key={change.key} data-row-id={change.target_id} data-field={change.field}>
                <th scope="row">
                  <span className="lh-explore-name">{name}</span>{" "}
                  <span className="lh-explore-kind">{fieldLabel(change.field, operation)}</span>
                </th>
                <td data-label={t("explore.compare.before")} data-status="before">{t("explore.compare.now")}</td>
                {directions.map((direction) => {
                  const picked = changed.get(direction.id)?.find((item) => item.key === change.key);
                  const kind = picked?.operations[0]?.kind;
                  const status = !picked ? "unchanged" : kind?.startsWith("Delete") || kind?.startsWith("Remove") ? "removed"
                    : kind?.startsWith("Create") || kind?.startsWith("Add") ? "added" : "modified";
                  return <td key={direction.id} data-status={status} data-label={t("explore.card.title", { n: direction.lensIndex + 1, lens: lensName(direction.lens) })}>{t(STATUS_KEY[status])}</td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ResultsPanel({
  baseDocument,
  runId,
  result,
  total,
  previews,
  picked,
  discarded,
  stale,
  currentRevision,
  onPick,
  onDiscard,
  onDiscardAll,
  onApply,
  blocked,
  briefConflicts,
  onRegenerate,
  onUnlocked,
  lensName,
  liveCount,
  retrying,
  backoffs,
  onRetry,
  onCancelRetry,
  merge,
}: {
  baseDocument: Document;
  runId: number;
  result: ExploreSuccess;
  total: number;
  previews: Record<string, DirectionPreviewState>;
  picked: string | null;
  discarded: ReadonlySet<string>;
  stale: boolean;
  currentRevision: number;
  onPick: (id: string | null) => void;
  onDiscard: (direction: ExploreDirection) => void;
  onDiscardAll: () => void;
  onApply: () => void;
  /** The picked direction may not be applied yet. */
  blocked: boolean;
  briefConflicts: React.ReactNode;
  onRegenerate: () => void;
  onUnlocked: () => void;
  lensName: (lens: string) => string;
  liveCount: number;
  retrying: ReadonlySet<string>;
  backoffs: Record<string, BackoffWait | null>;
  onRetry: (index: number) => void;
  onCancelRetry: (id: string) => void;
  merge: React.ReactNode;
}) {
  const { t } = useI18n();
  const headingId = PART_ID.directions;
  const hintId = React.useId();
  const keepHintId = React.useId();
  const { directions, failures, comparison } = result;
  const drafts = React.useMemo(() => directions.map((direction) => direction.branch.document), [directions]);
  const harder = useHarderToRead(baseDocument, drafts);
  // The results are what the person waited for: on a small screen the page goes to them, on a large one they are in view already.
  const panel = React.useRef<HTMLElement>(null);
  const heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    // The button that was pressed is gone with the form.
    if (window.document.activeElement === window.document.body) heading.current?.focus({ preventScroll: true });
    const view = window.document.getElementById("main")?.clientHeight ?? 0;
    if (view > 0 && panel.current && panel.current.getBoundingClientRect().top > view * 0.5) panel.current.scrollIntoView({ block: "start" });
  }, [runId]);
  const names = React.useMemo(() => nameLookup([...directions.map((direction) => direction.branch.document), baseDocument]), [baseDocument, directions]);
  const differences = React.useMemo(() => new Map(directions.map((direction) => [direction.id, layerDifferences(baseDocument, direction.branch.document)])), [baseDocument, directions]);
  const entries = [
    ...directions.map((direction) => ({ index: direction.lensIndex, direction, failure: null as ExploreDirectionFailure | null })),
    ...failures.map((failure) => ({ index: failure.lensIndex, direction: null as ExploreDirection | null, failure })),
  ].sort((a, b) => a.index - b.index);
  const lensAt = (index: number) => EXPLORE_LENSES[index % EXPLORE_LENSES.length]!.id;
  // The same pictures as on the cards, for the large view and, on a phone, for the switch above the one card that shows.
  const views: ViewerItem[] = [
    { id: "base", name: t("explore.base.title"), short: t("explore.view.base"), alt: t("explore.preview.baseAlt"), state: previews[`${runId}:base`], pickable: false },
    ...entries.map(({ index, direction }) => ({
      id: directionId(index),
      name: t("explore.card.title", { n: index + 1, lens: lensName(lensAt(index)) }),
      short: String(index + 1),
      alt: t("explore.preview.alt", { n: index + 1, lens: lensName(lensAt(index)) }),
      state: direction ? previews[previewKeyOf(runId, direction)] : undefined,
      pickable: direction !== null && !discarded.has(direction.id) && !stale,
    })),
  ];
  const drawn = views.filter((view) => view.state?.status === "ready");
  // The place of a picture has its shape, so nothing of the card goes to the ground around it.
  // A picture still being drawn holds a place of the shape of those that are there.
  const shapes = drawn.map(({ state }) => (state?.status === "ready" ? state.width / Math.max(1, state.height) : SHAPE));
  const ratio = shapes.length > 0 ? Math.min(...shapes) : SHAPE;
  const [shown, setShown] = React.useState(directionId(0));
  const [large, setLarge] = React.useState<string | null>(null);
  const [mark, setMark] = React.useState<string | null>(null);
  const enlarge = (id: string | null, layer: string | null = null) => {
    setLarge(id);
    setMark(layer);
  };
  const picture = (id: string) => {
    const view = views.find((entry) => entry.id === id)!;
    const image = <><PreviewImage state={view.state} alt={view.alt} /><PreviewLeftOut state={view.state} /></>;
    if (view.state?.status !== "ready") return <div className="lh-explore-preview">{image}</div>;
    // A press on the picture does what the button beside the name does; the keyboard and a screen reader have the button.
    return <div className="lh-explore-preview lh-explore-preview--open" title={t("explore.view.enlarge")} onClick={() => { enlargers.current.get(id)?.focus(); enlarge(id); }}>{image}</div>;
  };
  const enlargers = React.useRef(new Map<string, HTMLButtonElement>());
  const enlargeButton = (id: string) => {
    const view = views.find((entry) => entry.id === id)!;
    if (view.state?.status !== "ready") return null;
    const label = t("explore.view.enlargeOf", { name: view.name });
    return (
      <Button ref={(button) => void (button ? enlargers.current.set(id, button) : enlargers.current.delete(id))} variant="icon" size="compact" className="lh-explore-enlarge" aria-haspopup="dialog" aria-label={label} title={t("explore.view.enlarge")} onClick={() => enlarge(id)} data-testid={`explore-enlarge-${id}`}>
        <Maximize2 size={16} aria-hidden="true" />
      </Button>
    );
  };
  const distinctAnchors = new Map<string, string>();
  const identicalTo = new Map<string, string>();
  for (const direction of directions) {
    const first = distinctAnchors.get(direction.branch.content_hash);
    if (first) identicalTo.set(direction.id, first);
    else distinctAnchors.set(direction.branch.content_hash, direction.id);
  }
  const allSharedFailure =
    directions.length === 0 && failures.length > 0 && failures.every((entry) => entry.failure.kind === failures[0]!.failure.kind) ? failures[0]!.failure : null;

  // A phone shows one direction at a time: its answers stand under the card.
  const oneAtATime = useMediaQuery("(max-width: 700px)", false);
  const chosen = picked === null ? undefined : directions.find((direction) => direction.id === picked);
  // The document has no answers: these words stand where the answers of a direction stand.
  const startMark = (
    <div className="lh-explore-card-actions">
      <span className="lh-explore-card-start">{t("explore.base.start")}</span>
    </div>
  );
  // One place decides about all the cards: what is chosen, applying it, and putting all of them away.
  const decision = directions.length > 0 ? (
    <div className="lh-explore-decision" role="group" aria-label={t("explore.decision.aria")} data-testid="explore-decision">
      <p id={hintId} aria-live="polite" data-ready={chosen && !stale && !blocked ? true : undefined}>
        {chosen ? <strong>{t("explore.decision.chosen", { name: t("explore.card.title", { n: chosen.lensIndex + 1, lens: lensName(lensAt(chosen.lensIndex)) }) })}</strong> : null}{" "}
        <span>{t(stale ? "explore.decision.stale" : !chosen ? (liveCount > 0 ? "explore.apply.none" : "explore.decision.empty") : blocked ? "explore.decision.blocked" : "explore.apply.hint")}</span>
      </p>
      <div className="lh-explore-decision-actions">
        {picked === null ? null : (
          <Button
            variant="ghost"
            size="comfortable"
            disabled={stale}
            onClick={() => {
              // This button goes away with the choice; the focus stays with the direction that was chosen.
              panel.current?.querySelector<HTMLInputElement>(`input[name="explore-pick-${runId}"]:checked`)?.focus();
              onPick(null);
            }}
            data-testid="explore-unpick"
          >
            {t("explore.base.unpick")}
          </Button>
        )}
        <Button variant="primary" size="comfortable" disabled={!picked || stale || blocked} aria-describedby={hintId} onClick={onApply} data-testid="explore-apply">
          {t("explore.apply.button")}
        </Button>
      </div>
      <div className="lh-explore-decision-all">
        <Button variant="ghost" size="comfortable" onClick={onDiscardAll} aria-describedby={keepHintId} title={t("explore.discardAll.title")} data-testid="explore-discard-all">
          {t("explore.discardAll")}
        </Button>
        <span id={keepHintId} className="lh-sr-only">{t("explore.discardAll.title")}</span>
      </div>
    </div>
  ) : null;

  return (
    <>
    <section ref={panel} className="lh-review-card lh-explore-results" aria-labelledby={headingId} data-testid="explore-results">
      <div className="lh-explore-results-head">
        <h2 id={headingId} ref={heading} tabIndex={-1}>{t("explore.results.title")}</h2>
      </div>
      {directions.length === 0 ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="explore-all-failed">
          {t("explore.results.allFailed")}
        </p>
      ) : failures.length > 0 ? (
        <p role="status" className="lh-inspector-status" data-testid="explore-partial">
          {t("explore.results.partial", { ok: directions.length, total })}
        </p>
      ) : null}
      {allSharedFailure?.kind === "vault_locked" ? <VaultUnlockPrompt onUnlocked={onUnlocked} /> : null}
      {stale ? (
        <div role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="explore-stale">
          <p>{t("ai.stale", { base: result.baseRevision, current: currentRevision })}</p>
          <Button variant="primary" size="compact" onClick={onRegenerate}>
            {t("ai.staleRegenerate")}
          </Button>
        </div>
      ) : null}
      <ViewerSwitch items={views} shown={shown} onShow={setShown} className="lh-explore-switch" />
      <div className="lh-explore-grid lh-explore-grid--row" role="group" aria-label={t("explore.results.list")} data-cards={entries.length + 1} style={{ "--lh-picture-ratio": ratio } as React.CSSProperties}>
        <article className="lh-explore-card lh-explore-card--base" aria-label={t("explore.base.title")} data-testid="explore-card-base" data-shown={shown === "base" || undefined}>
          <div className="lh-explore-card-head">
            <div className="lh-explore-card-bar">
              <h3>{t("explore.base.title")}</h3>
              {oneAtATime ? null : startMark}
              {enlargeButton("base")}
            </div>
          </div>
          {picture("base")}
          <p className="lh-explore-summary">{t("explore.base.revision", { revision: result.baseRevision })}</p>
          <div className="lh-explore-card-facts">
            <p className="lh-inspector-hint">{t("explore.base.facts")}</p>
          </div>
          {oneAtATime ? startMark : null}
        </article>
        {entries.map(({ index, direction, failure }) => {
          const lens = lensAt(index);
          const inView = shown === directionId(index) || undefined;
          if (failure || !direction) {
            return (
              <article
                key={`f-${index}`}
                className="lh-explore-card lh-explore-card--failed"
                aria-label={t("explore.card.aria", { n: index + 1, lens: lensName(lens) })}
                data-testid={`explore-card-${directionId(index)}`}
                data-state="failed"
                data-shown={inView}
                tabIndex={-1}
              >
                <h3 title={t("explore.card.failedTitle", { n: index + 1, lens: lensName(lens) })}>{t("explore.card.failedTitle", { n: index + 1, lens: lensName(lens) })}</h3>
                <FailureAlert failure={failure!.failure} testId={`explore-failure-${directionId(index)}`} />
                {stale ? (
                  <p className="lh-inspector-hint" data-testid={`explore-retry-stale-${directionId(index)}`}>
                    {t("explore.retry.stale", { base: result.baseRevision, current: currentRevision })}
                  </p>
                ) : null}
                <div className="lh-explore-card-actions">
                  {retrying.has(directionId(index)) ? (
                    <>
                      <span role="status" className="lh-inspector-hint">
                        {backoffs[directionId(index)] ? <AiBackoffText wait={backoffs[directionId(index)]!} /> : t("explore.retry.running", { n: index + 1 })}
                      </span>
                      <Button variant="ghost" size="compact" onClick={() => onCancelRetry(directionId(index))} data-testid={`explore-retry-cancel-${directionId(index)}`}>
                        {t("explore.retry.cancel", { n: index + 1 })}
                      </Button>
                    </>
                  ) : stale ? (
                    <Button variant="ghost" size="compact" onClick={onRegenerate} data-testid={`explore-retry-regenerate-${directionId(index)}`}>
                      {t("explore.retry.regenerate")}
                    </Button>
                  ) : (
                    <Button variant="ghost" size="compact" onClick={() => onRetry(index)} data-testid={`explore-retry-${directionId(index)}`}>
                      {t("explore.retry.button", { n: index + 1 })}
                    </Button>
                  )}
                </div>
              </article>
            );
          }
          const isDiscarded = discarded.has(direction.id);
          const isPicked = picked === direction.id;
          const { modified_ids, added_ids, removed_ids } = direction.branch.diff;
          const counts = ([["modified", modified_ids], ["added", added_ids], ["removed", removed_ids]] as const)
            .filter(([, ids]) => ids.length > 0)
            .map(([part, ids]) => t(`explore.card.diff.${part}`, { count: ids.length }))
            .join(" · ");
          const layers = differences.get(direction.id) ?? [];
          const view = views.find((entry) => entry.id === direction.id);
          const same = identicalTo.get(direction.id);
          const answers = (
            <div className="lh-explore-card-actions">
              <label className="lh-checkbox-row lh-explore-pick">
                <input
                  type="radio"
                  name={`explore-pick-${runId}`}
                  checked={isPicked}
                  disabled={isDiscarded || stale}
                  onChange={() => onPick(direction.id)}
                  data-testid={`explore-pick-${direction.id}`}
                />
                <span>{isPicked ? t("explore.card.picked") : t("explore.card.pick")}{" "}<span className="lh-sr-only">{t("explore.card.pickOf", { n: index + 1 })}</span></span>
              </label>
              {isDiscarded ? (
                <span className="lh-inspector-hint">{t("explore.card.discarded")}</span>
              ) : (
                <Button variant="ghost" size="compact" onClick={() => onDiscard(direction)} aria-label={t("explore.card.discard", { n: index + 1 })} data-testid={`explore-discard-${direction.id}`}>
                  {t("explore.card.discardShort")}
                </Button>
              )}
            </div>
          );
          return (
            <article
              key={direction.id}
              className={["lh-explore-card", isPicked ? "lh-explore-card--picked" : "", isDiscarded ? "lh-explore-card--discarded" : ""].filter(Boolean).join(" ")}
              aria-label={t("explore.card.aria", { n: index + 1, lens: lensName(lens) })}
              data-testid={`explore-card-${direction.id}`}
              data-state={isDiscarded ? "discarded" : isPicked ? "picked" : "ready"}
              data-shown={inView}
              tabIndex={-1}
            >
              <div className="lh-explore-card-head">
                <div className="lh-explore-card-bar">
                  <h3 title={t("explore.card.title", { n: index + 1, lens: lensName(lens) })}>{t("explore.card.title", { n: index + 1, lens: lensName(lens) })}</h3>
                  {oneAtATime ? null : answers}
                  {enlargeButton(direction.id)}
                </div>
              </div>
              {picture(direction.id)}
              <p className="lh-explore-summary">
                {direction.summary ? t("explore.card.summary", { summary: direction.summary }) : t("explore.card.noSummary")}
              </p>
              <AiKeptTexts texts={direction.keptTexts} />
              <div className="lh-explore-card-facts">
                <DirectionChanges
                  before={baseDocument}
                  after={direction.branch.document}
                  differences={layers}
                  counts={counts}
                  complete={layers.length === modified_ids.length + added_ids.length + removed_ids.length}
                  testId={`explore-diff-${direction.id}`}
                />
                <ReadabilityNote
                  issues={harder.get(direction.branch.document)}
                  names={names}
                  title={t("ai.reading.picture")}
                  limit={2}
                  testId={`explore-reading-${direction.id}`}
                  onShow={(id) => (view?.state?.status === "ready" && view.state.boxes?.has(id) ? () => enlarge(direction.id, id) : undefined)}
                />
                {same ? <p className="lh-inspector-hint">{t("explore.card.identical", { other: Number(same.replace("direction-", "")) })}</p> : null}
                <AiSentDecisions taskId={direction.taskId} />
                {isPicked ? briefConflicts : null}
              </div>
              <details className="lh-technical-details">
                <summary>{t("explore.card.ops")}</summary>
                <p className="lh-inspector-hint" data-testid={`explore-tokens-${direction.id}`}>
                  {direction.tokens.kind === "reported"
                    ? t("explore.card.tokensReported", { input: direction.tokens.input, output: direction.tokens.output })
                    : t("explore.card.tokensEstimated", { input: direction.tokens.input })}
                </p>
                <AiTaskCost taskId={direction.taskId} />
                <ol className="lh-proposal-ops">
                  {direction.branch.operations.map((operation, opIndex) => (
                    <li key={opIndex} className="lh-proposal-op">
                      <AiOperationText operation={operation} names={names} before={baseDocument} />
                    </li>
                  ))}
                </ol>
              </details>
              {oneAtATime ? answers : null}
            </article>
          );
        })}
      </div>

      {decision}

      <ExploreViewer items={drawn} shown={large} mark={mark} picked={picked} onShow={setLarge} onPick={onPick} onClose={() => enlarge(null)} />
      </section>

      {comparison && directions.length > 0 ? (
        <section className="lh-review-card lh-explore-compare" aria-labelledby={PART_ID.compare} data-testid="explore-compare">
          <h2 id={PART_ID.compare}>{t("explore.compare.title")}</h2>
          <p className="lh-inspector-hint" data-testid="explore-distinct">
            {comparison.summary.materially_distinct ? t("explore.compare.distinct") : t("explore.compare.notDistinct")}
          </p>
          <ComparisonTable board={result.board} comparison={comparison} directions={directions} lensName={lensName} base={baseDocument} />
        </section>
      ) : null}

      {merge ? (
        <ReviewPart headingId={PART_ID.merge} testId="explore-merge-part" title={t("explore.merge.title")} lead={t("explore.merge.intro")}>
          {merge}
        </ReviewPart>
      ) : null}
    </>
  );
}
