// SE15 / M9-01.01: a person installs, limits, turns off and removes the sample extension of this project. The code
// runs in extensionHost.ts; what it proposes is checked like an AI proposal and changes nothing until it is approved.
import * as React from "react";
import { snapshotView, type Document, type Node, type Operation } from "@layouthero/core";
import {
  EXTENSION_API_VERSION,
  negotiateExtensionApi,
  validateExtensionManifest,
  type ExtensionManifest,
  type ExtensionPermission,
  type ProjectSummary,
} from "@layouthero/platform/src/extensions.ts";
import { ProposalEngine } from "@layouthero/proposal";
import { privateLayerIds, validateModelOperations } from "../ai/aiPipeline.ts";
import { Button } from "../components/Button.tsx";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import { useOnline } from "../components/StatusBar.tsx";
import { formatMoment, localeTag } from "../i18n/format.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { HiddenByTokensNote } from "../ai/HiddenByTokensNote.tsx";
import { ReviewPart } from "../routes/ReviewPart.tsx";
import { startExtension, type RunningExtension } from "./extensionHost.ts";
import { buildRegistry, readInstalled, readRules, refreshRules, writeInstalled, type InstalledExtension } from "./extensionStore.ts";
import { SAMPLE_EXTENSION, type BundledExtension } from "./sample.ts";

const RULES_INTERVAL_MS = 60 * 60 * 1000;
const MAX_ROWS = 50;
const MAX_VALUE_CHARS = 120;

interface PendingProposal {
  revision: number;
  operations: Operation[];
  /** The document as the proposal would leave it. */
  after: Document;
  rows: Array<{ kind: "added" | "removed"; name: string } | { kind: "changed"; name: string; property: string; before: string; after: string }>;
}

/** What our own example calls itself in its code, and the same in the language of the app. Any other name is shown as it is. */
const OWN_NAMES: Readonly<Record<string, readonly [id: string, key: MessageKey]>> = {
  "Sample design panel": ["sample.panel", "ext.sample.panel"],
  "Sample: rename first node": ["sample.rename-first", "ext.sample.command"],
};

function nodesOf(document: Document): Map<string, Node> {
  return new Map([...document.manifest.pages, ...document.components].flatMap((owner) => owner.nodes).map((node) => [node.id.value, node]));
}

function short(value: unknown): string {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? "—");
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text;
}

/** What the app tells an extension about the project. Private and hidden layers are not in it. */
export function summarize(projectId: string, document: Document): ProjectSummary {
  const hidden = new Set(privateLayerIds(document));
  return {
    projectId,
    revision: document.manifest.revision,
    title: document.manifest.title,
    nodes: document.manifest.pages.flatMap((page) =>
      page.nodes
        .filter((node) => !hidden.has(node.id.value))
        .map(({ id, name, kind, geometry: { x, y, width, height } }) => ({ id: id.value, name, kind, x, y, width, height })),
    ),
  };
}

/** The proposal as the app sees it; null when it is invalid, touches a private layer or changes anything but layers. */
export function checkProposal(document: Document, raw: unknown): PendingProposal | null {
  const checked = validateModelOperations(document, raw);
  if (!checked.ok) return null;
  const preview = new ProposalEngine().previewOperations(document, checked.operations);
  if (!preview.ok) return null;
  const { diff, document: after } = preview.value;
  const outside = (value: Document) =>
    JSON.stringify({ ...value, components: null, manifest: { ...value.manifest, pages: value.manifest.pages.map((page) => ({ ...page, nodes: null, ordered_root_ids: null })) } });
  if (outside(document) !== outside(after)) return null;
  // The rows are about layers, not pages: a layer that would end up on another page is refused.
  const pageOf = new Map(document.manifest.pages.flatMap((page) => page.nodes.map((node) => [node.id.value, page.id.value] as const)));
  if (after.manifest.pages.some((page) => page.nodes.some((node) => (pageOf.get(node.id.value) ?? page.id.value) !== page.id.value))) return null;
  const hidden = new Set(privateLayerIds(document));
  if ([...diff.modified_ids, ...diff.removed_ids].some((id) => hidden.has(id.value))) return null;
  const was = nodesOf(document);
  const becomes = nodesOf(after);
  const rows: PendingProposal["rows"] = [
    ...diff.added_ids.map((id) => ({ kind: "added" as const, name: short(becomes.get(id.value)?.name ?? id.value) })),
    ...diff.removed_ids.map((id) => ({ kind: "removed" as const, name: short(was.get(id.value)?.name ?? id.value) })),
    ...diff.modified_ids.flatMap((id) => {
      const before = was.get(id.value) as unknown as Record<string, unknown>;
      const next = becomes.get(id.value) as unknown as Record<string, unknown>;
      return [...new Set([...Object.keys(before), ...Object.keys(next)])]
        .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(next[key]))
        .map((property) => ({ kind: "changed" as const, name: short(before.name), property, before: short(before[property]), after: short(next[property]) }));
    }),
  ];
  return rows.length > 0 ? { revision: document.manifest.revision, operations: checked.operations, after, rows } : null;
}

function ageText(checkedAt: string, locale: "pl" | "en"): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(checkedAt)) / 60_000));
  const [value, unit] = minutes < 1 ? ([0, "second"] as const) : minutes < 60 ? ([minutes, "minute"] as const) : minutes < 48 * 60 ? ([Math.floor(minutes / 60), "hour"] as const) : ([Math.floor(minutes / 1440), "day"] as const);
  return new Intl.RelativeTimeFormat(localeTag(locale), { numeric: "auto" }).format(-value, unit);
}

export function ExtensionsPanel(props: { project: LocalProject; document: Document; onDocumentChange(): void; extension?: BundledExtension }) {
  const { t } = useI18n();
  const extension = props.extension ?? SAMPLE_EXTENSION;
  const checked = React.useMemo(() => validateExtensionManifest(extension.manifest), [extension]);
  const supported = checked.ok && negotiateExtensionApi(checked.manifest, EXTENSION_API_VERSION).ok;
  // An extension that is in the project is never behind a closed row.
  const [inProject, setInProject] = React.useState(false);
  return (
    <ReviewPart headingId="extensions-heading" testId="extensions" title={t("ext.title")} lead={t("ext.lead")} wanted={inProject}>
      {supported ? (
        <SupportedExtension {...props} onInstalled={setInProject} manifest={checked.manifest} source={extension.source} />
      ) : (
        <p role="status" className="lh-inspector-status lh-inspector-status--error" data-testid="extension-unsupported">{t("ext.unsupported")}</p>
      )}
    </ReviewPart>
  );
}

function SupportedExtension({ onInstalled, project, document, onDocumentChange, manifest, source }: {
  onInstalled: (installed: boolean) => void;
  project: LocalProject;
  document: Document;
  onDocumentChange(): void;
  manifest: ExtensionManifest;
  source: string;
}) {
  const { t, locale } = useI18n();
  const projectId = project.opened.projectId;
  const browserOnline = useOnline();
  const [installed, setInstalled] = React.useState(() => readInstalled(projectId));
  React.useEffect(() => onInstalled(installed !== null), [installed, onInstalled]);
  const [rules, setRules] = React.useState(readRules);
  // null: the first check of the rules is still running, and nothing starts before it ends.
  const [reachable, setReachable] = React.useState<boolean | null>(null);
  const [picked, setPicked] = React.useState<ExtensionPermission[]>([]);
  const [running, setRunning] = React.useState<RunningExtension | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [proposal, setProposal] = React.useState<PendingProposal | null>(null);
  const [notice, setNotice] = React.useState<{ key: MessageKey; error?: boolean } | null>(null);

  const check = React.useCallback(async () => {
    const fresh = await refreshRules();
    if (fresh) setRules(fresh);
    setReachable(fresh !== null);
  }, []);
  React.useEffect(() => {
    void check();
    const timer = window.setInterval(() => void check(), RULES_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [check, browserOnline]);

  const registry = React.useMemo(
    () => buildRegistry(projectId, manifest, installed, rules, browserOnline && reachable === true),
    [projectId, manifest, installed, rules, browserOnline, reachable],
  );
  const mayGrant = registry.trustStatus().newPermissionsAllowed;
  const withdrawn = registry.isVersionRevoked(manifest.id, manifest.version);
  const current = installed?.id === manifest.id && installed.version === manifest.version;
  const granted = registry.granted(manifest.id);
  const shouldRun = current && installed.enabled && withdrawn.ok && granted.length > 0 && reachable !== null;

  const save = (next: InstalledExtension | null) => {
    setNotice(writeInstalled(projectId, next) ? null : { key: "ext.storageFailed", error: true });
    setInstalled(next);
    setProposal(null);
  };

  // The running code asks through this, so it always meets the present permissions and document.
  const live = React.useRef({ registry, project, installed });
  live.current = { registry, project, installed };
  const proposed = React.useRef(false);

  const grantedKey = granted.join(" ");
  React.useEffect(() => {
    if (!shouldRun) return;
    const ended = new AbortController();
    void startExtension({
      source,
      can: (permission) => live.current.registry.can(manifest.id, permission),
      readProject: () => summarize(projectId, snapshotView(live.current.project.commands.getSnapshot())),
      propose: (operations) => {
        const next = checkProposal(snapshotView(live.current.project.commands.getSnapshot()), operations);
        if (!next) return { ok: false, code: "PROPOSAL_REJECTED" };
        // One at a time: a proposal on the screen is never swapped under the person's hand.
        if (proposed.current) return { ok: false, code: "PROPOSAL_WAITING" };
        proposed.current = true;
        setProposal(next);
        return { ok: true };
      },
      onStop: (stopped) => {
        const record = live.current.installed;
        if (record) save({ ...record, enabled: false, stopped });
      },
    }, ended.signal).then((started) => {
      if (!ended.signal.aborted) setRunning(started);
    });
    return () => {
      ended.abort();
      proposed.current = false;
      setRunning(null);
      setProposal(null);
    };
    // `save` only wraps setters and the project's id.
  }, [shouldRun, grantedKey, source, manifest, projectId]);

  const install = () => {
    const fresh = buildRegistry(projectId, manifest, null, rules, browserOnline && reachable === true);
    if (!fresh.getTrustManager().canGrantNewPermissions().allowed || !fresh.install(manifest).ok) return;
    for (const permission of picked) fresh.grant(manifest.id, permission, "local-owner");
    save({ id: manifest.id, version: manifest.version, granted: fresh.granted(manifest.id), enabled: true });
    setPicked([]);
  };
  const setPermission = (permission: ExtensionPermission, on: boolean) => {
    if (!installed) return;
    const result = on ? registry.grant(manifest.id, permission, "local-owner") : registry.revoke(manifest.id, permission);
    if (result.ok) save({ ...installed, granted: registry.granted(manifest.id) });
  };
  const run = async (commandId: string) => {
    if (!running) return;
    setNotice(null);
    setBusy(true);
    const result = await running.run(commandId);
    setBusy(false);
    if (!result.ok) setNotice((now) => now ?? { key: "ext.run.failed", error: true });
    else if (!proposed.current) setNotice({ key: "ext.run.done" });
  };
  const decide = (apply: boolean) => {
    if (!proposal) return;
    proposed.current = false;
    setProposal(null);
    if (!apply) return;
    if (!registry.can(manifest.id, "project:propose") || !project.commands.applyBatch({ expected_revision: proposal.revision, operations: proposal.operations }).ok) {
      setNotice({ key: "ext.proposal.stale", error: true });
      return;
    }
    project.session.markDirty?.(snapshotView(project.commands.getSnapshot()), project.commands.exportHistory(), project.session.getNamedPoints?.());
    onDocumentChange();
    setNotice({ key: "ext.proposal.applied" });
  };

  const status = !withdrawn.ok
    ? t("ext.status.revoked", { reason: withdrawn.entry.reason })
    : !installed
      ? t("ext.status.none")
      : installed.stopped && !installed.enabled
        ? t(`ext.stop.${installed.stopped}` as MessageKey)
        : !current
          ? t("ext.status.updated", { version: manifest.version })
          : !installed.enabled
            ? t("ext.status.off")
            : granted.length === 0
              ? t("ext.status.noPermissions")
              : t(running ? "ext.status.active" : "ext.status.starting");
  const own = source === SAMPLE_EXTENSION.source;
  const named = ({ id, title }: { id: string; title: string }) => (own && OWN_NAMES[title]?.[0] === id ? t(OWN_NAMES[title]![1]) : title);
  const stale = proposal !== null && proposal.revision !== document.manifest.revision;

  return (
    <>
      <div className="lh-extension">
      <div className="lh-extension-what">
        <h3>{own ? t("ext.sample.name") : manifest.name}</h3>
        <p className="lh-hint">{t("ext.version", { version: manifest.version, api: manifest.apiVersion })}</p>
        <p role="status" data-testid="extension-status">{status}</p>
      </div>

      <fieldset className="lh-extension-permissions">
        <legend>{t("ext.permissions")}</legend>
        {manifest.permissions.map((permission) => {
          const on = installed ? granted.includes(permission) : picked.includes(permission);
          return (
            <label key={permission}>
              <input
                type="checkbox"
                checked={on}
                disabled={!on && (!mayGrant || !withdrawn.ok)}
                onChange={(event) => {
                  const next = event.currentTarget.checked;
                  if (installed) setPermission(permission, next);
                  else setPicked(next ? [...picked, permission] : picked.filter((item) => item !== permission));
                }}
              />
              {t(`ext.perm.${permission}` as MessageKey)}
            </label>
          );
        })}
      </fieldset>

      <div className="lh-mcp-actions">
        {installed ? (
          <>
            {installed.enabled && current ? (
              <Button variant="ghost" size="compact" onClick={() => save({ ...installed, enabled: false, stopped: undefined })}>{t("ext.disable")}</Button>
            ) : (
              <Button variant="ghost" size="compact" disabled={!withdrawn.ok} onClick={() => save({ ...installed, version: manifest.version, granted, enabled: true, stopped: undefined })}>{t("ext.enable")}</Button>
            )}
            <Button variant="danger" size="compact" onClick={() => save(null)}>{t("ext.uninstall")}</Button>
          </>
        ) : (
          <Button variant="ghost" size="compact" disabled={!mayGrant || !withdrawn.ok} onClick={install}>{t("ext.install")}</Button>
        )}
      </div>

      <p className="lh-hint" data-testid="extension-rules">
        {rules ? t("ext.rules.checked", { when: formatMoment(rules.checkedAt, locale), age: ageText(rules.checkedAt, locale) }) : t("ext.rules.never")}
      </p>
      {reachable !== null && !mayGrant ? (
        <p role="status" className="lh-inspector-status lh-inspector-status--error" data-testid="extension-rules-blocked">{t("ext.rules.blocked")}</p>
      ) : null}
      <div className="lh-mcp-actions">
        <Button variant="ghost" size="compact" onClick={() => void check()}>{t("ext.rules.refresh")}</Button>
      </div>
      </div>

      {running && (running.panels.length > 0 || running.commands.length > 0) ? (
        <div data-testid="extension-panel">
          {running.panels.map((panel) => <h4 key={panel.id}>{named(panel)}</h4>)}
          <div className="lh-mcp-actions">
            {running.commands.map((command) => (
              <Button key={command.id} variant="ghost" size="compact" disabled={busy || proposal !== null} onClick={() => void run(command.id)}>{named(command)}</Button>
            ))}
          </div>
        </div>
      ) : null}

      {proposal ? (
        <section aria-label={t("ext.proposal.title")} data-testid="extension-proposal">
          <h4>{t("ext.proposal.title")}</h4>
          <p className="lh-hint">{t(stale ? "ext.proposal.stale" : "ext.proposal.lead")}</p>
          <ul className="lh-extension-changes">
            {proposal.rows.slice(0, MAX_ROWS).map((row, index) => (
              <li key={index}>
                {row.kind === "changed" ? (
                  <>
                    <strong>{layerLabel(row.name)}</strong> · {row.property}: <del>{row.before}</del> → <ins>{row.after}</ins>
                  </>
                ) : (
                  t(`ext.proposal.${row.kind}` as MessageKey, { name: row.name })
                )}
              </li>
            ))}
          </ul>
          {proposal.rows.length > MAX_ROWS ? <p>{t("ext.proposal.more", { count: proposal.rows.length - MAX_ROWS })}</p> : null}
          <HiddenByTokensNote before={document} after={proposal.after} />
          <div className="lh-mcp-actions">
            <Button variant="primary" size="compact" disabled={stale} onClick={() => decide(true)}>{t("ext.proposal.apply")}</Button>
            <Button variant="ghost" size="compact" onClick={() => decide(false)}>{t("ext.proposal.reject")}</Button>
          </div>
        </section>
      ) : null}
      {notice ? (
        <p role="status" className={`lh-inspector-status${notice.error ? " lh-inspector-status--error" : ""}`} data-testid="extension-notice">{t(notice.key)}</p>
      ) : null}
    </>
  );
}
