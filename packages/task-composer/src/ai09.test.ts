// AI09 — decision memory: only approved decisions with ID, scope and project
// revision are indexed; after replacing the brand color a new suggestion cites
// the current decision; a deleted decision disappears from index and cache.
import { describe, expect, it } from "vitest";
import { createDecisionMemory, type DecisionSuggestion } from "./index";

interface BrandRunSummary {
  first_revision: number;
  first_citation_ids: string[];
  first_suggestion: string;
  second_revision: number;
  second_citation_ids: string[];
  second_suggestion: string;
  second_cache_hit: boolean;
  active_ids: string[];
  superseded_ids: string[];
  index_target_entries: string[];
}

function runBrandColorScenario(): BrandRunSummary {
  const memory = createDecisionMemory();

  const first = memory.recordApproved({
    id: "dec-brand-1",
    decision: "Brand color is #0F9D8A (teal).",
    rationale: "Initial brand palette approved by owner.",
    approved_by: "owner-1",
    approved_at: "2026-12-19T00:00:01Z",
    project_revision: 1,
    scope: {
      document_id: "doc-1",
      project_id: "proj-1",
      targets: ["brand_color", "token:token-brand"],
      token_ids: ["token-brand"],
      fields: ["color"],
    },
  });
  expect(first.ok).toBe(true);

  // First suggestion run: cites the first current decision.
  const firstSuggestion = memory.suggest({
    document_id: "doc-1",
    targets: ["brand_color"],
    text: "Suggest a brand color",
  });
  expect(firstSuggestion.schema).toBe("layouthero.decision-suggestion.v1");
  expect(firstSuggestion.cache_hit).toBe(false);
  expect(firstSuggestion.cited_decisions.map((d) => d.id)).toEqual(["dec-brand-1"]);
  expect(firstSuggestion.suggestion).toContain("dec-brand-1");
  expect(firstSuggestion.suggestion).toContain("#0F9D8A");

  // Second suggestion with the same query is served from cache.
  const cachedSuggestion = memory.suggest({
    document_id: "doc-1",
    targets: ["brand_color"],
    text: "Suggest a brand color",
  });
  expect(cachedSuggestion.cache_hit).toBe(true);
  expect(cachedSuggestion.cited_decisions.map((d) => d.id)).toEqual(["dec-brand-1"]);

  // Replace the brand colour decision with a new approved decision.
  const replacement = memory.recordApproved({
    id: "dec-brand-2",
    decision: "Brand color is #1D4ED8 (blue).",
    rationale: "Owner replaced the brand colour after review.",
    approved_by: "owner-1",
    approved_at: "2026-12-19T00:00:02Z",
    project_revision: 2,
    replaces: "dec-brand-1",
    scope: {
      document_id: "doc-1",
      project_id: "proj-1",
      targets: ["brand_color", "token:token-brand"],
      token_ids: ["token-brand"],
      fields: ["color"],
    },
  });
  expect(replacement.ok).toBe(true);
  if (replacement.ok) {
    expect(replacement.decision.status).toBe("accepted");
    expect(replacement.superseded?.id).toBe("dec-brand-1");
    expect(replacement.superseded?.status).toBe("superseded");
  }

  // New suggestion cites only the current decision; cache was invalidated.
  const secondSuggestion = memory.suggest({
    document_id: "doc-1",
    targets: ["brand_color"],
    text: "Suggest a brand color",
  });
  expect(secondSuggestion.cache_hit).toBe(false);
  expect(secondSuggestion.cited_decisions.map((d) => d.id)).toEqual(["dec-brand-2"]);
  expect(secondSuggestion.cited_decisions[0]?.project_revision).toBe(2);
  expect(secondSuggestion.suggestion).toContain("dec-brand-2");
  expect(secondSuggestion.suggestion).toContain("#1D4ED8");
  expect(secondSuggestion.suggestion).not.toContain("dec-brand-1");
  expect(secondSuggestion.suggestion).not.toContain("#0F9D8A");

  const snapshot = memory.snapshot();
  const targetEntries = snapshot.index_entries.filter(
    (entry) => entry.key === "target:doc-1:brand_color" || entry.key === "token:token-brand",
  );
  return {
    first_revision: firstSuggestion.cited_decisions[0]!.project_revision,
    first_citation_ids: firstSuggestion.cited_decisions.map((d) => d.id),
    first_suggestion: firstSuggestion.suggestion,
    second_revision: secondSuggestion.cited_decisions[0]!.project_revision,
    second_citation_ids: secondSuggestion.cited_decisions.map((d) => d.id),
    second_suggestion: secondSuggestion.suggestion,
    second_cache_hit: secondSuggestion.cache_hit,
    active_ids: snapshot.active_decisions.map((d) => d.id),
    superseded_ids: snapshot.superseded_history.map((d) => d.id),
    index_target_entries: targetEntries.map(
      (entry) => `${entry.key}=>${entry.decision_ids.join(",")}`,
    ),
  };
}

describe("AI09 — decision memory", () => {
  it("after replacing the brand colour the new suggestion cites the current decision (two runs)", () => {
    const runOne = runBrandColorScenario();
    const runTwo = runBrandColorScenario();

    // Two runs produce identical deterministic output.
    expect(runOne).toEqual(runTwo);
    expect(runOne.first_citation_ids).toEqual(["dec-brand-1"]);
    expect(runOne.first_revision).toBe(1);
    expect(runOne.second_citation_ids).toEqual(["dec-brand-2"]);
    expect(runOne.second_revision).toBe(2);
    expect(runOne.second_cache_hit).toBe(false);
    expect(runOne.second_suggestion).not.toContain("dec-brand-1");
    expect(runOne.active_ids).toEqual(["dec-brand-2"]);
    expect(runOne.superseded_ids).toEqual(["dec-brand-1"]);
    expect(runOne.index_target_entries).toEqual([
      "target:doc-1:brand_color=>dec-brand-2",
      "token:token-brand=>dec-brand-2",
    ]);
  });

  it("indexes only approved decisions with id, scope and project revision", () => {
    const memory = createDecisionMemory();
    const draft = memory.recordApproved({
      id: "dec-draft",
      decision: "Draft palette idea.",
      approved_by: "owner-1",
      approved_at: "2026-12-19T00:00:00Z",
      project_revision: 1,
      status: "draft",
      scope: { document_id: "doc-1", targets: ["brand_color"] },
    });
    expect(draft.ok).toBe(false);
    if (!draft.ok) expect(draft.error.code).toBe("DECISION_NOT_APPROVED");
    expect(memory.snapshot().active_decisions).toHaveLength(0);

    const noScope = memory.recordApproved({
      id: "dec-noscope",
      decision: "Brand color is green.",
      approved_by: "owner-1",
      project_revision: 1,
      scope: { document_id: "doc-1", targets: [] },
    });
    expect(noScope.ok).toBe(false);
    if (!noScope.ok) expect(noScope.error.code).toBe("INVALID_SCOPE");

    const noRevision = memory.recordApproved({
      id: "dec-norev",
      decision: "Brand color is green.",
      approved_by: "owner-1",
      project_revision: -1,
      scope: { document_id: "doc-1", targets: ["brand_color"] },
    });
    expect(noRevision.ok).toBe(false);
    if (!noRevision.ok) expect(noRevision.error.code).toBe("INVALID_REVISION");

    const noApprover = memory.recordApproved({
      id: "dec-noapprover",
      decision: "Brand color is green.",
      approved_by: " ",
      project_revision: 1,
      scope: { document_id: "doc-1", targets: ["brand_color"] },
    });
    expect(noApprover.ok).toBe(false);
    if (!noApprover.ok) expect(noApprover.error.code).toBe("DECISION_NOT_APPROVED");

    const approved = memory.recordApproved({
      id: "dec-brand-1",
      decision: "Brand color is #0F9D8A.",
      approved_by: "owner-1",
      approved_at: "2026-12-19T00:00:01Z",
      project_revision: 1,
      scope: { document_id: "doc-1", targets: ["brand_color"] },
    });
    expect(approved.ok).toBe(true);
    const suggestion: DecisionSuggestion = memory.suggest({
      document_id: "doc-1",
      targets: ["brand_color"],
    });
    expect(suggestion.suggestion).toContain("dec-brand-1");
    expect(memory.snapshot().active_decisions).toHaveLength(1);
    // Decisions from another document are never cited.
    const otherDoc = memory.suggest({ document_id: "doc-2", targets: ["brand_color"] });
    expect(otherDoc.cited_decisions).toEqual([]);
    expect(otherDoc.suggestion).toContain("No approved decision");
  });
});

describe("AI09 — deleted decision disappears from index and cache", () => {
  it("removes a deleted decision from the active index and invalidates cached suggestions", () => {
    const memory = createDecisionMemory();
    expect(
      memory.recordApproved({
        id: "dec-brand-old",
        decision: "Brand color is #0F9D8A.",
        approved_by: "owner-1",
        approved_at: "2026-12-19T00:00:01Z",
        project_revision: 1,
        scope: { document_id: "doc-1", targets: ["brand_color"], token_ids: ["token-brand"] },
      }).ok,
    ).toBe(true);
    expect(
      memory.recordApproved({
        id: "dec-brand-new",
        decision: "Brand color is #1D4ED8.",
        approved_by: "owner-1",
        approved_at: "2026-12-19T00:00:02Z",
        project_revision: 2,
        replaces: "dec-brand-old",
        scope: { document_id: "doc-1", targets: ["brand_color"], token_ids: ["token-brand"] },
      }).ok,
    ).toBe(true);

    // Populate cache with a suggestion citing dec-brand-new.
    const before = memory.suggest({ document_id: "doc-1", targets: ["brand_color"] });
    expect(before.cache_hit).toBe(false);
    expect(before.cited_decisions.map((d) => d.id)).toEqual(["dec-brand-new"]);
    expect(memory.snapshot().cache_entries).toBe(1);

    const deleted = memory.deleteDecision("dec-brand-new");
    expect(deleted).toEqual({
      ok: true,
      deleted_id: "dec-brand-new",
      removed_from_index: true,
      removed_from_history: true,
      cache_cleared: true,
    });

    const snapshot = memory.snapshot();
    expect(snapshot.active_decisions).toEqual([]);
    expect(snapshot.cache_entries).toBe(0);
    expect(JSON.stringify(snapshot)).not.toContain("dec-brand-new");
    expect(JSON.stringify(snapshot)).not.toContain("#1D4ED8");

    const after = memory.suggest({ document_id: "doc-1", targets: ["brand_color"] });
    expect(after.cache_hit).toBe(false);
    expect(after.cited_decisions).toEqual([]);
    expect(after.suggestion).not.toContain("dec-brand-new");
    expect(after.suggestion).not.toContain("#1D4ED8");
    expect(after.suggestion).toContain("No approved decision");

    const again = memory.deleteDecision("dec-brand-new");
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error?.code).toBe("DECISION_NOT_FOUND");
  });
});
