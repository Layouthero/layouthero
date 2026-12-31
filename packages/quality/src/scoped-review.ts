// Per-scope review results and invalidation (M6-03.02).
// An audit result belongs to a scope: one top-level frame (`frame:<id>`), the shared page level
// (`page:<id>`, overlaps between frames), a token, a component, or the whole document
// (findings that name no layer). Each scope keeps a fingerprint of everything it depends on:
// the frame's layers, the tokens and components they use, the theme. When the document changes,
// only the scopes whose fingerprint changed are stale; a frame that did not change keeps its
// result, and re-running one scope replaces only that scope's findings.
import type { Document } from "@layouthero/core";
import { auditDocument, auditDocumentAsync, auditDocumentScoped, auditDocumentScopedAsync } from "./rules";
import { pauseNow, throwIfAborted, type AsyncAuditControls } from "./asyncWork";
import {
  buildEntries,
  computeIncrementalFingerprints,
  isCheckedWhole,
  type AuditedIssue,
  type IncrementalAuditFingerprints,
} from "./incremental-audit";
import { hashCanonicalValue } from "./prototype";
import {
  makeEvidence,
  QUALITY_RULE_VERSION,
  type QualityIssue,
  type QualityOptions,
  type QualityReport,
} from "./types";

export const SCOPED_REVIEW_SCHEMA = "layouthero.scoped-review.v1" as const;

export interface ScopedReviewState {
  schema: typeof SCOPED_REVIEW_SCHEMA;
  /** Revision at which every scope was last known fresh. */
  revision: number;
  snapshotHash: string;
  entries: AuditedIssue[];
  /** Scope key -> fingerprint of the inputs the scope's findings were computed from. */
  scopes: Record<string, string>;
}

export type ScopeStatus = "fresh" | "stale" | "unreviewed" | "removed";

export interface ScopeInfo {
  key: string;
  kind: "frame" | "page" | "token" | "component" | "document";
  /** Frame / page / token / component ID (empty for the document scope). */
  id: string;
  status: ScopeStatus;
}

function scopeIds(fp: IncrementalAuditFingerprints, includeDocument: boolean): string[] {
  const keys = new Set<string>();
  for (const root of fp.top_level_roots) keys.add(`frame:${root}`);
  for (const page of new Set(Object.values(fp.root_page))) keys.add(`page:${page}`);
  if (includeDocument) keys.add("document");
  return Array.from(keys).sort();
}

function nodesOfRoot(fp: IncrementalAuditFingerprints, root: string): string[] {
  return Object.keys(fp.node_root)
    .filter((id) => fp.node_root[id] === root)
    .sort();
}

function scopeFingerprint(key: string, fp: IncrementalAuditFingerprints): string | null {
  const [kind, ...rest] = key.split(":");
  const id = rest.join(":");
  if (kind === "frame") {
    if (!fp.top_level_roots.includes(id)) return null;
    const ids = nodesOfRoot(fp, id);
    const tokenIds = Array.from(new Set(ids.flatMap((nodeId) => fp.node_tokens[nodeId] ?? []))).sort();
    const componentIds = Array.from(new Set(ids.flatMap((nodeId) => fp.node_components[nodeId] ?? []))).sort();
    return hashCanonicalValue({
      nodes: ids.map((nodeId) => [nodeId, fp.nodes[nodeId]]),
      tokens: tokenIds.map((tokenId) => [tokenId, fp.tokens[tokenId] ?? null]),
      components: componentIds.map((componentId) => [componentId, fp.components[componentId] ?? null]),
      theme: fp.theme,
    });
  }
  if (kind === "page") {
    const roots = Object.keys(fp.root_page)
      .filter((root) => fp.root_page[root] === id && fp.top_level_roots.includes(root))
      .sort();
    if (roots.length === 0) return null;
    return hashCanonicalValue({ roots: roots.map((root) => [root, fp.nodes[root]]), theme: fp.theme });
  }
  if (kind === "token") return id in fp.tokens ? hashCanonicalValue(fp.tokens[id]) : null;
  if (kind === "component") return id in fp.components ? hashCanonicalValue(fp.components[id]) : null;
  if (kind === "document") {
    return hashCanonicalValue({ nodes: fp.nodes, tokens: fp.tokens, components: fp.components, theme: fp.theme });
  }
  return null;
}

function computeScopes(entries: AuditedIssue[], fp: IncrementalAuditFingerprints): Record<string, string> {
  const hasDocumentScope = entries.some((entry) => entry.scope_key === "document");
  const keys = new Set([...scopeIds(fp, hasDocumentScope), ...entries.map((entry) => entry.scope_key)]);
  const scopes: Record<string, string> = {};
  for (const key of keys) {
    const value = scopeFingerprint(key, fp);
    if (value !== null) scopes[key] = value;
  }
  return scopes;
}

/** Full audit; every scope is fresh at the document's current revision. */
export function createScopedReview(document: Document, options: QualityOptions = {}): ScopedReviewState {
  const report = auditDocument(document, options);
  const fp = computeIncrementalFingerprints(document);
  const entries = buildEntries(report.issues, fp);
  const snapshotHash = report.issues[0]?.evidence.snapshotHash ?? makeEvidence({ revision: document.manifest.revision, document }).snapshotHash;
  return {
    schema: SCOPED_REVIEW_SCHEMA,
    revision: document.manifest.revision,
    snapshotHash,
    entries,
    scopes: computeScopes(entries, fp),
  };
}

/** Cooperative async {@link createScopedReview} yielding between checks, fingerprinting, and scope hashing. */
export async function createScopedReviewAsync(
  document: Document,
  options: QualityOptions = {},
  controls?: AsyncAuditControls,
): Promise<ScopedReviewState> {
  throwIfAborted(controls?.signal);
  const evidence = makeEvidence({ revision: document.manifest.revision, document });
  await pauseNow(controls);
  const report = await auditDocumentAsync(document, options, controls, evidence);
  const fp = computeIncrementalFingerprints(document);
  await pauseNow(controls);
  const entries = buildEntries(report.issues, fp);
  await pauseNow(controls);
  const scopes = computeScopes(entries, fp);
  return {
    schema: SCOPED_REVIEW_SCHEMA,
    revision: document.manifest.revision,
    snapshotHash: evidence.snapshotHash,
    entries,
    scopes,
  };
}

/** Status of every scope of the state and of every scope the document has now (new frames are "unreviewed"). */
export function listScopes(state: ScopedReviewState, document: Document): ScopeInfo[] {
  const fp = computeIncrementalFingerprints(document);
  const hasDocumentScope = state.entries.some((entry) => entry.scope_key === "document");
  const keys = new Set([...Object.keys(state.scopes), ...scopeIds(fp, hasDocumentScope)]);
  const infos: ScopeInfo[] = [];
  for (const key of Array.from(keys).sort()) {
    const [kind, ...rest] = key.split(":");
    const current = scopeFingerprint(key, fp);
    const saved = state.scopes[key];
    let status: ScopeStatus;
    if (saved === undefined) status = current === null ? "removed" : "unreviewed";
    else if (current === null) status = "removed";
    else status = saved === current ? "fresh" : "stale";
    infos.push({ key, kind: kind as ScopeInfo["kind"], id: rest.join(":"), status });
  }
  return infos;
}

/** True when every scope is fresh: the report describes the document as it is now. */
export function isScopedReviewCurrent(state: ScopedReviewState, document: Document): boolean {
  return listScopes(state, document).every((scope) => scope.status === "fresh");
}

/**
 * Re-run one scope against the current document and replace only that scope's findings.
 * Other scopes keep their findings and their (possibly stale) fingerprint.
 */
function scopeFilterFor(
  kind: string,
  id: string,
  fp: IncrementalAuditFingerprints,
): { full: boolean; filter?: { nodeIds: Set<string>; tokenIds: Set<string>; componentIds: Set<string> } } | null {
  if (kind === "document") return { full: true };
  if (kind === "frame") return { full: false, filter: { nodeIds: new Set(nodesOfRoot(fp, id)), tokenIds: new Set(), componentIds: new Set() } };
  if (kind === "page") {
    const roots = new Set(Object.keys(fp.root_page).filter((root) => fp.root_page[root] === id && fp.top_level_roots.includes(root)));
    const nodeIds = new Set(Object.keys(fp.node_root).filter((nodeId) => roots.has(fp.node_root[nodeId]!)));
    return { full: false, filter: { nodeIds, tokenIds: new Set(), componentIds: new Set() } };
  }
  if (kind === "token") return { full: false, filter: { nodeIds: new Set(), tokenIds: new Set([id]), componentIds: new Set() } };
  if (kind === "component") return { full: false, filter: { nodeIds: new Set(), tokenIds: new Set(), componentIds: new Set([id]) } };
  return null;
}

function mergeRerunScope(
  state: ScopedReviewState,
  document: Document,
  key: string,
  fp: IncrementalAuditFingerprints,
  fingerprint: string | null,
  issues: QualityIssue[],
): ScopedReviewState {
  // One finding for every place of its cause: it belongs to several scopes at once, so the new one replaces the old
  // one whichever scope was asked for. A scope that is gone was not checked at all.
  const whole = (entry: AuditedIssue) => fingerprint !== null && isCheckedWhole(entry.issue);
  const fresh = buildEntries(issues, fp).filter((entry) => entry.scope_key === key || whole(entry));
  const kept = state.entries.filter((entry) => entry.scope_key !== key && !whole(entry));
  const entries = [...kept, ...fresh];
  const scopes = { ...state.scopes };
  if (fingerprint === null) delete scopes[key];
  else scopes[key] = fingerprint;
  const next: ScopedReviewState = { ...state, entries, scopes };
  // Every scope fresh again: the whole report now describes the current revision.
  if (listScopes(next, document).every((scope) => scope.status === "fresh")) {
    return {
      ...next,
      revision: document.manifest.revision,
      snapshotHash: issues[0]?.evidence.snapshotHash ?? makeEvidence({ revision: document.manifest.revision, document }).snapshotHash,
    };
  }
  return next;
}

export function rerunScope(
  state: ScopedReviewState,
  document: Document,
  key: string,
  options: QualityOptions = {},
): ScopedReviewState {
  const fp = computeIncrementalFingerprints(document);
  const [kind, ...rest] = key.split(":");
  const id = rest.join(":");
  const fingerprint = scopeFingerprint(key, fp);
  const target = fingerprint === null ? null : scopeFilterFor(kind!, id, fp);
  const issues = !target
    ? []
    : target.full
      ? auditDocument(document, options).issues
      : auditDocumentScoped(document, options, target.filter).issues;
  return mergeRerunScope(state, document, key, fp, fingerprint, issues);
}

/** Cooperative async {@link rerunScope}. */
export async function rerunScopeAsync(
  state: ScopedReviewState,
  document: Document,
  key: string,
  options: QualityOptions = {},
  controls?: AsyncAuditControls,
): Promise<ScopedReviewState> {
  throwIfAborted(controls?.signal);
  const fp = computeIncrementalFingerprints(document);
  await pauseNow(controls);
  const [kind, ...rest] = key.split(":");
  const id = rest.join(":");
  const fingerprint = scopeFingerprint(key, fp);
  const target = fingerprint === null ? null : scopeFilterFor(kind!, id, fp);
  const issues = !target
    ? []
    : target.full
      ? (await auditDocumentAsync(document, options, controls)).issues
      : (await auditDocumentScopedAsync(document, options, target.filter, controls)).issues;
  return mergeRerunScope(state, document, key, fp, fingerprint, issues);
}

/** Report view of the state, for UI that already renders a QualityReport. */
export function scopedReviewReport(state: ScopedReviewState, document: Document): QualityReport {
  const issues = state.entries.map((entry) => entry.issue);
  return {
    documentId: document.manifest.document_id,
    revision: state.revision,
    ruleVersion: QUALITY_RULE_VERSION,
    generatedAt: new Date().toISOString(),
    issues,
    passed: !issues.some((issue) => issue.severity === "error"),
  };
}
