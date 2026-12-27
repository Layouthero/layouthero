// A model has to know that a saved style, a mode or a variable decides what a layer shows, or it changes a value
// that nobody sees.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Token } from "@layouthero/core";
import { buildContextPreview } from "./context-preview";

const node = (id: string, extra: Record<string, unknown> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: null, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
}) as unknown as Node;

const text = (id: string, value: string): Token => ({ id: parseId(id), name: id, kind: { kind: "text" }, value, alias: null }) as unknown as Token;

function given(nodes: Node[], tokens: Token[]): Document {
  return {
    manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((item) => item.id) }], active_branch: null, revision: 1 },
    tokens,
    components: [],
  };
}

describe("what a model is told about saved styles and variables", () => {
  it("names the style, the effect style, the modes and the variant variables of a layer", async () => {
    const set = { style: "card", effect_style: "raised", modes: { brand: "compact" }, variant_tokens: { tone: "tone" } };
    const preview = await buildContextPreview({ document: given([node("dressed", set)], []), selection: { frameIds: ["dressed"] } });

    const values = Object.fromEntries(preview.fields.map((field) => [field.field, field.value]));
    expect(values).toMatchObject(set);
  });

  it("counts a variable that picks a variant as used, and keeps the one of a withheld layer out", async () => {
    const nodes = [node("shown", { variant_tokens: { tone: "used" } }), node("secret", { variant_tokens: { tone: "hidden" } })];
    const tokens = [text("free", "a"), text("hidden", "b"), text("used", "c")];

    const preview = await buildContextPreview({
      document: given(nodes, tokens),
      selection: { frameIds: ["shown", "secret"], relevantTokens: true },
      excludedLayerIds: ["secret"],
    });

    expect(preview.tokens.map((item) => (item.token as { id: string }).id)).toEqual(["used", "free"]);
  });
});
