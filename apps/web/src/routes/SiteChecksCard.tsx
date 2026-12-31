// "Site checks" in Deliver (0.5.3 part B), above the web downloads. It runs `checkSite` over the
// live document and lists the findings grouped by check, 50 rows per check, then "Show all".
// Checks never block a download: the package buttons stay as they are.
//
// Timing: the checks run in an effect, when the card opens or the document revision changes —
// never during render and never on every keystroke. `checkSite` over 5,000 layers was measured at
// 121–175 ms over five runs (packages/export/src/siteChecks.test.ts); the card records the last
// run's time in `data-checks-ms` so a regression is visible in the DOM. If a run ever grows past
// the 200 ms budget, split it across frames or move it to the worker Review uses — do not run it
// in render.
//
// Where auto layout puts a layer is known to the engine only. So the first list waits for its boxes; after a
// change the list is there at once, with what was known about the layout, and the new boxes follow.
import { checkSite, guessedLanguage, siteFindingFingerprint, splitDismissed, type SiteCheckOptions, type SiteFinding } from "@layouthero/export";
import { createOwnerActor, parseId, snapshotView, type Document, type Id, type NodePatch } from "@layouthero/core";
import * as React from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { Button } from "../components/Button";
import type { LocalProject } from "../components/LocalProjectContext";
import type { Operation } from "@layouthero/core";
import { COMMON_LANGUAGES, namesIn } from "../canvas/LanguageField.tsx";
import { collectAuditOptionsAsync } from "../canvas/auditInputs.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { RustRenderer } from "@layouthero/renderer";
import "./siteChecksCard.css";

export const SITE_CHECKS_ROWS_PER_CHECK = 50;
const RETURN_KEY = "lh:site-checks-return";

/** sessionStorage can throw when storage is blocked; the card must keep working without it. */
function storageGet(key: string): string | null {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function storageSet(key: string, value: string): void {
  try { sessionStorage.setItem(key, value); } catch { /* storage blocked: the return focus is a nicety */ }
}
function storageRemove(key: string): void {
  try { sessionStorage.removeItem(key); } catch { /* storage blocked */ }
}
const DISMISS_ACTOR = "local-owner";
const DISMISS_REASONS = ["alreadyHandled", "notAProblem", "intentional", "other"] as const;

export type SiteChecksCardProps = {
  project: LocalProject;
  document: Document;
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
};

/** What only the engine's boxes can tell about a layer that auto layout places. */
const FROM_LAYOUT: ReadonlySet<string> = new Set(["TEXT_CLIPPED", "TEXT_TOO_LONG", "TARGET_TOO_SMALL"]);

/** Stable key for a finding: the same finding keeps it across re-runs of the checks. */
export function findingKey(finding: SiteFinding): string {
  return `${finding.rule}:${finding.pageId}:${finding.layerId ?? "page"}:${JSON.stringify(finding.parts)}`;
}

type FocusTarget = { kind: "row" | "dismissedRow" | "fixButton" | "dismissButton"; key: string } | { kind: "summary" | "heading" };

export type ApplyResult = { ok: true } | { ok: false; error: string };

/** Applies a batch through the store; a refusal comes back in plain words, never the raw core text. */
function applyOperations(project: LocalProject, operations: Operation[]): ApplyResult {
  const { commands, session } = project;
  const result = commands.applyBatch({
    expected_revision: commands.getRevision(),
    operations,
    actor: createOwnerActor(DISMISS_ACTOR),
  });
  if (!result.ok) return { ok: false, error: commandErrorText(result.error) };
  session.markDirty(snapshotView(commands.getSnapshot()), commands.exportHistory(), typeof session.getNamedPoints === "function" ? session.getNamedPoints() : []);
  void session.save();
  return { ok: true };
}

type OperationFix = { kind: "UpdateNode"; id: Id; patch: NodePatch };

function findNode(document: Document, id: string): Document["manifest"]["pages"][number]["nodes"][number] | undefined {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((item) => item.id.value === id);
    if (node) return node;
  }
  return undefined;
}

/** The fixable kinds, and the patch each one makes. Every fix is one batch — one undo step. */
function fixable(finding: SiteFinding): boolean {
  return (
    finding.rule === "IMAGE_MISSING_ALT" ||
    finding.rule === "CONTROL_MISSING_NAME" ||
    finding.rule === "LANGUAGE_NOT_CHOSEN" ||
    finding.rule === "HEADING_SKIPPED_LEVEL" ||
    finding.rule === "HEADING_MULTIPLE_H1"
  ) && (finding.rule === "LANGUAGE_NOT_CHOSEN" || Boolean(finding.layerId));
}

function FixForm({ project, document, finding, onApplied }: { project: LocalProject; document: Document; finding: SiteFinding; onApplied: (finding: SiteFinding, result: ApplyResult) => void }) {
  const { t, tCount, locale } = useI18n();
  const named = React.useMemo(() => namesIn(locale), [locale]);
  const [alt, setAlt] = React.useState("");
  const [decorative, setDecorative] = React.useState(false);
  const [name, setName] = React.useState("");
  // The inspector's guess for this page, so that one press does not write English over a Polish page.
  const [guess] = React.useState(() => guessedLanguage(document, finding.pageId));
  const [language, setLanguage] = React.useState(guess);
  const languages = COMMON_LANGUAGES.includes(guess) ? COMMON_LANGUAGES : [guess, ...COMMON_LANGUAGES];
  // A skipped heading starts one level below where it jumps from; a second h1 starts at h2.
  const [level, setLevel] = React.useState(() => (finding.rule === "HEADING_SKIPPED_LEVEL" && typeof finding.parts.from === "number" ? `h${finding.parts.from + 1}` : "h2"));
  const [copyOthers, setCopyOthers] = React.useState(false);
  const node = finding.layerId ? findNode(document, finding.layerId) : undefined;
  // The same layer on other screens: nodes with the same name on other pages.
  const others = node
    ? document.manifest.pages
        .filter((page) => page.id.value !== finding.pageId)
        .flatMap((page) => page.nodes.filter((item) => item.name === node.name && item.id.value !== node.id.value))
    : [];
  const showCopy = others.length > 0 && !finding.private && finding.rule !== "LANGUAGE_NOT_CHOSEN";

  const patchFor = (target: typeof node): OperationFix | null => {
    if (!target) return null;
    const keep = target.accessibility ?? {};
    switch (finding.rule) {
      case "IMAGE_MISSING_ALT": {
        if (decorative) {
          const { alt: _alt, ...rest } = keep;
          return { kind: "UpdateNode", id: target.id, patch: { accessibility: { ...rest, decorative: true } } };
        }
        if (!alt.trim()) return null;
        const { decorative: _decorative, ...rest } = keep;
        return { kind: "UpdateNode", id: target.id, patch: { accessibility: { ...rest, alt: alt.trim() } } };
      }
      case "CONTROL_MISSING_NAME":
        return name.trim()
          ? { kind: "UpdateNode", id: target.id, patch: { accessibility: { ...keep, label: name.trim() } } }
          : null;
      case "HEADING_SKIPPED_LEVEL":
      case "HEADING_MULTIPLE_H1":
        return { kind: "UpdateNode", id: target.id, patch: { element: { ...(target.element ?? {}), tag: level as "h1" | "h2" | "h3" | "h4" | "h5" | "h6" } } };
      default:
        return null;
    }
  };

  // Apply only when there is something to write: words or the decorative mark for a picture,
  // a name for a control, and a chosen level or language, which the form always holds.
  const applyDisabled =
    (!node && finding.rule !== "LANGUAGE_NOT_CHOSEN") ||
    (finding.rule === "IMAGE_MISSING_ALT" && !decorative && !alt.trim()) ||
    (finding.rule === "CONTROL_MISSING_NAME" && !name.trim());

  const apply = () => {
    if (finding.rule === "LANGUAGE_NOT_CHOSEN") {
      onApplied(finding, applyOperations(project, [{ kind: "SetLanguage", page_id: parseId(finding.pageId), language }]));
      return;
    }
    const targets = copyOthers ? [node, ...others] : [node];
    const operations: Operation[] = targets.flatMap((target) => {
      const patch = patchFor(target);
      return patch ? [patch as Operation] : [];
    });
    if (operations.length > 0) onApplied(finding, applyOperations(project, operations));
  };

  return (
    <span
      className="lh-site-check-fix"
      data-testid="site-check-fix"
      onKeyDown={(event) => {
        const field = event.target as HTMLInputElement;
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229 || field.type === "checkbox" || !["INPUT", "SELECT"].includes(field.tagName)) return;
        event.preventDefault();
        if (!applyDisabled) apply();
      }}
    >
      {finding.rule === "IMAGE_MISSING_ALT" ? (
        <>
          <label>{t("siteChecks.fix.altLabel")}<input className="lh-inspector-input" data-testid="site-check-fix-alt" maxLength={2000} value={alt} onChange={(event) => setAlt(event.currentTarget.value)} /></label>
          <label className="lh-checkbox-row"><input type="checkbox" data-testid="site-check-fix-decorative" checked={decorative} onChange={(event) => setDecorative(event.currentTarget.checked)} />{t("siteChecks.fix.decorative")}</label>
        </>
      ) : null}
      {finding.rule === "CONTROL_MISSING_NAME" ? (
        <label>{t("siteChecks.fix.nameLabel")}<input className="lh-inspector-input" data-testid="site-check-fix-name" maxLength={200} value={name} onChange={(event) => setName(event.currentTarget.value)} /></label>
      ) : null}
      {finding.rule === "LANGUAGE_NOT_CHOSEN" ? (
        <label>{t("siteChecks.fix.languageLabel")}
          <select className="lh-inspector-input" data-testid="site-check-fix-language" value={language} onChange={(event) => setLanguage(event.currentTarget.value)}>
            {languages.map((tag) => (<option key={tag} value={tag}>{named(tag)}</option>))}
          </select>
        </label>
      ) : null}
      {(finding.rule === "HEADING_SKIPPED_LEVEL" || finding.rule === "HEADING_MULTIPLE_H1") ? (
        <label>{t("siteChecks.fix.levelLabel")}
          <select className="lh-inspector-input" data-testid="site-check-fix-level" value={level} onChange={(event) => setLevel(event.currentTarget.value)}>
            {["h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => (<option key={tag} value={tag}>{tag}</option>))}
          </select>
        </label>
      ) : null}
      {showCopy ? (
        <label className="lh-checkbox-row"><input type="checkbox" data-testid="site-check-fix-copy" checked={copyOthers} onChange={(event) => setCopyOthers(event.currentTarget.checked)} />{tCount("siteChecks.fix.copyOthers", others.length, { name: node?.name ?? "" })}</label>
      ) : null}
      <Button variant="primary" size="compact" data-testid="site-check-fix-apply" disabled={applyDisabled} onClick={apply}>{t("siteChecks.fix.apply")}</Button>
    </span>
  );
}

/** The Show button; only rendered inside a Router, where `useNavigate` exists. */
function ShowButton({ project, finding, label }: { project: LocalProject; finding: SiteFinding; label: string }) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const key = findingKey(finding);
  return (
    <Button variant="ghost" size="compact" data-testid="site-check-show" aria-label={t("siteChecks.showAria", { name: finding.layerName ?? finding.pageName })} onClick={() => {
      storageSet(RETURN_KEY, key);
      navigate(finding.layerId
        ? `/p/${encodeURIComponent(project.opened.projectId)}/design/${encodeURIComponent(finding.pageId)}?node=${encodeURIComponent(finding.layerId)}&from=checks&check=${encodeURIComponent(key)}`
        : `/p/${encodeURIComponent(project.opened.projectId)}/design/${encodeURIComponent(finding.pageId)}?from=checks&check=${encodeURIComponent(key)}`);
    }}>
      {label}
    </Button>
  );
}

export const SiteChecksCard: React.FC<SiteChecksCardProps> = ({ project, document, loadRenderer = loadCanvasRenderer }) => {
  const { t, tCount } = useI18n();
  const loadRendererRef = React.useRef(loadRenderer);
  loadRendererRef.current = loadRenderer;
  const inRouter = useInRouterContext();
  const [run, setRun] = React.useState<{ findings: SiteFinding[]; ms: number } | null>(null);
  const runRef = React.useRef(run);
  runRef.current = run;
  // Closed at first: the counts are in sight and the downloads stay where the page begins.
  const [listOpen, setListOpen] = React.useState(false);
  const listId = React.useId();
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set());
  const [dismissing, setDismissing] = React.useState<string | null>(null);
  const [fixOpen, setFixOpen] = React.useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = React.useState<FocusTarget | null>(null);
  const [rowError, setRowError] = React.useState<{ key: string; text: string } | null>(null);
  const [reason, setReason] = React.useState<(typeof DISMISS_REASONS)[number]>("alreadyHandled");
  // Read once, as the card opens: Show writes the next one while this card may still be counting.
  const [cameFrom] = React.useState(() => storageGet(RETURN_KEY));
  const returnTo = React.useRef(cameFrom);
  const cardRef = React.useRef<HTMLElement>(null);
  const rowsRef = React.useRef(new Map<string, HTMLLIElement>());
  const fixButtonsRef = React.useRef(new Map<string, HTMLButtonElement>());
  const dismissButtonsRef = React.useRef(new Map<string, HTMLButtonElement>());
  const dismissedRowsRef = React.useRef(new Map<string, HTMLLIElement>());
  const headingRef = React.useRef<HTMLHeadingElement>(null);

  // Focus that follows a closed form, an applied fix, a dismissal or its return, once the new rows are in place.
  React.useEffect(() => {
    if (!pendingFocus) return;
    const target =
      pendingFocus.kind === "row" ? rowsRef.current.get(pendingFocus.key)
      : pendingFocus.kind === "dismissedRow" ? dismissedRowsRef.current.get(pendingFocus.key)
      : pendingFocus.kind === "fixButton" ? fixButtonsRef.current.get(pendingFocus.key)
      : pendingFocus.kind === "dismissButton" ? dismissButtonsRef.current.get(pendingFocus.key)
      : pendingFocus.kind === "heading" ? headingRef.current
      : cardRef.current?.querySelector<HTMLElement>('[data-testid="site-checks-summary"]');
    target?.focus();
    // A row that is brought back stands in the list only with the next document; one that is gone is given up.
    if (!target && pendingFocus.kind === "row" && run?.findings.some((finding) => findingKey(finding) === pendingFocus.key)) return;
    setPendingFocus(null);
  }, [pendingFocus, run, document]);

  // Counted when the card opens or the document changes, not on every render.
  React.useEffect(() => {
    const check = (layoutProjections?: SiteCheckOptions["layoutProjections"]) => {
      const start = performance.now();
      const findings = checkSite(document, layoutProjections ? { layoutProjections } : {});
      return { findings, ms: Math.round(performance.now() - start) };
    };
    const before = runRef.current;
    if (before) {
      const now = check();
      const layers = new Set(document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.id.value)));
      const kept = before.findings.filter((finding) => FROM_LAYOUT.has(finding.rule) && layers.has(finding.layerId ?? ""));
      setRun({ ...now, findings: [...now.findings.filter((finding) => !FROM_LAYOUT.has(finding.rule)), ...kept] });
    }
    const stop = new AbortController();
    void collectAuditOptionsAsync(document, undefined, (signal) => loadRendererRef.current(signal), { signal: stop.signal }).then(
      ({ layoutProjections }) => { if (!stop.signal.aborted) setRun(check(layoutProjections)); },
      // Left for a newer document, or the card is gone.
      () => undefined,
    );
    return () => stop.abort();
  }, [document]);

  // Coming back from Design: focus the row the person came from.
  React.useEffect(() => {
    const wanted = returnTo.current;
    if (!run || !wanted) return;
    returnTo.current = null;
    storageRemove(RETURN_KEY);
    setListOpen(true);
    setPendingFocus({ kind: "row", key: wanted });
  }, [run]);

  /** A refusal stays in its row until the next successful change of that row. */
  const reportResult = (finding: SiteFinding, result: ApplyResult) => {
    const key = findingKey(finding);
    if (result.ok) {
      setRowError((prev) => (prev?.key === key ? null : prev));
    } else {
      setRowError({ key, text: result.error });
    }
  };

  const dismiss = (finding: SiteFinding) => {
    if (!finding.layerId) return;
    const result = applyOperations(project, [{
      kind: "SetQualityReview",
      rule: finding.rule,
      node_id: parseId(finding.layerId),
      fingerprint: `${siteFindingFingerprint(finding)}|${reason}`,
      actor: DISMISS_ACTOR,
      at: new Date().toISOString(),
    }]);
    reportResult(finding, result);
    if (!result.ok) return;
    setDismissing(null);
    const at = ordered.indexOf(finding);
    const near = ordered[at + 1] ?? ordered[at - 1];
    setPendingFocus(near ? { kind: "row", key: findingKey(near) } : { kind: "heading" });
  };

  const restore = (finding: SiteFinding) => {
    if (!finding.layerId) return;
    const result = applyOperations(project, [{ kind: "ClearQualityReview", rule: finding.rule, node_id: parseId(finding.layerId) }]);
    reportResult(finding, result);
    if (!result.ok) return;
    const at = dismissed.indexOf(finding);
    const near = dismissed[at + 1] ?? dismissed[at - 1];
    // No other dismissed one: to the finding that was brought back, in the list again.
    setPendingFocus(near ? { kind: "dismissedRow", key: findingKey(near) } : { kind: "row", key: findingKey(finding) });
  };

  const sentence = (finding: SiteFinding): string => {
    const key = `siteChecks.sentence.${finding.rule}` as MessageKey;
    const layer = finding.layerId ? t("siteChecks.quoted", { name: finding.layerName ?? t("siteChecks.privateLayer") }) : finding.pageName;
    const params: Record<string, string | number> = {
      layer,
      page: t("siteChecks.quoted", { name: finding.pageName }),
      tagWord: t(`siteChecks.tag.${String(finding.parts.tag ?? "button")}` as MessageKey),
      count: finding.parts.count ?? 0,
      from: finding.parts.from ?? 0,
      to: finding.parts.to ?? 0,
      ratio: finding.parts.ratio ?? "",
      threshold: finding.parts.threshold ?? "",
      check: t(`siteChecks.check.${finding.rule}` as MessageKey),
    };
    return t(key, params);
  };

  const findings = run?.findings ?? [];
  const { listed: active, dismissed } = splitDismissed(document, findings);
  const counts = { error: 0, warning: 0, note: 0 };
  for (const finding of active) counts[finding.level] += 1;
  const groups: Array<{ rule: string; items: SiteFinding[] }> = [];
  for (const finding of active) {
    const group = groups.find((item) => item.rule === finding.rule) ?? { rule: finding.rule, items: [] };
    if (group.items.length === 0) groups.push(group);
    group.items.push(finding);
  }
  const shownOf = (group: (typeof groups)[number]) => (expanded.has(group.rule) ? group.items : group.items.slice(0, SITE_CHECKS_ROWS_PER_CHECK));
  /** The rows as they stand on the screen, for the keyboard to move along. */
  const ordered = groups.flatMap(shownOf);

  /** A successful fix closes its form and moves the focus to the next row, or to the summary. */
  const handleFixApplied = (finding: SiteFinding, result: ApplyResult) => {
    reportResult(finding, result);
    if (!result.ok) return;
    const key = findingKey(finding);
    setFixOpen(null);
    const index = ordered.findIndex((item) => findingKey(item) === key);
    const next = index >= 0 ? ordered[index + 1] : undefined;
    setPendingFocus(next ? { kind: "row", key: findingKey(next) } : { kind: "summary" });
  };

  const toggleFix = (key: string) => {
    setFixOpen((prev) => (prev === key ? null : key));
    setDismissing(null);
  };

  const closeFix = (key: string) => {
    setFixOpen(null);
    setPendingFocus({ kind: "fixButton", key });
  };

  const closeDismiss = (key: string) => {
    setDismissing(null);
    setPendingFocus({ kind: "dismissButton", key });
  };

  const row = (finding: SiteFinding) => {
    const key = findingKey(finding);
    const where = finding.screenName
      ? t("siteChecks.onScreen", { page: finding.pageName, screen: finding.screenName })
      : t("siteChecks.onPage", { page: finding.pageName });
    return (
      <li
        key={key}
        ref={(el) => { if (el) rowsRef.current.set(key, el); else rowsRef.current.delete(key); }}
        data-testid="site-check-row"
        data-check-key={key}
        data-rule={finding.rule}
        data-level={finding.level}
        tabIndex={0}
        className={`lh-site-check-row lh-site-check-row--${finding.level}`}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || (dismissing !== key && fixOpen !== key)) return;
          // Only the form of this row closes: the key goes to nothing behind it.
          event.preventDefault();
          event.stopPropagation();
          if (dismissing === key) closeDismiss(key);
          else closeFix(key);
        }}
      >
        <span className={`lh-severity lh-severity--${finding.level}`}>{t(`siteChecks.level.${finding.level}` as MessageKey)}</span>
        <span className="lh-site-check-text">
          <strong>{sentence(finding)}</strong>
          <span className="lh-site-check-where">
            {where}
            {finding.layerName === undefined ? "" : ` · ${finding.parentName === undefined
              ? t("siteChecks.layer", { name: finding.layerName })
              : t("siteChecks.layerIn", { name: finding.layerName, parent: finding.parentName })}`}
          </span>
        </span>
        <span className="lh-site-check-actions">
          {inRouter ? <ShowButton project={project} finding={finding} label={t("siteChecks.show")} /> : (
            <Button variant="ghost" size="compact" disabled aria-label={t("siteChecks.showAria", { name: finding.layerName ?? finding.pageName })}>{t("siteChecks.show")}</Button>
          )}
          {fixable(finding) ? (
            <Button variant="ghost" size="compact" data-testid="site-check-fix-toggle" aria-expanded={fixOpen === key} aria-label={t("siteChecks.fix.fixAria", { name: finding.layerName ?? finding.pageName })} ref={(el) => { if (el) fixButtonsRef.current.set(key, el); else fixButtonsRef.current.delete(key); }} onClick={() => toggleFix(key)}>
              {t("siteChecks.fix.fix")}
            </Button>
          ) : null}
          {finding.layerId ? (
            <Button variant="ghost" size="compact" data-testid="site-check-dismiss" ref={(el) => { if (el) dismissButtonsRef.current.set(key, el); else dismissButtonsRef.current.delete(key); }} aria-label={t("siteChecks.dismissAria", { name: finding.layerName ?? finding.pageName })} onClick={() => { setDismissing(dismissing === key ? null : key); setFixOpen(null); setReason("alreadyHandled"); }}>
              {t("siteChecks.dismiss")}
            </Button>
          ) : null}
        </span>
        {rowError?.key === key ? (
          <p role="alert" className="lh-site-check-error" data-testid="site-check-row-error">{rowError.text}</p>
        ) : null}
        {dismissing === key && finding.layerId ? (
          <span className="lh-site-check-dismiss-form" data-testid="site-check-dismiss-form">
            <label>
              {t("siteChecks.reasonLabel")}
              <select className="lh-inspector-input" value={reason} onChange={(event) => setReason(event.currentTarget.value as typeof reason)}>
                {DISMISS_REASONS.map((item) => (
                  <option key={item} value={item}>{t(`siteChecks.reason.${item}` as MessageKey)}</option>
                ))}
              </select>
            </label>
            <Button variant="primary" size="compact" data-testid="site-check-dismiss-confirm" onClick={() => dismiss(finding)}>{t("siteChecks.dismissConfirm")}</Button>
            <Button variant="ghost" size="compact" onClick={() => closeDismiss(key)}>{t("siteChecks.dismissCancel")}</Button>
          </span>
        ) : null}
        {fixable(finding) && fixOpen === key ? <FixForm key={key} project={project} document={document} finding={finding} onApplied={handleFixApplied} /> : null}
      </li>
    );
  };

  return (
    <article ref={cardRef} className="lh-deliver-card lh-site-checks" aria-labelledby="site-checks-heading" data-testid="site-checks-card" {...(run ? { "data-checks-ms": run.ms } : {})}>
      <h2 id="site-checks-heading" ref={headingRef} tabIndex={-1}>{t("siteChecks.title")}</h2>
      <p>{t("siteChecks.body")}</p>
      {!run ? (
        <p role="status" data-testid="site-checks-loading" className="lh-hint">{t("siteChecks.loading")}</p>
      ) : findings.length === 0 ? (
        <p data-testid="site-checks-summary" className="lh-hint" tabIndex={-1}>{t("siteChecks.none")}</p>
      ) : (
        <>
          <div className="lh-site-checks-line">
          <p data-testid="site-checks-summary" tabIndex={-1}>
            {t("siteChecks.summary", {
              errors: tCount("siteChecks.summary.error", counts.error),
              warnings: tCount("siteChecks.summary.warning", counts.warning),
              notes: tCount("siteChecks.summary.note", counts.note),
            })}
            {dismissed.length > 0 ? ` ${t("siteChecks.summary.dismissed", { count: dismissed.length })}` : ""}
          </p>
          <Button variant="ghost" size="compact" data-testid="site-checks-toggle" aria-expanded={listOpen} aria-controls={listId} onClick={() => setListOpen((open) => !open)}>
            {t(listOpen ? "siteChecks.hideList" : "siteChecks.showList")}
          </Button>
          </div>
          <div id={listId} hidden={!listOpen}>
          {active.length > 0 ? (
            <div data-testid="site-checks-groups">
              {groups.map((group) => {
                const shown = shownOf(group);
                return (
                  <section key={group.rule} aria-labelledby={`site-checks-group-${group.rule}`} data-testid="site-checks-group" data-rule={group.rule}>
                    <h3 id={`site-checks-group-${group.rule}`}>{t(`siteChecks.check.${group.rule}` as MessageKey)}</h3>
                    <ul className="lh-site-check-list">{shown.map(row)}</ul>
                    {!expanded.has(group.rule) && group.items.length > SITE_CHECKS_ROWS_PER_CHECK ? (
                      <Button variant="ghost" size="compact" data-testid="site-checks-show-all" onClick={() => setExpanded((prev) => new Set(prev).add(group.rule))}>
                        {t("siteChecks.showAll", { count: group.items.length })}
                      </Button>
                    ) : null}
                  </section>
                );
              })}
            </div>
          ) : null}
          {dismissed.length > 0 ? (
            <section aria-labelledby="site-checks-dismissed-heading" data-testid="site-checks-dismissed">
              <h3 id="site-checks-dismissed-heading">{t("siteChecks.dismissed.title")}</h3>
              <ul className="lh-site-check-list">
                {dismissed.map((finding) => {
                  const key = findingKey(finding);
                  return (
                    <li key={key} ref={(el) => { if (el) dismissedRowsRef.current.set(key, el); else dismissedRowsRef.current.delete(key); }} tabIndex={-1} data-testid="site-check-row-dismissed" data-check-key={key} data-rule={finding.rule} className="lh-site-check-row lh-site-check-row--dismissed">
                      <span className="lh-site-check-text"><strong>{sentence(finding)}</strong></span>
                      <Button variant="ghost" size="compact" data-testid="site-check-restore" aria-label={t("siteChecks.restoreAria", { name: finding.layerName ?? finding.pageName })} onClick={() => restore(finding)}>
                        {t("siteChecks.restore")}
                      </Button>
                      {rowError?.key === key ? <p role="alert" className="lh-site-check-error" data-testid="site-check-row-error">{rowError.text}</p> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          </div>
        </>
      )}
    </article>
  );
};
