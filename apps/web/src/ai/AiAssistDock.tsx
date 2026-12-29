// UX14: optional AI assist dock in Design. Closed by default. Same pipeline as Review
// (runAiProposal); the selection is the context. A proposal changes nothing until the user
// applies it, and applying is ONE undoable batch through the editor session.
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import * as React from "react";
import { X } from "lucide-react";
import { Link, useInRouterContext } from "react-router-dom";
import type { ApplyResult, CommandResult, Document, Operation } from "@layouthero/core";
import { ProposalEngine, buildProposalDependencyGraph, collectExistingIds, computeProposalDiff, evaluateProposalSelection, type Proposal } from "@layouthero/proposal";
import { Button } from "../components/Button.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import type { CanvasBatch } from "../canvas/types.ts";
import { activeAiProfile, profileConnection, useAiProfiles } from "./aiProfiles.ts";
import { AiConnectionState, AiNoProviderText, AiTermsSummary } from "./AiProfileState.tsx";
import { AiBackoffText } from "./AiBackoffText.tsx";
import { AiBudgetControl } from "./AiBudgetControl.tsx";
import { AiRunProgress } from "./AiRunProgress.tsx";
import { AiLayerDiff, AiRenderDiff } from "./AiRenderDiff.tsx";
import { AiOperationText } from "./AiOperationText.tsx";
import { HiddenByTokensNote } from "./HiddenByTokensNote.tsx";
import { AiKeptTexts } from "./AiKeptTexts.tsx";
import type { KeptText } from "./aiTextGuard.ts";
import { AiStaleConflict } from "./AiStaleConflict.tsx";
import { nameLookup } from "../routes/ExploreMerge.tsx";
import { AiRequestPreview } from "./AiRequestPreview.tsx";
import type { PreviewRendererLoader } from "./explorePreview.ts";
import type { BackoffWait } from "@layouthero/provider";
import { AiOutboundNotice, BASELINE_AI_CLASSES, aiOutbound } from "./AiOutboundNotice.tsx";
import { aiRequestDataClasses, resumeAiRun, runAiProposal, type AiContextSummary, type AiFailure, type AiProposalResult, type AiRunStage } from "./aiPipeline.ts";
import { AiDecisions, AiSentDecisions } from "./AiDecisions.tsx";
import { AiRequestConflict, AiResultConflicts } from "./AiBriefConflict.tsx";
import { useAiBrief, useAiBriefVerdict, type BriefLoader } from "./aiBrief.ts";
import { useAiMemory } from "./aiMemory.ts";
import { AiTaskCost } from "./AiTaskCost.tsx";
import { AiUnfinishedRuns } from "./AiUnfinishedRuns.tsx";
import type { StoredAiRun } from "./aiMemory.ts";
import { closeAiRuns } from "./aiRuns.ts";
import { aiFailureDetail, aiFailureText } from "./aiFailureText.ts";
import { VaultUnlockPrompt } from "../secrets/VaultUnlockPrompt.tsx";

export interface AiAssistDockProps {
  document: Document;
  /** Selected layer ids: the context of the request. */
  selection: readonly string[];
  canEdit: boolean;
  onCommand?: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** The editor session's own undo, so the applied batch is one ordinary history step. */
  onUndo?: () => void;
  onClose: () => void;
  /** Data URLs of the project's assets, for the before/after pictures. */
  assetUrls?: Readonly<Record<string, string>>;
  loadRenderer?: PreviewRendererLoader;
  /** The project's brief: its accepted decisions can be taken over for the AI. */
  loadBrief?: BriefLoader;
  /** Holds the command and the answer while the dock is closed: the inspector it stands over is needed in between. */
  memory?: { current: AiDockMemory | null };
  /** Leads to a layer of the open page; undefined for a layer that is not there. */
  onShowLayer?: (id: string) => (() => void) | undefined;
}

/** What the dock shows again when it comes back in the same project. */
export interface AiDockMemory {
  projectId: string;
  brief: string;
  phase: Phase;
  engine: ProposalEngine;
}

/** What a run asked for; a retry sends the same command and selection again. */
interface AiDockRequest {
  brief: string;
  selection: readonly string[];
  /** The task this request belongs to, when it is another attempt. */
  taskId?: string;
  /** The person agreed to send a request again whose fate is unknown. */
  acceptUnknown?: boolean;
  /** The person chose what to send after a conflict with the brief. */
  acceptBriefConflict?: boolean;
  /** Runs with the profile of the earlier attempt instead of the active one. */
  profileId?: string;
}

type Phase =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "proposal"; proposal: Proposal; base: Document; after: Document; summary: string; keptTexts: KeptText[]; context: AiContextSummary; taskId: string; left: readonly number[] }
  | { kind: "applied"; proposal: Proposal; revision: number; taskId: string; count: number }
  | { kind: "failed"; failure: AiFailure; runId: string; request: AiDockRequest }
  | { kind: "info"; text: string };

/**
 * The operations a person kept. What needs a left out operation is left out with it, by the same dependency graph
 * that checked the proposal. `after` is null when the rest does not work on its own.
 */
function chosenPart(proposal: Proposal, base: Document, whole: Document, left: readonly number[]) {
  const all = { operations: proposal.operations as readonly Operation[], after: whole as Document | null, diff: proposal.diff, needs: new Map<number, number[]>() };
  if (left.length === 0) return all;
  const operations = [...proposal.operations];
  const built = buildProposalDependencyGraph(operations, collectExistingIds(base));
  if (!built.ok) return all;
  const kept = evaluateProposalSelection(built.graph, operations, built.graph.nodes.filter((node) => !left.includes(node.index)).map((node) => node.id));
  const preview = kept.can_approve ? new ProposalEngine().previewOperations(base, kept.operations) : null;
  const after = preview?.ok ? preview.value.document : null;
  return {
    operations: kept.operations as readonly Operation[],
    after,
    diff: computeProposalDiff(base, after ?? base),
    needs: new Map(kept.unavailable.map((entry) => [entry.index, entry.blocked_by.map((other) => other.index)])),
  };
}

/** A dock lower than this, in CSS px, has no room for the command and an answer. */
const LOW_DOCK = 560;
/** Room for the two pictures in the dock, in CSS px. */
const PICTURE_WIDTH = 388;

export const AiAssistDock: React.FC<AiAssistDockProps> = ({
  document,
  selection,
  canEdit,
  onCommand,
  onUndo,
  onClose,
  assetUrls,
  loadRenderer,
  loadBrief,
  memory,
  onShowLayer,
}) => {
  const { t } = useI18n();
  const projectId = document.manifest.project_id.value;
  const [kept] = React.useState(() => (memory?.current?.projectId === projectId ? memory.current : null));
  const inRouter = useInRouterContext();
  const savedProfiles = useAiProfiles();
  const profile = activeAiProfile(savedProfiles);
  const [brief, setBrief] = React.useState(kept?.brief ?? "");
  const [phase, setPhase] = React.useState<Phase>(kept?.phase ?? { kind: "idle" });
  const [backoff, setBackoff] = React.useState<BackoffWait | null>(null);
  const [applyError, setApplyError] = React.useState<string | null>(null);
  const engineRef = React.useRef<ProposalEngine | null>(kept?.engine ?? null);
  if (!engineRef.current) engineRef.current = new ProposalEngine();
  const abortRef = React.useRef<AbortController | null>(null);
  const headingId = React.useId();
  const briefId = React.useId();
  const revision = document.manifest.revision;

  React.useEffect(() => {
    // A request ends with the dock, so only the command is left of one that still ran.
    if (memory) memory.current = { projectId, brief, phase: phase.kind === "running" ? { kind: "idle" } : phase, engine: engineRef.current! };
  }, [brief, memory, phase, projectId]);

  // Leaving Design (unmount) aborts an in-flight request.
  React.useEffect(() => () => abortRef.current?.abort(), []);

  const projectBrief = useAiBrief(loadBrief);
  const hasDecisions = useAiMemory().decisions.some((decision) => decision.scope.project_id === projectId);

  const [stage, setStage] = React.useState<AiRunStage>("connecting");

  const showResult = React.useCallback((result: AiProposalResult, request: AiDockRequest) => {
    if (!result.ok) {
      setPhase({ kind: "failed", failure: result.failure, runId: result.runId, request: { ...request, taskId: result.taskId, acceptUnknown: false } });
      return;
    }
    const preview = engineRef.current!.previewOperations(result.base, result.proposal.operations);
    // createProposal already previewed these operations on this base.
    const after = preview.ok ? preview.value.document : result.base;
    setPhase({ kind: "proposal", proposal: result.proposal, base: result.base, after, summary: result.summary, keptTexts: result.keptTexts, context: result.context, taskId: result.taskId, left: [] });
  }, []);

  const run = React.useCallback(async (retry?: AiDockRequest) => {
    const request = retry ?? { brief, selection: [...selection] };
    const sender = savedProfiles.profiles.find((entry) => entry.id === request.profileId) ?? profile;
    if (!sender || !request.brief.trim()) return;
    if (phase.kind === "proposal") closeAiRuns([phase.taskId]);
    const controller = new AbortController();
    abortRef.current = controller;
    setApplyError(null);
    setCompareNote(null);
    setPhase({ kind: "running" });
    setBackoff(null);
    setStage("connecting");
    const result = await runAiProposal({
      profile: sender,
      ...(request.taskId ? { taskId: request.taskId } : {}),
      ...(request.acceptUnknown ? { acceptUnknown: true } : {}),
      ...(request.acceptBriefConflict ? { acceptBriefConflict: true } : {}),
      ...(loadBrief ? { loadBrief } : {}),
      brief: request.brief,
      document,
      selectionIds: request.selection,
      engine: engineRef.current!,
      signal: controller.signal,
      onStage: setStage,
      onBackoff: (wait) => {
        if (abortRef.current === controller) setBackoff(wait);
      },
    });
    if (abortRef.current === controller) abortRef.current = null;
    showResult(result, request);
  }, [brief, document, loadBrief, phase, profile, savedProfiles, selection, showResult]);

  const openSaved = React.useCallback(async (run: StoredAiRun) => {
    const result = await resumeAiRun({ taskId: run.journal.run_id, document, engine: engineRef.current! });
    if (result) showResult(result, { brief: run.command, selection: run.selectionIds });
  }, [document, showResult]);

  const cancel = React.useCallback(() => abortRef.current?.abort(), []);

  const part = React.useMemo(
    () => (phase.kind === "proposal" ? chosenPart(phase.proposal, phase.base, phase.after, phase.left) : null),
    [phase],
  );
  const toggle = (index: number) => {
    if (phase.kind !== "proposal") return;
    setApplyError(null);
    setPhase({ ...phase, left: phase.left.includes(index) ? phase.left.filter((entry) => entry !== index) : [...phase.left, index] });
  };

  const apply = React.useCallback(() => {
    if (phase.kind !== "proposal" || !onCommand || !part?.after) return;
    const { proposal } = phase;
    // Stale guard first: the store would also refuse, but the user gets recovery, not an error code.
    if (proposal.base_revision !== revision) return;
    const result = onCommand({ expected_revision: proposal.base_revision, operations: [...part.operations] });
    if (!result.ok) {
      setApplyError(t("ai.dock.applyFailed", { message: commandErrorText(result.error) }));
      return;
    }
    setApplyError(null);
    closeAiRuns([phase.taskId]);
    setPhase({ kind: "applied", proposal, revision: result.value.revision, taskId: phase.taskId, count: part.operations.length });
  }, [onCommand, part, phase, revision, t]);

  const reject = React.useCallback(() => {
    if (phase.kind === "proposal") {
      engineRef.current!.rejectProposal(phase.proposal.id);
      closeAiRuns([phase.taskId]);
    }
    setApplyError(null);
    setPhase({ kind: "info", text: t("ai.dock.rejected") });
  }, [phase, t]);

  const [compareNote, setCompareNote] = React.useState<string | null>(null);

  const compareAgain = React.useCallback(() => {
    if (phase.kind !== "proposal") return;
    const engine = engineRef.current!;
    const rebased = engine.createProposal(document, phase.proposal.operations, phase.proposal.context);
    const preview = engine.previewOperations(document, phase.proposal.operations);
    if (!rebased.ok || !preview.ok) {
      setCompareNote(t("ai.stale.cannotApply"));
      return;
    }
    engine.rejectProposal(phase.proposal.id);
    setApplyError(null);
    setCompareNote(t("ai.stale.rebased"));
    setPhase({ ...phase, proposal: rebased.value, base: document, after: preview.value.document });
  }, [document, phase, t]);

  const verdict = useAiBriefVerdict(projectBrief, phase.kind === "proposal" && part ? { id: `${phase.proposal.id}:${phase.left.join()}`, base: phase.base, after: part.after ?? phase.base, operations: part.operations } : null);
  const keepCompliant = () => {
    if (phase.kind !== "proposal" || !verdict.compliant) return;
    const engine = engineRef.current!;
    const created = engine.createProposal(phase.base, verdict.compliant, phase.proposal.context);
    const preview = engine.previewOperations(phase.base, verdict.compliant);
    if (!created.ok || !preview.ok) return;
    engine.rejectProposal(phase.proposal.id);
    setPhase({ ...phase, proposal: created.value, after: preview.value.document, left: [] });
  };

  // Where the dock is low, an answer would start below its edge. The pictures come later and make the room to scroll, so
  // the answer is held at the top until the person scrolls or presses something. In a dock of any height the caption of
  // the pictures and the way to enlarge them are not left under the answers that stick to the foot.
  const dockRef = React.useRef<HTMLElement>(null);
  const proposalId = phase.kind === "proposal" ? phase.proposal.id : null;
  React.useEffect(() => {
    const dock = dockRef.current;
    const result = proposalId === null ? null : dock?.querySelector<HTMLElement>(".lh-ai-result");
    if (!dock || !result) return;
    const hold = () => {
      const low = dock.clientHeight < LOW_DOCK;
      let top = low ? result.offsetTop - (dock.firstElementChild as HTMLElement).offsetHeight - 8 : 0;
      const [caption, answers] = [result.querySelector<HTMLElement>(".lh-ai-diff-foot"), dock.querySelector<HTMLElement>(".lh-ai-decide")];
      if (caption && answers) {
        const end = caption.getBoundingClientRect().bottom - dock.getBoundingClientRect().top + dock.scrollTop;
        top = Math.max(top, end + 6 - (dock.clientHeight - answers.offsetHeight));
      }
      if (low || top > 0) dock.scrollTop = top;
    };
    hold();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(hold);
    observer.observe(result);
    const letGo = () => observer.disconnect();
    const moves = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const move of moves) dock.addEventListener(move, letGo, { passive: true, once: true });
    return () => {
      letGo();
      for (const move of moves) dock.removeEventListener(move, letGo);
    };
  }, [proposalId]);

  const stale = phase.kind === "proposal" && phase.proposal.base_revision !== revision;
  const running = phase.kind === "running";
  const repeat = (request: AiDockRequest) => (
    <Button variant="ghost" size="compact" disabled={!profile || !canEdit} onClick={() => void run(request)}>
      {t("ai.retry")}
    </Button>
  );
  const names = React.useMemo(() => nameLookup(phase.kind === "proposal" ? [phase.after, phase.base, document] : [document]), [document, phase]);
  const named = (ids: readonly string[]) => ids.map((id) => names.get(id)?.trim() || id).join(", ");
  const selectionText = selection.length > 0 ? t("ai.dock.selection", { ids: named(selection) }) : t("ai.dock.selectionNone");
  const sent =
    phase.kind === "proposal"
      ? aiRequestDataClasses(phase.context, Boolean(profile?.keyRef))
      : [...BASELINE_AI_CLASSES, ...(document.tokens.length > 0 ? (["design-tokens"] as const) : []), ...(hasDecisions ? (["project-decisions"] as const) : []), ...(profile?.keyRef ? (["credentials"] as const) : [])];
  const outbound = profile ? aiOutbound(profile, sent) : null;
  // What stands in the way of sending is not left folded.
  const termsMatter = Boolean(profile && outbound) && (!outbound!.decision.allowed || profileConnection(savedProfiles, profile!.id) === "failed");
  const [termsOpen, setTermsOpen] = React.useState(termsMatter);
  React.useEffect(() => {
    if (termsMatter) setTermsOpen(true);
  }, [termsMatter]);
  const answered = phase.kind === "proposal" && Boolean(part);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  React.useEffect(() => setDetailsOpen(false), [proposalId]);
  const canRun = Boolean(profile) && canEdit && !running && brief.trim().length > 0;

  return (
    <section ref={dockRef} className="lh-review-card lh-review-panel lh-ai-dock" data-testid="ai-dock" aria-labelledby={headingId}>
      <header className="lh-ai-dock-head">
        <h2 id={headingId}>{t("ai.dock.title")}</h2>
        <Button className="lh-project-tool" variant="icon" size="compact" title={t("ai.dock.close")} onClick={onClose}>
          <X size={16} aria-hidden="true" />
          <span className="lh-sr-only">{t("ai.dock.close")}</span>
        </Button>
      </header>
      {profile ? null : (
        <div role="status" data-testid="ai-dock-no-provider" className="lh-inspector-status">
          <AiNoProviderText />
          {inRouter ? (
            <Link className="lh-button lh-button--primary lh-button--compact" to="/settings/connections">{t("ai.noProvider.link")}</Link>
          ) : (
            <a className="lh-button lh-button--primary lh-button--compact" href="/settings/connections">{t("ai.noProvider.link")}</a>
          )}
        </div>
      )}
      <div className="lh-ai-ask" data-short={phase.kind === "proposal"}>
        <label htmlFor={briefId}>{t("ai.dock.brief")}</label>
        {/* What the command is about, in one line; what is sent with it stands below, with the provider. */}
        <p className="lh-ai-scope" data-testid="ai-dock-selection" data-node-ids={selection.join(" ")} title={selectionText}>{selectionText}</p>
        <textarea
          id={briefId}
          rows={2}
          value={brief}
          placeholder={t("ai.dock.briefExample")}
          onChange={(event) => setBrief(event.currentTarget.value)}
          onKeyDown={(event) => {
            // Shift+Enter makes a new line; Enter that ends a composed character is not a command.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (canRun) void run();
          }}
        />
        <div className="lh-ai-ask-foot">
          <span className="lh-hint">{running ? null : t("ai.dock.enterHint")}</span>
          {running ? (
            <Button variant="ghost" size="compact" onClick={cancel}>
              {t("ai.cancel")}
            </Button>
          ) : null}
          <Button variant={phase.kind === "proposal" ? "ghost" : "primary"} size="compact" disabled={!canRun} onClick={() => void run()}>
            {t("ai.dock.run")}
          </Button>
        </div>
      </div>
      {profile && outbound ? (
        <details className="lh-ai-terms" open={termsOpen} onToggle={(event) => setTermsOpen(event.currentTarget.open)}>
          <AiTermsSummary
            profile={profile}
            host={outbound.host}
            where={t(`ai.dest.${outbound.decision.destination}` as MessageKey)}
            local={outbound.decision.destination === "loopback"}
            // What leaves this device is said without unfolding anything.
            sends={outbound.decision.destination === "loopback" ? null : t("ai.dock.sends", { classes: outbound.classes.map((entry) => t(`ai.dataClass.${entry}` as MessageKey)).join(", ") })}
          />
          <p className="lh-inspector-hint" data-testid="ai-dock-context">
            {phase.kind === "proposal"
              ? t("ai.context", {
                  nodes: phase.context.nodeCount,
                  texts: phase.context.textCount,
                  tokens: phase.context.tokenCount,
                  private: phase.context.excludedPrivate.length,
                })
              : t("ai.contextBefore")}
          </p>
          <p className="lh-inspector-hint" data-testid="ai-dock-provider">
            {t("ai.provider", { name: profile.name, model: profile.model, endpoint: profile.endpoint })}{" "}
            {inRouter ? <Link to="/settings/connections">{t("conn.change")}</Link> : null}
          </p>
          <AiConnectionState profile={profile} testId="ai-dock-connection" tag={false} />
          <AiOutboundNotice profile={profile} dataClasses={sent} testId="ai-dock-outbound" />
        </details>
      ) : null}
      {running ? (
        <p role="status" data-testid="ai-dock-running" className="lh-inspector-status">
          {backoff ? <AiBackoffText wait={backoff} /> : <AiRunProgress stage={stage} />}
        </p>
      ) : null}
      {running ? (
        <span className="lh-ai-progress" aria-hidden="true" />
      ) : null}
      {phase.kind === "failed" ? (
        <div
          role={phase.failure.kind === "cancelled" ? "status" : "alert"}
          data-testid="ai-dock-error"
          data-failure={phase.failure.kind}
          className={phase.failure.kind === "cancelled" ? "lh-inspector-status" : "lh-inspector-status lh-inspector-status--error"}
        >
          <p>{aiFailureText(t, phase.failure)}</p>
          {phase.failure.briefConflict ? (
            <AiRequestConflict
              conflict={phase.failure.briefConflict}
              disabled={!profile || !canEdit}
              onSend={(command) => void run({ ...phase.request, ...(command ? { brief: command } : {}), acceptBriefConflict: true })}
            />
          ) : phase.failure.kind === "budget_exceeded" ? (
            <AiBudgetControl testId="ai-dock-budget" needed={Number(phase.failure.params?.needed ?? 0)} repeat={repeat(phase.request)} />
          ) : (
            repeat(phase.request)
          )}
        </div>
      ) : null}
      {phase.kind === "failed" && phase.failure.kind === "vault_locked" ? <VaultUnlockPrompt onUnlocked={() => setPhase({ kind: "idle" })} /> : null}
      {phase.kind === "info" ? (
        <p role="status" data-testid="ai-dock-info" className="lh-inspector-status">
          {phase.text}
        </p>
      ) : null}
      {phase.kind === "proposal" && part ? (
        <div className="lh-ai-result" data-testid="ai-dock-proposal">
          {stale ? (
            <div role="alert" data-testid="ai-dock-stale" className="lh-inspector-status lh-inspector-status--warning">
              <p>{t("ai.stale", { base: phase.proposal.base_revision, current: revision })}</p>
              <Button variant="primary" size="compact" disabled={!profile || running} onClick={() => void run()}>
                {t("ai.staleRegenerate")}
              </Button>
              <AiStaleConflict base={phase.base} current={document} operations={phase.proposal.operations} onCompare={compareAgain} />
            </div>
          ) : null}
          {compareNote ? <p role="status" className="lh-inspector-status" data-testid="ai-compare-note">{compareNote}</p> : null}
          <h3>{t("ai.dock.opsHeading", { count: phase.proposal.operations.length })}</h3>
          {phase.summary ? <p>{t("ai.dock.summary", { summary: phase.summary })}</p> : null}
          <AiKeptTexts texts={phase.keptTexts} />
          <AiRenderDiff
            before={phase.base}
            after={part.after ?? phase.base}
            pageIds={phase.proposal.diff.affected_page_ids.map((id) => id.value)}
            maxWidth={PICTURE_WIDTH}
            {...(onShowLayer ? { onShowLayer } : {})}
            {...(assetUrls ? { assetUrls } : {})}
            {...(loadRenderer ? { loadRenderer } : {})}
          />
          <HiddenByTokensNote before={phase.base} after={part.after ?? phase.base} />
          <ol className="lh-proposal-ops">
            {phase.proposal.operations.map((operation, index) => {
              const text = <AiOperationText operation={operation} names={names} before={phase.base} />;
              if (phase.proposal.operations.length === 1) return <li key={index} className="lh-proposal-op">{text}</li>;
              const needs = part.needs.get(index);
              const hintId = `${briefId}-needs-${index}`;
              return (
                <li key={index} className="lh-proposal-op">
                  <label className="lh-checkbox-row">
                    <input
                      type="checkbox"
                      checked={!phase.left.includes(index) && !needs}
                      disabled={Boolean(needs)}
                      aria-describedby={needs ? hintId : undefined}
                      onChange={() => toggle(index)}
                    />
                    {text}
                  </label>
                  {needs ? <p id={hintId} className="lh-hint">{t("ai.dock.needs", { list: needs.map((entry) => entry + 1).join(", ") })}</p> : null}
                </li>
              );
            })}
          </ol>
          <AiResultConflicts verdict={verdict} onVariant={keepCompliant} />
          {applyError ? (
            <p role="alert" data-testid="ai-dock-apply-error" className="lh-inspector-status lh-inspector-status--error">
              {applyError}
            </p>
          ) : null}
          <AiSentDecisions taskId={phase.taskId} />
        </div>
      ) : null}
      {phase.kind === "applied" ? (
        <div className="lh-ai-result" data-testid="ai-dock-applied">
          <p role="status" className="lh-inspector-status">
            {t("ai.dock.applied", { revision: phase.revision })}
            {phase.count < phase.proposal.operations.length ? ` ${t("ai.dock.appliedPart", { count: phase.count, total: phase.proposal.operations.length })}` : ""}
          </p>
          <Button variant="ghost" size="compact" disabled={!onUndo || revision !== phase.revision} onClick={() => onUndo?.()}>
            {t("ai.dock.undo")}
          </Button>
          <AiTaskCost taskId={phase.taskId} />
        </div>
      ) : null}
      {/* While a request runs or an answer waits for a decision, older runs would only push it out of sight. */}
      {running || phase.kind === "proposal" ? null : (
        <AiUnfinishedRuns
          projectId={projectId}
          disabled={!canEdit}
          onOpen={(entry) => void openSaved(entry)}
          onSend={(entry) => void run({ brief: entry.command, selection: entry.selectionIds, taskId: entry.journal.run_id, acceptUnknown: true, profileId: entry.journal.provider_id })}
        />
      )}
      <div className="lh-ai-more">
        {/* What else there is to know about a run that failed opens in the list under its frame, at the same indent. */}
        {phase.kind === "failed" ? (
          <>
            <TechnicalDetails
              testId="ai-dock-run-id"
              text={[phase.failure.kind === "cancelled" ? null : aiFailureDetail(phase.failure), t("ai.runId", { id: phase.runId })].filter(Boolean).join("\n")}
            />
            {phase.request.taskId ? <AiTaskCost taskId={phase.request.taskId} /> : null}
          </>
        ) : null}
        {profile ? (
          <AiRequestPreview
            profile={profile}
            brief={brief}
            document={document}
            selectionIds={selection}
            {...(assetUrls ? { assetUrls } : {})}
            {...(loadRenderer ? { loadRenderer } : {})}
          />
        ) : null}
        {/* With an answer to decide about there is one row for all the rest; without one its parts stand open to be chosen. */}
        <details className="lh-ai-details" data-testid="ai-dock-details" data-flat={!answered || undefined} open={!answered || detailsOpen} onToggle={(event) => { if (answered) setDetailsOpen(event.currentTarget.open); }}>
        <summary>{t("ai.dock.details")}</summary>
        {phase.kind === "proposal" && part ? (
          <>
            <AiLayerDiff before={phase.base} after={part.after ?? phase.base} />
            <AiTaskCost taskId={phase.taskId} />
          </>
        ) : null}
        <details>
          <summary>{t("ai.dock.limits")}</summary>
          <p className="lh-inspector-hint" data-testid="ai-dock-permission">
            {t("ai.permission")}
          </p>
          <p className="lh-hint">{t("ai.dock.manualHint")}</p>
          {/* After the limit is met the message above has the same field. */}
          {phase.kind === "failed" && phase.failure.kind === "budget_exceeded" ? null : <AiBudgetControl />}
        </details>
        <AiDecisions document={document} selection={selection} brief={projectBrief ?? null} />
        </details>
      </div>
      {phase.kind === "proposal" && part ? (
        <div className="lh-ai-decide">
          {phase.proposal.operations.length > 1 ? (
            <p role="status" className="lh-hint" data-testid="ai-dock-chosen">
              {t("ai.dock.chosen", { count: part.operations.length, total: phase.proposal.operations.length })}
              {part.operations.length > 0 && !part.after ? ` ${t("ai.dock.partFails")}` : ""}
            </p>
          ) : null}
          <Button variant="ghost" size="compact" onClick={reject}>
            {t("ai.dock.reject")}
          </Button>
          <Button variant="primary" size="compact" disabled={stale || !canEdit || !onCommand || !part.after || verdict.blocked} onClick={apply}>
            {t("ai.dock.apply")}
          </Button>
        </div>
      ) : null}
    </section>
  );
};
