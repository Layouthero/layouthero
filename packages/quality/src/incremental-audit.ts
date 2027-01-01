// Incremental audit on edit — AI13.
// After a gesture ends, rules run only for changed frames and their
// dependencies (tokens, components, instances). Results merge with the
// previous audit snapshot; a result from an older revision can never remove a
// newer warning. The merged issues are compared with a full audit in tests.

import { canonicalJson, type Document, type Node, TOKEN_BINDING_PROPERTIES, withHiddenCopies } from "@layouthero/core";
import { inactiveLayers } from "./inactiveControls";
import { auditDocument, auditDocumentScoped } from "./rules";
import {
  makeEvidence,
  snapshotHashesMatch,
  QUALITY_RULE_VERSION,
  type QualityIssue,
  type QualityOptions,
  type QualityReport,
} from "./types";

export interface IncrementalAuditFingerprints {
  nodes: Record<string, string>;
  tokens: Record<string, string>;
  components: Record<string, string>;
  node_root: Record<string, string>;
  node_tokens: Record<string, string[]>;
  node_components: Record<string, string[]>;
  node_component_owner: Record<string, string>;
  root_page: Record<string, string>;
  top_level_roots: string[];
  theme: string;
}

export interface AuditedIssue {
  scope_key: string;
  issue: QualityIssue;
}

export interface IncrementalAuditState {
  schema: "layouthero.incremental-audit-state.v1";
  revision: number;
  snapshot_hash: string;
  rule_version: string;
  entries: AuditedIssue[];
  fingerprints: IncrementalAuditFingerprints;
}

export interface IncrementalAuditChangeSet {
  node_ids: string[];
  token_ids: string[];
  component_ids: string[];
  theme_changed: boolean;
}

export interface IncrementalAuditSuccess {
  ok: true;
  schema: "layouthero.incremental-audit-update.v1";
  state: IncrementalAuditState;
  report: QualityReport;
  change: IncrementalAuditChangeSet;
  recomputed_scopes: string[];
  recomputed_node_ids: string[];
  recomputed_issue_count: number;
  reused_issue_count: number;
  full_recompute: boolean;
}

export interface IncrementalAuditStale {
  ok: false;
  schema: "layouthero.incremental-audit-update.v1";
  code: "STALE_REVISION";
  message: string;
  state: IncrementalAuditState;
}

export type IncrementalAuditUpdateResult = IncrementalAuditSuccess | IncrementalAuditStale;

function tokenRefs(node: Node): string[] {
  const bindings = node.token_bindings;
  if (!bindings) return [];
  const refs: string[] = [];
  for (const prop of TOKEN_BINDING_PROPERTIES) {
    const id = bindings[prop];
    if (id && typeof id.value === "string") refs.push(id.value);
  }
  return Array.from(new Set(refs)).sort();
}

export function computeIncrementalFingerprints(document: Document): IncrementalAuditFingerprints {
  const nodes: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const components: Record<string, string> = {};
  const node_root: Record<string, string> = {};
  const node_tokens: Record<string, string[]> = {};
  const node_components: Record<string, string[]> = {};
  const node_component_owner: Record<string, string> = {};
  const root_page: Record<string, string> = {};
  const topLevelRoots = new Set<string>();
  // Naming a value of a set the disabled look changes what is asked of its layers, though not the layers themselves.
  const inactive = inactiveLayers(document);

  for (const token of document.tokens) {
    tokens[token.id.value] = canonicalJson(token);
  }
  for (const component of document.components) {
    components[component.id.value] = canonicalJson(component);
    for (const node of component.nodes) {
      node_component_owner[node.id.value] = component.id.value;
    }
  }
  // A main layer hidden in a component changes what is asked of its copies the same way.
  for (const page of withHiddenCopies(document).manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const rootId of page.ordered_root_ids) {
      root_page[rootId.value] = page.id.value;
      topLevelRoots.add(rootId.value);
    }
    for (const node of page.nodes) {
      if (node.parent_id === null) {
        root_page[node.id.value] = page.id.value;
        topLevelRoots.add(node.id.value);
      }
    }
    for (const node of page.nodes) {
      nodes[node.id.value] = inactive.has(node.id.value) ? `inactive ${canonicalJson(node)}` : canonicalJson(node);
      let current: Node = node;
      const seen = new Set<string>([node.id.value]);
      while (current.parent_id) {
        const parent = byId.get(current.parent_id.value);
        if (!parent || seen.has(parent.id.value)) break;
        seen.add(parent.id.value);
        current = parent;
      }
      const rootId = current.id.value;
      node_root[node.id.value] = rootId;
      if (!root_page[rootId]) root_page[rootId] = page.id.value;
      node_tokens[node.id.value] = tokenRefs(node);
      const refs: string[] = [];
      if (node.component_ref?.value) refs.push(node.component_ref.value);
      node_components[node.id.value] = refs;
    }
  }

  return {
    nodes,
    tokens,
    components,
    node_root,
    node_tokens,
    node_components,
    node_component_owner,
    root_page,
    top_level_roots: Array.from(topLevelRoots).sort(),
    theme: document.manifest.artwork_theme ?? "light",
  };
}

function cloneIssue(
  issue: QualityIssue,
  evidence?: { revision: number; snapshotHash: string },
): QualityIssue {
  const cloned: QualityIssue = {
    ruleId: issue.ruleId,
    severity: issue.severity,
    message: issue.message,
    evidence: evidence ? { ...evidence } : { ...issue.evidence },
  };
  if (issue.nodeId) cloned.nodeId = { ...issue.nodeId };
  if (issue.nodeIds) cloned.nodeIds = issue.nodeIds.map((id) => ({ ...id }));
  if (issue.tokenId) cloned.tokenId = { ...issue.tokenId };
  if (issue.fix) cloned.fix = { ...issue.fix };
  if (issue.contrast) cloned.contrast = { ...issue.contrast };
  if (issue.manualReview) cloned.manualReview = { ...issue.manualReview };
  if (issue.clippedEdges) cloned.clippedEdges = issue.clippedEdges.map((edge) => ({ ...edge }));
  if (issue.design) {
    cloned.design = {
      ...issue.design,
      places: issue.design.places.map((place) => ({ ...place })),
      matches: issue.design.matches.map((match) => ({ ...match })),
      ...(issue.design.review ? { review: { ...issue.design.review, node_id: { ...issue.design.review.node_id } } } : {}),
    };
  }
  if (issue.overlap) {
    cloned.overlap = {
      node_ids: [
        { ...issue.overlap.node_ids[0] },
        { ...issue.overlap.node_ids[1] },
      ],
      x: issue.overlap.x,
      y: issue.overlap.y,
      width: issue.overlap.width,
      height: issue.overlap.height,
    };
  }
  return cloned;
}

/** Scope of the findings that name every layer sharing one cause; see {@link isWholeDocumentFinding}. */
const SHARED_CAUSE = "shared-cause";

/** One missing font, one token without a theme value or one hand-written value is one finding for all its layers, so it cannot be recomputed per frame. */
function isWholeDocumentFinding(issue: QualityIssue): boolean {
  return issue.ruleId === "MISSING_FONT" || issue.ruleId === "VALUE_NOT_LINKED" || (issue.ruleId === "TOKEN_UNRESOLVED" && !issue.nodeId);
}

export function issueScopeKey(issue: QualityIssue, fingerprints: IncrementalAuditFingerprints): string {
  if (isWholeDocumentFinding(issue)) return SHARED_CAUSE;
  if (
    (issue.ruleId === "TOKEN_ALIAS_CYCLE" || issue.ruleId === "TOKEN_UNKNOWN_ALIAS") &&
    issue.tokenId
  ) {
    return `token:${issue.tokenId.value}`;
  }
  if (issue.ruleId === "COMPONENT_MISSING_STATES" && issue.nodeId) {
    return `component:${issue.nodeId.value}`;
  }
  const ids = issue.nodeIds?.map((id) => id.value) ?? (issue.nodeId ? [issue.nodeId.value] : []);
  if (ids.length === 0) return "document";
  const roots: string[] = [];
  const owners: string[] = [];
  for (const id of ids) {
    const root = fingerprints.node_root[id];
    if (root) roots.push(root);
    const owner = fingerprints.node_component_owner[id];
    if (owner && !root) owners.push(owner);
  }
  if (roots.length === 0) {
    if (owners.length > 0) return `component:${owners[0]}`;
    return "document";
  }
  const distinctRoots = Array.from(new Set(roots));
  if (distinctRoots.length === 1) return `frame:${distinctRoots[0]}`;
  const pages = new Set(distinctRoots.map((root) => fingerprints.root_page[root] ?? "unknown"));
  if (pages.size === 1) return `page:${Array.from(pages)[0]}`;
  return "document";
}

/**
 * Rules that look at the whole document even when a part is checked: one finding stands for every place of its
 * cause. Such a finding is replaced at every check of a part and never kept beside the new one.
 */
const CHECKED_WHOLE: ReadonlySet<QualityIssue["ruleId"]> = new Set([
  "CONTROL_NO_FOCUS_STATE",
  "MISSING_ASSET",
  "SITE_SEARCH_IMAGE_MISSING",
  "SITE_SEARCH_IMAGE_PRIVATE",
]);

/** True for a finding that a check of any part computes again, wherever its layers are. */
export function isCheckedWhole(issue: QualityIssue): boolean {
  return CHECKED_WHOLE.has(issue.ruleId);
}

function sortKey(entry: AuditedIssue): string {
  const ids =
    entry.issue.nodeIds?.map((id) => id.value).join(",") ??
    entry.issue.nodeId?.value ??
    entry.issue.tokenId?.value ??
    "";
  return `${entry.issue.ruleId}|${ids}|${entry.issue.message}`;
}

export function buildEntries(
  issues: QualityIssue[],
  fingerprints: IncrementalAuditFingerprints,
): AuditedIssue[] {
  return issues
    .map((issue) => ({ scope_key: issueScopeKey(issue, fingerprints), issue: cloneIssue(issue) }))
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.scope_key.localeCompare(b.scope_key));
}

function buildReport(document: Document, entries: AuditedIssue[]): QualityReport {
  const issues = entries.map((entry) => cloneIssue(entry.issue));
  return {
    documentId: document.manifest.document_id,
    revision: document.manifest.revision,
    ruleVersion: QUALITY_RULE_VERSION,
    generatedAt: new Date().toISOString(),
    issues,
    passed: !issues.some((issue) => issue.severity === "error"),
  };
}

/** Create an initial state from a full audit of the document. */
export function createIncrementalAuditState(
  document: Document,
  options: QualityOptions = {},
): IncrementalAuditState {
  const report = auditDocument(document, options);
  const fingerprints = computeIncrementalFingerprints(document);
  const evidence = makeEvidence({ revision: document.manifest.revision, document });
  return {
    schema: "layouthero.incremental-audit-state.v1",
    revision: document.manifest.revision,
    snapshot_hash: evidence.snapshotHash,
    rule_version: QUALITY_RULE_VERSION,
    entries: buildEntries(report.issues, fingerprints),
    fingerprints,
  };
}

function diffFingerprints(
  previous: IncrementalAuditFingerprints,
  current: IncrementalAuditFingerprints,
): IncrementalAuditChangeSet {
  const diffKeys = (a: Record<string, string>, b: Record<string, string>): string[] => {
    const ids = new Set([...Object.keys(a), ...Object.keys(b)]);
    return Array.from(ids)
      .filter((id) => a[id] !== b[id])
      .sort();
  };
  return {
    node_ids: diffKeys(previous.nodes, current.nodes),
    token_ids: diffKeys(previous.tokens, current.tokens),
    component_ids: diffKeys(previous.components, current.components),
    theme_changed: previous.theme !== current.theme,
  };
}

function addRootForNode(
  roots: Set<string>,
  nodeId: string,
  previous: IncrementalAuditFingerprints,
  current: IncrementalAuditFingerprints,
): void {
  const oldRoot = previous.node_root[nodeId];
  if (oldRoot) roots.add(oldRoot);
  const newRoot = current.node_root[nodeId];
  if (newRoot) roots.add(newRoot);
}

/**
 * Run rules only for frames and dependencies affected by the change since the
 * previous state and merge them with unaffected previous issues.
 */
export function updateIncrementalAudit(
  previous: IncrementalAuditState,
  document: Document,
  options: QualityOptions = {},
): IncrementalAuditUpdateResult {
  const evidence = makeEvidence({ revision: document.manifest.revision, document });
  if (document.manifest.revision < previous.revision) {
    return {
      ok: false,
      schema: "layouthero.incremental-audit-update.v1",
      code: "STALE_REVISION",
      message: `Audit result from revision ${document.manifest.revision} cannot replace newer state at revision ${previous.revision}.`,
      state: previous,
    };
  }

  const currentFingerprints = computeIncrementalFingerprints(document);
  const change = diffFingerprints(previous.fingerprints, currentFingerprints);

  if (
    document.manifest.revision === previous.revision &&
    snapshotHashesMatch(evidence.snapshotHash, previous.snapshot_hash) &&
    change.node_ids.length === 0 &&
    change.token_ids.length === 0 &&
    change.component_ids.length === 0 &&
    !change.theme_changed
  ) {
    const entries = previous.entries.map((entry) => ({
      scope_key: entry.scope_key,
      issue: cloneIssue(entry.issue, evidence),
    }));
    return {
      ok: true,
      schema: "layouthero.incremental-audit-update.v1",
      state: { ...previous, entries },
      report: buildReport(document, entries),
      change,
      recomputed_scopes: [],
      recomputed_node_ids: [],
      recomputed_issue_count: 0,
      reused_issue_count: entries.length,
      full_recompute: false,
    };
  }

  if (change.theme_changed) {
    const report = auditDocument(document, options);
    const entries = buildEntries(report.issues, currentFingerprints);
    const state: IncrementalAuditState = {
      schema: "layouthero.incremental-audit-state.v1",
      revision: document.manifest.revision,
      snapshot_hash: evidence.snapshotHash,
      rule_version: QUALITY_RULE_VERSION,
      entries,
      fingerprints: currentFingerprints,
    };
    return {
      ok: true,
      schema: "layouthero.incremental-audit-update.v1",
      state,
      report: buildReport(document, entries),
      change,
      recomputed_scopes: ["document:*"],
      recomputed_node_ids: Array.from(
        document.manifest.pages.reduce<Set<string>>((acc, page) => {
          for (const node of page.nodes) acc.add(node.id.value);
          return acc;
        }, new Set<string>()),
      ).sort(),
      recomputed_issue_count: entries.length,
      reused_issue_count: 0,
      full_recompute: true,
    };
  }

  const affectedRoots = new Set<string>();
  const affectedTokens = new Set<string>(change.token_ids);
  const affectedComponents = new Set<string>(change.component_ids);
  const affectedPages = new Set<string>();
  let topLevelTouched = false;
  const prevTopLevel = new Set(previous.fingerprints.top_level_roots);
  const curTopLevel = new Set(currentFingerprints.top_level_roots);

  for (const nodeId of change.node_ids) {
    addRootForNode(affectedRoots, nodeId, previous.fingerprints, currentFingerprints);
    if (prevTopLevel.has(nodeId) || curTopLevel.has(nodeId)) topLevelTouched = true;
  }

  const addNodeDependents = (
    refsByNode: Record<string, string[]>,
    changedRefs: Set<string>,
    prevRefs: Record<string, string[]> | null,
    curRefs: Record<string, string[]> | null,
  ): void => {
    const nodeIds = new Set([
      ...Object.keys(refsByNode),
      ...(prevRefs ? Object.keys(prevRefs) : []),
      ...(curRefs ? Object.keys(curRefs) : []),
    ]);
    for (const nodeId of nodeIds) {
      const refs = new Set([
        ...(refsByNode[nodeId] ?? []),
        ...(prevRefs?.[nodeId] ?? []),
        ...(curRefs?.[nodeId] ?? []),
      ]);
      if (Array.from(refs).some((ref) => changedRefs.has(ref))) {
        addRootForNode(affectedRoots, nodeId, previous.fingerprints, currentFingerprints);
        if (prevTopLevel.has(nodeId) || curTopLevel.has(nodeId)) topLevelTouched = true;
      }
    }
  };

  if (affectedTokens.size > 0) {
    addNodeDependents(
      previous.fingerprints.node_tokens,
      affectedTokens,
      previous.fingerprints.node_tokens,
      currentFingerprints.node_tokens,
    );
  }
  if (affectedComponents.size > 0) {
    addNodeDependents(
      previous.fingerprints.node_components,
      affectedComponents,
      previous.fingerprints.node_components,
      currentFingerprints.node_components,
    );
  }

  // Root-level siblings can overlap or clip each other; include all top-level
  // roots of the page when a top-level root itself changed.
  if (topLevelTouched) {
    for (const root of Array.from(affectedRoots)) {
      const pageId =
        previous.fingerprints.root_page[root] ?? currentFingerprints.root_page[root];
      if (pageId) affectedPages.add(pageId);
    }
    for (const root of [
      ...Object.keys(previous.fingerprints.root_page),
      ...Object.keys(currentFingerprints.root_page),
    ]) {
      if (!prevTopLevel.has(root) && !curTopLevel.has(root)) continue;
      const pageId =
        previous.fingerprints.root_page[root] ?? currentFingerprints.root_page[root];
      if (pageId && affectedPages.has(pageId)) affectedRoots.add(root);
    }
  }

  const recomputedNodeIds = new Set<string>();
  for (const [nodeId, root] of Object.entries(currentFingerprints.node_root)) {
    if (affectedRoots.has(root)) recomputedNodeIds.add(nodeId);
  }

  const affectedScopeKeys = new Set<string>();
  for (const root of affectedRoots) affectedScopeKeys.add(`frame:${root}`);
  for (const tokenId of affectedTokens) affectedScopeKeys.add(`token:${tokenId}`);
  for (const componentId of affectedComponents) affectedScopeKeys.add(`component:${componentId}`);
  for (const pageId of affectedPages) affectedScopeKeys.add(`page:${pageId}`);

  const scoped = auditDocumentScoped(
    document,
    options,
    {
      nodeIds: recomputedNodeIds,
      tokenIds: affectedTokens,
      componentIds: affectedComponents,
      wholeDocumentFindings: true,
    },
  );
  const newEntries = buildEntries(scoped.issues, currentFingerprints);

  const reusedEntries: AuditedIssue[] = previous.entries
    .filter((entry) => entry.scope_key !== SHARED_CAUSE && !isCheckedWhole(entry.issue) && !affectedScopeKeys.has(entry.scope_key))
    .map((entry) => ({
      scope_key: entry.scope_key,
      issue: cloneIssue(entry.issue, evidence),
    }));

  const merged = [...reusedEntries, ...newEntries].sort(
    (a, b) => sortKey(a).localeCompare(sortKey(b)) || a.scope_key.localeCompare(b.scope_key),
  );
  const report = buildReport(document, merged);

  return {
    ok: true,
    schema: "layouthero.incremental-audit-update.v1",
    state: {
      schema: "layouthero.incremental-audit-state.v1",
      revision: document.manifest.revision,
      snapshot_hash: evidence.snapshotHash,
      rule_version: QUALITY_RULE_VERSION,
      entries: merged,
      fingerprints: currentFingerprints,
    },
    report,
    change,
    recomputed_scopes: Array.from(affectedScopeKeys).sort(),
    recomputed_node_ids: Array.from(recomputedNodeIds).sort(),
    recomputed_issue_count: newEntries.length,
    reused_issue_count: reusedEntries.length,
    full_recompute: false,
  };
}

export type MergeAuditOutcomeResult =
  | { ok: true; state: IncrementalAuditState; changed: boolean }
  | {
      ok: false;
      code: "STALE_REVISION";
      message: string;
      state: IncrementalAuditState;
    };

/**
 * Merge an incoming audit state into the current state. An outcome computed
 * for an older revision (or another snapshot at the same revision) is
 * rejected and can never remove newer warnings.
 */
export function mergeAuditOutcome(
  current: IncrementalAuditState,
  incoming: IncrementalAuditState,
): MergeAuditOutcomeResult {
  if (
    incoming.revision < current.revision ||
    (incoming.revision === current.revision && incoming.snapshot_hash !== current.snapshot_hash)
  ) {
    return {
      ok: false,
      code: "STALE_REVISION",
      message: `Audit outcome from revision ${incoming.revision} (${incoming.snapshot_hash}) cannot replace newer state at revision ${current.revision} (${current.snapshot_hash}).`,
      state: current,
    };
  }
  if (
    incoming.revision === current.revision &&
    incoming.snapshot_hash === current.snapshot_hash
  ) {
    return { ok: true, state: current, changed: false };
  }
  return { ok: true, state: incoming, changed: true };
}
