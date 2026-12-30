// UX14: optional AI assist dock in Design. Closed by default. Same pipeline as Review
// (runAiProposal); the selection is the context. A proposal changes nothing until the user
// applies it, and applying is ONE undoable batch through the editor session.
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import * as React from "react";
import { X } from "lucide-react";
import { Link, useInRouterContext } from "react-router-dom";
import type { ApplyResult, CommandResult, Document, Operation } from "@layouthero/core";
import { ProposalEngine, buildProposalDependencyGraph, collectExistingIds, evaluateProposalSelection, type Proposal } from "@layouthero/proposal";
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
import { AiStaleConflict } from "./AiStaleConflict.tsx";
import { nameLookup, subjectName } from "./changeNames.ts";
import { AiRequestPreview } from "./AiRequestPreview.tsx";
import type { PreviewRendererLoader } from "./explorePreview.ts";
import { AiOutboundNotice, BASELINE_AI_CLASSES, aiOutbound } from "./AiOutboundNotice.tsx";
import { aiRequestDataClasses, resumeAiRun, runAiProposal, type AiProposalResult } from "./aiPipeline.ts";
import { AiDockSession, useAiDockState, type AiDockPhase, type AiDockRequest, type FitOperations } from "./aiDockSession.ts";
import { AiDecisions, AiSentDecisions } from "./AiDecisions.tsx";
import { AiRequestConflict, AiResultConflicts } from "./AiBriefConflict.tsx";
import { useAiBrief, useAiBriefVerdict, type BriefLoader } from "./aiBrief.ts";
import { useAiMemory } from "./aiMemory.ts";
import { sameDesign } from "./sameDesign.ts";
import { AiTaskCost } from "./AiTaskCost.tsx";
import { AiUnfinishedRuns } from "./AiUnfinishedRuns.tsx";
import type { StoredAiRun } from "./aiMemory.ts";
import { closeAiRuns } from "./aiRuns.ts";
import { aiFailureDetail, aiFailureText } from "./aiFailureText.ts";
import { useFocusInPanel, useSteadyClicks } from "./useFocusInPanel.ts";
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
  /** Holds the command, the request and the answer while the dock is closed or another page opens. */
  session?: AiDockSession;
  /** What the editor adds to a batch, so that the pictures show what Apply does. */
  fit?: FitOperations;
  /** Leads to a layer of the open page; undefined for a layer that is not there. */
  onShowLayer?: (id: string) => (() => void) | undefined;
}

/**
 * The operations a person kept. What needs a left out operation is left out with it, by the same dependency graph
 * that checked the proposal. `after` is null when the rest does not work on its own.
 */
function chosenPart(proposal: Proposal, base: Document, left: readonly number[], fit: FitOperations) {
  const all = [...proposal.operations];
  const built = left.length > 0 ? buildProposalDependencyGraph(all, collectExistingIds(base)) : null;
  const kept = built?.ok ? evaluateProposalSelection(built.graph, all, built.graph.nodes.filter((node) => !left.includes(node.index)).map((node) => node.id)) : null;
  const operations: readonly Operation[] = kept ? kept.operations : all;
  const applied = !kept || kept.can_approve ? fit(base, operations) : [];
  const preview = !kept || kept.can_approve ? new ProposalEngine().previewOperations(base, [...applied]) : null;
  return {
    /** The proposal's own operations that were kept. */
    operations,
    /** These and what the editor adds to them: what Apply writes, and what the pictures show. */
    applied,
    after: preview?.ok ? preview.value.document : null,
    needs: new Map(kept?.unavailable.map((entry) => [entry.index, entry.blocked_by.map((other) => other.index)])),
  };
}

const asWritten: FitOperations = (_document, operations) => operations;

/** What the panel shows once a request has ended. */
function outcome(result: AiProposalResult, request: AiDockRequest): { phase: AiDockPhase } {
  if (!result.ok) return { phase: { kind: "failed", failure: result.failure, runId: result.runId, request: { ...request, taskId: result.taskId, acceptUnknown: false } } };
  return { phase: { kind: "proposal", request, proposal: result.proposal, base: result.base, summary: result.summary, keptTexts: result.keptTexts, context: result.context, taskId: result.taskId, left: [] } };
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
  session: given,
  fit = asWritten,
  onShowLayer,
}) => {
  const { t } = useI18n();
  const projectId = document.manifest.project_id.value;
  const [own] = React.useState(() => new AiDockSession());
  const session = given ?? own;
  const { brief, phase, stage, backoff, applyError, note } = useAiDockState(session);
  const { engine } = session;
  const inRouter = useInRouterContext();
  const savedProfiles = useAiProfiles();
  const profile = activeAiProfile(savedProfiles);
  const headingId = React.useId();
  const briefId = React.useId();
  const revision = document.manifest.revision;

  // A dock on its own ends its request when it goes away; one with a session leaves that to who holds it.
  React.useEffect(() => own.leave, [own]);

  const projectBrief = useAiBrief(loadBrief);
  const hasDecisions = useAiMemory().decisions.some((decision) => decision.scope.project_id === projectId);

  const run = React.useCallback((request: AiDockRequest) => {
    const sender = savedProfiles.profiles.find((entry) => entry.id === request.profileId) ?? profile;
    if (!sender || !request.brief.trim()) return;
    const { phase: replaced } = session.snapshot();
    void session.start(request, async ({ signal, set }) => {
      if (replaced.kind === "proposal") closeAiRuns([replaced.taskId]);
      return outcome(await runAiProposal({
        profile: sender,
        ...(request.taskId ? { taskId: request.taskId } : {}),
        ...(request.acceptUnknown ? { acceptUnknown: true } : {}),
        ...(request.acceptBriefConflict ? { acceptBriefConflict: true } : {}),
        ...(loadBrief ? { loadBrief } : {}),
        brief: request.brief,
        document,
        selectionIds: request.selection,
        engine,
        signal,
        onStage: (reached) => set({ stage: reached }),
        onBackoff: (wait) => set({ backoff: wait }),
      }), request);
    });
  }, [document, engine, loadBrief, profile, savedProfiles, session]);

  const openSaved = React.useCallback((saved: StoredAiRun) => {
    const request = { brief: saved.command, selection: saved.selectionIds };
    void session.start(request, async () => {
      const result = await resumeAiRun({ taskId: saved.journal.run_id, document, engine });
      if (!result) return { phase: { kind: "info", text: t("ai.unfinished.gone") } };
      // The answer was made for an earlier design. It is checked against this one, and that is said.
      return { ...outcome(result, request), note: result.ok && saved.revision !== revision ? { text: t("ai.unfinished.rebased"), revision } : null };
    });
  }, [document, engine, revision, session, t]);

  const part = React.useMemo(
    () => (phase.kind === "proposal" ? chosenPart(phase.proposal, phase.base, phase.left, fit) : null),
    [fit, phase],
  );
  const toggle = (index: number) => {
    if (phase.kind !== "proposal") return;
    session.set({ applyError: null, phase: { ...phase, left: phase.left.includes(index) ? phase.left.filter((entry) => entry !== index) : [...phase.left, index] } });
  };

  const apply = React.useCallback(() => {
    if (phase.kind !== "proposal" || !onCommand || !part?.after) return;
    const { proposal } = phase;
    // Stale guard first: the store would also refuse, but the user gets recovery, not an error code.
    if (proposal.base_revision !== revision) return;
    const result = onCommand({ expected_revision: proposal.base_revision, operations: [...part.applied] });
    if (!result.ok) {
      session.set({ applyError: t("ai.dock.applyFailed", { message: commandErrorText(result.error) }) });
      return;
    }
    closeAiRuns([phase.taskId]);
    session.set({ applyError: null, note: null, phase: { kind: "applied", proposal, before: phase.base, revision: result.value.revision, taskId: phase.taskId, count: part.operations.length } });
  }, [onCommand, part, phase, revision, session, t]);

  // The next version after Apply is its own undo or another edit; which one is seen in the design.
  React.useEffect(() => {
    if (phase.kind === "applied" && phase.undone === undefined && revision > phase.revision) session.set({ phase: { ...phase, undone: revision === phase.revision + 1 && sameDesign(phase.before, document) } });
  }, [document, phase, revision, session]);

  const reject = React.useCallback(() => {
    if (phase.kind === "proposal") {
      engine.rejectProposal(phase.proposal.id);
      closeAiRuns([phase.taskId]);
    }
    session.set({ applyError: null, note: null, phase: { kind: "info", text: t("ai.dock.rejected") } });
  }, [engine, phase, session, t]);

  // What was unticked is not compared: it may be about a layer that is gone. With nothing ticked the whole proposal is.
  const compared = phase.kind !== "proposal" ? [] : part && part.operations.length > 0 ? part.operations : phase.proposal.operations;
  const compareAgain = () => {
    if (phase.kind !== "proposal") return;
    const rebased = engine.createProposal(document, [...compared], phase.proposal.context);
    if (!rebased.ok) {
      session.set({ note: { text: t(rebased.error.code === "LOCKED" ? "ai.stale.locked" : "ai.stale.cannotApply"), revision } });
      return;
    }
    engine.rejectProposal(phase.proposal.id);
    session.set({ applyError: null, note: { text: t("ai.stale.rebased"), revision }, phase: { ...phase, proposal: rebased.value, base: document, left: [] } });
  };

  const verdict = useAiBriefVerdict(projectBrief, phase.kind === "proposal" && part ? { id: `${phase.proposal.id}:${phase.left.join()}`, base: phase.base, after: part.after ?? phase.base, operations: part.operations } : null);
  const keepCompliant = () => {
    if (phase.kind !== "proposal" || !verdict.compliant) return;
    const created = engine.createProposal(phase.base, verdict.compliant, phase.proposal.context);
    if (!created.ok) return;
    engine.rejectProposal(phase.proposal.id);
    session.set({ phase: { ...phase, proposal: created.value, left: [] } });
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
  // A request that ended before it had a number has none to show.
  const failedDetails = phase.kind === "failed"
    ? [phase.failure.kind === "cancelled" ? null : aiFailureDetail(phase.failure), phase.runId ? t("ai.runId", { id: phase.runId }) : null].filter(Boolean).join("\n")
    : "";
  const repeat = (request: AiDockRequest) => (
    <Button variant="ghost" size="compact" disabled={!profile || !canEdit} onClick={() => run(request)}>
      {t("ai.retry")}
    </Button>
  );
  const names = React.useMemo(() => nameLookup(phase.kind === "proposal" ? [part?.after ?? phase.base, phase.base, document] : [document]), [document, part, phase]);
  // Selected layers go by the names they have, not by those the proposal would give them.
  const present = React.useMemo(() => nameLookup(phase.kind === "proposal" ? [document, phase.base] : [document]), [document, phase]);
  const named = (ids: readonly string[]) => ids.map((id) => subjectName(t, present, id, "layer")).join(", ");
  const scopeText = (ids: readonly string[]) => (ids.length > 0 ? t("ai.dock.selection", { ids: named(ids) }) : t("ai.dock.selectionNone"));
  const selectionText = scopeText(selection);
  // The field and the selection belong to the next question. What the present answer is about stands with it once they differ.
  const asked = phase.kind === "running" || phase.kind === "proposal" ? phase.request : null;
  const askedText = asked && (asked.brief !== brief || asked.selection.join() !== selection.join()) ? t("ai.dock.asked", { brief: asked.brief, scope: scopeText(asked.selection) }) : null;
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
  const send = () => run({ brief, selection: [...selection] });
  // The panel itself, where Ctrl+Z still undoes the design.
  useFocusInPanel(dockRef, () => dockRef.current);
  const clicks = useSteadyClicks('.lh-ai-ask[data-short="true"]');

  // While a request runs, Escape must not take the way to stop it off the screen.
  const closeWithEscape = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented || running || event.nativeEvent.isComposing || event.keyCode === 229) return;
    // The enlarged pictures are a window of their own, wherever they stand in the page.
    const target = event.target as Element;
    if (!event.currentTarget.contains(target) || target.closest("[role=dialog], dialog")) return;
    event.preventDefault();
    onClose();
  };

  return (
    <section ref={dockRef} tabIndex={-1} {...clicks} onKeyDown={closeWithEscape} className="lh-review-card lh-review-panel lh-ai-dock" data-testid="ai-dock" aria-labelledby={headingId}>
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
          onChange={(event) => session.set({ brief: event.currentTarget.value })}
          onKeyDown={(event) => {
            // Shift+Enter makes a new line; Enter that ends a composed character is not a command. Safari says that
            // after the composition has ended, with the key code 229 alone.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            if (canRun) send();
          }}
        />
        <div className="lh-ai-ask-foot">
          <span className="lh-hint">{running ? null : t("ai.dock.enterHint")}</span>
          {running ? (
            <Button variant="ghost" size="compact" onClick={session.cancel}>
              {t("ai.cancel")}
            </Button>
          ) : null}
          <Button variant={phase.kind === "proposal" ? "ghost" : "primary"} size="compact" disabled={!canRun} onClick={send}>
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
      {askedText ? <p className="lh-ai-asked" data-testid="ai-dock-asked" title={askedText}>{askedText}</p> : null}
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
              onSend={(command) => run({ ...phase.request, ...(command ? { brief: command } : {}), acceptBriefConflict: true })}
            />
          ) : phase.failure.kind === "budget_exceeded" ? (
            <AiBudgetControl testId="ai-dock-budget" needed={Number(phase.failure.params?.needed ?? 0)} repeat={repeat(phase.request)} />
          ) : phase.failure.kind === "selection_gone" ? null : (
            repeat(phase.request)
          )}
        </div>
      ) : null}
      {phase.kind === "failed" && phase.failure.kind === "vault_locked" ? <VaultUnlockPrompt onUnlocked={() => session.set({ phase: { kind: "idle" } })} /> : null}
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
              <Button variant="primary" size="compact" disabled={!profile || !canEdit} onClick={() => run({ brief: phase.request.brief, selection: phase.request.selection })}>
                {t("ai.staleRegenerate")}
              </Button>
              <AiStaleConflict base={phase.base} current={document} operations={compared} onCompare={compareAgain} />
            </div>
          ) : null}
          {note?.revision === revision ? <p role="status" className="lh-inspector-status" data-testid="ai-compare-note">{note.text}</p> : null}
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
            {t(revision === phase.revision ? "ai.dock.applied" : phase.undone && revision === phase.revision + 1 ? "ai.dock.undone" : "ai.dock.appliedAs", { revision: phase.revision })}
            {phase.count < phase.proposal.operations.length ? ` ${t("ai.dock.appliedPart", { count: phase.count, total: phase.proposal.operations.length })}` : ""}
          </p>
          {/* After another change, or its own undo, Ctrl+Z would take back something else. */}
          {onUndo && revision === phase.revision ? (
            <Button variant="ghost" size="compact" onClick={() => onUndo()}>
              {t("ai.dock.undo")}
            </Button>
          ) : null}
          <AiTaskCost taskId={phase.taskId} />
        </div>
      ) : null}
      {/* While a request runs or an answer waits for a decision, older runs would only push it out of sight. */}
      {running || phase.kind === "proposal" ? null : (
        <AiUnfinishedRuns
          projectId={projectId}
          disabled={!canEdit}
          onOpen={openSaved}
          onSend={(entry) => run({ brief: entry.command, selection: entry.selectionIds, taskId: entry.journal.run_id, acceptUnknown: true, profileId: entry.journal.provider_id })}
        />
      )}
      <div className="lh-ai-more">
        {/* What else there is to know about a run that failed opens in the list under its frame, at the same indent. */}
        {phase.kind === "failed" ? (
          <>
            {failedDetails ? <TechnicalDetails testId="ai-dock-run-id" text={failedDetails} /> : null}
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
