// V5-F05 (0.3.2): modes of a collection, the values a token has in them, and the mode a layer or a page names.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  modeChoice,
  parseDocumentJson,
  parseId,
  resolveInstance,
  toJson,
  tokenInMode,
  validate,
  type Document,
  type Node,
  type Token,
  type TokenKind,
} from "./index";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const token = (id: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, ...extra });
const node = (id: string, parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId), visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function document(change: (doc: Document) => void = () => {}): Document {
  const doc: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page"), name: "Page 1", nodes: [node("outer", null, ["inner"], { modes: { brand: "b" } }), node("inner", "outer", [], { modes: { density: "small" } })], ordered_root_ids: [parseId("outer")], modes: { brand: "a" } }],
      active_branch: null, revision: 1,
    },
    tokens: [
      token("blue", "color", rgb(0, 0, 255)),
      token("red", "color", rgb(255, 0, 0)),
      token("fill", "color", rgb(9, 9, 9), { alias: parseId("blue"), collection: parseId("brand"), mode_values: { b: { alias: "red" } } }),
      token("gap", "number", 8, { collection: parseId("density"), mode_values: { small: { value: 4, modes: { dark: 2 } } } }),
    ],
    components: [],
    token_collections: [
      { id: parseId("brand"), name: "Brand", modes: [{ id: "a", name: "North" }, { id: "b", name: "South" }] },
      { id: parseId("density"), name: "Density", modes: [{ id: "large", name: "Large" }, { id: "small", name: "Small" }], default_mode: "large" },
    ],
  };
  change(doc);
  return doc;
}

const refusal = (change: (doc: Document) => void): string => {
  const result = validate(document(change));
  return result.ok ? "accepted" : result.error.message;
};

describe("modes in a document", () => {
  it("are written and read back as they are", () => {
    const text = toJson(document());
    const read = parseDocumentJson(text);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value.token_collections).toEqual(document().token_collections);
    expect(read.value.tokens.map((entry) => entry.mode_values)).toEqual(document().tokens.map((entry) => entry.mode_values));
    expect(read.value.manifest.pages[0]!.modes).toEqual({ brand: "a" });
    expect(read.value.manifest.pages[0]!.nodes.map((entry) => entry.modes)).toEqual([{ brand: "b" }, { density: "small" }]);
    expect(toJson(read.value)).toBe(text);
  });

  it.each([
    ["a default that is not a mode", (doc: Document) => { doc.token_collections![0]!.default_mode = "c"; }, "default mode"],
    ["two modes with one name", (doc: Document) => { doc.token_collections![0]!.modes![1]!.name = "North"; }, "two modes"],
    ["two modes with one id", (doc: Document) => { doc.token_collections![0]!.modes![1]!.id = "a"; }, "two modes"],
    ["a value for a mode that is not there", (doc: Document) => { doc.tokens[2]!.mode_values = { c: { value: rgb(1, 1, 1) } }; }, "no mode 'c'"],
    ["a value of its own for the default mode", (doc: Document) => { doc.tokens[2]!.mode_values = { a: { value: rgb(1, 1, 1) } }; }, "default mode"],
    ["a value of the wrong kind", (doc: Document) => { doc.tokens[3]!.mode_values = { small: { value: "narrow" } }; }, "gap"],
    ["a reference to another kind", (doc: Document) => { doc.tokens[3]!.mode_values = { small: { alias: "blue" } }; }, "mismatches"],
    ["a reference to nothing", (doc: Document) => { doc.tokens[2]!.mode_values = { b: { alias: "gone" } }; }, "Unknown token alias gone"],
    ["a cycle through a mode", (doc: Document) => { doc.tokens[0]!.alias = parseId("fill"); doc.tokens[0]!.value = null; doc.tokens[2]!.alias = parseId("red"); doc.tokens[2]!.mode_values = { b: { alias: "blue" } }; }, "cycle"],
    ["a layer that names a mode that is not there", (doc: Document) => { doc.manifest.pages[0]!.nodes[0]!.modes = { brand: "c" }; }, "no mode 'c'"],
    ["a page that names a collection without modes", (doc: Document) => { doc.manifest.pages[0]!.modes = { gone: "a" }; }, "gone"],
  ])("refuse %s", (_, change, said) => {
    expect(refusal(change)).toContain(said);
  });

  it("choose by the nearest layer, then the page; the default mode is no choice", () => {
    const collections = document().token_collections!;
    expect(modeChoice(collections, { brand: "a" }, { brand: "b" }, { density: "small" })).toEqual({ brand: "b", density: "small" });
    expect(modeChoice(collections, { brand: "b" }, { brand: "a" }, null)).toEqual({});
  });

  it("give a token the values of the chosen mode, per theme, and the default's where it has none", () => {
    const [, , fill, gap] = document().tokens as [Token, Token, Token, Token];
    expect(tokenInMode(fill, {}, "light")).toBe(fill);
    expect(tokenInMode(fill, { brand: "b" }, "light")).toMatchObject({ alias: { value: "red" } });
    expect(tokenInMode(gap, { density: "small" }, "light")).toMatchObject({ value: 4, alias: null });
    expect(tokenInMode(gap, { density: "small" }, "dark")).toMatchObject({ modes: { dark: 2 } });
    const onlyDark = { ...gap, mode_values: { small: { modes: { dark: 1 } } } };
    expect(tokenInMode(onlyDark, { density: "small" }, "light")).toBe(onlyDark);
  });
});

describe("modes and instances", () => {
  const withInstance = (own?: Record<string, string>, inner?: Record<string, string>): Document =>
    document((doc) => {
      const bound = { token_bindings: { fill: parseId("fill") } };
      doc.components = [{ id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], nodes: [node("root", null, ["label"], bound), node("label", "root", [], { ...bound, ...(inner ? { modes: inner } : {}) })] }];
      doc.manifest.pages[0]!.nodes.push(node("copy", "outer", [], { kind: "instance", component_ref: parseId("card"), ...(own ? { modes: own } : {}) }));
      doc.manifest.pages[0]!.nodes[0]!.children.push(parseId("copy"));
    });
  const colours = (doc: Document): number[][] => {
    const copy = doc.manifest.pages[0]!.nodes.find((entry) => entry.id.value === "copy")!;
    return resolveInstance(doc, copy, "light").resolved_nodes.map(({ effective_paint: paint }) => (paint.kind === "solid" ? [paint.r, paint.g, paint.b] : []));
  };
  const red = [255, 0, 0];
  const blue = [0, 0, 255];

  it("show the component in the modes of the instance's place", () => {
    expect(colours(withInstance())).toEqual([red, red]);
  });

  it("reach an instance nested in a component", () => {
    const doc = withInstance(undefined);
    const bound = { token_bindings: { fill: parseId("fill") } };
    doc.components.push({ id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), overrides_whitelist: [], nodes: [node("chip-root", null, [], bound)] });
    doc.components[0]!.nodes[1] = node("label", "root", [], { kind: "instance", component_ref: parseId("chip") });
    const copy = doc.manifest.pages[0]!.nodes.find((entry) => entry.id.value === "copy")!;
    const inner = resolveInstance(doc, copy, "light").resolved_nodes[1]!.node;
    const paint = resolveInstance(doc, inner, "light").resolved_nodes[0]!.effective_paint;
    expect(paint).toMatchObject({ r: 255, g: 0, b: 0 });
  });

  it("let an instance name its own mode, and a layer of the component keep the one it names", () => {
    expect(colours(withInstance({ brand: "a" }))).toEqual([blue, blue]);
    expect(colours(withInstance(undefined, { brand: "a" }))).toEqual([red, blue]);
    expect(colours(withInstance({ brand: "a" }, { brand: "b" }))).toEqual([blue, red]);
  });
});
