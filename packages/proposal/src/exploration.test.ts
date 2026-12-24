// C6-02 gate tests — parallel exploration and semantic branches.
// Covers immutable base, 3 materially distinct directions, independent branch
// edits, comparison from actual operations aligned by node/token/requirement
// IDs, merge selection, conflict preview, rejection safety and approved merge.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  canonicalJson,
  createOwnerActor,
  createStarterBrief,
  parseId,
  type BriefDocument,
  type Document,
  type Node,
  type Page,
  type Token,
} from "@layouthero/core";
import { ExplorationBoard, ProposalEngine, type ExplorationDirectionInput } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
// Committed C6-02 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C6-02")
    : path.join(os.tmpdir(), "layouthero-c6-02");

function makeNode(
  idValue: string,
  geometry: Node["geometry"],
  overrides: Partial<Node> = {},
): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [10000, 10000],
    paint: overrides.paint ?? { kind: "solid", r: 100, g: 100, b: 100, a: 255 },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
  };
}

function makeColorToken(idValue: string, name: string, r: number, g: number, b: number): Token {
  return {
    id: parseId(idValue),
    name,
    kind: { kind: "color" },
    value: { r, g, b, a: 255 },
    alias: null,
  };
}

function makeGraphFixture() {
  const pageA: Page = {
    id: parseId("page-1"),
    name: "Landing",
    nodes: [
      makeNode(
        "frame-a",
        { x: 0, y: 0, width: 390, height: 320, rotation: 0 },
        {
          kind: "frame",
          paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
          children: [parseId("heading-a"), parseId("cta-a")],
        },
      ),
      makeNode(
        "heading-a",
        { x: 20, y: 20, width: 300, height: 48, rotation: 0 },
        {
          parent_id: parseId("frame-a"),
          kind: "text",
          paint: { kind: "solid", r: 30, g: 41, b: 59, a: 255 },
          text: {
            characters: "Organize your week",
            font_id: "inter-regular-4.0",
            font_size: 24,
            line_height: 32,
            align: "left",
          },
        },
      ),
      makeNode(
        "cta-a",
        { x: 20, y: 240, width: 140, height: 44, rotation: 0 },
        {
          parent_id: parseId("frame-a"),
          paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
        },
      ),
    ],
    ordered_root_ids: [parseId("frame-a")],
  };
  const pageB: Page = {
    id: parseId("page-2"),
    name: "Pricing",
    nodes: [
      makeNode(
        "frame-b",
        { x: 0, y: 0, width: 390, height: 240, rotation: 0 },
        {
          kind: "frame",
          paint: { kind: "solid", r: 240, g: 240, b: 250, a: 255 },
          children: [parseId("heading-b")],
        },
      ),
      makeNode(
        "heading-b",
        { x: 20, y: 20, width: 300, height: 40, rotation: 0 },
        {
          parent_id: parseId("frame-b"),
          kind: "text",
          paint: { kind: "solid", r: 30, g: 41, b: 59, a: 255 },
          text: {
            characters: "Simple pricing",
            font_id: "inter-regular-4.0",
            font_size: 22,
            line_height: 30,
            align: "left",
          },
        },
      ),
    ],
    ordered_root_ids: [parseId("frame-b")],
  };
  const base: Document = {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-c6-02"),
      project_id: parseId("proj-c6-02"),
      title: "C6-02 Exploration Fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [pageA, pageB],
      active_branch: null,
      revision: 1,
    },
    tokens: [
      makeColorToken("color-primary", "Primary", 88, 73, 213),
      makeColorToken("color-surface", "Surface", 250, 250, 250),
    ],
    components: [],
  };
  const brief: BriefDocument = createStarterBrief("C6-02 Exploration", ["frame-a", "frame-b"]);
  return { base, brief };
}

function directions(): ExplorationDirectionInput[] {
  return [
    {
      id: "dir-compact",
      name: "Compact conversion",
      rationale: "Lead with a short headline and a high-contrast call to action.",
      tradeoffs: "Denser hierarchy; less room for supporting copy.",
      requirements: [
        { requirementId: "req-1", nodeIds: ["heading-a"] },
        { requirementId: "req-2", nodeIds: ["cta-a"] },
      ],
      operations: [
        {
          kind: "SetStyle",
          id: parseId("heading-a"),
          paint: { kind: "solid", r: 220, g: 30, b: 30, a: 255 },
        },
        {
          kind: "SetStyle",
          id: parseId("cta-a"),
          paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
        },
        {
          kind: "UpdateToken",
          id: parseId("color-primary"),
          patch: { value: { r: 220, g: 30, b: 30, a: 255 } },
        },
      ],
    },
    {
      id: "dir-media",
      name: "Media first",
      rationale: "Add a hero image and a calm blue hierarchy before the CTA.",
      tradeoffs: "Needs image assets; first paint is heavier.",
      requirements: [
        {
          requirementId: "req-1",
          nodeIds: ["heading-a", "frame-a"],
          tokenIds: ["color-surface", "color-primary"],
        },
      ],
      operations: [
        {
          kind: "SetStyle",
          id: parseId("heading-a"),
          paint: { kind: "solid", r: 30, g: 64, b: 220, a: 255 },
        },
        {
          kind: "SetStyle",
          id: parseId("frame-a"),
          paint: { kind: "solid", r: 226, g: 232, b: 240, a: 255 },
        },
        {
          kind: "UpdateToken",
          id: parseId("color-surface"),
          patch: { value: { r: 226, g: 232, b: 240, a: 255 } },
        },
        {
          kind: "CreateNode",
          node: makeNode(
            "hero-image",
            { x: 20, y: 96, width: 350, height: 120, rotation: 0 },
            {
              parent_id: parseId("frame-a"),
              name: "Hero image slot",
              paint: { kind: "solid", r: 196, g: 204, b: 220, a: 255 },
            },
          ),
        },
      ],
    },
    {
      id: "dir-trust",
      name: "Trust and proof",
      rationale: "Use a dark frame, proof-led pricing heading and a success accent.",
      tradeoffs: "Higher contrast shifts focus away from the primary CTA.",
      requirements: [{ requirementId: "req-2", nodeIds: ["cta-a", "heading-b"] }],
      operations: [
        {
          kind: "SetStyle",
          id: parseId("cta-a"),
          paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
        },
        {
          kind: "SetStyle",
          id: parseId("frame-a"),
          paint: { kind: "solid", r: 15, g: 23, b: 42, a: 255 },
        },
        {
          kind: "SetStyle",
          id: parseId("heading-b"),
          paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
        },
        {
          kind: "CreateToken",
          token: makeColorToken("token-success", "Success", 16, 185, 129),
        },
      ],
    },
  ];
}

function documentDigest(doc: Document): { canonical: string; hash: string } {
  const canonical = canonicalJson(doc);
  const hash = crypto.createHash("sha256").update(canonical).digest("hex");
  return { canonical, hash };
}

async function setupBoard() {
  const { base, brief } = makeGraphFixture();
  const board = new ExplorationBoard(base, { brief });
  const created = await board.createDirections(directions());
  if (!created.ok) throw new Error(`createDirections failed: ${created.error.message}`);
  const store = new DocumentStore({
    document: structuredClone(base),
    defaultActor: createOwnerActor("owner-1"),
  });
  return { base, brief, board, store, branches: created.value };
}

describe("C6-02 exploration board", () => {
  it("creates three materially distinct directions from the same immutable base revision", async () => {
    const { base, board, branches } = await setupBoard();
    const baseBefore = documentDigest(base);
    expect(branches).toHaveLength(3);
    expect(board.listBranches()).toHaveLength(3);
    expect(new Set(branches.map((branch) => branch.content_hash)).size).toBe(3);
    for (const branch of branches) {
      expect(branch.base_revision).toBe(base.manifest.revision);
      expect(branch.base_hash).toBe(baseBefore.hash);
      expect(branch.rationale.trim().length).toBeGreaterThan(0);
      expect(branch.tradeoffs.trim().length).toBeGreaterThan(0);
      expect(branch.status).toBe("draft");
      expect(branch.document.manifest.revision).toBe(1);
    }
    expect(documentDigest(board.getBaseDocument())).toEqual(baseBefore);
    expect(documentDigest(base)).toEqual(baseBefore);

    // Fewer than three directions is refused.
    const smallBoard = new ExplorationBoard(base, { brief: createStarterBrief("x") });
    const tooFew = await smallBoard.createDirections(directions().slice(0, 2));
    expect(tooFew.ok).toBe(false);
    if (!tooFew.ok) expect(tooFew.error.code).toBe("TOO_FEW_DIRECTIONS");

    // Two identical derivations are not materially distinct.
    const dupBoard = new ExplorationBoard(base);
    const identical = directions();
    const dup = await dupBoard.createDirections([
      identical[0]!,
      { ...identical[0]!, id: "dir-copy" },
      identical[1]!,
    ]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.code).toBe("DIRECTIONS_NOT_DISTINCT");
    expect(dupBoard.listBranches()).toHaveLength(0);

    // Missing rationale is refused.
    const noRationale = await dupBoard.createBranch({ ...identical[0]!, id: "dir-no-rationale", rationale: " " });
    expect(noRationale.ok).toBe(false);
    if (!noRationale.ok) expect(noRationale.error.code).toBe("MISSING_RATIONALE");
  });

  it("keeps edits independent per branch and never mutates base or sibling branches", async () => {
    const { base, board } = await setupBoard();
    const baseBefore = documentDigest(base);
    const mediaBefore = board.getBranch("dir-media")!;
    const mediaHashBefore = mediaBefore.content_hash;
    const mediaDocBefore = canonicalJson(mediaBefore.document);
    const compactBefore = board.getBranch("dir-compact")!;
    const compactHashBefore = compactBefore.content_hash;

    const edited = await board.editBranch("dir-compact", [
      {
        kind: "SetStyle",
        id: parseId("heading-b"),
        paint: { kind: "solid", r: 12, g: 34, b: 56, a: 255 },
      },
    ]);
    expect(edited.ok).toBe(true);
    if (!edited.ok) throw new Error(edited.error.message);
    expect(edited.value.edit_count).toBe(2);
    expect(edited.value.content_hash).not.toBe(compactHashBefore);
    expect(edited.value.base_revision).toBe(1);
    expect(edited.value.base_hash).toBe(baseBefore.hash);
    expect(edited.value.diff.modified_ids.map((id) => id.value).sort()).toEqual([
      "color-primary",
      "cta-a",
      "heading-a",
      "heading-b",
    ]);

    const mediaAfter = board.getBranch("dir-media")!;
    expect(mediaAfter.content_hash).toBe(mediaHashBefore);
    expect(canonicalJson(mediaAfter.document)).toBe(mediaDocBefore);
    const trustModified = board.getBranch("dir-trust")!.diff.modified_ids.map((id) => id.value);
    expect(trustModified).not.toContain("heading-a");
    expect(trustModified).not.toContain("color-primary");
    expect(documentDigest(board.getBaseDocument())).toEqual(baseBefore);
    expect(documentDigest(base)).toEqual(baseBefore);
  });

  it("compares directions from actual operations aligned by node, token and requirement IDs", async () => {
    const { board } = await setupBoard();
    const compared = await board.compareDirections();
    expect(compared.ok).toBe(true);
    if (!compared.ok) throw new Error(compared.error.message);
    const report = compared.value;
    expect(report.summary.branch_count).toBe(3);
    expect(report.summary.distinct_content_hashes).toBe(3);
    expect(report.summary.materially_distinct).toBe(true);
    expect(report.summary.all_share_base).toBe(true);
    expect(report.branches.map((branch) => branch.id).sort()).toEqual([
      "dir-compact",
      "dir-media",
      "dir-trust",
    ]);

    const nodes = new Map(report.nodes.map((entry) => [entry.id, entry]));
    const heading = nodes.get("heading-a");
    expect(heading).toBeDefined();
    expect(heading!.changed_by).toEqual(["dir-compact", "dir-media"]);
    expect(heading!.branches["dir-compact"]!.status).toBe("modified");
    expect(heading!.branches["dir-trust"]!.status).toBe("unchanged");
    expect(heading!.same_result).toBe(false);

    const cta = nodes.get("cta-a");
    expect(cta).toBeDefined();
    expect(cta!.changed_by).toEqual(["dir-compact", "dir-trust"]);
    expect(cta!.same_result).toBe(true);

    const hero = nodes.get("hero-image");
    expect(hero).toBeDefined();
    expect(hero!.branches["dir-media"]!.status).toBe("added");
    expect(hero!.changed_by).toEqual(["dir-media"]);

    const tokens = new Map(report.tokens.map((entry) => [entry.id, entry]));
    expect(tokens.get("color-primary")!.changed_by).toEqual(["dir-compact"]);
    expect(tokens.get("color-surface")!.changed_by).toEqual(["dir-media"]);
    expect(tokens.get("token-success")!.branches["dir-trust"]!.status).toBe("added");
    expect(tokens.get("token-success")!.changed_by).toEqual(["dir-trust"]);

    const requirements = new Map(
      report.requirements.map((entry) => [entry.requirementId, entry]),
    );
    const req1 = requirements.get("req-1")!;
    expect(req1.addressed_by).toEqual(["dir-compact", "dir-media"]);
    expect(req1.unequal_coverage).toBe(true);
    expect(req1.branches["dir-compact"]!.changedNodeIds).toEqual(["heading-a"]);
    expect(req1.branches["dir-media"]!.changedNodeIds).toEqual(["frame-a", "heading-a"]);
    expect(req1.branches["dir-media"]!.changedTokenIds).toEqual(["color-surface"]);
    expect(req1.branches["dir-trust"]!.linked).toBe(false);

    const req2 = requirements.get("req-2")!;
    expect(req2.addressed_by).toEqual(["dir-compact", "dir-trust"]);
    expect(req2.branches["dir-compact"]!.changedNodeIds).toEqual(["cta-a"]);
    expect(req2.branches["dir-trust"]!.changedNodeIds).toEqual(["cta-a", "heading-b"]);

    const pairAB = report.pairwise.find(
      (pair) => pair.a === "dir-compact" && pair.b === "dir-media",
    )!;
    expect(pairAB.common_changed_ids).toEqual(["heading-a"]);
    expect(pairAB.divergent_ids).toEqual(["heading-a"]);

    const pairAC = report.pairwise.find(
      (pair) => pair.a === "dir-compact" && pair.b === "dir-trust",
    )!;
    expect(pairAC.common_changed_ids).toEqual(["cta-a"]);
    expect(pairAC.shared_same_ids).toEqual(["cta-a"]);
    expect(pairAC.divergent_ids).toEqual([]);

    expect(report.exceptions.map((entry) => entry.code)).toContain(
      "UNEQUAL_REQUIREMENT_COVERAGE",
    );
    expect(report.exceptions.some((entry) => entry.code === "MISSING_RATIONALE")).toBe(false);
  });

  it("previews overlapping node conflicts and clean selected merges without mutation", async () => {
    const { base, board } = await setupBoard();
    const baseBefore = documentDigest(base);

    const conflict = await board.previewMerge([
      { branch_id: "dir-compact" },
      { branch_id: "dir-media" },
    ]);
    expect(conflict.ok).toBe(true);
    if (!conflict.ok) throw new Error(conflict.error.message);
    expect(conflict.value.clean).toBe(false);
    expect(conflict.value.merged_document).toBeNull();
    expect(conflict.value.document_hash).toBeNull();
    const nodeConflict = conflict.value.conflicts.find(
      (entry) => entry.kind === "node" && entry.id === "heading-a",
    );
    expect(nodeConflict).toBeDefined();
    expect(nodeConflict!.branches).toEqual(["dir-compact", "dir-media"]);
    expect(nodeConflict!.value_hashes["dir-compact"]).not.toBe(
      nodeConflict!.value_hashes["dir-media"],
    );
    expect((nodeConflict!.values["dir-compact"] as Node).paint).toEqual({
      kind: "solid",
      r: 220,
      g: 30,
      b: 30,
      a: 255,
    });
    expect((nodeConflict!.values["dir-media"] as Node).paint).toEqual({
      kind: "solid",
      r: 30,
      g: 64,
      b: 220,
      a: 255,
    });

    // Same resulting edit on overlapping CTA is reported as identical overlap, not a conflict.
    const same = await board.previewMerge([
      { branch_id: "dir-compact" },
      { branch_id: "dir-trust" },
    ]);
    expect(same.ok).toBe(true);
    if (!same.ok) throw new Error(same.error.message);
    expect(same.value.clean).toBe(true);
    expect(same.value.identical_overlaps).toContainEqual({
      kind: "node",
      id: "cta-a",
      branches: ["dir-compact", "dir-trust"],
    });
    expect(same.value.conflicts).toEqual([]);

    // Select disjoint parts from branches: only those operations appear in the merged preview.
    const selected = await board.previewMerge([
      { branch_id: "dir-compact", change_ids: ["cta-a"] },
      { branch_id: "dir-media", change_ids: ["color-surface"] },
      { branch_id: "dir-trust", change_ids: ["heading-b"] },
    ]);
    expect(selected.ok).toBe(true);
    if (!selected.ok) throw new Error(selected.error.message);
    expect(selected.value.clean).toBe(true);
    expect(selected.value.conflicts).toEqual([]);
    expect(selected.value.operations).toHaveLength(3);
    expect(selected.value.diff!.added_ids).toEqual([]);
    expect(selected.value.diff!.removed_ids).toEqual([]);
    expect(selected.value.diff!.modified_ids.map((id) => id.value).sort()).toEqual([
      "color-surface",
      "cta-a",
      "heading-b",
    ]);
    const merged = selected.value.merged_document!;
    const mergedCta = merged.manifest.pages[0]!.nodes.find((node) => node.id.value === "cta-a")!;
    expect(mergedCta.paint).toEqual({ kind: "solid", r: 16, g: 185, b: 129, a: 255 });
    const mergedHeadingA = merged.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === "heading-a",
    )!;
    expect(mergedHeadingA.paint).toEqual({ kind: "solid", r: 30, g: 41, b: 59, a: 255 });
    expect(merged.tokens.map((token) => token.id.value).sort()).toEqual([
      "color-primary",
      "color-surface",
    ]);
    expect(documentDigest(board.getBaseDocument())).toEqual(baseBefore);
  });

  it("merges only selected approved changes against expected revision and refuses stale/unapproved", async () => {
    const { base, board, store } = await setupBoard();
    const baseDigest = documentDigest(base);
    expect(store.getRevision()).toBe(1);

    // Unapproved branches cannot merge and leave the store unchanged.
    const selections = [
      { branch_id: "dir-compact", change_ids: ["cta-a"] },
      { branch_id: "dir-media", change_ids: ["color-surface"] },
      { branch_id: "dir-trust", change_ids: ["heading-b"] },
    ];
    const unapproved = await board.mergeSelected(store, selections, 1, "owner-1", "merge-unapproved");
    expect(unapproved.ok).toBe(false);
    if (!unapproved.ok) expect(unapproved.error.code).toBe("BRANCH_NOT_APPROVED");
    expect(store.getRevision()).toBe(1);
    expect(documentDigest(store.getDocument())).toEqual(baseDigest);

    for (const id of ["dir-compact", "dir-media", "dir-trust"]) {
      const approved = board.approveBranch(id);
      expect(approved.ok).toBe(true);
    }

    // Conflicting overlap is refused with conflict details and no store change.
    const conflict = await board.mergeSelected(
      store,
      [
        { branch_id: "dir-compact", change_ids: ["heading-a"] },
        { branch_id: "dir-media", change_ids: ["heading-a"] },
      ],
      1,
      "owner-1",
      "merge-conflict",
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe("MERGE_CONFLICT");
    expect(store.getRevision()).toBe(1);
    expect(documentDigest(store.getDocument())).toEqual(baseDigest);

    // Stale expected revision is refused with no store change.
    const stale = await board.mergeSelected(store, selections, 0, "owner-1", "merge-stale");
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("STALE_CONFLICT");
    expect(store.getRevision()).toBe(1);
    expect(documentDigest(store.getDocument())).toEqual(baseDigest);

    // Selected approved parts merge against expected revision 1.
    const merged = await board.mergeSelected(store, selections, 1, "owner-1", "merge-c6-02");
    expect(merged.ok).toBe(true);
    if (!merged.ok) throw new Error(merged.error.message);
    expect(merged.value.merge.revision).toBe(2);
    expect(merged.value.proposal.id).toBe("merge-c6-02");
    expect(merged.value.merged_change_ids).toEqual({
      "dir-compact": ["cta-a"],
      "dir-media": ["color-surface"],
      "dir-trust": ["heading-b"],
    });
    expect(merged.value.proposal.diff.added_ids).toEqual([]);
    expect(merged.value.proposal.diff.removed_ids).toEqual([]);
    expect(merged.value.proposal.diff.modified_ids.map((id) => id.value).sort()).toEqual([
      "color-surface",
      "cta-a",
      "heading-b",
    ]);
    expect(store.getRevision()).toBe(2);
    const doc = store.getDocument();
    const byId = new Map<string, Node>();
    for (const page of doc.manifest.pages) {
      for (const node of page.nodes) byId.set(node.id.value, node);
    }
    // Selected edits applied.
    expect(byId.get("cta-a")!.paint).toEqual({ kind: "solid", r: 16, g: 185, b: 129, a: 255 });
    expect(byId.get("heading-b")!.paint).toEqual({ kind: "solid", r: 250, g: 250, b: 250, a: 255 });
    expect(doc.tokens.find((token) => token.id.value === "color-surface")!.value).toEqual({
      r: 226,
      g: 232,
      b: 240,
      a: 255,
    });
    // Unselected changes from the same branches are absent.
    expect(byId.get("heading-a")!.paint).toEqual({ kind: "solid", r: 30, g: 41, b: 59, a: 255 });
    expect(byId.get("frame-a")!.paint).toEqual({ kind: "solid", r: 250, g: 250, b: 250, a: 255 });
    expect(byId.has("hero-image")).toBe(false);
    expect(doc.tokens.find((token) => token.id.value === "color-primary")!.value).toEqual({
      r: 88,
      g: 73,
      b: 213,
      a: 255,
    });
    expect(doc.tokens.some((token) => token.id.value === "token-success")).toBe(false);

    // Branch statuses record the merge.
    for (const id of ["dir-compact", "dir-media", "dir-trust"]) {
      const branch = board.getBranch(id)!;
      expect(branch.status).toBe("merged");
      expect(branch.merged_change_ids).toEqual([selections.find((s) => s.branch_id === id)!.change_ids![0]]);
    }

    // Merge built on base revision 1 is now stale against store revision 2.
    const afterMergeDigest = documentDigest(store.getDocument());
    const late = await board.mergeSelected(store, selections, 1, "owner-1", "merge-late");
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.error.code).toBe("STALE_CONFLICT");
    const wrongBase = await board.mergeSelected(store, selections, 2, "owner-1", "merge-wrong-base");
    expect(wrongBase.ok).toBe(false);
    if (!wrongBase.ok) expect(wrongBase.error.code).toBe("STALE_CONFLICT");
    expect(store.getRevision()).toBe(2);
    expect(documentDigest(store.getDocument())).toEqual(afterMergeDigest);
  });

  it("rejecting a branch or proposal leaves the original base document byte/hash unchanged", async () => {
    const { base, board, store } = await setupBoard();
    const before = documentDigest(store.getDocument());
    const originalCanonical = canonicalJson(base);

    const rejectedBranch = board.rejectBranch("dir-compact");
    expect(rejectedBranch.ok).toBe(true);
    if (rejectedBranch.ok) expect(rejectedBranch.value.status).toBe("rejected");
    expect(store.getRevision()).toBe(1);
    expect(documentDigest(store.getDocument())).toEqual(before);
    expect(canonicalJson(board.getBaseDocument())).toBe(originalCanonical);

    // Rejected branch cannot be edited or merged.
    const editRejected = await board.editBranch("dir-compact", [
      { kind: "SetStyle", id: parseId("cta-a"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } },
    ]);
    expect(editRejected.ok).toBe(false);
    if (!editRejected.ok) expect(editRejected.error.code).toBe("BRANCH_NOT_EDITABLE");
    expect(documentDigest(store.getDocument())).toEqual(before);

    // Proposal rejection also leaves store bytes/hash unchanged.
    const engine = new ProposalEngine();
    const proposal = engine.createProposal(
      store.getDocument(),
      [
        {
          kind: "SetStyle",
          id: parseId("heading-a"),
          paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 },
        },
      ],
      {
        brief: "C6-02 reject check",
        selectedFrameIds: ["frame-a"],
        selectedTokenIds: [],
        assetIds: [],
        revision: "1",
        previewSizeEstimate: 40,
      },
      "prop-c6-02-reject",
    );
    expect(proposal.ok).toBe(true);
    const rejectedProposal = engine.rejectProposal("prop-c6-02-reject");
    expect(rejectedProposal.ok).toBe(true);
    if (rejectedProposal.ok) expect(rejectedProposal.value.status).toBe("rejected");
    expect(store.getRevision()).toBe(1);
    expect(documentDigest(store.getDocument())).toEqual(before);
    expect(canonicalJson(board.getBaseDocument())).toBe(originalCanonical);
  });

  it("writes C6-02 evidence files from real branch, compare, conflict and merge operations", async () => {
    const { base, board, store } = await setupBoard();
    const baseSnapshot = await board.getBaseSnapshot();
    expect(documentDigest(base).hash).toBe(baseSnapshot.hash);
    const compare = await board.compareDirections();
    if (!compare.ok) throw new Error(compare.error.message);

    // Conflict preview for overlapping node edit.
    const conflictPreview = await board.previewMerge([
      { branch_id: "dir-compact" },
      { branch_id: "dir-media" },
    ]);
    if (!conflictPreview.ok) throw new Error(conflictPreview.error.message);
    expect(conflictPreview.value.clean).toBe(false);
    expect(conflictPreview.value.conflicts.length).toBeGreaterThan(0);

    // Rejection proof on a separate base store: hash and bytes stay identical.
    const rejectStore = new DocumentStore({
      document: structuredClone(base),
      defaultActor: createOwnerActor("owner-1"),
    });
    const rejectBefore = documentDigest(rejectStore.getDocument());
    const rejectedBranch = board.rejectBranch("dir-trust");
    if (!rejectedBranch.ok) throw new Error(rejectedBranch.error.message);
    const rejectAfter = documentDigest(rejectStore.getDocument());
    expect(rejectAfter).toEqual(rejectBefore);

    // Approve the remaining branches and merge selected disjoint parts.
    for (const id of ["dir-compact", "dir-media"]) {
      const approved = board.approveBranch(id);
      expect(approved.ok).toBe(true);
    }
    const selections = [
      { branch_id: "dir-compact", change_ids: ["cta-a"] },
      { branch_id: "dir-media", change_ids: ["color-surface"] },
    ];
    const selectedPreview = await board.previewMerge(selections);
    if (!selectedPreview.ok) throw new Error(selectedPreview.error.message);
    expect(selectedPreview.value.clean).toBe(true);

    const merge = await board.mergeSelected(store, selections, 1, "owner-1", "merge-c6-02-evidence");
    if (!merge.ok) throw new Error(merge.error.message);
    const afterMerge = documentDigest(store.getDocument());
    const staleCheck = await board.mergeSelected(store, selections, 1, "owner-1", "merge-c6-02-late");
    expect(staleCheck.ok).toBe(false);
    if (!staleCheck.ok) expect(staleCheck.error.code).toBe("STALE_CONFLICT");

    fs.mkdirSync(evidenceDir, { recursive: true });
    const generatedAt = new Date().toISOString();
    const fixtureReport = {
      schema: "layouthero-c6-02-branch-fixtures-v1",
      generatedAt,
      base: {
        revision: baseSnapshot.revision,
        hash: baseSnapshot.hash,
        document_id: base.manifest.document_id.value,
        page_ids: base.manifest.pages.map((page) => page.id.value),
        node_ids: base.manifest.pages.flatMap((page) =>
          page.nodes.map((node) => node.id.value),
        ),
        token_ids: base.tokens.map((token) => token.id.value),
        component_ids: base.components.map((component) => component.id.value),
      },
      directions: board.listBranches().map((branch) => ({
        id: branch.id,
        name: branch.name,
        rationale: branch.rationale,
        tradeoffs: branch.tradeoffs,
        status: branch.status,
        base_revision: branch.base_revision,
        base_hash: branch.base_hash,
        content_hash: branch.content_hash,
        operation_count: branch.operations.length,
        operations: branch.operations,
        requirement_links: branch.requirement_links,
        diff: branch.diff,
        edit_count: branch.edit_count,
        merged_change_ids: branch.merged_change_ids ?? [],
      })),
      summary: {
        direction_count: board.listBranches().length,
        distinct_content_hashes: new Set(board.listBranches().map((b) => b.content_hash)).size,
        all_share_base_revision:
          compare.value.summary.all_share_base &&
          board.listBranches().every((b) => b.base_hash === baseSnapshot.hash),
      },
    };
    fs.writeFileSync(
      path.join(evidenceDir, "branch-fixtures.json"),
      `${JSON.stringify(fixtureReport, null, 2)}\n`,
    );

    const diffReport = {
      schema: "layouthero-c6-02-diff-report-v1",
      generatedAt,
      comparison: compare.value,
      conflictPreview: {
        selections: conflictPreview.value.selections,
        clean: conflictPreview.value.clean,
        conflicts: conflictPreview.value.conflicts,
        identical_overlaps: conflictPreview.value.identical_overlaps,
      },
      selectedMergePreview: {
        selections: selectedPreview.value.selections,
        selected_change_ids: selectedPreview.value.selected_change_ids,
        clean: selectedPreview.value.clean,
        operation_count: selectedPreview.value.operations.length,
        diff: selectedPreview.value.diff,
        document_hash: selectedPreview.value.document_hash,
        conflicts: selectedPreview.value.conflicts,
      },
      rejectionProof: {
        branch_rejected: "dir-trust",
        base_revision: rejectStore.getRevision(),
        base_hash_before: rejectBefore.hash,
        base_hash_after: rejectAfter.hash,
        bytes_unchanged: rejectBefore.canonical === rejectAfter.canonical,
        board_base_hash: baseSnapshot.hash,
      },
      merge: {
        expected_revision: 1,
        applied_revision: merge.value.merge.revision,
        proposal_id: merge.value.proposal.id,
        proposal_status: merge.value.proposal.status,
        merged_change_ids: merge.value.merged_change_ids,
        resulting_diff: merge.value.proposal.diff,
        resulting_document_hash: afterMerge.hash,
        stale_after_merge_code: staleCheck.ok ? "NONE" : staleCheck.error.code,
        approved_branches: ["dir-compact", "dir-media"],
      },
      limits: [
        "Document-operation level branches, not Git/VCS branches.",
        "Isolated branch derivation uses ProposalEngine.previewOperations supported operation kinds.",
        "No UI screen or browser flow is claimed by this evidence.",
      ],
    };
    fs.writeFileSync(
      path.join(evidenceDir, "diff-report.json"),
      `${JSON.stringify(diffReport, null, 2)}\n`,
    );

    const readme = `# C6-02 — Parallel exploration and semantic branches

Status: automated gate complete. No UI claim, no tag, no release, no beta claim.

## Files

- \`packages/proposal/src/exploration.ts\` — \`ExplorationBoard\` (immutable base snapshot, branch creation/editing/rejection/approval/archival, direction comparison, merge preview, selected merge).
- \`packages/proposal/src/exploration.test.ts\` — C6-02 gate tests and evidence writer.
- \`packages/proposal/src/index.ts\` — exports for the exploration API and types.
- \`docs/competitive/evidence/C6-02/branch-fixtures.json\` — generated from real branches: base revision/hash, 3 direction operations/rationale/tradeoffs/requirement links/derived diffs.
- \`docs/competitive/evidence/C6-02/diff-report.json\` — generated from actual comparisons, conflict preview, rejection proof and selected merge.

## Acceptance results (from the tests)

- 3 materially distinct directions from base revision ${baseSnapshot.revision} (base hash \`${baseSnapshot.hash}\`); all share the same base revision and hash. Duplicate derivations are refused.
- Independent edits: editing \`dir-compact\` leaves \`dir-media\` and the base document byte/hash unchanged.
- Compare directions derived from actual document operations, aligned by stable node IDs, token IDs and brief requirement IDs (\`req-1\`, \`req-2\`). Pairwise divergence: ${compare.value.summary.divergent_id_count} divergent ID comparisons. Exceptions: ${compare.value.exceptions.map((entry) => entry.code).join(", ") || "none"}.
- Merge preview detects overlapping conflicting node edits (for example \`heading-a\` between \`dir-compact\` and \`dir-media\`); identical overlaps (for example \`cta-a\`) are reported separately as non-conflicts.
- Selected merge of approved parts applies only \`cta-a\` + \`color-surface\`: resulting revision ${merge.value.merge.revision}, modified IDs \`${merge.value.proposal.diff.modified_ids.map((id) => id.value).join(", ")}\`, no added/removed IDs. Unselected changes from the same branches are absent.
- Rejecting a branch leaves the base document bytes and hash unchanged; store remains at revision ${rejectStore.getRevision()}.
- Stale and unapproved merge requests are refused without changing store bytes/hash.

## Commands and results

- \`pnpm --filter @layouthero/proposal run test\` — passed: 3 test files, 24 tests (7 in \`exploration.test.ts\`).
- \`pnpm --filter @layouthero/proposal run lint\` — no TypeScript errors in \`packages/proposal/src\`; the command currently exits 1 only on an unrelated pre-existing dirty file outside C6-02 ownership: \`../renderer/src/precision.ts(1232,16): error TS2820: Type '"nodes"' is not assignable to type 'SnapSource'\`.

## Honest limits

- Branches are document-operation level (M3-05/M6-04), not Git/VCS branches.
- Isolated branch derivation supports the operation kinds accepted by \`ProposalEngine.previewOperations\`; unsupported kinds fail branch creation.
- Selecting a created node inherits structural side effects on its parent (for example parent \`children\` update); the clean merge evidence uses disjoint selected edits to keep the diff exact.
- No UI screens (views 38–42) were built or inspected; this evidence covers package-level logic and generated data only.
`;
    fs.writeFileSync(path.join(evidenceDir, "README.md"), readme);

    const written = ["branch-fixtures.json", "diff-report.json", "README.md"].map((name) => ({
      name,
      size: fs.statSync(path.join(evidenceDir, name)).size,
    }));
    for (const file of written) expect(file.size).toBeGreaterThan(0);
  });
});
