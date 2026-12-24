// Decision memory — AI09.
// Indexes only approved decisions, each with a stable ID, explicit scope and
// project revision. Replacing a decision supersedes the previous one; deleting
// a decision removes it from the active index and invalidates cached
// suggestions so a deleted decision can never be cited again.

export interface DecisionScope {
  document_id: string;
  project_id?: string;
  /** Named targets such as "brand_color", "token:token-brand" or "cta". */
  targets: string[];
  node_ids?: string[];
  token_ids?: string[];
  requirement_ids?: string[];
  fields?: string[];
}

export interface ApprovedDecisionInput {
  id: string;
  decision: string;
  rationale?: string;
  source?: string;
  approved_by: string;
  approved_at?: string;
  project_revision: number;
  scope: DecisionScope;
  /** ID of the decision this one replaces. */
  replaces?: string;
  /** Optional status guard: only approved ("accepted") decisions are indexed. */
  status?: "accepted" | "draft" | "rejected" | "pending";
}

export interface IndexedDecision {
  id: string;
  decision: string;
  rationale: string;
  source: string;
  approved_by: string;
  approved_at: string;
  project_revision: number;
  scope: DecisionScope;
  status: "accepted" | "superseded";
  supersedes?: string;
  superseded_by?: string;
  superseded_at_revision?: number;
}

export type DecisionMemoryErrorCode =
  | "INVALID_DECISION"
  | "DECISION_NOT_APPROVED"
  | "INVALID_SCOPE"
  | "INVALID_REVISION"
  | "DUPLICATE_DECISION"
  | "UNKNOWN_DECISION";

export type RegisterDecisionResult =
  | { ok: true; decision: IndexedDecision; superseded?: IndexedDecision }
  | { ok: false; error: { code: DecisionMemoryErrorCode; message: string } };

export interface DecisionSuggestionInput {
  document_id: string;
  targets?: string[];
  requirement_ids?: string[];
  text?: string;
}

export interface DecisionCitation {
  id: string;
  decision: string;
  rationale: string;
  project_revision: number;
  approved_by: string;
  approved_at: string;
  scope: DecisionScope;
  status: "accepted";
}

export interface DecisionSuggestion {
  schema: "layouthero.decision-suggestion.v1";
  document_id: string;
  query: {
    targets: string[];
    requirement_ids: string[];
    text: string;
  };
  suggestion: string;
  cited_decisions: DecisionCitation[];
  cache_hit: boolean;
  generation: number;
}

export interface DecisionMemorySnapshot {
  schema: "layouthero.decision-memory.v1";
  generation: number;
  index_entries: Array<{ key: string; decision_ids: string[] }>;
  active_decisions: IndexedDecision[];
  superseded_history: IndexedDecision[];
  cache_entries: number;
}

export interface DeleteDecisionResult {
  ok: boolean;
  deleted_id?: string;
  removed_from_index?: boolean;
  removed_from_history?: boolean;
  cache_cleared?: boolean;
  error?: { code: "DECISION_NOT_FOUND"; message: string };
}

interface CacheEntry {
  citations: DecisionCitation[];
  suggestion: string;
}

function cloneScope(scope: DecisionScope): DecisionScope {
  return {
    document_id: scope.document_id,
    ...(scope.project_id !== undefined ? { project_id: scope.project_id } : {}),
    targets: [...scope.targets],
    ...(scope.node_ids ? { node_ids: [...scope.node_ids] } : {}),
    ...(scope.token_ids ? { token_ids: [...scope.token_ids] } : {}),
    ...(scope.requirement_ids ? { requirement_ids: [...scope.requirement_ids] } : {}),
    ...(scope.fields ? { fields: [...scope.fields] } : {}),
  };
}

function cloneDecision(decision: IndexedDecision): IndexedDecision {
  return { ...decision, scope: cloneScope(decision.scope) };
}

function scopeIndexKeys(scope: DecisionScope): string[] {
  const keys: string[] = [`document:${scope.document_id}`];
  if (scope.project_id) keys.push(`project:${scope.project_id}`);
  for (const target of scope.targets) keys.push(`target:${scope.document_id}:${target}`);
  for (const id of scope.node_ids ?? []) keys.push(`node:${id}`);
  for (const id of scope.token_ids ?? []) keys.push(`token:${id}`);
  for (const id of scope.requirement_ids ?? []) keys.push(`requirement:${id}`);
  for (const field of scope.fields ?? []) keys.push(`field:${field}`);
  return Array.from(new Set(keys));
}

function normalizeQuery(input: DecisionSuggestionInput): DecisionSuggestion["query"] {
  return {
    targets: Array.from(new Set(input.targets ?? [])).sort(),
    requirement_ids: Array.from(new Set(input.requirement_ids ?? [])).sort(),
    text: (input.text ?? "").trim(),
  };
}

function cacheKeyFor(documentId: string, query: DecisionSuggestion["query"]): string {
  return JSON.stringify({ document_id: documentId, query });
}

function matchesScope(decision: IndexedDecision, query: DecisionSuggestion["query"]): boolean {
  const scope = decision.scope;
  if (query.targets.length > 0) {
    const scopeTargetSet = new Set(scope.targets);
    if (query.targets.some((target) => scopeTargetSet.has(target))) return true;
    for (const target of query.targets) {
      if (target.startsWith("node:") && scope.node_ids?.includes(target.slice(5))) return true;
      if (target.startsWith("token:") && scope.token_ids?.includes(target.slice(6))) return true;
      if (target.startsWith("requirement:") && scope.requirement_ids?.includes(target.slice(12))) return true;
    }
    return false;
  }
  if (query.requirement_ids.length > 0) {
    const requirementSet = new Set(scope.requirement_ids ?? []);
    if (query.requirement_ids.some((id) => requirementSet.has(id))) return true;
    return query.targets.length === 0 && scope.targets.some((t) => query.requirement_ids.includes(t));
  }
  if (query.text.length > 0) {
    const haystack = [
      decision.id,
      decision.decision,
      decision.rationale,
      decision.source,
      ...scope.targets,
      ...(scope.fields ?? []),
    ]
      .join(" ")
      .toLowerCase();
    const words = query.text
      .toLowerCase()
      .split(/[^\p{L}\p{N}_:-]+/u)
      .filter((word) => word.length > 2);
    if (words.length === 0) return haystack.includes(query.text.toLowerCase());
    return words.every((word) => haystack.includes(word));
  }
  return true;
}

export class DecisionMemory {
  private decisions = new Map<string, IndexedDecision>();
  private history = new Map<string, IndexedDecision>();
  private index = new Map<string, Set<string>>();
  private cache = new Map<string, CacheEntry>();
  private generation = 0;

  /**
   * Index an approved decision. Draft, pending or rejected decisions are
   * rejected explicitly so they can never enter the index.
   */
  recordApproved(input: ApprovedDecisionInput): RegisterDecisionResult {
    if (input.status !== undefined && input.status !== "accepted") {
      return {
        ok: false,
        error: {
          code: "DECISION_NOT_APPROVED",
          message: `Decision "${input.id ?? ""}" has status "${input.status}"; only approved decisions are indexed.`,
        },
      };
    }
    const id = typeof input.id === "string" ? input.id.trim() : "";
    const text = typeof input.decision === "string" ? input.decision.trim() : "";
    const approvedBy = typeof input.approved_by === "string" ? input.approved_by.trim() : "";
    if (!id || !text) {
      return {
        ok: false,
        error: { code: "INVALID_DECISION", message: "Approved decision requires a non-empty id and decision text." },
      };
    }
    if (!approvedBy) {
      return {
        ok: false,
        error: { code: "DECISION_NOT_APPROVED", message: "Approved decision requires an approver." },
      };
    }
    if (
      typeof input.project_revision !== "number" ||
      !Number.isSafeInteger(input.project_revision) ||
      input.project_revision < 0
    ) {
      return {
        ok: false,
        error: { code: "INVALID_REVISION", message: "Approved decision requires a non-negative integer project_revision." },
      };
    }
    const scope = input.scope;
    if (
      !scope ||
      typeof scope.document_id !== "string" ||
      scope.document_id.trim().length === 0 ||
      !Array.isArray(scope.targets) ||
      scope.targets.length === 0 ||
      scope.targets.some((target) => typeof target !== "string" || target.trim().length === 0)
    ) {
      return {
        ok: false,
        error: {
          code: "INVALID_SCOPE",
          message: "Approved decision requires a scope with document_id and at least one target.",
        },
      };
    }
    if (this.decisions.has(id)) {
      return {
        ok: false,
        error: { code: "DUPLICATE_DECISION", message: `Decision "${id}" is already indexed.` },
      };
    }

    let superseded: IndexedDecision | undefined;
    if (input.replaces) {
      const previous = this.decisions.get(input.replaces);
      if (!previous) {
        return {
          ok: false,
          error: { code: "UNKNOWN_DECISION", message: `Decision to replace "${input.replaces}" is not indexed.` },
        };
      }
      superseded = {
        ...previous,
        status: "superseded",
        superseded_by: id,
        superseded_at_revision: input.project_revision,
      };
      this.decisions.delete(previous.id);
      this.removeFromIndex(previous.id);
      this.history.set(previous.id, superseded);
    }

    const indexed: IndexedDecision = {
      id,
      decision: text,
      rationale: typeof input.rationale === "string" ? input.rationale : "",
      source: typeof input.source === "string" ? input.source : "approved",
      approved_by: approvedBy,
      approved_at: input.approved_at ?? new Date().toISOString(),
      project_revision: input.project_revision,
      scope: cloneScope(scope),
      status: "accepted",
      ...(input.replaces ? { supersedes: input.replaces } : {}),
    };
    this.decisions.set(id, indexed);
    for (const key of scopeIndexKeys(indexed.scope)) {
      const set = this.index.get(key) ?? new Set<string>();
      set.add(id);
      this.index.set(key, set);
    }
    this.generation += 1;
    this.cache.clear();
    return { ok: true, decision: cloneDecision(indexed), ...(superseded ? { superseded: cloneDecision(superseded) } : {}) };
  }

  /** Replace an existing approved decision with a new approved one. */
  replaceApproved(oldId: string, input: Omit<ApprovedDecisionInput, "replaces">): RegisterDecisionResult {
    return this.recordApproved({ ...input, replaces: oldId });
  }

  /**
   * Permanently delete a decision: removes it from the active index and the
   * superseded history, and clears cached suggestions.
   */
  deleteDecision(id: string): DeleteDecisionResult {
    const active = this.decisions.has(id);
    const historical = this.history.has(id);
    if (!active && !historical) {
      return {
        ok: false,
        error: { code: "DECISION_NOT_FOUND", message: `Decision "${id}" is not in memory.` },
      };
    }
    this.decisions.delete(id);
    this.history.delete(id);
    // A deleted decision must not survive as a dangling supersession link.
    for (const [historyId, historicalDecision] of Array.from(this.history.entries())) {
      if (historicalDecision.superseded_by === id) this.history.delete(historyId);
    }
    this.removeFromIndex(id);
    this.generation += 1;
    this.cache.clear();
    return {
      ok: true,
      deleted_id: id,
      removed_from_index: true,
      removed_from_history: true,
      cache_cleared: true,
    };
  }

  isAccepted(id: string, documentId?: string): boolean {
    const decision = this.decisions.get(id);
    if (!decision) return false;
    if (documentId !== undefined && decision.scope.document_id !== documentId) return false;
    return decision.status === "accepted";
  }

  getDecision(id: string): IndexedDecision | undefined {
    const decision = this.decisions.get(id);
    return decision ? cloneDecision(decision) : undefined;
  }

  listAccepted(documentId?: string): IndexedDecision[] {
    return Array.from(this.decisions.values())
      .filter((decision) => (documentId ? decision.scope.document_id === documentId : true))
      .map(cloneDecision)
      .sort((a, b) => b.project_revision - a.project_revision || a.id.localeCompare(b.id));
  }

  /** Return a suggestion that cites only current accepted decisions. */
  suggest(input: DecisionSuggestionInput): DecisionSuggestion {
    const query = normalizeQuery(input);
    const key = cacheKeyFor(input.document_id, query);
    const cached = this.cache.get(key);
    if (cached) {
      return {
        schema: "layouthero.decision-suggestion.v1",
        document_id: input.document_id,
        query,
        suggestion: cached.suggestion,
        cited_decisions: cached.citations.map((citation) => ({
          ...citation,
          scope: cloneScope(citation.scope),
        })),
        cache_hit: true,
        generation: this.generation,
      };
    }

    const citations: DecisionCitation[] = this.listAccepted(input.document_id)
      .filter((decision) => matchesScope(decision, query))
      .map((decision) => ({
        id: decision.id,
        decision: decision.decision,
        rationale: decision.rationale,
        project_revision: decision.project_revision,
        approved_by: decision.approved_by,
        approved_at: decision.approved_at,
        scope: cloneScope(decision.scope),
        status: "accepted" as const,
      }));

    const suggestion =
      citations.length === 0
        ? `No approved decision matches the request for ${input.document_id}.`
        : citations
            .map(
              (citation) =>
                `Apply current approved decision ${citation.id} (project revision ${citation.project_revision}): ${citation.decision}`,
            )
            .join(" ");

    this.cache.set(key, { citations, suggestion });
    return {
      schema: "layouthero.decision-suggestion.v1",
      document_id: input.document_id,
      query,
      suggestion,
      cited_decisions: citations.map((citation) => ({
        ...citation,
        scope: cloneScope(citation.scope),
      })),
      cache_hit: false,
      generation: this.generation,
    };
  }

  snapshot(): DecisionMemorySnapshot {
    return {
      schema: "layouthero.decision-memory.v1",
      generation: this.generation,
      index_entries: Array.from(this.index.entries())
        .map(([key, ids]) => ({ key, decision_ids: Array.from(ids).sort() }))
        .sort((a, b) => a.key.localeCompare(b.key)),
      active_decisions: this.listAccepted(),
      superseded_history: Array.from(this.history.values())
        .map(cloneDecision)
        .sort((a, b) => a.id.localeCompare(b.id)),
      cache_entries: this.cache.size,
    };
  }

  /** Remove decisions scoped to a project/documented project (used by AI20). */
  clearProject(filter?: { project_id?: string; document_id?: string }): string[] {
    const removed: string[] = [];
    for (const [id, decision] of Array.from(this.decisions.entries())) {
      const matchesProject =
        filter?.project_id !== undefined && decision.scope.project_id === filter.project_id;
      const matchesDocument =
        filter?.document_id !== undefined && decision.scope.document_id === filter.document_id;
      const matches = filter === undefined ? true : matchesProject || matchesDocument;
      if (!matches) continue;
      this.decisions.delete(id);
      this.history.delete(id);
      this.removeFromIndex(id);
      removed.push(id);
    }
    if (removed.length > 0) {
      this.generation += 1;
      this.cache.clear();
    }
    return removed;
  }

  clear(): void {
    this.decisions.clear();
    this.history.clear();
    this.index.clear();
    this.cache.clear();
    this.generation += 1;
  }

  private removeFromIndex(id: string): void {
    for (const [key, set] of Array.from(this.index.entries())) {
      set.delete(id);
      if (set.size === 0) this.index.delete(key);
    }
  }
}

export function createDecisionMemory(): DecisionMemory {
  return new DecisionMemory();
}
