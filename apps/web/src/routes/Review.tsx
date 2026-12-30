import { DesignNodeButton } from "../components/DesignNodeButton.tsx";
import { KeymapSettings } from "../editor/KeymapSettings.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { ClipboardCheck, Languages, Puzzle, ScanEye, Sparkles } from "lucide-react";
import { useInRouterContext } from "react-router-dom";
import { AuditLimits } from "../components/AuditLimits.tsx";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { EnlargePicture } from "../components/PictureDialog.tsx";
import { PagePicture, placeAround, usePagePicture } from "../components/PagePicture.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { proposalErrorText, unexpectedErrorText } from "../i18n/commandErrors.ts";
import { StageLayout } from "../components/StageLayout";
import { collectAuditOptionsAsync } from "../canvas/auditInputs.ts";
import { readFetchedFonts } from "../canvas/rendererAssets.ts";
import { loadCanvasRenderer, loadCanvasWasmBytes } from "../canvas/wasmArtifact.ts";
import type { ReviewAuditReply, ReviewAuditRequest } from "./reviewAuditProtocol.ts";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { useLiveDocument } from "./useLiveDocument.ts";
import { AutoFixPreview, AutoFixResult, useAutoFix } from "./ReviewAutoFix.tsx";
import {
  designReviewRecord,
  manualReviewRecord,
  markDesignReview,
  markManualReview,
  revokeDesignReview,
  revokeManualReview,
} from "./reviewManual.ts";
import { ReviewPart } from "./ReviewPart.tsx";
import { ReviewStressPanel } from "./ReviewStress.tsx";
import { ExtensionsPanel } from "../extensions/ExtensionsPanel.tsx";
import { RequestComparisonView, type RequestComparison } from "./RequestComparisonView.tsx";
import {
  CJK_FONTS,
  EMOJI_FONT,
  type Document,
  type Node,
  type Operation,
  hiddenLayers,
  snapshotView,
} from "@layouthero/core";
import {
  ProposalEngine,
  buildProposalDependencyGraph,
  collectExistingIds,
  type Proposal,
  type ProposalDependencyGraph,
} from "@layouthero/proposal";
import {
  issueKey,
  createScopedReviewAsync,
  listScopes,
  rerunScopeAsync,
  scopedReviewReport,
  throwIfAborted,
  type QualityIssue,
  type QualityReport,
  type QualitySeverity,
  type ScopeInfo,
  type ScopedReviewState,
} from "@layouthero/quality";
import {
  analyzeContextProvenance,
  buildContextPreview,
  comparePreviewToRequest,
  createContextConsentRegistry,
  prepareContextRequest,
  type ContextConsent,
  type ContextConsentRegistry,
  type ContextPreview,
  type ContextTokenFacts,
} from "@layouthero/task-composer";
import {
  computeTaskCost,
} from "@layouthero/provider";
import {
  DEFAULT_PREFERENCES,
  resetPreferences,
  updatePreferences,
  usePreferences,
} from "../preferences";
import { SettingsNav } from "./SettingsNav.tsx";
import { LayoutStressToggle, LocaleSelect } from "../i18n/LocaleSelect.tsx";
import { localeTag, onePiece, stateLabel, useI18n, type MessageKey } from "../i18n/index.ts";
import { ruleName } from "../i18n/ruleName.ts";
import { findingFixText, findingText, namesInText } from "../i18n/engineMessages.ts";
import { Link } from "react-router-dom";
import {
  activeAiProfile,
  useAiProfiles,
} from "../ai/aiProfiles.ts";
import { AiConnectionState, AiNoProviderText } from "../ai/AiProfileState.tsx";
import { nestedPrivateLayerIds, privateRootIds, runAiProposal, type AiFailureKind, type AiRunStage } from "../ai/aiPipeline.ts";
import { AiRequestConflict, AiResultConflicts } from "../ai/AiBriefConflict.tsx";
import { useAiBrief, useAiBriefVerdict, useSessionBriefLoader, type AiBriefConflict } from "../ai/aiBrief.ts";
import { AiSentDecisions } from "../ai/AiDecisions.tsx";
import { AiTaskCost, totalCostText, useAiTaskBill } from "../ai/AiTaskCost.tsx";
import { AiUnfinishedPointer } from "../ai/AiUnfinishedRuns.tsx";
import { closeAiRuns } from "../ai/aiRuns.ts";
import { AiRequestPreview, tokenFactsText } from "../ai/AiRequestPreview.tsx";
import { AiBudgetControl } from "../ai/AiBudgetControl.tsx";
import { AiRunProgress } from "../ai/AiRunProgress.tsx";
import { AiLayerDiff, AiRenderDiff } from "../ai/AiRenderDiff.tsx";
import { AiOperationText } from "../ai/AiOperationText.tsx";
import { AiKeptTexts } from "../ai/AiKeptTexts.tsx";
import type { KeptText } from "../ai/aiTextGuard.ts";
import { fieldNames } from "../ai/AiOperationText.tsx";
import { nameLookup, subjectName } from "../ai/changeNames.ts";
import { AiStaleConflict } from "../ai/AiStaleConflict.tsx";
import type { PreviewAssetLoader } from "../ai/explorePreview.ts";
import { AiBackoffText } from "../ai/AiBackoffText.tsx";
import type { BackoffWait } from "@layouthero/provider";
import { aiFailureDetail, aiFailureText } from "../ai/aiFailureText.ts";
import { VaultUnlockPrompt } from "../secrets/VaultUnlockPrompt.tsx";
import { keepFontFile, keptCjkFont, keptEmojiFont, keptFontFile } from "@layouthero/renderer";

export const Review: React.FC<{ auditRunner?: QualityAuditRunner }> = ({ auditRunner }) => {
  const project = React.useContext(LocalProjectContext);
  const { t } = useI18n();
  if (project) return <ReviewWorkspace project={project} auditRunner={auditRunner} />;
  return (
    <StageLayout name="review" title={t("nav.stage.review")} subtitle={t("review.subtitle")}>
      <div className="lh-review-grid">
        <article className="lh-review-card">
          <h2>{t("review.audit.title")}</h2>
          <p>{t("review.audit.body")}</p>
          <p className="lh-hint">{t("review.audit.noProjectHint")}</p>
        </article>
        <article className="lh-review-card">
          <h2>{t("review.findings.title")}</h2>
          <p>{t("review.findings.body")}</p>
          <p className="lh-hint">{t("review.findings.noProjectHint")}</p>
        </article>
        <article className="lh-review-card">
          <h2>{t("review.approvals.title")}</h2>
          <p>{t("review.approvals.body")}</p>
          <p className="lh-hint">{t("review.approvals.noProjectHint")}</p>
        </article>
      </div>
    </StageLayout>
  );
};

function ReviewWorkspace({ project, auditRunner }: { project: LocalProject; auditRunner?: QualityAuditRunner }) {
  const { t } = useI18n();
  const [document, refreshDocument] = useLiveDocument(project);
  const quality = useQualityAudit(project, document.manifest.revision, refreshDocument, auditRunner);
  const [excluded, setExcluded] = React.useState<string[]>(() => privateRootIds(document));
  const running = quality.audit.status === "loading";
  // The audit runs by itself when the page opens: running it again is the main thing to do only after a change.
  const current = quality.audit.report?.revision === document.manifest.revision;
  return (
    <StageLayout
      name="review"
      title={t("nav.stage.review")}
      subtitle={t("review.subtitle")}
      actions={
        <Button
          variant={current ? "ghost" : "primary"}
          size="comfortable"
          disabled={running}
          data-testid="quality-audit-run"
          onClick={() => void quality.runAudit()}
        >
          {running ? t("review.audit.running") : t("review.audit.run")}
        </Button>
      }
      nav={[
        { targetId: "quality-audit-heading", label: t("review.audit.title"), short: t("review.nav.audit"), icon: ClipboardCheck },
        { targetId: "stress-check-heading", label: t("review.stress.title"), short: t("review.nav.stress"), icon: Languages },
        { targetId: "context-preview-heading", label: t("review.context.title"), short: t("review.nav.context"), icon: ScanEye },
        { targetId: "ai-approval-heading", label: t("review.ai.title"), short: t("review.nav.ai"), icon: Sparkles },
        { targetId: "extensions-heading", label: t("ext.title"), icon: Puzzle },
      ]}
    >
      <div className="lh-review-workspace">
        <QualityAuditPanel project={project} document={document} quality={quality} onDocumentChange={refreshDocument} />
        <ReviewStressPanel project={project} document={document} />
        <ContextPreviewPanel project={project} document={document} excluded={excluded} setExcluded={setExcluded} />
        <AiApprovalPanel project={project} document={document} excluded={excluded} onDocumentChange={refreshDocument} />
        <ExtensionsPanel project={project} document={document} onDocumentChange={refreshDocument} />
      </div>
    </StageLayout>
  );
}

/* -------------------------------------------------------------------------- */
/* Quality audit (M4-01 / C4-01)                                              */
/* -------------------------------------------------------------------------- */

interface QualityAuditState {
  status: "idle" | "loading" | "ready" | "error";
  report: QualityReport | null;
  error: string | null;
  /** Developer text of the failure, shown only inside a closed technical disclosure. */
  detail?: string | null;
  /** Per-scope results: which frame's findings were computed from which inputs (M6-03.02). */
  scoped?: ScopedReviewState | null;
  /** Whether the engine of the canvas measured the texts for this report. */
  measured?: boolean;
}

interface QualityAuditController {
  audit: QualityAuditState;
  /** Run the full audit; resolves with the new report (null when it failed). */
  runAudit: () => Promise<QualityReport | null>;
  /** Re-run one scope (a frame, the page level, ...) against the current document. */
  rerunScopeAudit: (scopeKey: string) => Promise<void>;
}

function issueNodeIds(issue: QualityIssue): string[] {
  if (issue.nodeIds && issue.nodeIds.length > 0) return issue.nodeIds.map((id) => id.value);
  if (issue.nodeId) return [issue.nodeId.value];
  return [];
}

const findingKey = (issue: QualityIssue, index: number): string =>
  `${issue.ruleId}:${issueNodeIds(issue).join(",") || issue.tokenId?.value || "doc"}:${issue.message}:${index}`;

/** Layer name for a node id: the authored name, or an explicit placeholder. Never the raw id. */
function layerNameIndex(document: Document): Map<string, string> {
  const names = new Map<string, string>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) names.set(node.id.value, node.name.trim());
  }
  return names;
}

function layerPageIndex(document: Document): Map<string, string> {
  const pages = new Map<string, string>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) pages.set(node.id.value, page.id.value);
  }
  return pages;
}

/** After this long without a result, something is stuck (a download that hangs), and the other parts are shown anyway. */
const STUCK_MS = 60_000;

export interface QualityAuditRunner {
  runFull(
    document: Document,
    assetHashes: string[] | undefined,
    signal: AbortSignal,
    fontAssets?: ReadonlyArray<{ sha256: string; bytes: Uint8Array }>,
  ): Promise<{ scoped: ScopedReviewState; measured: boolean }>;
  rerunScope(
    state: ScopedReviewState,
    document: Document,
    scopeKey: string,
    assetHashes: string[] | undefined,
    signal: AbortSignal,
    fontAssets?: ReadonlyArray<{ sha256: string; bytes: Uint8Array }>,
  ): Promise<{ scoped: ScopedReviewState; measured: boolean }>;
}

function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException
    ? cause.name === "AbortError"
    : cause instanceof Error && cause.name === "AbortError";
}

function workerFontMessages(
  document: Document,
  fontAssets?: ReadonlyArray<{ sha256: string; bytes: Uint8Array }>,
): ReviewAuditRequest[] {
  const sentFonts = new Set<string>();
  const messages: ReviewAuditRequest[] = [];
  for (const { sha256, bytes } of fontAssets ?? []) {
    if (sentFonts.has(sha256)) continue;
    sentFonts.add(sha256);
    messages.push({ type: "font", sha256, bytes });
  }
  for (const { sha256 } of document.fonts ?? []) {
    if (sentFonts.has(sha256)) continue;
    const bytes = keptFontFile(sha256);
    if (!bytes) continue;
    sentFonts.add(sha256);
    messages.push({ type: "font", sha256, bytes });
  }
  if (document.script_fonts?.emoji && !sentFonts.has("emoji")) {
    const bytes = keptEmojiFont();
    if (bytes) {
      sentFonts.add("emoji");
      messages.push({ type: "emoji-font", sha256: EMOJI_FONT.sha256, bytes });
    }
  }
  for (const font of document.script_fonts?.cjk ? CJK_FONTS : []) {
    const key = `cjk:${font.language}:${font.weight}:${font.sha256}`;
    if (sentFonts.has(key)) continue;
    const bytes = keptCjkFont(font);
    if (!bytes) continue;
    sentFonts.add(key);
    messages.push({ type: "cjk-font", language: font.language, weight: font.weight, sha256: font.sha256, bytes });
  }
  return messages;
}

async function runFallbackFull(
  document: Document,
  assetHashes: string[] | undefined,
  signal: AbortSignal,
): Promise<{ scoped: ScopedReviewState; measured: boolean }> {
  const options = await collectAuditOptionsAsync(document, assetHashes, loadCanvasRenderer, { signal });
  throwIfAborted(signal);
  const scoped = await createScopedReviewAsync(document, options, { signal });
  return { scoped, measured: Boolean(options.layoutProjections) };
}

async function runFallbackScope(
  state: ScopedReviewState,
  document: Document,
  scopeKey: string,
  assetHashes: string[] | undefined,
  signal: AbortSignal,
): Promise<{ scoped: ScopedReviewState; measured: boolean }> {
  const options = await collectAuditOptionsAsync(document, assetHashes, loadCanvasRenderer, { signal });
  throwIfAborted(signal);
  const scoped = await rerunScopeAsync(state, document, scopeKey, options, { signal });
  return { scoped, measured: Boolean(options.layoutProjections) };
}

/**
 * Runs Review's quality audit in a Web Worker when available so layout never blocks the page; falls back to
 * cooperative yielding. A worker lives for one run: it holds an engine and the whole document.
 */
function createDefaultAuditRunner(): QualityAuditRunner {
  let nextRun = 0;

  const dispatchWorker = async (
    document: Document,
    signal: AbortSignal,
    fontAssets: ReadonlyArray<{ sha256: string; bytes: Uint8Array }> | undefined,
    buildPayload: (run: number) => ReviewAuditRequest,
  ): Promise<{ scoped: ScopedReviewState; measured: boolean } | null> => {
    if (typeof Worker === "undefined") return null;
    let wasmBytes: Uint8Array;
    try {
      wasmBytes = await loadCanvasWasmBytes(signal);
      await readFetchedFonts(document);
    } catch {
      // No engine bytes: the cooperative path on this thread judges by authored geometry.
      throwIfAborted(signal);
      return null;
    }
    throwIfAborted(signal);
    let active: Worker;
    try {
      active = new Worker(new URL("./reviewAudit.worker.ts", import.meta.url), { type: "module" });
    } catch {
      return null;
    }
    const run = (nextRun += 1);
    return new Promise<{ scoped: ScopedReviewState; measured: boolean } | null>((resolve, reject) => {
      const end = () => {
        signal.removeEventListener("abort", onAbort);
        active.removeEventListener("message", onMessage);
        active.removeEventListener("error", onBroken);
        active.removeEventListener("messageerror", onBroken);
        active.terminate();
      };
      const onAbort = () => {
        end();
        reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      };
      const onMessage = (event: MessageEvent<ReviewAuditReply>) => {
        const reply = event.data;
        if (reply.run !== run) return;
        end();
        if (reply.type === "failed") reject(new Error(reply.message));
        else resolve(reply.type === "ready" ? { scoped: reply.scoped, measured: reply.measured } : null);
      };
      const onBroken = () => {
        end();
        resolve(null);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      active.addEventListener("message", onMessage);
      active.addEventListener("error", onBroken);
      active.addEventListener("messageerror", onBroken);
      try {
        active.postMessage({ type: "init", wasmBytes } satisfies ReviewAuditRequest);
        for (const msg of workerFontMessages(document, fontAssets)) active.postMessage(msg);
        active.postMessage(buildPayload(run));
      } catch {
        onBroken();
      }
    });
  };

  return {
    async runFull(document, assetHashes, signal, fontAssets) {
      const viaWorker = await dispatchWorker(document, signal, fontAssets, (run) => ({
        type: "full",
        run,
        document,
        assetHashes,
      }));
      if (viaWorker) return viaWorker;
      throwIfAborted(signal);
      return runFallbackFull(document, assetHashes, signal);
    },
    async rerunScope(state, document, scopeKey, assetHashes, signal, fontAssets) {
      const viaWorker = await dispatchWorker(document, signal, fontAssets, (run) => ({
        type: "scope",
        run,
        state,
        document,
        scopeKey,
        assetHashes,
      }));
      if (viaWorker) return viaWorker;
      throwIfAborted(signal);
      return runFallbackScope(state, document, scopeKey, assetHashes, signal);
    },
  };
}

const defaultAuditRunner = createDefaultAuditRunner();

/** Quality audit state and runner. Lives above the panel so the title bar can own the run button. */
function useQualityAudit(
  project: LocalProject,
  liveRevision: number,
  onSyncDocument: () => void,
  injectedRunner?: QualityAuditRunner,
): QualityAuditController {
  const { commands, session } = project;
  const { t } = useI18n();
  const [audit, setAudit] = React.useState<QualityAuditState>({
    status: "idle",
    report: null,
    error: null,
  });
  const runner = injectedRunner ?? defaultAuditRunner;
  const scopedRef = React.useRef<ScopedReviewState | null>(null);
  scopedRef.current = audit.scoped ?? null;

  // The audit may finish after the view unmounts; never set state or keep working then.
  const mounted = React.useRef(true);
  const activeRunRef = React.useRef<{ id: number; controller: AbortController; revision: number; again: () => void } | null>(null);
  const runCounterRef = React.useRef(0);
  // The newest of the two checks, for the one that starts again after an edit.
  const runAuditRef = React.useRef<() => Promise<unknown>>(async () => null);
  const rerunScopeRef = React.useRef<(scopeKey: string) => Promise<void>>(async () => {});

  const cancelActiveRun = React.useCallback(() => {
    const active = activeRunRef.current;
    if (!active) return;
    activeRunRef.current = null;
    active.controller.abort();
  }, []);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelActiveRun();
    };
  }, [cancelActiveRun]);

  // If the document is edited while a check is running, the old run ends without a result and the same
  // check starts again: what was asked for is a result of the document as it is.
  const cancelIfEdited = React.useCallback(() => {
    const active = activeRunRef.current;
    if (!active) return;
    if (commands.getRevision() === active.revision) return;
    cancelActiveRun();
    if (mounted.current) active.again();
  }, [cancelActiveRun, commands]);

  React.useEffect(() => {
    cancelIfEdited();
  }, [cancelIfEdited, liveRevision]);

  React.useEffect(() => {
    if (typeof session.subscribe !== "function") return;
    return session.subscribe(cancelIfEdited);
  }, [cancelIfEdited, session]);

  /** Assets of the current document, checked against cancellation. */
  const collectInputs = React.useCallback(
    async (
      signal: AbortSignal,
    ): Promise<{
      current: Document;
      assetHashes: string[] | undefined;
      fontAssets: Array<{ sha256: string; bytes: Uint8Array }>;
    }> => {
      let assetHashes: string[] | undefined;
      const fontAssets: Array<{ sha256: string; bytes: Uint8Array }> = [];
      if (typeof session.listAssets === "function") {
        const listed = await session.listAssets();
        throwIfAborted(signal);
        if (!listed.ok) {
          throw new Error(listed.error.message);
        }
        assetHashes = listed.value.assets.map((asset) => asset.sha256);
        for (const asset of listed.value.assets) {
          if (asset.mimeType.startsWith("font/")) {
            // Kept here too: the check without a worker and the delivery gate measure with the same files.
            keepFontFile(asset.sha256, asset.bytes);
            fontAssets.push({ sha256: asset.sha256, bytes: asset.bytes });
          }
        }
      }
      const current = snapshotView(commands.getSnapshot());
      return { current, assetHashes, fontAssets };
    },
    [commands, session],
  );

  const failed = React.useCallback(
    (cause: unknown, runId: number) => {
      if (isAbortError(cause) || !mounted.current || activeRunRef.current?.id !== runId) return;
      activeRunRef.current = null;
      const detail = cause instanceof Error ? cause.message : String(cause);
      setAudit((prev) => ({
        ...prev,
        status: "error",
        error: t(prev.report ? "review.audit.failedKeep" : "review.audit.failed"),
        detail,
      }));
    },
    [t],
  );

  const runAudit = React.useCallback(async (): Promise<QualityReport | null> => {
    cancelActiveRun();
    const runId = (runCounterRef.current += 1);
    const controller = new AbortController();
    const startedRevision = commands.getRevision();
    activeRunRef.current = { id: runId, controller, revision: startedRevision, again: () => void runAuditRef.current() };
    setAudit((prev) => ({ ...prev, status: "loading", error: null, detail: null }));
    try {
      const { current, assetHashes, fontAssets } = await collectInputs(controller.signal);
      if (controller.signal.aborted || !mounted.current || activeRunRef.current?.id !== runId) return null;
      if (commands.getRevision() !== startedRevision || current.manifest.revision !== startedRevision) {
        cancelIfEdited();
        return null;
      }
      const { scoped, measured } = await runner.runFull(current, assetHashes, controller.signal, fontAssets);
      if (controller.signal.aborted || !mounted.current || activeRunRef.current?.id !== runId) return null;
      if (commands.getRevision() !== current.manifest.revision) {
        cancelIfEdited();
        return null;
      }
      activeRunRef.current = null;
      onSyncDocument();
      const report = scopedReviewReport(scoped, current);
      setAudit({
        status: "ready",
        report,
        error: null,
        detail: null,
        scoped,
        measured,
      });
      return report;
    } catch (cause) {
      failed(cause, runId);
      return null;
    }
  }, [cancelActiveRun, cancelIfEdited, collectInputs, commands, failed, onSyncDocument, runner]);

  const rerunScopeAudit = React.useCallback(
    async (scopeKey: string) => {
      const prevScoped = scopedRef.current;
      if (!prevScoped) return;
      cancelActiveRun();
      const runId = (runCounterRef.current += 1);
      const controller = new AbortController();
      const startedRevision = commands.getRevision();
      activeRunRef.current = { id: runId, controller, revision: startedRevision, again: () => void rerunScopeRef.current(scopeKey) };
      setAudit((prev) => ({ ...prev, status: "loading", error: null, detail: null }));
      try {
        const { current, assetHashes, fontAssets } = await collectInputs(controller.signal);
        if (controller.signal.aborted || !mounted.current || activeRunRef.current?.id !== runId) return;
        if (commands.getRevision() !== startedRevision || current.manifest.revision !== startedRevision) {
          cancelIfEdited();
          return;
        }
        const { scoped, measured } = await runner.rerunScope(
          prevScoped,
          current,
          scopeKey,
          assetHashes,
          controller.signal,
          fontAssets,
        );
        if (controller.signal.aborted || !mounted.current || activeRunRef.current?.id !== runId) return;
        if (commands.getRevision() !== current.manifest.revision) {
          cancelIfEdited();
          return;
        }
        activeRunRef.current = null;
        onSyncDocument();
        setAudit({
          status: "ready",
          report: scopedReviewReport(scoped, current),
          error: null,
          detail: null,
          scoped,
          measured,
        });
      } catch (cause) {
        failed(cause, runId);
      }
    },
    [cancelActiveRun, cancelIfEdited, collectInputs, commands, failed, runner],
  );

  runAuditRef.current = runAudit;
  rerunScopeRef.current = rerunScopeAudit;

  React.useEffect(() => {
    void runAudit();
  }, [runAudit]);

  return { audit, runAudit, rerunScopeAudit };
}


const FINDING_BATCH = 50;

function QualityAuditPanel({
  project,
  document,
  quality,
  onDocumentChange,
}: {
  project: LocalProject;
  document: Document;
  quality: QualityAuditController;
  onDocumentChange: (next: Document) => void;
}) {
  const { audit, rerunScopeAudit } = quality;
  const { t, tCount, locale } = useI18n();
  const [reviewError, setReviewError] = React.useState<string | null>(null);
  const autoFix = useAutoFix({
    project,
    document,
    audit: { status: audit.status, report: audit.report, rerun: quality.runAudit },
    onDocumentChange,
  });
  const inRouter = useInRouterContext();
  const [severity, setSeverity] = React.useState<"all" | QualitySeverity>("all");
  const [rule, setRule] = React.useState<string>("all");
  const [selectedFinding, setSelectedFinding] = React.useState<string | null>(null);
  const nameIdBase = React.useId();

  const report = audit.report;
  const issues = report?.issues ?? [];
  const rules = React.useMemo(
    () => Array.from(new Set(issues.map((issue) => issue.ruleId))).sort(),
    [issues],
  );
  const filtered = React.useMemo(
    () =>
      issues.filter(
        (issue) =>
          (severity === "all" || issue.severity === severity) &&
          (rule === "all" || issue.ruleId === rule),
      ),
    [issues, rule, severity],
  );
  // A long list arrives in batches, so that one commit never freezes a slow machine. Another filter starts at the
  // first batch again. A new report of the same list keeps what stands, with the focus and the scroll position in it.
  const listKey = `${severity}:${rule}`;
  const [batches, setBatches] = React.useState({ listKey, count: FINDING_BATCH });
  if (batches.listKey !== listKey) setBatches({ listKey, count: FINDING_BATCH });
  const renderedCount = batches.listKey === listKey ? batches.count : FINDING_BATCH;
  const findingsReady = renderedCount >= filtered.length;
  React.useEffect(() => {
    if (findingsReady) return;
    const timer = window.setTimeout(() => setBatches({ listKey, count: renderedCount + FINDING_BATCH }), 0);
    return () => window.clearTimeout(timer);
  }, [findingsReady, listKey, renderedCount]);
  const visibleFindings = findingsReady ? filtered : filtered.slice(0, renderedCount);
  const counts = React.useMemo(() => {
    const result: Record<QualitySeverity, number> = { error: 0, warning: 0, info: 0 };
    // An accepted VALUE_NOT_LINKED finding is settled: it is not counted in the tiles.
    for (const issue of issues) {
      if (issue.ruleId === "VALUE_NOT_LINKED" && designReviewRecord(document, issue)) continue;
      result[issue.severity] += 1;
    }
    return result;
  }, [issues, document]);
  const layerNames = React.useMemo(() => layerNameIndex(document), [document]);
  const layerPages = React.useMemo(() => layerPageIndex(document), [document]);
  const firstPageId = document.manifest.pages[0]?.id.value ?? null;
  const pageOfNode = (nodeId: string) => layerPages.get(nodeId) ?? firstPageId;
  // A layer inside a component is on no page: it is named with its component.
  const componentLayers = React.useMemo(() => {
    const layers = new Map<string, { name: string; component: string }>();
    for (const component of document.components) {
      for (const node of component.nodes) layers.set(node.id.value, { name: node.name.trim(), component: component.name });
    }
    return layers;
  }, [document.components]);
  const layerName = (nodeId: string) => {
    const name = layerNames.get(nodeId);
    if (name !== undefined) return name ? onePiece(name) : t("review.layer.unnamed");
    const inside = componentLayers.get(nodeId);
    if (!inside) return t("review.layer.missing");
    return t("assets.usage", { layer: inside.name ? onePiece(inside.name) : t("review.layer.unnamed"), container: onePiece(inside.component) });
  };
  /** Finding text with the id of every known layer replaced by its name. */
  const readableMessage = (message: string) =>
    namesInText(message, (id) => (layerNames.has(id) || componentLayers.has(id) ? layerName(id) : undefined));
  // D45 + M6-03.02: stale follows the live store (any source: canvas, undo, import), per scope. A frame
  // whose layers, tokens and components did not change keeps its result; only changed scopes go stale.
  const scopes = React.useMemo<ScopeInfo[]>(() => {
    if (!audit.scoped) return [];
    if (audit.scoped.revision === document.manifest.revision) {
      return Object.keys(audit.scoped.scopes)
        .sort()
        .map((key) => {
          const [kind, ...rest] = key.split(":");
          return { key, kind: kind as ScopeInfo["kind"], id: rest.join(":"), status: "fresh" as const };
        });
    }
    return listScopes(audit.scoped, document);
  }, [audit.scoped, document]);
  const scopeStatus = React.useMemo(() => new Map(scopes.map((scope) => [scope.key, scope.status])), [scopes]);
  const issueScope = React.useMemo(() => {
    const map = new Map<QualityIssue, string>();
    for (const entry of audit.scoped?.entries ?? []) map.set(entry.issue, entry.scope_key);
    return map;
  }, [audit.scoped]);
  const staleScopes = scopes.filter((scope) => scope.status !== "fresh");
  const stale = report !== null && staleScopes.length > 0;
  const running = audit.status === "loading";
  const scopeLabel = (scope: ScopeInfo): string => {
    if (scope.kind === "frame") return layerNames.has(scope.id) ? layerName(scope.id) : t("review.scope.removedFrame");
    if (scope.kind === "page") return t("review.scope.page");
    if (scope.kind === "document") return t("review.scope.document");
    if (scope.kind === "token") return t("review.scope.token", { id: document.tokens.find((token) => token.id.value === scope.id)?.name ?? scope.id });
    return t("review.scope.component", { id: document.components.find((component) => component.id.value === scope.id)?.name ?? scope.id });
  };
  const projectId = project.opened?.projectId ?? document.manifest.project_id.value;
  const tiles: QualitySeverity[] = ["error", "warning", "info"];
  const pendingManual = issues.filter((issue) => issue.manualReview && !manualReviewRecord(document, issue)).length;
  // The picture shows the page of the finding under the pointer or the focus, the first one until then.
  const shownIssue = filtered.find((issue, index) => findingKey(issue, index) === selectedFinding) ?? filtered[0];
  const shownNode = shownIssue ? issueNodeIds(shownIssue)[0] : undefined;
  const shownPageId = shownNode ? (pageOfNode(shownNode)) : (document.manifest.pages[0]?.id.value ?? null);
  const shownPage = document.manifest.pages.find((page) => page.id.value === shownPageId);
  const drawn = usePagePicture(project, document, report ? shownPageId : null, undefined, true);
  const marks = shownIssue ? issueNodeIds(shownIssue) : [];
  // Until the first result and its picture stand, only the card with its message is seen: whatever stood on the screen
  // would move away under a click. A slow computer needs many seconds for it, so no short limit ends the wait.
  const stands = React.useRef(false);
  stands.current ||= Boolean(audit.error) || (report !== null && findingsReady && (drawn.picture !== null || drawn.failed || !shownPage));
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), STUCK_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const [wholePage, setWholePage] = React.useState(false);
  const place = drawn.picture ? placeAround(marks.flatMap((id) => drawn.picture!.boxes.get(id) ?? []), drawn.picture) : null;
  const shownPageName = shownPage?.name.trim();
  const pageTitle = shownPage ? onePiece(shownPageName || t("review.page.unnamed")) : t("review.picture.title");
  const pagePicture = (part: typeof place) => (
    <PagePicture
      picture={drawn.picture}
      place={part}
      failed={drawn.failed}
      label={shownPageName ? t("review.picture.alt", { page: shownPageName }) : pageTitle}
      note={t("review.picture.none")}
      marks={marks}
      past={shownIssue?.clippedEdges}
    />
  );
  const issueByKey = React.useMemo(() => new Map(issues.map((issue) => [issueKey(issue), issue])), [issues]);
  const primaryLayerName = (issue: QualityIssue) => {
    const id = issueNodeIds(issue)[0];
    return id ? layerName(id) : t("review.finding.noNode");
  };

  const outcome = !report?.passed
    ? { look: "error", text: t("review.audit.resultFailed") }
    : pendingManual > 0
      ? { look: "manual", text: t("review.audit.resultManual", { count: pendingManual }) }
      : counts.warning > 0
        ? { look: "warning", text: t("review.audit.resultWarnings") }
        : { look: "passed", text: t("review.audit.resultPassed") };

  // Until the first result is seen, the card says what is going on: the check itself, then its list and its picture.
  const first = stands.current || audit.error ? null : !report || audit.status === "loading" ? "loading" : waited ? null : "preparing";
  // A check of a design that has a result already stands in the place of the result, so that nothing under it moves.
  const checking = audit.status === "loading" ? (
    <p role="status" data-testid="quality-loading" className="lh-inspector-status">
      {t("review.audit.loading")}
    </p>
  ) : null;

  return (
    <section
      className="lh-review-card lh-review-panel lh-audit"
      aria-labelledby="quality-audit-heading"
      data-testid="quality-audit"
      data-first={stands.current ? undefined : waited ? "late" : "wait"}
    >
      <div className="lh-card-head">
        <div>
          <h2 id="quality-audit-heading">{t("review.audit.heading")}</h2>
          <p>{t("review.audit.body")}</p>
        </div>
      </div>
      {first ? (
        <p role="status" data-testid={`quality-${first}`} className="lh-inspector-status">
          {t(`review.audit.${first}`)}
        </p>
      ) : report ? null : checking}
      {audit.error && (
        <div role="alert" data-testid="quality-error" className="lh-inspector-status lh-inspector-status--error">
          {audit.error}
          {audit.detail ? <TechnicalDetails text={audit.detail} /> : null}
        </div>
      )}
      {reviewError ? (
        <p role="alert" data-testid="review-mark-error" className="lh-inspector-status lh-inspector-status--error">
          {t("review.manual.failed", { message: reviewError })}
        </p>
      ) : null}
      {stale && report && (
        <p role="status" data-testid="quality-stale" className="lh-inspector-status">
          {t("review.audit.stale", { reportRevision: report.revision, documentRevision: document.manifest.revision })}
          {" "}
          {t("review.scope.staleCount", { stale: staleScopes.length, total: scopes.length })}
        </p>
      )}
      {report && (
        <>
          <div className="lh-review-toolbar">
            {/* The result in words; how many of what is counted once, by the buttons beside it. */}
            <div className="lh-review-one-place">
              <p data-testid="quality-summary" className="lh-review-result" data-waits={checking ? true : undefined}>
                <strong className={`lh-severity lh-severity--${outcome.look}`} data-result={outcome.look}>{outcome.text}</strong>{" "}
                {t("review.audit.summary", { revision: report.revision })}
              </p>
              {first ? null : checking}
            </div>
            {issues.length === 0 ? null : <div className="lh-count-tiles" role="group" aria-label={t("review.tiles.aria")} data-testid="quality-tiles">
              {tiles.map((level) => (
                <button
                  key={level}
                  type="button"
                  className={`lh-count-tile lh-count-tile--${level}`}
                  aria-pressed={severity === level}
                  data-severity={level}
                  data-none={counts[level] === 0 || undefined}
                  onClick={() => setSeverity(severity === level ? "all" : level)}
                >
                  <span className="lh-count-tile-value" data-testid={`quality-tile-${level}`}>{counts[level]}</span>
                  <span className="lh-count-tile-label">{tCount(`review.tile.${level}`, counts[level])}</span>
                </button>
              ))}
            </div>}
            {rules.length > 1 ? <div className="lh-filter-row">
              <div className="lh-inspector-field">
                <label htmlFor="finding-rule">{t("review.filter.rule")}</label>
                <select
                  id="finding-rule"
                  className="lh-inspector-input"
                  value={rule}
                  onChange={(event) => setRule(event.currentTarget.value)}
                >
                  <option value="all">{t("review.filter.allRules")}</option>
                  {rules.map((ruleId) => (
                    <option key={ruleId} value={ruleId}>
                      {ruleName(t, ruleId)}
                    </option>
                  ))}
                </select>
              </div>
            </div> : null}
          </div>
          {autoFix.stale || autoFix.offers.size > 0 ? <div className="lh-fix-toolbar" data-testid="fix-toolbar">
            {autoFix.stale ? (
              <p className="lh-hint" data-testid="fix-stale">{t("review.fix.staleReport")}</p>
            ) : (
              <>
                <p className="lh-hint">
                  {t("review.fix.toolbar", { count: autoFix.offers.size, total: issues.length })}
                </p>
                <Button
                  variant={autoFix.preview ? "ghost" : "primary"}
                  size="comfortable"
                  disabled={running || autoFix.busy}
                  data-testid="fix-open-all"
                  onClick={() => autoFix.open()}
                >
                  {t("review.fix.openAll", { count: autoFix.offers.size })}
                </Button>
              </>
            )}
          </div> : null}
          <AutoFixPreview
            controller={autoFix}
            layerName={layerName}
            issueFor={(key) => issueByKey.get(key)}
          />
          <AutoFixResult controller={autoFix} layerName={layerName} />
          <div className="lh-review-split">
            <div>
          <h3>{t("review.findings.title")}</h3>
          {issues.length === 0 ? (
            <p data-testid="findings-empty" className="lh-hint">
              {t("review.findings.emptyPassed", { revision: report.revision })}
            </p>
          ) : filtered.length === 0 ? (
            <p data-testid="findings-empty" className="lh-hint">
              {t("review.findings.emptyFiltered", { total: issues.length })}
            </p>
          ) : (
            <div className="lh-table-wrap">
              <table className="lh-table lh-finding-table" aria-label={t("review.findings.title")} data-testid="finding-list">
                <thead>
                  <tr>
                    <th scope="col">{t("review.col.state")}</th>
                    <th scope="col">{t("review.col.finding")}</th>
                    <th scope="col">{t("review.col.layer")}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleFindings.map((issue, index) => {
                    const nodeIds = issueNodeIds(issue);
                    const key = findingKey(issue, index);
                    const manual = issue.manualReview;
                    const reviewRecord = manual ? manualReviewRecord(document, issue) : undefined;
                    const designReview = issue.design?.review !== undefined;
                    const designRecord = designReview ? designReviewRecord(document, issue) : undefined;
                    const fix = autoFix.offers.get(issueKey(issue));
                    /** What can be done about the finding stands with the way to its layer, in one place. */
                    const actions = fix || manual || designReview ? (
                      <span className="lh-finding-actions">
                        {fix ? (
                          <Button
                            variant="ghost"
                            size="compact"
                            disabled={running || autoFix.busy}
                            data-testid="finding-fix"
                            aria-label={t("review.fix.offerAria", { rule: ruleName(t, issue.ruleId), name: primaryLayerName(issue) })}
                            onClick={() => autoFix.open(fix.id)}
                          >
                            {t("review.fix.offer")}
                          </Button>
                        ) : null}
                        {manual && !reviewRecord ? (
                          <Button
                            variant="ghost"
                            size="compact"
                            data-testid="finding-mark-reviewed"
                            aria-label={t("review.manual.markAria", { name: primaryLayerName(issue) })}
                            onClick={() => {
                              const result = markManualReview(project, issue);
                              setReviewError(result.ok ? null : result.message);
                              if (result.ok) onDocumentChange(result.document);
                            }}
                          >
                            {t("review.manual.mark")}
                          </Button>
                        ) : null}
                        {manual && reviewRecord ? (
                          <Button
                            variant="ghost"
                            size="compact"
                            data-testid="finding-unmark-reviewed"
                            aria-label={t("review.manual.revokeAria", { name: primaryLayerName(issue) })}
                            onClick={() => {
                              const result = revokeManualReview(project, issue);
                              setReviewError(result.ok ? null : result.message);
                              if (result.ok) onDocumentChange(result.document);
                            }}
                          >
                            {t("review.manual.revoke")}
                          </Button>
                        ) : null}
                        {designReview && !designRecord ? (
                          <Button
                            variant="ghost"
                            size="compact"
                            data-testid="finding-design-accept"
                            aria-label={t("review.design.acceptAria", { name: primaryLayerName(issue) })}
                            onClick={() => {
                              const result = markDesignReview(project, issue);
                              setReviewError(result.ok ? null : result.message);
                              if (result.ok) onDocumentChange(result.document);
                            }}
                          >
                            {t("review.design.accept")}
                          </Button>
                        ) : null}
                        {designReview && designRecord ? (
                          <Button
                            variant="ghost"
                            size="compact"
                            data-testid="finding-design-take-back"
                            aria-label={t("review.design.takeBackAria", { name: primaryLayerName(issue) })}
                            onClick={() => {
                              const result = revokeDesignReview(project, issue);
                              setReviewError(result.ok ? null : result.message);
                              if (result.ok) onDocumentChange(result.document);
                            }}
                          >
                            {t("review.design.takeBack")}
                          </Button>
                        ) : null}
                      </span>
                    ) : null;
                    return (
                      <tr
                        key={key}
                        data-testid="finding"
                        data-rule={issue.ruleId}
                        data-severity={issue.severity}
                        data-selected={issue === shownIssue ? "true" : undefined}
                        onPointerEnter={() => setSelectedFinding(key)}
                        onFocusCapture={() => setSelectedFinding(key)}
                        data-review-state={manual ? (reviewRecord ? "reviewed" : "manual") : designReview ? (designRecord ? "reviewed" : "design") : undefined}
                        data-scope-status={scopeStatus.get(issueScope.get(issue) ?? "") ?? undefined}
                        className={`lh-finding-row lh-finding-row--${issue.severity}`}
                      >
                        <td className="lh-finding-state" data-label={t("review.col.state")}>
                          {manual ? (
                            <span
                              className={`lh-severity lh-severity--${reviewRecord ? "reviewed" : "manual"}`}
                              data-testid="finding-manual-state"
                            >
                              {t(reviewRecord ? "review.manual.reviewedState" : "review.manual.state")}
                            </span>
                          ) : designReview && designRecord ? (
                            <span className="lh-severity lh-severity--reviewed" data-testid="finding-design-state">
                              {t("review.design.acceptedState")}
                            </span>
                          ) : (
                            <span className={`lh-severity lh-severity--${issue.severity}`}>
                              {stateLabel(locale, "review.severity", issue.severity)}
                            </span>
                          )}
                          {scopeStatus.get(issueScope.get(issue) ?? "") === "stale" && (
                            <span className="lh-scope-status lh-scope-status--stale" data-testid="finding-stale">
                              {t("review.scope.status.stale")}
                            </span>
                          )}
                        </td>
                        <td className="lh-finding-body" data-label={t("review.col.finding")}>
                          <div className="lh-finding-head">
                            <strong className="lh-finding-title">{ruleName(t, issue.ruleId)}</strong>
                          </div>
                          <p className="lh-finding-message">
                            {manual ? t(`review.manual.reason.${manual.reason}` as MessageKey) : issue.contrast && issue.ruleId === "CONTRAST_LOW" ? t("review.finding.contrastLow", {
                              ratio: formatLocaleNumber(Math.round(issue.contrast.ratio * 100) / 100, locale),
                              threshold: formatLocaleNumber(issue.contrast.threshold, locale),
                            }) : findingText(issue, locale, { layer: layerName, readable: readableMessage })}
                          </p>
                          {issue.contrast ? (
                            <p className="lh-finding-meta" data-testid="finding-contrast">
                              <span className="lh-finding-color" style={{ background: issue.contrast.foreground }} aria-hidden="true" />
                              <span className="lh-finding-color" style={{ background: issue.contrast.background }} aria-hidden="true" />
                              {t("review.finding.colors", { foreground: issue.contrast.foreground.toUpperCase(), background: issue.contrast.background.toUpperCase() })}
                            </p>
                          ) : null}
                          {issue.overlap ? (
                            <p className="lh-finding-meta" data-testid="finding-overlap">
                              {t("review.finding.overlap", {
                                width: String(Math.round(issue.overlap.width)),
                                height: String(Math.round(issue.overlap.height)),
                                x: String(Math.round(issue.overlap.x)),
                                y: String(Math.round(issue.overlap.y)),
                              })}
                            </p>
                          ) : null}
                          {issue.clippedEdges ? (
                            <p className="lh-finding-meta" data-testid="finding-clipped-edges">
                              {issue.clippedEdges
                                .map((c) => t(`review.finding.clipped.${c.edge}` as MessageKey, { by: formatLocaleNumber(c.by, locale) }))
                                .join(" · ")}
                            </p>
                          ) : null}
                          {issue.fix ? (
                            <p className="lh-finding-advice" data-testid="finding-advice">
                              {t("review.finding.fix", { description: findingFixText(issue, locale) })}
                            </p>
                          ) : null}
                          {manual && reviewRecord ? (
                            <p className="lh-finding-meta" data-testid="finding-reviewed-by">
                              {t("review.manual.reviewedBy", {
                                actor: reviewRecord.actor,
                                time: new Date(reviewRecord.at).toLocaleString(localeTag(locale)),
                              })}
                            </p>
                          ) : null}
                          {manual && !reviewRecord ? (
                            <p className="lh-finding-meta">{t("review.manual.sessionNote")}</p>
                          ) : null}
                          {designReview && designRecord ? (
                            <p className="lh-finding-meta" data-testid="finding-design-accepted-by">
                              {t("review.design.acceptedBy", {
                                actor: designRecord.actor,
                                time: new Date(designRecord.at).toLocaleString(localeTag(locale)),
                              })}
                            </p>
                          ) : null}
                          <TechnicalDetails text={`${issue.ruleId} · ${report.ruleVersion}\n${t("review.finding.revision", { revision: issue.evidence.revision })}\n${issue.evidence.snapshotHash}`} />
                        </td>
                        <td className="lh-finding-layers" data-label={t("review.col.layer")}>
                          {nodeIds.length > 0 && pageOfNode(nodeIds[0]!) ? (
                            <ul className="lh-finding-layer-list">
                              {nodeIds.map((nodeId, nodeIndex) => {
                                const nameId = `${nameIdBase}-${index}-${nodeIndex}`;
                                return (
                                  <li key={nodeId} data-node-id={nodeId}>
                                    <span className="lh-layer-name" id={nameId}>
                                      {layerName(nodeId)}
                                    </span>
                                    {componentLayers.has(nodeId) && !layerNames.has(nodeId) ? null : inRouter ? (
                                      <DesignNodeButton
                                        projectId={projectId}
                                        pageId={pageOfNode(nodeId) ?? ""}
                                        nodeId={nodeId}
                                        nameId={nameId}
                                        name={layerName(nodeId)}
                                        onSelect={() => setSelectedFinding(key)}
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        className="lh-button lh-button--ghost lh-button--compact"
                                        disabled
                                        aria-label={t("review.showInDesign", { name: layerName(nodeId) })}
                                        aria-describedby={nameId}
                                        title={t("review.navNeedsRouter")}
                                      >
                                        {t("review.showInDesignShort")}
                                      </button>
                                    )}
                                    {nodeIds.length === 1 ? actions : null}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <p className="lh-finding-meta">
                              {t("review.finding.noNode")}
                              {issue.tokenId ? t("review.finding.token", { token: issue.tokenId.value }) : ""}.
                            </p>
                          )}
                          {nodeIds.length === 1 && pageOfNode(nodeIds[0]!) ? null : actions}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!autoFix.stale && autoFix.offers.size === 0 && issues.length > 0 && !running ? (
            <p className="lh-hint" data-testid="fix-none">{t("review.fix.noneOffered")}</p>
          ) : null}
          <AuditLimits measured={audit.measured ?? false} />
            </div>
            <aside className="lh-review-picture" aria-labelledby="review-picture-heading">
              <div className="lh-review-picture-head">
                <h3 id="review-picture-heading" title={shownPage ? pageTitle : undefined}>{pageTitle}</h3>
                {place ? (
                  <div className="lh-segmented" role="group" aria-label={t("review.picture.range")} data-testid="review-picture-range">
                    {[false, true].map((whole) => (
                      <button key={String(whole)} type="button" aria-pressed={wholePage === whole} onClick={() => setWholePage(whole)}>
                        {t(whole ? "review.picture.whole" : "review.picture.place")}
                      </button>
                    ))}
                  </div>
                ) : null}
                {drawn.picture ? <EnlargePicture name={pageTitle} testId="review-enlarge">{pagePicture(null)}</EnlargePicture> : null}
              </div>
              {pagePicture(wholePage ? null : place)}
            </aside>
          </div>
          {scopes.length > 0 && (
            <details className="lh-export-single" data-testid="quality-scopes" open={stale || undefined}>
              <summary id="quality-scopes-heading">{t("review.scope.title")}</summary>
              <p className="lh-inspector-hint">{t("review.scope.body")}</p>
              <ul className="lh-scope-list" aria-labelledby="quality-scopes-heading">
                {scopes
                  .filter((scope) => scope.kind === "frame" || scope.status !== "fresh")
                  .map((scope) => {
                    const label = scopeLabel(scope);
                    const count = (audit.scoped?.entries ?? []).filter((entry) => entry.scope_key === scope.key).length;
                    return (
                      <li
                        key={scope.key}
                        className="lh-scope-row"
                        data-testid="quality-scope"
                        data-scope={scope.key}
                        data-status={scope.status}
                      >
                        <span className="lh-scope-name">{label}</span>
                        <span className={`lh-scope-status lh-scope-status--${scope.status}`}>
                          {t(`review.scope.status.${scope.status}`)}
                        </span>
                        <span className="lh-scope-count">{t("review.scope.findings", { count })}</span>
                        {scope.status !== "fresh" && (
                          <Button
                            variant="ghost"
                            size="compact"
                            disabled={running}
                            data-testid="quality-scope-rerun"
                            aria-label={t("review.scope.rerunAria", { name: label })}
                            onClick={() => void rerunScopeAudit(scope.key)}
                          >
                            {t("review.scope.rerun")}
                          </Button>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Context preview and consent (AI02 / AI08)                                  */
/* -------------------------------------------------------------------------- */

interface PreviewState {
  status: "idle" | "loading" | "ready" | "error";
  preview: ContextPreview | null;
  error: string | null;
  detail?: string | null;
}

function rootNodesOf(document: Document): Node[] {
  const nodes: Node[] = [];
  const seen = new Set<string>();
  for (const page of document.manifest.pages) {
    for (const rootId of page.ordered_root_ids) {
      if (seen.has(rootId.value)) continue;
      const node = page.nodes.find((entry) => entry.id.value === rootId.value);
      if (node) {
        seen.add(node.id.value);
        nodes.push(node);
      }
    }
  }
  return nodes;
}

function previewItemText(t: ReturnType<typeof useI18n>["t"], item: ContextPreview["items"][number]): string {
  switch (item.kind) {
    case "text":
      return t("ai.op.quoted", { text: item.text });
    case "field":
      return fieldNames(t, [item.field]);
    case "thumbnail":
      return t("review.context.picture", { width: item.width, height: item.height });
    case "token":
      return tokenFactsText(t, item.token as ContextTokenFacts);
    case "external":
      return item.text;
  }
}

function ContextPreviewPanel({ project, document, excluded, setExcluded }: { project: LocalProject; document: Document; excluded: string[]; setExcluded: React.Dispatch<React.SetStateAction<string[]>> }) {
  const { t } = useI18n();
  const layerNames = React.useMemo(() => layerNameIndex(document), [document]);
  const [previewState, setPreviewState] = React.useState<PreviewState>({
    status: "loading",
    preview: null,
    error: null,
  });
  const registryRef = React.useRef<ContextConsentRegistry | null>(null);
  if (!registryRef.current) registryRef.current = createContextConsentRegistry();
  const [consent, setConsent] = React.useState<ContextConsent | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [consentError, setConsentError] = React.useState<string | null>(null);
  const [request, setRequest] = React.useState<{
    status: "idle" | "ready" | "error";
    text: string | null;
    detail?: string | null;
    /** AI02: the shown preview compared with the request that would be sent, with what was compared. */
    comparison?: RequestComparison;
  }>({ status: "idle", text: null });

  const roots = React.useMemo(() => rootNodesOf(document), [document]);
  const isHidden = React.useMemo(() => hiddenLayers(document), [document]);
  const frameIds = React.useMemo(() => roots.map((node) => node.id.value), [roots]);

  React.useEffect(() => {
    if (frameIds.length === 0) {
      setPreviewState({
        status: "error",
        preview: null,
        error: t("review.context.noLayers"),
      });
      return;
    }
    let cancelled = false;
    setPreviewState((prev) => ({ ...prev, status: "loading", error: null, detail: null }));
    void buildContextPreview({
      document,
      selection: { frameIds, includeThumbnails: true, relevantTokens: true },
      excludedLayerIds: [...excluded, ...nestedPrivateLayerIds(document)],
    }).then(
      (preview) => {
        if (!cancelled) setPreviewState({ status: "ready", preview, error: null, detail: null });
      },
      (cause: unknown) => {
        if (cancelled) return;
        const detail = cause instanceof Error ? cause.message : String(cause);
        setPreviewState((prev) => ({
          ...prev,
          status: "error",
          error: t("review.context.previewFailed"),
          detail,
        }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [document, excluded, frameIds, t]);

  const preview = previewState.preview;
  const provenance = React.useMemo(() => {
    if (!preview) return null;
    return analyzeContextProvenance(preview, {
      document_id: preview.document_id,
      allowed_tools: ["read", "propose"],
      allowed_scopes: ["read", "propose"],
    });
  }, [preview]);

  const consentMatches =
    consent !== null &&
    preview !== null &&
    consent.state === "granted" &&
    consent.context_hash === preview.context_hash &&
    consent.revision === preview.revision;

  const toggleLayer = (layerId: string) => {
    setExcluded((current) =>
      current.includes(layerId)
        ? current.filter((id) => id !== layerId)
        : [...current, layerId],
    );
    setRequest({ status: "idle", text: null });
  };

  const grantConsent = () => {
    if (!preview) return;
    const registry = registryRef.current!;
    const granted = registry.grant(preview, "owner-1");
    setConsent(granted);
    setConsentError(null);
    setRequest({ status: "idle", text: null });
    setNotice(t("review.consent.saved"));
  };

  const revokeConsent = () => {
    if (!consent) return;
    const registry = registryRef.current!;
    const result = registry.revoke(consent.id, "USER_REVOKED");
    const updated = registry.getConsent(consent.id);
    setConsent(updated ?? { ...consent, state: "revoked", revoked_at: new Date().toISOString() });
    setConsentError(null);
    setRequest({ status: "idle", text: null });
    setNotice(t("review.consent.revokedNotice", { count: result.cancelled.length }));
  };

  const prepareRequest = async () => {
    if (!preview || !consent) return;
    const projectId = project.opened?.projectId ?? document.manifest.project_id.value;
    const prepared = await prepareContextRequest(preview, consent, {
      prompt: t("review.defaultContextPrompt"),
      actor_id: "owner-1",
      project_id: projectId,
    });
    if (!prepared.ok) {
      setRequest({
        status: "error",
        text: t("review.request.failed", { code: prepared.error.code }),
        detail: prepared.error.message,
      });
      return;
    }
    const payload = prepared.request.context_payload;
    const compared = comparePreviewToRequest(preview, prepared.request);
    setRequest({
      comparison: {
        ok: compared.ok,
        mismatches: compared.mismatches,
        contextHash: payload.context_hash,
        revision: payload.revision,
        fields: payload.fields.length,
        texts: payload.texts.length,
        images: preview.thumbnails.map((item) => ({
          label: item.label,
          hash: item.hash,
          width: item.width,
          height: item.height,
        })),
      },
      status: "ready",
      text: t("review.request.ready", {
        fields: payload.fields.length,
        texts: payload.texts.length,
        thumbnails: payload.thumbnails.length,
        tokens: payload.tokens.length,
      }),
    });
  };

  // The names of the fields go only into the full list; this one is what a person can read.
  const shownItems = preview?.items.filter((item) => item.kind !== "field") ?? [];
  // A command hidden in the content is said at once; "none found" waits with the list.
  const suspicious = Boolean(provenance && (provenance.embedded_instruction_count > 0 || !provenance.scope_unchanged));
  const provenanceText = provenance ? (
    <p data-testid="context-provenance" className="lh-inspector-hint">
      {t("review.context.provenance", { count: provenance.embedded_instruction_count, unchanged: provenance.scope_unchanged ? t("review.yes") : t("review.no") })}
    </p>
  ) : null;

  return (
    <ReviewPart headingId="context-preview-heading" testId="context-preview" title={t("review.context.title")} lead={t("review.context.body")}>
      <Fieldset className="lh-context-layers">
        <legend>{t("review.context.layers")}</legend>
        {roots.length === 0 ? (
          <p className="lh-hint">{t("review.context.noRoots")}</p>
        ) : (
          roots.map((node) => {
            const isPrivate =
              node.semantic_role === "private" || node.semantic_role === "confidential";
            const hidden = isHidden(node);
            const note = hidden ? t("review.context.hiddenLayer") : isPrivate ? t("review.context.privateLayer") : "";
            return (
              <label key={node.id.value} className="lh-checkbox-row">
                <input
                  type="checkbox"
                  checked={!hidden && !excluded.includes(node.id.value)}
                  disabled={hidden}
                  onChange={() => toggleLayer(node.id.value)}
                />
                <span>
                  {onePiece(node.name.trim() || t("review.layer.unnamed"))}{note}
                </span>
              </label>
            );
          })
        )}
      </Fieldset>
      {previewState.error && (
        <div role="alert" data-testid="context-error" className="lh-inspector-status lh-inspector-status--error">
          {previewState.error}
          {previewState.detail ? <TechnicalDetails text={previewState.detail} /> : null}
        </div>
      )}
      {/* The two lines have their place from the start: the buttons below may not move when the context is ready. */}
      {previewState.status !== "error" && (
        <div className="lh-review-one-place">
          {previewState.status === "loading" && (
            <p role="status" data-testid="context-loading" className="lh-inspector-hint">{t("review.context.loading")}</p>
          )}
          <p data-testid={preview ? "context-summary" : undefined} className="lh-inspector-hint" data-waits={previewState.status === "loading" || undefined}>
            {t("review.context.summary", { revision: preview?.revision ?? document.manifest.revision, count: preview?.items.length ?? 0, tokens: preview?.total_tokens ?? 0 })}
          </p>
        </div>
      )}
      {!preview && previewState.status !== "error" && (
        <details className="lh-technical-details lh-review-more" data-waits>
          <summary>{t("review.context.contents", { count: 0 })}</summary>
        </details>
      )}
      {preview && previewState.status !== "error" && (
        <>
          <details className="lh-technical-details lh-review-more" data-testid="context-contents">
          <summary>{t("review.context.contents", { count: shownItems.length })}</summary>
          <ul
            className="lh-context-items"
            aria-label={t("review.context.itemsAria")}
            data-testid="context-items"
            tabIndex={0}
          >
            {shownItems.map((item) => (
              <li key={item.id} data-kind={item.kind} data-node-id={item.node_id ?? ""}>
                {item.node_id || item.kind === "external" ? (
                  <span className="lh-context-item-label">{item.node_id ? subjectName(t, layerNames, item.node_id, "unnamedLayer") : item.label} · </span>
                ) : null}
                <span>{previewItemText(t, item)}</span>
              </li>
            ))}
          </ul>
          <details className="lh-technical-details" data-testid="context-all-fields">
            <summary>{t("review.context.allFields", { count: preview.items.length })}</summary>
            <ul className="lh-context-items" data-testid="context-readable-fields" tabIndex={0}>
              {preview.items.map((item) => (
                <li key={item.id}>
                  {item.node_id ? <strong>{subjectName(t, layerNames, item.node_id, "unnamedLayer")} · </strong> : null}
                  {previewItemText(t, item)}
                </li>
              ))}
            </ul>
            <TechnicalDetails
              testId="context-record"
              text={[preview.context_hash, ...preview.items.map((item) => `provenance: ${item.provenance} · authority: ${item.authority}\n${JSON.stringify(item)}`)].join("\n")}
            />
          </details>
          {suspicious ? null : provenanceText}
          </details>
          {suspicious ? provenanceText : null}
        </>
      )}
      {notice && (
        <p role="status" data-testid="context-notice" className="lh-inspector-status">
          {notice}
        </p>
      )}
      {consentError && (
        <p role="alert" data-testid="context-consent-error" className="lh-inspector-status lh-inspector-status--error">
          {consentError}
        </p>
      )}
      <p data-testid="context-consent" className="lh-inspector-hint">
        {!consent
          ? t("review.consent.none")
          : consent.state !== "granted"
            ? t("review.consent.revoked", { at: consent.revoked_at ? ` (${consent.revoked_at})` : "" })
            : consentMatches
              ? t("review.consent.valid")
              : t("review.consent.stale")}
      </p>
      <div className="lh-editor-actions">
        <Button
          variant="ghost"
          size="compact"
          disabled={!preview || previewState.status === "loading"}
          onClick={grantConsent}
        >
          {t("review.consent.grant")}
        </Button>
        <Button
          variant="ghost"
          size="compact"
          disabled={!consent || consent.state !== "granted"}
          onClick={revokeConsent}
        >
          {t("review.consent.revoke")}
        </Button>
        <Button
          variant="ghost"
          size="compact"
          disabled={!preview || !consent}
          onClick={() => void prepareRequest()}
        >
          {t("review.consent.prepare")}
        </Button>
      </div>
      {request.text && (
        <div
          role={request.status === "error" ? "alert" : "status"}
          data-testid="context-request"
          className={
            request.status === "error"
              ? "lh-inspector-status lh-inspector-status--error"
              : "lh-inspector-status"
          }
        >
          {request.text}
          {request.detail ? <TechnicalDetails text={request.detail} /> : null}
        </div>
      )}
      {request.comparison && <RequestComparisonView comparison={request.comparison} />}
    </ReviewPart>
  );
}

/* -------------------------------------------------------------------------- */
/* AI proposals and approvals (M3-05 / AI06 / AI07)                           */
/* -------------------------------------------------------------------------- */

interface LastPilotRun {
  runId: string;
  taskId: string;
  elapsedMs: number;
  tokensEstimated?: number;
  /** Server-reported input + output tokens, when the server gave them. */
  tokensReported?: number;
  status: "done" | AiFailureKind;
}

interface OperationResolution {
  status: "pending" | "accepted" | "rejected";
  singleProposalId?: string;
}

function firstRootIds(doc: Document): string[] {
  const ids: string[] = [];
  for (const page of doc.manifest.pages) {
    for (const root of page.ordered_root_ids) {
      if (!ids.includes(root.value)) ids.push(root.value);
    }
  }
  return ids;
}

/** Link to Connections that also renders where no router exists (isolated component tests). */
function ConnectionsLink({ label }: { label: string }) {
  const inRouter = useInRouterContext();
  const look = "lh-button lh-button--ghost lh-button--compact";
  if (!inRouter) return <a className={look} href="/settings/connections">{label}</a>;
  return <Link className={look} to="/settings/connections">{label}</Link>;
}

interface PilotRequest {
  brief: string;
  frameId: string;
  taskId?: string;
  /** The person chose what to send after a conflict with the brief. */
  acceptBriefConflict?: boolean;
  /** The proposal this one is made again for; it is rejected once the new one is there. */
  replaces?: string;
}

function AiApprovalPanel({
  project,
  document,
  excluded,
  onDocumentChange,
}: {
  project: LocalProject;
  document: Document;
  /** Frames the person took away from the model in "What the AI model will see": none of them is sent. */
  excluded: readonly string[];
  onDocumentChange: (next: Document) => void;
}) {
  const { commands, session } = project;
  const { t, locale } = useI18n();
  const aiProfiles = useAiProfiles();
  const profile = activeAiProfile(aiProfiles);
  const [brief, setBrief] = React.useState(() => t("review.defaultBrief"));
  const rootIds = React.useMemo(() => firstRootIds(document).filter((id) => !excluded.includes(id)), [document, excluded]);
  const [pickedFrame, setFrameId] = React.useState("");
  const frameId = rootIds.includes(pickedFrame) ? pickedFrame : rootIds[0] ?? "";
  const [, forceRender] = React.useReducer((count: number) => count + 1, 0);
  const [activeProposalId, setActiveProposalId] = React.useState<string | null>(null);
  const [resolutions, setResolutions] = React.useState<Record<string, OperationResolution>>({});
  const [lastRun, setLastRun] = React.useState<LastPilotRun | null>(null);
  const lastBill = useAiTaskBill(lastRun?.taskId);
  const [busy, setBusy] = React.useState(false);
  const [backoff, setBackoff] = React.useState<BackoffWait | null>(null);
  const loadBrief = useSessionBriefLoader(session);
  const projectBrief = useAiBrief(loadBrief);
  const [briefConflict, setBriefConflict] = React.useState<AiBriefConflict | null>(null);
  const [status, setStatus] = React.useState<{ text: string; error: boolean; detail?: string; unlock?: boolean }>({
    text: "",
    error: false,
  });
  // The form is the one of the assistant, so it waits closed. While a request runs or needs an answer it stays open.
  const [askOpen, setAskOpen] = React.useState(false);
  const asking = busy || briefConflict !== null;
  const engineRef = React.useRef<ProposalEngine | null>(null);
  const graphsRef = React.useRef(new Map<string, ProposalDependencyGraph>());
  /** Proposal id -> the document it was made from. */
  const basesRef = React.useRef(new Map<string, Document>());
  const proposalNumber = React.useCallback((id: string) => [...basesRef.current.keys()].indexOf(id) + 1, []);
  /** Per proposal: the texts whose new words were left out. */
  const keptRef = React.useRef(new Map<string, KeptText[]>());
  /** Proposal id -> the AI task it came from; any decision on the proposal closes the task. */
  const tasksRef = React.useRef(new Map<string, string>());
  const decided = React.useCallback((proposalId: string) => {
    const taskId = tasksRef.current.get(proposalId);
    if (taskId) closeAiRuns([taskId]);
  }, []);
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
  const expectedRevisionsRef = React.useRef(new Map<string, number>());

  if (!engineRef.current) engineRef.current = new ProposalEngine();

  const persistDocument = React.useCallback(
    (next: Document) => {
      const history = commands.exportHistory();
      const points =
        typeof session.getNamedPoints === "function" ? session.getNamedPoints() : [];
      session.markDirty(next, history, points);
      void session.save();
    },
    [commands, session],
  );

  const engine = engineRef.current;
  const proposals = engine.listProposals();
  const statusOf = (proposal: Proposal, index: number) => resolutions[`${proposal.id}:${index}`]?.status ?? "pending";
  const open = (proposal: Proposal) => proposal.status === "draft" || proposal.status === "review";
  const partly = (proposal: Proposal) => open(proposal) && proposal.operations.some((_, index) => statusOf(proposal, index) === "accepted");
  /** Every operation was accepted or rejected on its own: nothing waits any more, and nothing of it can become old. */
  const settled = (proposal: Proposal) => partly(proposal) && proposal.operations.every((_, index) => statusOf(proposal, index) !== "pending");
  const statusText = (proposal: Proposal) =>
    !partly(proposal)
      ? stateLabel(locale, "review.status", proposal.status)
      : t(proposal.operations.every((_, index) => statusOf(proposal, index) === "accepted") ? "review.status.applied" : "review.status.partly");
  // The engine also holds the one-operation drafts of single decisions; only what a person asked for waits here.
  const pending = proposals.filter((proposal) => basesRef.current.has(proposal.id) && open(proposal) && !settled(proposal));
  const active: Proposal | undefined = activeProposalId
    ? engine.getProposal(activeProposalId)
    : undefined;

  const abortRef = React.useRef<AbortController | null>(null);
  const [stage, setStage] = React.useState<AiRunStage>("connecting");
  /** The last failed or cancelled request, for an explicit retry of the same command. */
  const [retryRequest, setRetryRequest] = React.useState<PilotRequest | null>(null);

  const propose = React.useCallback(async (retry?: PilotRequest) => {
    const request: PilotRequest = retry ?? { brief, frameId };
    const current = snapshotView(commands.getSnapshot());
    if (!request.frameId || excluded.includes(request.frameId)) {
      setStatus({ text: t(request.frameId ? "review.pilot.frameTakenAway" : "review.pilot.pickFrame"), error: true });
      return;
    }
    if (!profile) {
      setStatus({ text: t("ai.noProvider.title"), error: true });
      return;
    }
    // Two presses before the panel is drawn again send one request.
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setRetryRequest(null);
    setBriefConflict(null);
    setStage("connecting");
    setStatus({ text: t("ai.running"), error: false });
    try {
      const activeEngine = engineRef.current!;
      const result = await runAiProposal({
        profile,
        brief: request.brief,
        document: current,
        selectionIds: [request.frameId],
        ...(request.taskId ? { taskId: request.taskId } : {}),
        ...(request.acceptBriefConflict ? { acceptBriefConflict: true } : {}),
        ...(loadBrief ? { loadBrief } : {}),
        engine: activeEngine,
        signal: controller.signal,
        onStage: setStage,
        onBackoff: setBackoff,
      });
      if (!result.ok) {
        setRetryRequest({ ...request, taskId: result.taskId });
        setBriefConflict(result.failure.briefConflict ?? null);
        setLastRun({
          runId: result.runId,
          taskId: result.taskId,
          elapsedMs: 0,
          status: result.failure.kind,
        });
        setStatus({ text: aiFailureText(t, result.failure), error: result.failure.kind !== "cancelled", detail: result.failure.kind === "cancelled" ? undefined : aiFailureDetail(result.failure) ?? undefined, unlock: result.failure.kind === "vault_locked" });
        return;
      }
      const created = result.proposal;
      if (request.replaces) {
        activeEngine.rejectProposal(request.replaces);
        decided(request.replaces);
      }
      tasksRef.current.set(created.id, result.taskId);
      setLastRun({
        runId: result.runId,
        taskId: result.taskId,
        elapsedMs: result.elapsedMs,
        tokensEstimated: result.inputTokensEstimate,
        ...(result.usage ? { tokensReported: result.usage.input_tokens + result.usage.output_tokens } : {}),
        status: "done",
      });
      graphsRef.current.set(created.id, result.graph);
      keptRef.current.set(created.id, result.keptTexts);
      basesRef.current.set(created.id, result.base);
      expectedRevisionsRef.current.set(created.id, created.base_revision);
      setResolutions((prev) => {
        const next: Record<string, OperationResolution> = { ...prev };
        created.operations.forEach((_, index) => {
          next[`${created.id}:${index}`] = { status: "pending" };
        });
        return next;
      });
      setActiveProposalId(created.id);
      forceRender();
      setStatus({
        text: t("review.pilot.ready", { number: proposalNumber(created.id), revision: created.base_revision }),
        error: false,
      });
    } catch (error) {
      setStatus({
        text: t("review.pilot.jobError", { message: unexpectedErrorText() }),
        error: true,
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      abortRef.current = null;
      setBackoff(null);
      setBusy(false);
    }
  }, [brief, commands, decided, excluded, frameId, loadBrief, profile, proposalNumber, t]);

  const cancelRun = React.useCallback(() => abortRef.current?.abort(), []);

  const regenerate = React.useCallback(() => {
    if (!active) return;
    // The question the proposal answers, whatever stands in the form now. The old one stays until there is a new one.
    void propose({ brief: active.context.brief, frameId: active.context.selectedFrameIds[0] ?? frameId, replaces: active.id });
  }, [active, frameId, propose]);


  /** Puts a proposal of the same task in place of the active one. */
  const replaceActive = React.useCallback((current: Document, operations: readonly Operation[], done: MessageKey) => {
    if (!active) return;
    const activeEngine = engineRef.current!;
    const rebased = activeEngine.createProposal(current, [...operations], active.context);
    const graph = rebased.ok
      ? buildProposalDependencyGraph(rebased.value.operations, collectExistingIds(current))
      : null;
    if (!rebased.ok || !graph?.ok) {
      setStatus({ text: t("ai.stale.cannotApply"), error: true });
      return;
    }
    activeEngine.rejectProposal(active.id);
    const taskId = tasksRef.current.get(active.id);
    if (taskId) tasksRef.current.set(rebased.value.id, taskId);
    keptRef.current.set(rebased.value.id, keptRef.current.get(active.id) ?? []);
    graphsRef.current.set(rebased.value.id, graph.graph);
    basesRef.current.set(rebased.value.id, current);
    expectedRevisionsRef.current.set(rebased.value.id, rebased.value.base_revision);
    setResolutions((previous) => ({
      ...previous,
      ...Object.fromEntries(rebased.value.operations.map((_, index) => [`${rebased.value.id}:${index}`, { status: "pending" as const }])),
    }));
    setActiveProposalId(rebased.value.id);
    setStatus({ text: t(done), error: false });
  }, [active, t]);
  const compareAgain = React.useCallback(() => {
    if (active) replaceActive(snapshotView(commands.getSnapshot()), active.operations, "ai.stale.rebased");
  }, [active, commands, replaceActive]);

  const approve = React.useCallback(() => {
    if (!active) return;
    const activeEngine = engineRef.current!;
    const result = activeEngine.applyProposal(commands, active.id, "owner-1");
    if (!result.ok) {
      setStatus({ text: t("review.pilot.notApproved", { message: proposalErrorText(result.error) }), error: true, detail: result.error.message });
      // Re-render so the stale-proposal recovery banner reflects the current revision.
      forceRender();
      return;
    }
    decided(active.id);
    const next = snapshotView(commands.getSnapshot());
    onDocumentChange(next);
    persistDocument(next);
    forceRender();
    setStatus({
      text: t("review.pilot.approved", { number: proposalNumber(active.id), revision: result.value.revision }),
      error: false,
    });
  }, [active, commands, decided, onDocumentChange, persistDocument, proposalNumber, t]);

  const reject = React.useCallback(() => {
    if (!active) return;
    const activeEngine = engineRef.current!;
    const result = activeEngine.rejectProposal(active.id);
    if (!result.ok) {
      setStatus({ text: t("review.pilot.notRejected", { message: proposalErrorText(result.error) }), error: true, detail: result.error.message });
      return;
    }
    decided(active.id);
    forceRender();
    setStatus({ text: t("review.pilot.rejected", { number: proposalNumber(active.id) }), error: false });
  }, [active, decided, proposalNumber, t]);

  const undo = React.useCallback(() => {
    if (!active) return;
    const activeEngine = engineRef.current!;
    const result = activeEngine.undoProposal(commands, active.id);
    if (!result.ok) {
      setStatus({ text: t("review.pilot.notUndone", { message: proposalErrorText(result.error) }), error: true, detail: result.error.message });
      return;
    }
    const next = snapshotView(commands.getSnapshot());
    onDocumentChange(next);
    persistDocument(next);
    forceRender();
    setStatus({
      text: t("review.pilot.undone", { number: proposalNumber(active.id), revision: result.value.revision }),
      error: false,
    });
  }, [active, commands, onDocumentChange, persistDocument, proposalNumber, t]);

  const dependenciesFor = (
    proposal: Proposal,
    index: number,
  ): number[] => {
    const graph = graphsRef.current.get(proposal.id);
    const node = graph?.nodes.find((entry) => entry.index === index);
    if (!graph || !node) return [];
    return node.depends_on
      .map((depId) => graph.nodes.find((entry) => entry.id === depId)?.index)
      .filter((depIndex): depIndex is number => depIndex !== undefined);
  };

  const acceptanceBlockReason = (proposal: Proposal, index: number): string | null => {
    const dependencies = dependenciesFor(proposal, index);
    for (const depIndex of dependencies) {
      const depResolution = resolutions[`${proposal.id}:${depIndex}`];
      const depStatus =
        depResolution?.status ??
        (proposal.status === "applied" ? "accepted" : proposal.status === "rejected" ? "rejected" : "pending");
      if (depStatus === "rejected") {
        return t("review.pilot.blockedRejected", { n: depIndex + 1 });
      }
      if (depStatus !== "accepted") {
        return t("review.pilot.blockedNeeds", { n: depIndex + 1 });
      }
    }
    return null;
  };

  const acceptOperation = React.useCallback(
    (proposal: Proposal, index: number) => {
      const activeEngine = engineRef.current!;
      const operation = proposal.operations[index];
      if (!operation) return;
      const block = acceptanceBlockReason(proposal, index);
      if (block) {
        setStatus({ text: t("review.pilot.opNotAccepted", { n: index + 1, reason: block }), error: true });
        return;
      }
      const current = snapshotView(commands.getSnapshot());
      const currentRevision = commands.getRevision();
      const expected = expectedRevisionsRef.current.get(proposal.id) ?? proposal.base_revision;
      if (currentRevision !== expected) {
        setStatus({
          text: t("review.pilot.opConflict", { n: index + 1, base: proposal.base_revision, current: currentRevision }),
          error: true,
        });
        return;
      }
      const singleId = `${proposal.id}-op-${index}-rev${currentRevision}`;
      const created = activeEngine.createProposal(current, [operation], proposal.context, singleId);
      if (!created.ok) {
        setStatus({
          text: t("review.pilot.opNotAccepted", { n: index + 1, reason: proposalErrorText(created.error) }),
          error: true,
          detail: created.error.message,
        });
        return;
      }
      const applied = activeEngine.applyProposal(commands, created.value.id, "owner-1");
      if (!applied.ok) {
        setStatus({
          text: t("review.pilot.opNotAccepted", { n: index + 1, reason: proposalErrorText(applied.error) }),
          error: true,
          detail: applied.error.message,
        });
        return;
      }
      decided(proposal.id);
      const next = snapshotView(commands.getSnapshot());
      onDocumentChange(next);
      persistDocument(next);
      const key = `${proposal.id}:${index}`;
      setResolutions((prev) => ({
        ...prev,
        [key]: { status: "accepted", singleProposalId: created.value.id },
      }));
      expectedRevisionsRef.current.set(proposal.id, applied.value.revision);
      forceRender();
      setStatus({
        text: t("review.pilot.opAccepted", { n: index + 1, number: proposalNumber(proposal.id), revision: applied.value.revision }),
        error: false,
      });
    },
    [commands, decided, onDocumentChange, persistDocument, resolutions, proposalNumber, t],
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const acceptOperationHandler = acceptOperation;

  const undoOperation = React.useCallback(
    (proposal: Proposal, index: number) => {
      const key = `${proposal.id}:${index}`;
      const resolution = resolutions[key];
      if (!resolution?.singleProposalId) return;
      const activeEngine = engineRef.current!;
      const result = activeEngine.undoProposal(commands, resolution.singleProposalId);
      if (!result.ok) {
        setStatus({
          text: t("review.pilot.opNotUndone", { n: index + 1, message: proposalErrorText(result.error) }),
          detail: result.error.message,
          error: true,
        });
        return;
      }
      const next = snapshotView(commands.getSnapshot());
      onDocumentChange(next);
      persistDocument(next);
      setResolutions((prev) => ({
        ...prev,
        [key]: { status: "pending" },
      }));
      expectedRevisionsRef.current.set(proposal.id, result.value.revision);
      forceRender();
      setStatus({
        text: t("review.pilot.opUndone", { n: index + 1, number: proposalNumber(proposal.id), revision: result.value.revision }),
        error: false,
      });
    },
    [commands, onDocumentChange, persistDocument, resolutions, proposalNumber, t],
  );

  const rejectOperation = React.useCallback(
    (proposal: Proposal, index: number) => {
      const key = `${proposal.id}:${index}`;
      const nextResolutions: Record<string, OperationResolution> = {
        ...resolutions,
        [key]: { status: "rejected" },
      };
      setResolutions(nextResolutions);
      const allRejected = proposal.operations.every(
        (_, opIndex) => nextResolutions[`${proposal.id}:${opIndex}`]?.status === "rejected",
      );
      if (allRejected && proposal.status !== "applied") {
        engineRef.current!.rejectProposal(proposal.id);
        decided(proposal.id);
      }
      forceRender();
      setStatus({
        text: t("review.pilot.opRejected", { n: index + 1, number: proposalNumber(proposal.id) }),
        error: false,
      });
    },
    [decided, resolutions, proposalNumber, t],
  );

  const activeBase = active ? basesRef.current.get(active.id) : undefined;
  const activeAfter = React.useMemo(() => {
    if (!active || !activeBase) return null;
    const preview = engineRef.current!.previewOperations(activeBase, active.operations);
    return preview.ok ? preview.value.document : null;
  }, [active, activeBase]);
  const names = React.useMemo(() => nameLookup([activeAfter, activeBase].filter((document) => document !== null && document !== undefined)), [activeAfter, activeBase]);
  const verdict = useAiBriefVerdict(projectBrief, active && activeBase && activeAfter ? { id: active.id, base: activeBase, after: activeAfter, operations: active.operations } : null);
  const hasOperationResolution = active
    ? active.operations.some((_, index) => {
        const resolution = resolutions[`${active.id}:${index}`];
        return resolution !== undefined && resolution.status !== "pending";
      })
    : false;
  const statusKind = active?.status ?? null;
  const currentRevision = commands.getRevision();
  // An operation accepted here makes a new version too: the proposal goes on from that one.
  const expectedRevision = active ? (expectedRevisionsRef.current.get(active.id) ?? active.base_revision) : currentRevision;
  const staleRevision =
    active !== undefined &&
    open(active) &&
    !settled(active) &&
    expectedRevision !== currentRevision
      ? currentRevision
      : null;
  const canApprove =
    !busy &&
    staleRevision === null &&
    !verdict.blocked &&
    active !== null &&
    (statusKind === "draft" || statusKind === "review") &&
    !hasOperationResolution;
  const canReject =
    !busy &&
    active !== null &&
    (statusKind === "draft" || statusKind === "review") &&
    !hasOperationResolution;
  const canUndo = !busy && active !== null && statusKind === "applied";
  const operationsEditable =
    !busy && active !== null && (statusKind === "draft" || statusKind === "review");

  return (
    <ReviewPart headingId="ai-approval-heading" testId="ai-approval" title={t("review.ai.title")} lead={t("review.ai.body")} wanted={pending.length > 0 || busy || Boolean(active) || status.error}>
      {profile ? null : (
        <div role="status" data-testid="ai-no-provider" className="lh-inspector-status">
          <AiNoProviderText />
          <ConnectionsLink label={t("ai.noProvider.link")} />
        </div>
      )}
      <AiUnfinishedPointer document={document} hidden={[...tasksRef.current.values()]} />
      <details
        className="lh-technical-details lh-review-more"
        data-testid="ai-request"
        open={askOpen || asking}
        onToggle={(event) => {
          if (!asking) setAskOpen(event.currentTarget.open);
        }}
      >
      <summary>{t("review.ai.ask")}</summary>
      {profile ? (
        <>
          <p className="lh-inspector-hint" data-testid="ai-provider">
            {t("ai.provider", { name: profile.name, model: profile.model, endpoint: profile.endpoint })}
          </p>
          <AiConnectionState profile={profile} testId="ai-connection" />
        </>
      ) : null}
      <div className="lh-inspector-field">
        <label htmlFor="ai-brief">{t("review.ai.brief")}</label>
        <input
          id="ai-brief"
          className="lh-inspector-input"
          value={brief}
          onChange={(event) => setBrief(event.currentTarget.value)}
        />
      </div>
      <div className="lh-inspector-field">
        <label htmlFor="ai-frame">{t("review.ai.frame")}</label>
        <select
          id="ai-frame"
          className="lh-inspector-input"
          title={layerNameIndex(document).get(frameId)}
          value={frameId}
          onChange={(event) => setFrameId(event.currentTarget.value)}
        >
          {rootIds.map((id) => (
            <option key={id} value={id}>
              {layerNameIndex(document).get(id) || t("review.layer.unnamed")}
            </option>
          ))}
        </select>
        {rootIds.length === 0 && excluded.length > 0 ? <p className="lh-hint" data-testid="ai-no-frame">{t("review.ai.allTakenAway")}</p> : null}
      </div>
      {profile && frameId ? (
        <AiRequestPreview profile={profile} brief={brief} document={document} selectionIds={[frameId]} />
      ) : null}
      <div className="lh-editor-actions">
        <Button variant="primary" size="compact" disabled={busy || !frameId || !profile} onClick={() => void propose()}>
          {t("review.ai.propose")}
        </Button>
        {busy ? (
          <Button variant="ghost" size="compact" onClick={cancelRun}>
            {t("ai.cancel")}
          </Button>
        ) : null}
      </div>
      <AiBudgetControl />
      </details>
      <div
        role={status.error ? "alert" : "status"}
        data-testid="ai-status"
        className={status.error ? "lh-inspector-status lh-inspector-status--error" : busy || status.text ? "lh-inspector-status" : undefined}
      >
        {busy && backoff ? <AiBackoffText wait={backoff} /> : busy ? <AiRunProgress stage={stage} /> : status.text}
        {status.detail ? <TechnicalDetails text={status.detail} /> : null}
      </div>
      {!busy && briefConflict && retryRequest ? (
        <AiRequestConflict
          conflict={briefConflict}
          disabled={!profile}
          onSend={(command) => void propose({ ...retryRequest, ...(command ? { brief: command } : {}), acceptBriefConflict: true })}
        />
      ) : null}
      {!busy && retryRequest && !briefConflict ? (
        <Button variant="ghost" size="compact" disabled={!profile} onClick={() => void propose(retryRequest)}>
          {t("ai.retry")}
        </Button>
      ) : null}
      {status.unlock ? (
        <VaultUnlockPrompt onUnlocked={() => setStatus({ text: t("vault.prompt.unlocked"), error: false })} />
      ) : null}
      <section aria-label={t("review.ai.pendingAria")} data-testid="pending-proposals">
        <h3>{t("review.ai.pendingHeading", { count: pending.length })}</h3>
        {pending.length === 0 ? (
          <p className="lh-hint" data-testid="pending-empty">
            {t("review.ai.pendingEmpty")}
          </p>
        ) : (
          <ul className="lh-pending-list">
            {pending.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="lh-link-button"
                  aria-pressed={item.id === activeProposalId}
                  data-testid="pending-proposal"
                  onClick={() => setActiveProposalId(item.id)}
                >
                  {t("review.ai.pendingItem", { number: proposalNumber(item.id), count: item.operations.length, base: item.base_revision })}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {active && staleRevision !== null && (
        <div role="alert" data-testid="ai-stale" className="lh-inspector-status lh-inspector-status--error">
          <p>{t(partly(active) ? "ai.stale.rest" : "ai.stale", { base: expectedRevision, current: staleRevision })}</p>
          <Button variant="primary" size="compact" disabled={busy || !profile} onClick={regenerate}>
            {t("ai.staleRegenerate")}
          </Button>
          {/* Not after a per-operation decision: comparing again would bring decided operations back. */}
          {activeBase && !hasOperationResolution ? (
            <AiStaleConflict base={activeBase} current={snapshotView(commands.getSnapshot())} operations={active.operations} onCompare={compareAgain} />
          ) : null}
        </div>
      )}
      {active && (
        <div data-testid="ai-proposal" data-proposal-status={active.status}>
          <p>
            {t("review.ai.proposal", { number: proposalNumber(active.id), status: statusText(active), base: active.base_revision })}
          </p>
          <AiKeptTexts texts={keptRef.current.get(active.id) ?? []} />
          <p data-testid="ai-diff">
            {t("review.ai.diff", { modified: active.diff.modified_ids.map((id) => subjectName(t, names, id.value)).join(", ") || t("review.none"), frames: active.diff.affected_frame_ids.map((id) => subjectName(t, names, id.value, "frame")).join(", ") || t("review.none") })}
          </p>
          {activeBase && activeAfter ? (
            <>
              <AiRenderDiff
                before={activeBase}
                after={activeAfter}
                pageIds={active.diff.affected_page_ids.map((id) => id.value)}
                {...(loadAssets ? { loadAssets } : {})}
              />
              <AiLayerDiff before={activeBase} after={activeAfter} />
            </>
          ) : null}
          {(active.status === "draft" || active.status === "review") && activeBase ? (
            <AiResultConflicts verdict={verdict} onVariant={() => verdict.compliant && replaceActive(activeBase, verdict.compliant, "ai.brief.variantReady")} />
          ) : null}
          <ol
            className="lh-proposal-ops"
            aria-label={t("review.ai.opsAria")}
            data-testid="proposal-operations"
          >
            {active.operations.map((operation, index) => {
              const key = `${active.id}:${index}`;
              const resolution = resolutions[key];
              const opStatus =
                resolution?.status ??
                (active.status === "applied"
                  ? "accepted"
                  : active.status === "rejected"
                    ? "rejected"
                    : active.status === "superseded"
                      ? "undone"
                      : "pending");
              const dependencies = dependenciesFor(active, index);
              const blockReason =
                operationsEditable && opStatus === "pending"
                  ? acceptanceBlockReason(active, index)
                  : null;
              const descriptionId = blockReason ? `op-block-${active.id}-${index}` : undefined;
              return (
                <li
                  key={key}
                  className="lh-proposal-op"
                  data-testid={`proposal-op-${index}`}
                  data-op-status={opStatus}
                >
                  <p className="lh-proposal-op-title">
                    <strong>{t("review.ai.operation", { n: index + 1 })}</strong> <AiOperationText operation={operation} names={names} before={activeBase} />
                  </p>
                  <p className="lh-proposal-op-meta">
                    {t("review.ai.statusLabel")} <span data-testid={`op-status-${index}`} data-status={opStatus}>{t(`review.opStatus.${opStatus}`)}</span>
                    {dependencies.length > 0
                      ? t("review.ai.dependsOn", { list: dependencies.map((depIndex) => t("review.ai.operationRef", { n: depIndex + 1 })).join(", ") })
                      : ""}
                  </p>
                  {blockReason && (
                    <p id={descriptionId} className="lh-hint" data-testid={`op-blocked-${index}`}>
                      {blockReason}
                    </p>
                  )}
                  {operationsEditable && opStatus === "pending" && (
                    <div className="lh-editor-actions">
                      <Button
                        variant="primary"
                        size="compact"
                        disabled={blockReason !== null || verdict.blocked}
                        aria-describedby={descriptionId}
                        onClick={() => acceptOperationHandler(active, index)}
                      >
                        {t("review.ai.acceptOp", { n: index + 1 })}
                      </Button>
                      <Button
                        variant="ghost"
                        size="compact"
                        onClick={() => rejectOperation(active, index)}
                      >
                        {t("review.ai.rejectOp", { n: index + 1 })}
                      </Button>
                    </div>
                  )}
                  {operationsEditable && opStatus === "accepted" && resolution?.singleProposalId && (
                    <div className="lh-editor-actions">
                      <Button
                        variant="ghost"
                        size="compact"
                        onClick={() => undoOperation(active, index)}
                      >
                        {t("review.ai.undoOp", { n: index + 1 })}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="lh-editor-actions">
            <Button variant="primary" size="compact" disabled={!canApprove} onClick={approve}>
              {t("review.ai.approve")}
            </Button>
            <Button variant="ghost" size="compact" disabled={!canReject} onClick={reject}>
              {t("review.ai.reject")}
            </Button>
            <Button variant="ghost" size="compact" disabled={!canUndo} onClick={undo}>
              {t("command.undo")}
            </Button>
          </div>
        </div>
      )}
      {lastRun && (
        <>
          <p data-testid="ai-run" className="lh-inspector-hint">
            {t("review.pilot.run", {
              status: t(`review.runStatus.${lastRun.status}`),
              ms: lastRun.elapsedMs,
              tokens: lastRun.tokensReported !== undefined
                ? t("ai.tokens.reported", { n: lastRun.tokensReported })
                : lastRun.tokensEstimated !== undefined
                  ? t("ai.tokens.estimated", { n: lastRun.tokensEstimated })
                  : t("review.pilot.unknownTokens"),
              cost: lastBill ? totalCostText(t, locale, computeTaskCost(lastBill.attempts, lastBill.prices)) : t("ai.cost.unknown"),
            })}
          </p>
          <TechnicalDetails text={lastRun.runId} testId="ai-run-details" />
        </>
      )}
      {lastRun ? <AiTaskCost taskId={lastRun.taskId} /> : null}
      {lastRun ? <AiSentDecisions taskId={lastRun.taskId} /> : null}
    </ReviewPart>
  );
}

const THEME_LABEL = {
  light: "prefs.value.light",
  dark: "prefs.value.dark",
  system: "prefs.value.system",
} as const;
const DENSITY_LABEL = {
  compact: "prefs.value.compact",
  comfortable: "prefs.value.comfortable",
} as const;

/** Forma settings row: label and description on the start side, the control on the end side. */
const SettingRow: React.FC<{ title: string; body: string; children: React.ReactNode; titleId?: string }> = ({
  title,
  body,
  children,
  titleId,
}) => (
  <div className="lh-setting-row" role="group" aria-labelledby={titleId}>
    <div className="lh-setting-row-text">
      <h3 id={titleId}>{title}</h3>
      <p>{body}</p>
    </div>
    <div className="lh-setting-row-control">{children}</div>
  </div>
);

/** All values of a setting at once: the choice in use is pressed, any other is one click away. */
function Choice<Value extends string>({ label, labels, value, onChange }: {
  label: string;
  labels: Readonly<Record<Value, MessageKey>>;
  value: Value;
  onChange: (value: Value) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="lh-segmented" role="group" aria-label={label}>
      {(Object.keys(labels) as Value[]).map((option) => (
        <button key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)}>
          {t(labels[option])}
        </button>
      ))}
    </div>
  );
}

export const SettingsPreferences: React.FC = () => {
  const preferences = usePreferences();
  const { t } = useI18n();
  const [asking, setAsking] = React.useState(false);
  const original = preferences.theme === DEFAULT_PREFERENCES.theme && preferences.density === DEFAULT_PREFERENCES.density;
  return (
    <div className="lh-route lh-settings">
      <div className="lh-projects-hero">
        <div className="lh-projects-hero-text">
          <h1>{t("prefs.title")}</h1>
          <p>{t("prefs.subtitle")}</p>
          <p className="lh-sr-only" role="status" data-testid="preferences-status">
            {t("prefs.status", { theme: t(THEME_LABEL[preferences.theme]), density: t(DENSITY_LABEL[preferences.density]) })}
          </p>
        </div>
        <SettingsNav />
      </div>
      <div className="lh-settings-list lh-settings-list--wide">
        <section className="lh-setting-card lh-settings-section" aria-labelledby="prefs-appearance">
          <h2 id="prefs-appearance" className="lh-settings-section-title">{t("prefs.section.appearance")}</h2>
          <SettingRow title={t("prefs.theme.title")} body={t("prefs.theme.body")}>
            <Choice label={t("prefs.theme.title")} labels={THEME_LABEL} value={preferences.theme} onChange={(theme) => updatePreferences({ theme })} />
          </SettingRow>
          <SettingRow title={t("prefs.density.title")} body={t("prefs.density.body")}>
            <Choice label={t("prefs.density.title")} labels={DENSITY_LABEL} value={preferences.density} onChange={(density) => updatePreferences({ density })} />
          </SettingRow>
          <SettingRow title={t("prefs.locale.title")} body={t("prefs.locale.body")}>
            <LocaleSelect />
          </SettingRow>
          {/* It gives back two choices of this card and deletes nothing, so it is an ordinary button. */}
          <SettingRow title={t("prefs.reset.title")} body={t(original ? "prefs.reset.nothing" : "prefs.reset.body")}>
            <Button variant="ghost" size="comfortable" disabled={original} title={original ? t("prefs.reset.nothing") : undefined} onClick={() => setAsking(true)}>
              {t("prefs.reset.action")}
            </Button>
          </SettingRow>
        </section>
        <section className="lh-settings-section lh-settings-section--keys" aria-label={t("prefs.section.keys")}>
          <KeymapSettings />
        </section>
        <details className="lh-setting-card lh-settings-section" data-testid="prefs-developer">
          <summary>{t("prefs.developer")}</summary>
          <div className="lh-setting-row">
            <div className="lh-setting-row-text"><p>{t("prefs.developer.body")}</p></div>
            <div className="lh-setting-row-control"><LayoutStressToggle /></div>
          </div>
        </details>
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={t("prefs.reset.confirmTitle")}
          actions={
            <>
              <Button variant="ghost" data-autofocus onClick={() => setAsking(false)}>{t("import.cancel")}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  resetPreferences();
                  setAsking(false);
                }}
              >
                {t("prefs.reset.confirm")}
              </Button>
            </>
          }
        >
          <p>{t("prefs.reset.confirmBody")}</p>
        </ConfirmDialog>
      </div>
    </div>
  );
};
