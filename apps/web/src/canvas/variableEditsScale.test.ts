// V5-F05: the Values library counts the layers of every token on every key, so the counting must be quick.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { layersUsing } from "./variableEdits.ts";

const LAYERS = 5000;
const BOUND = 2000;
const TOKENS = 10;

const tokens: Token[] = Array.from({ length: TOKENS }, (_, i) => ({ id: parseId(`t${i}`), name: `t${i}`, kind: { kind: "number" }, value: 40, alias: null }));
const node = (i: number): Node => ({
  id: parseId(`n${i}`), kind: "rect", name: `n${i}`, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  // The last layers are the bound ones, as far from the start as they can be.
  ...(i >= LAYERS - BOUND ? { token_bindings: { width: parseId(`t${i % TOKENS}`), height: parseId("t0") } } : {}),
});
const nodes = Array.from({ length: LAYERS }, (_, i) => node(i));
const document: Document = {
  manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map(({ id }) => id) }], active_branch: null, revision: 1 },
  tokens, components: [],
};

/** What the library does on one key: every row asks for its layers. */
const key = (on: Document) => {
  const start = performance.now();
  const counts = on.tokens.map((token) => layersUsing(on, token.id.value).length);
  return { counts, ms: performance.now() - start };
};

describe(`counting the layers of ${TOKENS} variables among ${LAYERS} layers, ${BOUND} of them bound`, () => {
  it("takes under 50 ms, also right after a change", () => {
    const first = key(document);
    const again = key(document);
    // Nothing is remembered of a changed document, so each of these counts anew. A pause of the machine falls on one of
    // them, slow counting on all.
    const changed = Math.min(first.ms, ...Array.from({ length: 4 }, () => key({ ...document }).ms));
    console.info(`one key: ${first.ms.toFixed(1)} ms first, ${again.ms.toFixed(1)} ms again, ${changed.toFixed(1)} ms at best after a change`);
    expect(first.counts).toEqual([BOUND, ...Array.from({ length: TOKENS - 1 }, () => BOUND / TOKENS)]);
    expect(again.counts).toEqual(first.counts);
    expect(Math.max(again.ms, changed)).toBeLessThan(50);
  });
});
