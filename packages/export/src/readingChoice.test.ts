// Which screen reader fields a layer is offered (`export.reading.1`): those the export writes, and whatever the
// layer or its component already holds.
import { describe, expect, it } from "vitest";
import { parseDocumentJson, parseId, type Document, type Node } from "@layouthero/core";
import cases from "../../core/src/__fixtures__/screen-reader-cases.json";
import { accessibilityChoice, guessedLanguage } from "./index";
import { exportPages } from "./pages";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 50, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
  semantic_role: null, ...over,
});
const document = (...nodes: Node[]): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "t", created_at: "0", updated_at: "0",
    active_branch: null, revision: 1,
    pages: [{ id: parseId("page"), name: "P", nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id) }],
  },
  tokens: [], components: [],
});
const words = (id: string, characters: string, over: Partial<Node> = {}) =>
  layer(id, { kind: "text", text: { characters, font_id: "inter-regular-4.0", font_size: 16 }, ...over });
const offered = (doc: Document, id: string) => {
  const choice = accessibilityChoice(doc, id)!;
  return (["alt", "label", "decorative", "selected"] as const).filter((key) => choice[key]);
};

describe("the screen reader fields of a layer", () => {
  it("asks a picture what it shows, a control and a landmark their name, a tab whether it is chosen", () => {
    const image = layer("i", { kind: "image", asset_ref: "a".repeat(64) });
    expect(offered(document(image), "i")).toEqual(["alt", "decorative"]);
    expect(offered(document(layer("b", { element: { tag: "button" } })), "b")).toEqual(["label"]);
    expect(offered(document(words("l", "More", { element: { tag: "a" } })), "l")).toEqual(["label"]);
    expect(offered(document(layer("n", { element: { tag: "nav" } })), "n")).toEqual(["label"]);
    expect(offered(document(layer("t", { element: { tag: "button", role: "tab" } })), "t")).toEqual(["label", "selected"]);
    expect(offered(document(layer("v", { kind: "rect", surface: { curves: [{ id: "c", p0: { x: 0, y: 0 }, c1: { x: 1, y: 0 }, c2: { x: 2, y: 0 }, p1: { x: 3, y: 0 } }] } })), "v")).toEqual(["label", "decorative"]);
  });

  it("asks nothing of a plain box or paragraph, and shows what one already holds", () => {
    expect(offered(document(layer("f")), "f")).toEqual([]);
    expect(offered(document(words("p", "Hello")), "p")).toEqual([]);
    expect(offered(document(words("h", "Offer", { element: { tag: "h1" } })), "h")).toEqual([]);
    expect(offered(document(layer("f", { accessibility: { alt: "Old" } })), "f")).toEqual(["alt"]);
  });

  it("says what comes from the component, and when a changed drawing needs words of its own", () => {
    const parsed = parseDocumentJson(JSON.stringify(cases.document));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const lens = () => parsed.value.manifest.pages[0]!.nodes.find((node) => node.id.value === "lens")!;
    const plain = accessibilityChoice(parsed.value, "lens")!;
    expect([plain.inherited, plain.needsOwn]).toEqual([{ label: "Search", alt: "A magnifier", selected: true }, false]);
    lens().overrides = { icon: { icon: { set: "lucide", name: "bell", version: "1", license: "ISC" }, drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [] } };
    const swapped = accessibilityChoice(parsed.value, "lens")!;
    expect([swapped.inherited, swapped.needsOwn, swapped.label]).toEqual([{ selected: true }, true, true]);
  });

  it("marks a private layer", () => {
    expect(accessibilityChoice(document(layer("s", { kind: "image", asset_ref: "a".repeat(64), semantic_role: "private" })), "s")!.withheld).toBe(true);
  });
});

describe("the guessed language", () => {
  it("is what the export writes while nothing is chosen", () => {
    const doc = document(words("p", "Zamów kawę i ciastko na jutro, to jest dla nas"));
    expect(guessedLanguage(doc, "page")).toBe("pl");
    doc.manifest.pages[0]!.language = "de";
    // A choice does not change the guess, only what is written.
    expect([guessedLanguage(doc, "page"), exportPages(doc)[0]!.lang]).toEqual(["pl", "de"]);
  });
});
