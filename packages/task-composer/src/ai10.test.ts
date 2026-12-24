// AI10 — brief conflict before generation: removing a required CTA points to
// the accepted requirement and proposes a compliant variant; without a
// decision the document stays unchanged.
import { describe, expect, it, vi } from "vitest";
import {
  BRIEF_SCHEMA,
  DocumentStore,
  FORMAT_VERSION,
  canonicalJson,
  createOwnerActor,
  parseId,
  type BriefDocument,
  type Document,
} from "@layouthero/core";
import {
  checkRequestAgainstBrief,
  createDecisionMemory,
  guardBriefConflict,
} from "./index";

function makeBrief(): BriefDocument {
  return {
    schema: BRIEF_SCHEMA,
    version: 1,
    updatedAt: "2026-12-19T00:00:00Z",
    title: "AI10 brief fixture",
    summary: "Landing page with a required CTA.",
    audience: [],
    scenarios: [],
    decisions: [
      {
        id: "dec-cta",
        decision: "The landing page must keep a primary CTA button.",
        rationale: "Owner acceptance criterion.",
        source: "brief",
        status: "accepted",
      },
    ],
    requirements: [
      {
        id: "req-cta",
        title: "Required primary CTA",
        priority: "must",
        acceptance: "The landing page shows a visible CTA button labelled Start.",
        decisionIds: ["dec-cta"],
        scenarioIds: [],
        flowIds: [],
        screenIds: [],
        stateIds: [],
        actionIds: ["act-cta"],
        dependsOn: [],
        evidenceIds: [],
      },
      {
        id: "req-copy",
        title: "Readable headline copy",
        priority: "should",
        acceptance: "Headline is readable at 390 px.",
        decisionIds: [],
        scenarioIds: [],
        flowIds: [],
        screenIds: [],
        stateIds: [],
        actionIds: [],
        dependsOn: [],
        evidenceIds: [],
      },
    ],
    flows: [],
    screens: [],
    actions: [
      {
        id: "act-cta",
        from: "screen-1:default",
        to: "screen-2:default",
        action: "Start — primary CTA",
        requirementId: "req-cta",
        critical: true,
      },
    ],
  };
}

function makeDocument(): Document {
  const node = {
    id: parseId("headline"),
    kind: "text" as const,
    name: "Headline",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 16, y: 16, width: 320, height: 48, rotation: 0 },
    layout: { kind: "none" as const },
    size_mode: ["fixed", "fixed"] as [string, string],
    min: [0, 0] as [number, number],
    max: [10000, 10000] as [number, number],
    paint: { kind: "none" as const },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: { characters: "Design that fits", font_size: 24, font_id: "inter-regular-4.0" },
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "AI10 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Landing",
          nodes: [node],
          ordered_root_ids: [parseId("headline")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

function recordAcceptedCtaDecision() {
  const memory = createDecisionMemory();
  const recorded = memory.recordApproved({
    id: "dec-cta",
    decision: "Landing page must keep a primary CTA button.",
    rationale: "Accepted brief requirement.",
    approved_by: "owner-1",
    approved_at: "2026-12-19T00:00:01Z",
    project_revision: 2,
    scope: {
      document_id: "doc-1",
      project_id: "proj-1",
      targets: ["cta", "requirement:req-cta"],
      requirement_ids: ["req-cta"],
    },
  });
  expect(recorded.ok).toBe(true);
  return memory;
}

describe("AI10 — conflict with the brief", () => {
  it("removing a required CTA points to the requirement and proposes a compliant variant", async () => {
    const memory = recordAcceptedCtaDecision();
    const brief = makeBrief();
    const store = new DocumentStore({
      document: makeDocument(),
      defaultActor: createOwnerActor("owner-1"),
    });
    const beforeHash = canonicalJson(store.getDocument());

    const check = checkRequestAgainstBrief({
      request: "Remove the CTA button from the landing page.",
      brief,
      decisions: memory,
      document_id: "doc-1",
    });

    expect(check.schema).toBe("layouthero.brief-conflict.v1");
    expect(check.conflict).toBe(true);
    expect(check.conflict_kind).toBe("REMOVES_REQUIRED_REQUIREMENT");
    expect(check.decision_available).toBe(true);
    expect(check.generation_allowed).toBe(false);
    expect(check.operations).toEqual([]);

    expect(check.requirement).toMatchObject({
      id: "req-cta",
      title: "Required primary CTA",
      priority: "must",
      decision_ids: ["dec-cta"],
      action_ids: ["act-cta"],
      action_texts: ["Start — primary CTA"],
    });
    expect(check.requirement?.acceptance).toBe(
      "The landing page shows a visible CTA button labelled Start.",
    );
    expect(check.explanation).toContain("req-cta");
    expect(check.explanation).toContain("dec-cta");
    expect(check.explanation).toContain("project revision 2");

    expect(check.compliant_variant).toMatchObject({
      strategy: "keep_required_cta",
      preserved_requirement_id: "req-cta",
      preserved_action_ids: ["act-cta"],
    });
    expect(check.compliant_variant?.description).toContain("Required primary CTA");
    expect(check.compliant_variant?.description).toContain(
      "The landing page shows a visible CTA button labelled Start.",
    );
    expect(check.compliant_variant?.proposed_request).toContain("req-cta");
    expect(check.compliant_variant?.proposed_request).toContain("CTA");
    expect(check.compliant_variant?.proposed_request).toMatch(/^Keep the required CTA of requirement/);

    expect(check.decision_trace).toEqual([
      {
        decision_id: "dec-cta",
        project_revision: 2,
        scope_targets: ["cta", "requirement:req-cta"],
        status: "accepted",
        accepted: true,
        cited_for_requirement: "req-cta",
      },
    ]);

    // The conflict check never mutates the document before generation.
    expect(store.getRevision()).toBe(1);
    expect(canonicalJson(store.getDocument())).toBe(beforeHash);

    const generator = vi.fn(() => "generated");
    const guarded = await guardBriefConflict(
      {
        request: "Delete the primary CTA from the landing page.",
        brief,
        decisions: memory,
        document_id: "doc-1",
      },
      generator,
    );
    expect(guarded.blocked).toBe(true);
    expect(generator).not.toHaveBeenCalled();
    expect(canonicalJson(store.getDocument())).toBe(beforeHash);
  });

  it("allows non-conflicting requests and still does not mutate the document", async () => {
    const memory = recordAcceptedCtaDecision();
    const brief = makeBrief();
    const store = new DocumentStore({
      document: makeDocument(),
      defaultActor: createOwnerActor("owner-1"),
    });
    const beforeHash = canonicalJson(store.getDocument());

    const check = checkRequestAgainstBrief({
      request: "Increase the headline spacing by 8 px.",
      brief,
      decisions: memory,
      document_id: "doc-1",
    });
    expect(check.conflict).toBe(false);
    expect(check.generation_allowed).toBe(true);
    expect(check.reason).toBe("NO_CTA_REMOVAL");
    expect(check.operations).toEqual([]);

    const generator = vi.fn(() => "proposal-ok");
    const guarded = await guardBriefConflict(
      {
        request: "Increase the headline spacing by 8 px.",
        brief,
        decisions: memory,
        document_id: "doc-1",
      },
      generator,
    );
    expect(guarded.blocked).toBe(false);
    if (!guarded.blocked) expect(guarded.value).toBe("proposal-ok");
    expect(generator).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(1);
    expect(canonicalJson(store.getDocument())).toBe(beforeHash);
  });
});

describe("AI10 — no decision leaves the document unchanged", () => {
  it("reports no accepted decision and does not mutate the document", () => {
    const memory = createDecisionMemory();
    const brief = makeBrief();
    const store = new DocumentStore({
      document: makeDocument(),
      defaultActor: createOwnerActor("owner-1"),
    });
    const beforeHash = canonicalJson(store.getDocument());

    const check = checkRequestAgainstBrief({
      request: "Remove the CTA button from the landing page.",
      brief,
      decisions: memory,
      document_id: "doc-1",
    });
    expect(check.decision_available).toBe(false);
    expect(check.conflict).toBe(false);
    expect(check.generation_allowed).toBe(true);
    expect(check.reason).toBe("NO_ACCEPTED_DECISION");
    // The brief references dec-cta, but no approved decision exists in memory.
    expect(check.decision_trace).toEqual([
      {
        decision_id: "dec-cta",
        project_revision: null,
        scope_targets: [],
        status: "missing",
        accepted: false,
        cited_for_requirement: "req-cta",
      },
    ]);
    expect(check.requirement).toBeUndefined();
    expect(check.compliant_variant).toBeUndefined();
    expect(check.operations).toEqual([]);
    expect(store.getRevision()).toBe(1);
    expect(canonicalJson(store.getDocument())).toBe(beforeHash);
  });
});
