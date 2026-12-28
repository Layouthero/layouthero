// X.05 — auto-fix for review findings: "Fix" shows a before/after diff, applies the chosen fixes
// as ONE revision through the proposal engine (one undo restores everything), re-runs the audit and
// shows which findings were resolved and which remain. Findings without a safe fix get no button.
import { ruleName } from "../i18n/ruleName.ts";
import * as React from "react";
import { snapshotView, type Document } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import {
  buildFixBatch,
  compareAudits,
  defaultPause,
  issueKey,
  proposeAutoFix,
  type CollisionBox,
  type AutoFixChange,
  type AutoFixProposal,
  type QualityIssue,
  type QualityReport,
  type ReauditComparison,
} from "@layouthero/quality";
import { Button } from "../components/Button";
import type { LocalProject } from "../components/LocalProjectContext";
import { proposalErrorText, unexpectedErrorText } from "../i18n/commandErrors.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { textCollisionProjector } from "../canvas/layoutProjections.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";

const ACTOR = "local-owner";

export interface AutoFixAuditController {
  status: "idle" | "loading" | "ready" | "error";
  report: QualityReport | null;
  /** Re-run the full audit on the current document and return the new report (null on failure). */
  rerun: () => Promise<QualityReport | null>;
}

interface FixResult {
  proposalId: string;
  applied: number;
  from: number;
  to: number;
  skipped: number;
  comparison: ReauditComparison | null;
  undone: boolean;
  undoneRevision: number | null;
  error: string | null;
}

interface PreviewState {
  checked: ReadonlySet<string>;
}

export interface AutoFixController {
  /** Offers by finding key; empty while the audit is stale or while offers are computed. */
  offers: ReadonlyMap<string, AutoFixProposal>;
  stale: boolean;
  preview: PreviewState | null;
  result: FixResult | null;
  busy: boolean;
  error: string | null;
  open: (key?: string) => void;
  close: () => void;
  toggle: (id: string) => void;
  apply: () => Promise<void>;
  undo: () => Promise<void>;
  dismissResult: () => void;
}

export function useAutoFix(args: {
  project: LocalProject;
  document: Document;
  audit: AutoFixAuditController;
  onDocumentChange: (next: Document) => void;
}): AutoFixController {
  const { project, document, audit, onDocumentChange } = args;
  const { commands, session } = project;
  const { t } = useI18n();
  const report = audit.report;
  const stale = report !== null && report.revision !== document.manifest.revision;
  const [offerList, setOfferList] = React.useState<AutoFixProposal[]>([]);
  const [preview, setPreview] = React.useState<PreviewState | null>(null);
  const [result, setResult] = React.useState<FixResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const engineRef = React.useRef<ProposalEngine | null>(null);
  if (!engineRef.current) engineRef.current = new ProposalEngine();

  // Offers are computed for the audited revision only. Overlap fixes use the real engine's layout.
  React.useEffect(() => {
    if (!report || stale || audit.status === "loading") {
      setOfferList([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      let project: ReturnType<typeof textCollisionProjector> | undefined;
      let dispose: (() => void) | undefined;
      try {
        const renderer = await loadCanvasRenderer();
        const baseProject = textCollisionProjector(renderer);
        // Cache the unchanged document's boxes per width so multiple overlap findings don't re-layout it repeatedly.
        const docCache = new Map<number, CollisionBox[]>();
        project = (target, width) => {
          if (target === document) {
            let cached = docCache.get(width);
            if (!cached) {
              cached = baseProject(target, width);
              docCache.set(width, cached);
            }
            return cached;
          }
          return baseProject(target, width);
        };
        dispose = () => renderer.dispose();
      } catch {
        project = undefined; // no renderer: authored geometry
      }
      try {
        const next: AutoFixProposal[] = [];
        const seen = new Set<string>();
        for (let index = 0; index < report.issues.length; index += 1) {
          if (cancelled) return;
          const issue = report.issues[index]!;
          const key = issueKey(issue);
          if (!seen.has(key)) {
            const fix = proposeAutoFix(document, issue, project ? { project } : {});
            if (fix) {
              seen.add(key);
              next.push(fix);
            }
          }
          if (index + 1 < report.issues.length && (index + 1) % 8 === 0) {
            await defaultPause();
          }
        }
        if (!cancelled) setOfferList(next);
      } finally {
        dispose?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [report, stale, audit.status, document]);

  // Derived at render, not only in the effect: a stale or running audit never shows an offer, not even for a frame.
  const usable = report !== null && !stale && audit.status !== "loading";
  const offers = React.useMemo(
    () => new Map((usable ? offerList : []).map((fix) => [fix.id, fix])),
    [offerList, usable],
  );

  // A preview of fixes computed for another revision must not stay open.
  React.useEffect(() => {
    if (!usable) setPreview(null);
  }, [usable]);

  const persist = React.useCallback(
    (next: Document) => {
      const history = commands.exportHistory();
      const points = typeof session.getNamedPoints === "function" ? session.getNamedPoints() : [];
      session.markDirty(next, history, points);
      void session.save();
    },
    [commands, session],
  );

  const open = React.useCallback(
    (key?: string) => {
      setError(null);
      setResult(null);
      setPreview({ checked: new Set(key && offers.has(key) ? [key] : Array.from(offers.keys())) });
    },
    [offers],
  );
  const close = React.useCallback(() => setPreview(null), []);
  const toggle = React.useCallback((id: string) => {
    setPreview((prev) => {
      if (!prev) return prev;
      const next = new Set(prev.checked);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { checked: next };
    });
  }, []);

  const apply = React.useCallback(async () => {
    if (!preview || !report || busy) return;
    const chosen = Array.from(offers.values()).filter((fix) => preview.checked.has(fix.id));
    const batch = buildFixBatch(chosen);
    if (batch.operations.length === 0) {
      setError(t("review.fix.nothingSelected"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const engine = engineRef.current!;
      const current = snapshotView(commands.getSnapshot());
      const created = engine.createProposal(current, batch.operations, {
        brief: "review auto-fix",
        selectedFrameIds: [],
        selectedTokenIds: [],
        assetIds: [],
        revision: `rev-${current.manifest.revision}`,
      });
      if (!created.ok) {
        setError(t("review.fix.failed", { message: proposalErrorText(created.error) }));
        return;
      }
      const applied = engine.applyProposal(commands, created.value.id, ACTOR);
      if (!applied.ok) {
        setError(t("review.fix.failed", { message: proposalErrorText(applied.error) }));
        return;
      }
      const next = snapshotView(commands.getSnapshot());
      onDocumentChange(next);
      persist(next);
      setPreview(null);
      const after = await audit.rerun();
      setResult({
        proposalId: created.value.id,
        applied: batch.includedIds.length,
        from: current.manifest.revision,
        to: applied.value.revision,
        skipped: batch.skipped.length,
        comparison: after ? compareAudits(report, after) : null,
        undone: false,
        undoneRevision: null,
        error: null,
      });
    } catch (cause) {
      setError(t("review.fix.failed", { message: unexpectedErrorText() }));
    } finally {
      setBusy(false);
    }
  }, [audit, busy, commands, offers, onDocumentChange, persist, preview, report, t]);

  const undo = React.useCallback(async () => {
    if (!result || result.undone || busy) return;
    setBusy(true);
    try {
      const undone = engineRef.current!.undoProposal(commands, result.proposalId);
      if (!undone.ok) {
        setResult({ ...result, error: t("review.fix.undoFailed", { message: proposalErrorText(undone.error) }) });
        return;
      }
      const next = snapshotView(commands.getSnapshot());
      onDocumentChange(next);
      persist(next);
      await audit.rerun();
      setResult({ ...result, undone: true, undoneRevision: undone.value.revision, error: null });
    } finally {
      setBusy(false);
    }
  }, [audit, busy, commands, onDocumentChange, persist, result, t]);

  const dismissResult = React.useCallback(() => setResult(null), []);

  return { offers, stale, preview, result, busy, error, open, close, toggle, apply, undo, dismissResult };
}

function Swatch({ value }: { value: string }) {
  // Colour is always also shown as text; the chip is only a visual aid.
  return /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? (
    <span className="lh-fix-swatch" aria-hidden="true" style={{ background: value }} />
  ) : null;
}

function ChangeValue({ change, which }: { change: AutoFixChange; which: "before" | "after" }) {
  const { t } = useI18n();
  const value = which === "before" ? change.before : change.after;
  if (value === "") return <span>{t("review.fix.empty")}</span>;
  return (
    <span className="lh-fix-value">
      {change.property === "text_color" ? <><Swatch value={value} /><span>{value.toUpperCase()}</span></> : <span>{value}</span>}
      {which === "after" && change.tokenName ? (
        <span className="lh-fix-token">{t("review.fix.viaToken", { name: change.tokenName })}</span>
      ) : null}
    </span>
  );
}

/** Preview of the chosen fixes with before/after per layer, and the apply/cancel actions. */
export function AutoFixPreview({
  controller,
  layerName,
  issueFor,
}: {
  controller: AutoFixController;
  layerName: (nodeId: string) => string;
  issueFor: (key: string) => QualityIssue | undefined;
}) {
  const { t } = useI18n();
  const { preview, offers, busy, error } = controller;
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const isOpen = preview !== null;
  React.useEffect(() => {
    if (isOpen) headingRef.current?.focus();
  }, [isOpen]);
  if (!preview) return null;
  const list = Array.from(offers.values());
  const count = list.filter((fix) => preview.checked.has(fix.id)).length;
  return (
    <section
      className="lh-fix-panel"
      aria-labelledby="fix-preview-heading"
      data-testid="fix-preview"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          controller.close();
        }
      }}
    >
      <h3 id="fix-preview-heading" tabIndex={-1} ref={headingRef}>
        {t("review.fix.preview.title")}
      </h3>
      <p className="lh-inspector-hint">{t("review.fix.preview.body")}</p>
      <div className="lh-table-wrap">
        <table className="lh-table lh-fix-table" aria-label={t("review.fix.preview.table")} data-testid="fix-diff">
          <thead>
            <tr>
              <th scope="col">{t("review.fix.col.apply")}</th>
              <th scope="col">{t("review.fix.col.layer")}</th>
              <th scope="col">{t("review.fix.col.property")}</th>
              <th scope="col">{t("review.fix.col.before")}</th>
              <th scope="col">{t("review.fix.col.after")}</th>
            </tr>
          </thead>
          <tbody>
            {list.flatMap((fix) =>
              fix.changes.map((change, index) => {
                const issue = issueFor(fix.id);
                const name = layerName(change.nodeId);
                return (
                  <tr key={`${fix.id}:${index}`} data-testid="fix-row" data-fix={fix.id} data-kind={fix.kind}>
                    <td>
                      {index === 0 ? (
                        <input
                          type="checkbox"
                          checked={preview.checked.has(fix.id)}
                          disabled={busy}
                          aria-label={t("review.fix.select", { rule: ruleName(t, issue?.ruleId ?? fix.ruleId), name })}
                          data-testid="fix-select"
                          onChange={() => controller.toggle(fix.id)}
                        />
                      ) : null}
                    </td>
                    <td>{name}</td>
                    <td>{t(`review.fix.prop.${change.property}` as MessageKey)}</td>
                    <td data-testid="fix-before">
                      <ChangeValue change={change} which="before" />
                    </td>
                    <td data-testid="fix-after">
                      <ChangeValue change={change} which="after" />
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
      {error ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="fix-error">
          {error}
        </p>
      ) : null}
      <div className="lh-fix-actions">
        <Button
          variant="primary"
          size="compact"
          disabled={busy || count === 0}
          data-testid="fix-apply"
          onClick={() => void controller.apply()}
        >
          {busy ? t("review.fix.applying") : t("review.fix.apply", { count })}
        </Button>
        <Button variant="ghost" size="compact" disabled={busy} data-testid="fix-cancel" onClick={controller.close}>
          {t("review.fix.cancel")}
        </Button>
      </div>
    </section>
  );
}

/** What happened: resolved, remaining and new findings after the automatic re-audit, with undo. */
export function AutoFixResult({
  controller,
  layerName,
}: {
  controller: AutoFixController;
  layerName: (nodeId: string) => string;
}) {
  const { t } = useI18n();
  const { result, busy } = controller;
  if (!result) return null;
  const line = (issue: QualityIssue) => {
    const id = issue.nodeId?.value ?? issue.nodeIds?.[0]?.value;
    return `${ruleName(t, issue.ruleId)}${id ? ` — ${layerName(id)}` : ""}`;
  };
  const group = (kind: "resolved" | "remaining" | "introduced", issues: QualityIssue[]) => (
    <div data-testid={`fix-result-${kind}`}>
      <h4>{t(`review.fix.result.${kind}` as MessageKey, { count: issues.length })}</h4>
      {issues.length === 0 ? (
        <p className="lh-hint">{t("review.fix.result.none")}</p>
      ) : (
        <ul>
          {issues.map((issue, index) => (
            <li key={`${issueKey(issue)}:${index}`}>{line(issue)}</li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <section className="lh-fix-panel" aria-labelledby="fix-result-heading" data-testid="fix-result">
      <h3 id="fix-result-heading">{t("review.fix.result.title")}</h3>
      <p role="status" data-testid="fix-result-status">
        {result.undone
          ? t("review.fix.result.undone", { revision: result.undoneRevision ?? 0 })
          : t("review.fix.result.applied", { count: result.applied, from: result.from, to: result.to })}
      </p>
      {result.skipped > 0 ? <p className="lh-hint">{t("review.fix.conflict", { count: result.skipped })}</p> : null}
      {result.error ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error">
          {result.error}
        </p>
      ) : null}
      {!result.undone && result.comparison ? (
        <div className="lh-fix-groups">
          {group("resolved", result.comparison.resolved)}
          {group("remaining", result.comparison.remaining)}
          {result.comparison.introduced.length > 0 ? group("introduced", result.comparison.introduced) : null}
        </div>
      ) : null}
      <div className="lh-fix-actions">
        {!result.undone ? (
          <Button variant="ghost" size="compact" disabled={busy} data-testid="fix-undo" onClick={() => void controller.undo()}>
            {t("review.fix.undo")}
          </Button>
        ) : null}
        <Button variant="ghost" size="compact" data-testid="fix-result-close" onClick={controller.dismissResult}>
          {t("review.fix.close")}
        </Button>
      </div>
    </section>
  );
}
