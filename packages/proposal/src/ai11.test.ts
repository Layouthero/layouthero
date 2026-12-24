// AI11 — parallel directions: three directions from an identical snapshot
// with a split budget and independent IDs; selected fields of one direction
// can be approved/merged; a timeout in one direction does not remove others.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  canonicalJson,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
  type Operation,
  type Page,
  type Token,
} from "@layouthero/core";
import { generateParallelDirections, type DirectionGeneratorContext } from "./index";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
  };
}

function makeDocument(): Document {
  const frame = makeNode("frame-main", {
    kind: "frame",
    name: "Main frame",
    geometry: { x: 0, y: 0, width: 390, height: 600, rotation: 0 },
    children: [parseId("headline"), parseId("subtitle")],
  });
  const headline = makeNode("headline", {
    kind: "text",
    name: "Headline",
    parent_id: parseId("frame-main"),
    geometry: { x: 16, y: 16, width: 320, height: 48, rotation: 0 },
    text: { characters: "Original headline", font_size: 24, font_id: "inter-regular-4.0" },
  });
  const subtitle = makeNode("subtitle", {
    kind: "text",
    name: "Subtitle",
    parent_id: parseId("frame-main"),
    geometry: { x: 16, y: 80, width: 320, height: 32, rotation: 0 },
    text: { characters: "Original subtitle", font_size: 16, font_id: "inter-regular-4.0" },
  });
  const page: Page = {
    id: parseId("page-1"),
    name: "Page 1",
    nodes: [frame, headline, subtitle],
    ordered_root_ids: [parseId("frame-main")],
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "AI11 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function token(idValue: string, name: string, rgb: [number, number, number]): Token {
  return {
    id: parseId(idValue),
    name,
    kind: { kind: "color" },
    value: { r: rgb[0], g: rgb[1], b: rgb[2], a: 1 },
    alias: null,
  };
}

describe("AI11 — parallel directions share one base and split budget", () => {
  it("creates three branches with common base and independent IDs, then approves selected fields of one", async () => {
    const base = makeDocument();
    const baseHashBefore = canonicalJson(base);
    const seen: Array<{
      id: string;
      base_revision: number;
      base_hash: string;
      budget: { max_tokens?: number; max_cost_cents?: number; max_operations?: number };
      snapshot_matches_base: boolean;
    }> = [];

    const outcome = await generateParallelDirections(base, {
      total_budget: { max_tokens: 3000, max_cost_cents: 100, max_operations: 12 },
      timeout_ms: 500,
      directions: [
        {
          id: "direction-a",
          name: "Direction A",
          rationale: "Bold typographic direction.",
          tradeoffs: "Higher contrast hierarchy.",
          generate: (ctx: DirectionGeneratorContext) => {
            seen.push({
              id: ctx.direction_id,
              base_revision: ctx.base_revision,
              base_hash: ctx.base_hash,
              budget: ctx.budget,
              snapshot_matches_base: canonicalJson(ctx.snapshot) === baseHashBefore,
            });
            return {
              operations: [
                { kind: "CreateToken", token: token("token-a", "Direction A accent", [16, 185, 129]) },
                {
                  kind: "UpdateNode",
                  id: parseId("headline"),
                  patch: {
                    text: { characters: "Direction A headline", font_size: 24, font_id: "inter-regular-4.0" },
                  },
                },
                {
                  kind: "SetStyle",
                  id: parseId("subtitle"),
                  paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
                },
              ],
            };
          },
        },
        {
          id: "direction-b",
          name: "Direction B",
          rationale: "Calm editorial direction.",
          tradeoffs: "Lower visual noise.",
          generate: (ctx: DirectionGeneratorContext) => {
            seen.push({
              id: ctx.direction_id,
              base_revision: ctx.base_revision,
              base_hash: ctx.base_hash,
              budget: ctx.budget,
              snapshot_matches_base: canonicalJson(ctx.snapshot) === baseHashBefore,
            });
            return {
              operations: [
                { kind: "CreateToken", token: token("token-b", "Direction B accent", [37, 99, 235]) },
                {
                  kind: "UpdateNode",
                  id: parseId("headline"),
                  patch: {
                    text: { characters: "Direction B headline", font_size: 24, font_id: "inter-regular-4.0" },
                  },
                },
              ],
            };
          },
        },
        {
          id: "direction-c",
          name: "Direction C",
          rationale: "Surface-led direction.",
          tradeoffs: "Stronger colour block.",
          generate: (ctx: DirectionGeneratorContext) => {
            seen.push({
              id: ctx.direction_id,
              base_revision: ctx.base_revision,
              base_hash: ctx.base_hash,
              budget: ctx.budget,
              snapshot_matches_base: canonicalJson(ctx.snapshot) === baseHashBefore,
            });
            return {
              operations: [
                { kind: "CreateToken", token: token("token-c", "Direction C accent", [234, 88, 12]) },
                {
                  kind: "SetStyle",
                  id: parseId("headline"),
                  paint: { kind: "solid", r: 234, g: 88, b: 12, a: 255 },
                },
              ],
            };
          },
        },
      ],
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error(outcome.error.message);
    const result = outcome.value;
    expect(result.schema).toBe("layouthero.parallel-directions.v1");
    expect(result.failures).toEqual([]);
    expect(result.branches).toHaveLength(3);
    expect(result.branches.map((branch) => branch.branch_id)).toEqual([
      "direction-a",
      "direction-b",
      "direction-c",
    ]);

    // All three directions received the identical base snapshot and common base.
    expect(new Set(result.branches.map((b) => b.base_hash)).size).toBe(1);
    expect(new Set(result.branches.map((b) => b.base_revision))).toEqual(new Set([1]));
    expect(result.branches.every((b) => b.base_hash === result.snapshot.hash)).toBe(true);
    expect(result.branches.every((b) => b.base_revision === result.snapshot.revision)).toBe(true);
    expect(seen).toHaveLength(3);
    expect(seen.every((entry) => entry.snapshot_matches_base)).toBe(true);
    expect(seen.every((entry) => entry.base_hash === result.snapshot.hash)).toBe(true);
    expect(seen.every((entry) => entry.base_revision === 1)).toBe(true);
    expect(canonicalJson(base)).toBe(baseHashBefore);

    // Independent branch IDs and independent created object IDs per direction.
    expect(new Set(result.branches.map((b) => b.branch_id)).size).toBe(3);
    expect(new Set(result.branches.map((b) => b.content_hash)).size).toBe(3);
    expect(result.branches.map((b) => b.added_ids)).toEqual([
      ["token-a"],
      ["token-b"],
      ["token-c"],
    ]);
    expect(result.branches.map((b) => b.modified_ids)).toEqual([
      ["headline", "subtitle"],
      ["headline"],
      ["headline"],
    ]);
    expect(result.branches.map((b) => b.removed_ids)).toEqual([[], [], []]);
    expect(result.comparison?.summary.materially_distinct).toBe(true);
    expect(result.comparison?.summary.branch_count).toBe(3);

    // Budget is split across the three directions and sums to the total.
    expect(result.budget_total).toEqual({ max_tokens: 3000, max_cost_cents: 100, max_operations: 12 });
    expect(result.budget_split).toEqual([
      { direction_id: "direction-a", budget: { max_tokens: 1000, max_cost_cents: 34, max_operations: 4 } },
      { direction_id: "direction-b", budget: { max_tokens: 1000, max_cost_cents: 33, max_operations: 4 } },
      { direction_id: "direction-c", budget: { max_tokens: 1000, max_cost_cents: 33, max_operations: 4 } },
    ]);
    expect(
      result.budget_split.reduce((sum, item) => sum + (item.budget.max_tokens ?? 0), 0),
    ).toBe(3000);
    expect(
      result.budget_split.reduce((sum, entry) => sum + (entry.budget.max_cost_cents ?? 0), 0),
    ).toBe(100);
    expect(seen.find((entry) => entry.id === "direction-b")?.budget).toEqual({
      max_tokens: 1000,
      max_cost_cents: 33,
      max_operations: 4,
    });

    // Approve direction A and merge only the selected field (headline text).
    const store = new DocumentStore({
      document: structuredClone(base) as Document,
      defaultActor: createOwnerActor("owner-1"),
    });
    const board = result.board;
    const approved = board.approveBranch("direction-a");
    expect(approved.ok).toBe(true);
    if (approved.ok) expect(approved.value.status).toBe("approved");

    const preview = await board.previewMerge([
      { branch_id: "direction-a", change_ids: ["headline"] },
    ]);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error.message);
    expect(preview.value.clean).toBe(true);
    expect(preview.value.operations).toHaveLength(1);
    expect(preview.value.operations[0]?.kind).toBe("UpdateNode");
    expect(preview.value.merged_document).not.toBeNull();
    const previewHeadline = preview.value.merged_document!.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === "headline",
    );
    const previewSubtitle = preview.value.merged_document!.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === "subtitle",
    );
    expect(previewHeadline?.text?.characters).toBe("Direction A headline");
    expect(previewSubtitle?.paint).toEqual({ kind: "none" });
    expect(preview.value.merged_document!.tokens).toHaveLength(0);

    const merged = await board.mergeSelected(
      store,
      [{ branch_id: "direction-a", change_ids: ["headline"] }],
      1,
      "owner-1",
      "prop-ai11",
    );
    expect(merged.ok).toBe(true);
    if (!merged.ok) throw new Error(merged.error.message);
    expect(merged.value.merge.revision).toBe(2);
    expect(store.getRevision()).toBe(2);
    const after = store.getDocument();
    expect(
      after.manifest.pages[0]!.nodes.find((node) => node.id.value === "headline")?.text?.characters,
    ).toBe("Direction A headline");
    expect(after.manifest.pages[0]!.nodes.find((node) => node.id.value === "subtitle")?.paint).toEqual({
      kind: "none",
    });
    expect(after.tokens).toHaveLength(0);
    expect(after.manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual([
      "frame-main",
      "headline",
      "subtitle",
    ]);
    // Other branches were not approved or merged.
    expect(board.getBranch("direction-b")?.status).toBe("draft");
    expect(board.getBranch("direction-c")?.status).toBe("draft");
    expect(board.getBranch("direction-a")?.status).toBe("merged");

    // One undo restores the base.
    const undone = store.undo({ expected_revision: 2 });
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.value.revision).toBe(3);
    const restored = store.getDocument();
    expect(
      restored.manifest.pages[0]!.nodes.find((node) => node.id.value === "headline")?.text?.characters,
    ).toBe("Original headline");
  });
});

describe("AI11 — timeout of one direction does not delete the others", () => {
  it("keeps the two successful branches when the second direction times out", async () => {
    const base = makeDocument();
    const before = canonicalJson(base);
    const aborted: string[] = [];
    const headlineOp = (text: string): Operation => ({
      kind: "UpdateNode",
      id: parseId("headline"),
      patch: { text: { characters: text, font_size: 24, font_id: "inter-regular-4.0" } },
    });

    const outcome = await generateParallelDirections(base, {
      total_budget: { max_tokens: 900, max_cost_cents: 90, max_operations: 9 },
      timeout_ms: 40,
      directions: [
        {
          id: "fast-1",
          name: "Fast 1",
          rationale: "Completes immediately.",
          tradeoffs: "none",
          generate: () => ({ operations: [headlineOp("Fast 1 headline")] }),
        },
        {
          id: "slow-2",
          name: "Slow 2",
          rationale: "Times out.",
          tradeoffs: "none",
          generate: (ctx) =>
            new Promise(() => {
              ctx.signal.addEventListener("abort", () => aborted.push(ctx.direction_id));
            }),
        },
        {
          id: "fast-3",
          name: "Fast 3",
          rationale: "Completes immediately.",
          tradeoffs: "none",
          generate: () => ({
            operations: [
              { kind: "SetStyle", id: parseId("headline"), paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 } },
            ],
          }),
        },
      ],
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error(outcome.error.message);
    const result = outcome.value;
    expect(result.branches.map((branch) => branch.branch_id)).toEqual(["fast-1", "fast-3"]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({ direction_id: "slow-2", code: "TIMEOUT" });
    expect(result.failures[0]!.message).toContain("timed out");
    expect(aborted).toEqual(["slow-2"]);

    // Other branches remain present and valid; timed-out branch was never created.
    expect(result.board.listBranches().map((branch) => branch.id)).toEqual(["fast-1", "fast-3"]);
    expect(result.board.getBranch("slow-2")).toBeUndefined();
    expect(result.board.getBranch("fast-1")?.base_hash).toBe(result.snapshot.hash);
    expect(result.board.getBranch("fast-3")?.base_hash).toBe(result.snapshot.hash);
    expect(result.branches.every((branch) => branch.base_hash === result.snapshot.hash)).toBe(true);
    expect(result.branches.every((branch) => branch.base_revision === 1)).toBe(true);
    expect(canonicalJson(base)).toBe(before);
    expect(result.budget_split).toEqual([
      { direction_id: "fast-1", budget: { max_tokens: 300, max_cost_cents: 30, max_operations: 3 } },
      { direction_id: "slow-2", budget: { max_tokens: 300, max_cost_cents: 30, max_operations: 3 } },
      { direction_id: "fast-3", budget: { max_tokens: 300, max_cost_cents: 30, max_operations: 3 } },
    ]);
  });
});
