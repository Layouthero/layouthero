// Stage 3 — X.06 pseudo-localisation (+40 %) and RTL derived-copy check (pure parts; the real
// renderer path is covered by apps/web/src/canvas/stressCheck.wasm.test.ts).
import { describe, expect, it } from "vitest";
import { canonicalJson, parseId, type Document, type Node } from "@layouthero/core";
import { analyzeStressLayout, deriveStressDocument, pseudoLocalize, type StressProjector } from "./index";

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null, ...over,
  } as Node;
}
const text = (id: string, characters: string, over: Partial<Node> = {}) =>
  node(id, { kind: "text", text: { characters, font_size: 14, font_id: "inter-regular-4.0" }, ...over });

function doc(nodes: Node[], roots: string[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: roots.map(parseId) }],
      active_branch: null, revision: 3,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("pseudoLocalize", () => {
  it("grows text by at least 40 % (rounded up) and accents letters, deterministically", () => {
    for (const source of ["Buy now", "Kup teraz", "Continue to checkout and pay", "OK"]) {
      const out = pseudoLocalize(source);
      expect(Array.from(out).length).toBe(Array.from(source).length + Math.ceil(Array.from(source).length * 0.4));
      expect(pseudoLocalize(source)).toBe(out);
    }
    expect(pseudoLocalize("Buy now").startsWith("Büý ñõw")).toBe(true);
    expect(pseudoLocalize("")).toBe("");
    expect(Array.from(pseudoLocalize("x", 1)).length).toBe(2);
  });
});

describe("deriveStressDocument", () => {
  it("never touches the source: pseudo text, rtl direction and mirrored rows live in the copy only", () => {
    const row = node("row", { layout: { kind: "row", gap: 8 } as never, children: [parseId("a"), parseId("b")] });
    const d = doc([row, text("a", "Hello"), text("b", "World")], ["row"]);
    const before = canonicalJson(d);
    const copy = deriveStressDocument(d);
    expect(canonicalJson(d)).toBe(before);
    const nodes = copy.manifest.pages[0]!.nodes;
    expect(nodes.find((n) => n.id.value === "a")!.text!.characters).toBe(pseudoLocalize("Hello"));
    expect(nodes.find((n) => n.id.value === "a")!.surface!.text_composition!.direction).toBe("rtl");
    expect(nodes.find((n) => n.id.value === "row")!.children.map((c) => c.value)).toEqual(["b", "a"]);
    const ltrOnly = deriveStressDocument(d, { rtl: false });
    expect(ltrOnly.manifest.pages[0]!.nodes.find((n) => n.id.value === "row")!.children.map((c) => c.value)).toEqual(["a", "b"]);
  });
});

describe("analyzeStressLayout (engine boundary)", () => {
  it("reports a node as overflowing when the grown text needs more room than its box, per width", () => {
    const d = doc([node("f", { kind: "frame", children: [parseId("t")] }), text("t", "Hello", { parent_id: parseId("f"), geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 } })], ["f"]);
    // Fake engine: a text needs height 20 per 10 characters; fixed boxes keep their authored size.
    const project: StressProjector = (document, width) => ({
      boxes: document.manifest.pages[0]!.nodes.map((n) => {
        const grows = n.kind === "text" && n.size_mode[1] === "hug";
        const lines = n.text ? Math.ceil(String(n.text.characters).length / 10) : 1;
        return { id: n.id.value, x: 0, y: 0, width: Math.min(n.geometry.width, width), height: grows ? 20 * lines : n.geometry.height };
      }),
    });
    const report = analyzeStressLayout(d, project, { widths: [320, 1440] });
    expect(report.rtl).toBe(true);
    expect(report.expansion).toBe(0.4);
    expect(report.nodes).toHaveLength(1);
    const t = report.nodes[0]!;
    // "Hello" (5) -> 7 chars -> 1 line -> 20 high: fits the 20 px box.
    expect(t.status).toBe("ok");
    const long = doc([node("f", { kind: "frame", children: [parseId("t")] }), text("t", "A much longer label here", { parent_id: parseId("f"), geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 } })], ["f"]);
    const bad = analyzeStressLayout(long, project, { widths: [320] }).nodes[0]!;
    expect(bad.status).toBe("overflow");
    expect(bad.widths[0]!.reasons).toContain("text_taller_than_box");
    expect(bad.widths[0]!.needed.height).toBeGreaterThan(bad.widths[0]!.available.height);
    expect(bad.widths[0]!.original).toEqual({ width: 100, height: 20 });
  });
});
