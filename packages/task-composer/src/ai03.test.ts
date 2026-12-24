// AI03 — context token budget: response reserve, mandatory requirements,
// omission report and summarize-only-allowed-fields; stop when minimum fails.
import { describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import {
  buildContextPreview,
  fitContextToBudget,
  sendWithinBudget,
  type ContextBudgetRequirement,
} from "./index";

function makeDocument(): Document {
  const layer: Node = {
    id: parseId("layer-main"),
    kind: "frame",
    name: "Main layer",
    parent_id: null,
    children: [parseId("title")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 390, height: 200, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  const title: Node = {
    id: parseId("title"),
    kind: "text",
    name: "Title",
    parent_id: parseId("layer-main"),
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 16, y: 16, width: 300, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: {
      characters: "This is a fairly long public heading that takes several tokens to describe.",
      font_size: 24,
      font_id: "inter-regular-4.0",
    },
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "AI03 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [layer, title],
          ordered_root_ids: [parseId("layer-main")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const REQUIREMENTS: ContextBudgetRequirement[] = [
  { id: "req-cta", text: "Keep the CTA visible", tokens: 12, mandatory: true },
  { id: "req-brand", text: "Do not change the brand name", tokens: 8, mandatory: true },
];
const MANDATORY_TOKENS = 20;

async function makePreview() {
  const doc = makeDocument();
  const noteText = `Note: ${"lorem ipsum dolor sit amet ".repeat(20)}`;
  const preview = await buildContextPreview({
    document: doc,
    selection: { frameIds: ["layer-main"] },
    external: [
      {
        id: "big-note",
        source: "file",
        label: "Attached long note",
        text: noteText,
      },
    ],
  });
  const bigNote = preview.items.find((item) => item.id === "external:big-note");
  if (!bigNote) throw new Error("big note missing");
  const otherItems = preview.items.filter((item) => item.id !== "external:big-note");
  const otherTokens = otherItems.reduce((sum, item) => sum + item.tokens, 0);
  return { preview, bigNote, otherItems, otherTokens };
}

describe("AI03 — exceed limit by one fragment", () => {
  it("omits the one fragment that exceeds the limit and keeps mandatory requirements", async () => {
    const { preview, bigNote, otherItems, otherTokens } = await makePreview();
    const reserve = 100;
    const available = MANDATORY_TOKENS + otherTokens; // exactly room for everything except big-note
    const maxTokens = available + reserve;

    const result = fitContextToBudget(preview, {
      max_tokens: maxTokens,
      reserve_output_tokens: reserve,
      requirements: REQUIREMENTS,
      summary_allowed_fields: [], // no field may be summarized -> the fragment is omitted
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);

    expect(result.omitted).toHaveLength(1);
    expect(result.omitted[0]).toMatchObject({
      id: "external:big-note",
      reason: "over_budget",
      tokens: bigNote.tokens,
    });
    expect(result.included_item_ids).not.toContain("external:big-note");
    for (const item of otherItems) {
      expect(result.included_item_ids).toContain(item.id);
    }

    // Mandatory requirements are all kept in full.
    const requirementFragments = result.fragments.filter((f) => f.source === "requirement");
    expect(requirementFragments).toHaveLength(2);
    expect(requirementFragments.every((f) => f.state === "included" && f.mandatory)).toBe(true);
    expect(requirementFragments.map((f) => [f.id, f.included_tokens])).toEqual([
      ["requirement:req-cta", 12],
      ["requirement:req-brand", 8],
    ]);

    // Token balance is reported and never exceeds the limit.
    expect(result.balance).toMatchObject({
      max_tokens: maxTokens,
      reserve_output_tokens: reserve,
      available_input_tokens: available,
      mandatory_tokens: MANDATORY_TOKENS,
      included_optional_tokens: otherTokens,
      used_input_tokens: available,
      remaining_input_tokens: 0,
      total_used_including_reserve: maxTokens,
      omitted: 1,
      summarized: 0,
    });
    expect(
      result.balance.included + result.balance.summarized + result.balance.omitted,
    ).toBe(result.balance.fragments_total);
    expect(result.balance.total_used_including_reserve).toBeLessThanOrEqual(maxTokens);
    expect(available).toBeLessThan(MANDATORY_TOKENS + otherTokens + bigNote.tokens);

    // The budget still allows a send (the omitted fragment is visible in the report).
    const send = vi.fn(async () => "sent");
    const sent = await sendWithinBudget(result, send);
    expect(sent.sent).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("AI03 — summarize only allowed fields", () => {
  it("summarizes a large optional text using only allowed fields and reports token savings", async () => {
    const { preview, bigNote, otherTokens } = await makePreview();
    const reserve = 100;
    const room = 40; // enough for the compact summary, not for the full text
    const available = MANDATORY_TOKENS + otherTokens + room;
    const maxTokens = available + reserve;

    const result = fitContextToBudget(preview, {
      max_tokens: maxTokens,
      reserve_output_tokens: reserve,
      requirements: REQUIREMENTS,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);

    expect(result.omitted).toHaveLength(0);
    expect(result.summarized).toHaveLength(1);
    const summary = result.summarized[0]!;
    expect(summary.id).toBe("external:big-note");
    expect(summary.allowed_fields).toEqual(["id", "kind", "label", "field"]);
    expect(summary.summary_tokens).toBeLessThan(bigNote.tokens);
    expect(summary.tokens_saved).toBe(bigNote.tokens - summary.summary_tokens);
    expect(summary.summary_tokens).toBeLessThanOrEqual(room);

    // The summary contains only allowed fields and never the disallowed text.
    const parsed = JSON.parse(summary.summary) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["id", "kind", "label"]);
    expect(Object.keys(parsed).every((key) => summary.allowed_fields.includes(key))).toBe(true);
    expect(summary.summary).not.toContain("lorem");
    expect(parsed["id"]).toBe("external:big-note");

    const fragment = result.fragments.find((f) => f.id === "external:big-note");
    expect(fragment?.state).toBe("summarized");
    expect(fragment?.included_tokens).toBe(summary.summary_tokens);
    expect(result.included_item_ids).toContain("external:big-note");

    expect(result.balance.summarized).toBe(1);
    expect(result.balance.summarized_tokens_saved).toBe(summary.tokens_saved);
    expect(result.balance.used_input_tokens).toBe(
      MANDATORY_TOKENS + otherTokens + summary.summary_tokens,
    );
    expect(result.balance.total_used_including_reserve).toBeLessThanOrEqual(maxTokens);
  });
});

describe("AI03 — minimum does not fit stops the call", () => {
  it("fails when mandatory requirements exceed the input budget and never sends", async () => {
    const { preview } = await makePreview();
    const result = fitContextToBudget(preview, {
      max_tokens: 50,
      reserve_output_tokens: 35, // available = 15 < mandatory 20
      requirements: REQUIREMENTS,
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.error.code).toBe("CONTEXT_MINIMUM_EXCEEDS_BUDGET");
    expect(result.error.mandatory_tokens).toBe(MANDATORY_TOKENS);
    expect(result.error.available_input_tokens).toBe(15);
    expect(result.balance.available_input_tokens).toBe(15);
    expect(result.balance.mandatory_tokens).toBe(MANDATORY_TOKENS);

    const send = vi.fn(async () => "must-not-send");
    const sent = await sendWithinBudget(result, send);
    expect(sent.sent).toBe(false);
    if (!sent.sent) {
      expect(sent.error.code).toBe("CONTEXT_MINIMUM_EXCEEDS_BUDGET");
    }
    expect(send).not.toHaveBeenCalled();
  });

  it("fails when the response reserve alone exceeds the context limit and never sends", async () => {
    const { preview } = await makePreview();
    const result = fitContextToBudget(preview, {
      max_tokens: 30,
      reserve_output_tokens: 50,
      requirements: REQUIREMENTS,
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.error.code).toBe("CONTEXT_MINIMUM_EXCEEDS_BUDGET");
    expect(result.error.available_input_tokens).toBe(-20);

    const send = vi.fn(async () => "must-not-send");
    const sent = await sendWithinBudget(result, send);
    expect(sent.sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
