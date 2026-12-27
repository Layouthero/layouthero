// V5-F05 (0.3.1): tokens for a shadow and for one property of a text, and tokens for opacity and rotation.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  boundNode,
  computeRequiredFeatures,
  parseDocumentJson,
  parseId,
  parseTypedTokenValue,
  resolveNodeTypography,
  toJson,
  type Node,
  type Operation,
  type ShadowEffect,
  type Token,
  type TokenBindingProperty,
  type TokenKind,
} from "./index";

const SHADOW = { kind: "outer", offset_x: 0, offset_y: 4, blur: 12, spread: 0, color: { r: 0, g: 0, b: 0, a: 64 } } as const;

const token = (id: string, kind: TokenKind["kind"], value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null });
const node = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});
const TOKENS = [
  token("lift", "shadow", [SHADOW]),
  token("flat", "shadow", []),
  token("serif", "font_family", "Inter"),
  token("strong", "font_weight", 700),
  token("caps", "text_case", "upper"),
  token("as-typed", "text_case", "none"),
  token("faded", "number", 40),
  token("over", "number", 400),
  token("turned", "number", -15),
];

function store(): DocumentStore {
  const made = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
        created_at: "0", updated_at: "0", pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  apply(made, [
    ...TOKENS.map((item): Operation => ({ kind: "CreateToken", token: item })),
    { kind: "CreateNode", page_id: parseId("page-1"), node: node("box", "rect") },
    { kind: "CreateNode", page_id: parseId("page-1"), node: node("label", "text", { text: { characters: "hello World", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 5, case: "title", underline: true }] } }) },
  ]);
  return made;
}
function apply(on: DocumentStore, operations: Operation[]): void {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}
const bind = (layer: string, property: TokenBindingProperty, tokenId: string): Operation =>
  ({ kind: "BindToken", node_id: parseId(layer), property, token_id: parseId(tokenId) });
const seen = (on: DocumentStore, id: string): Node =>
  boundNode(on.getDocument(), on.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!, "light");
const refused = (on: DocumentStore, operation: Operation): string => {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations: [operation] });
  return result.ok ? "" : result.error.message;
};

describe("the values of the new kinds", () => {
  it.each([
    ["shadow", [SHADOW], true],
    ["shadow", [], true],
    ["shadow", [{ ...SHADOW, blur: -1 }], false],
    ["shadow", [{ ...SHADOW, kind: "drop" }], false],
    ["shadow", [{ ...SHADOW, color: "red" }], false],
    ["shadow", SHADOW, false],
    ["font_family", "Inter", true],
    ["font_family", "  ", false],
    ["font_weight", 1, true],
    ["font_weight", 1000, true],
    ["font_weight", 0, false],
    ["font_weight", 450.5, false],
    ["text_case", "title", true],
    ["text_case", "none", true],
    ["text_case", "caps", false],
  ] as const)("%s %j", (kind, value, fits) => {
    expect(parseTypedTokenValue(kind, value).ok).toBe(fits);
  });
});

describe("binding them", () => {
  it("gives the layer the shadows, the opacity and the rotation, and leaves the stored layer alone", () => {
    const on = store();
    apply(on, [bind("box", "shadow", "lift"), bind("box", "opacity", "faded"), bind("box", "rotation", "turned")]);
    const drawn = seen(on, "box");
    expect(drawn.surface?.shadows).toEqual([{ id: "lift-1", visible: true, ...SHADOW }]);
    expect(drawn.opacity).toBe(0.4);
    expect(drawn.geometry.rotation).toBe(-15);
    const stored = on.getDocument().manifest.pages[0]!.nodes[0]!;
    expect([stored.surface, stored.opacity, stored.geometry.rotation]).toEqual([undefined, undefined, 0]);
  });

  it("keeps the layer's own `behind` for the shadows it had at the same position", () => {
    const on = store();
    const own = (id: string, behind: boolean): ShadowEffect => ({ id, visible: true, ...SHADOW, ...(behind ? { behind: true as const } : {}) });
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { surface: { shadows: [own("a", true), own("b", false), own("c", true)] } } }]);
    apply(on, [bind("box", "shadow", "lift")]);
    expect(seen(on, "box").surface?.shadows).toEqual([{ id: "lift-1", visible: true, ...SHADOW, behind: true }]);
    // The variable changes: a position it had keeps its own, a new one has none, an inner shadow cannot lie behind.
    apply(on, [{ kind: "UpdateToken", id: parseId("lift"), patch: { value: [SHADOW, SHADOW, { ...SHADOW, kind: "inner" }, SHADOW] } }]);
    expect(seen(on, "box").surface?.shadows?.map((shadow) => shadow.behind)).toEqual([true, undefined, undefined, undefined]);
  });

  it("brings an opacity into range and takes an empty shadow list as none", () => {
    const on = store();
    apply(on, [{ kind: "UpdateNode", id: parseId("box"), patch: { opacity: 0.5, surface: { shadows: [{ id: "own", visible: true, ...SHADOW }] } } }]);
    apply(on, [bind("box", "opacity", "over"), bind("box", "shadow", "flat")]);
    expect(seen(on, "box").opacity).toBeUndefined();
    expect(seen(on, "box").surface?.shadows).toBeUndefined();
  });

  it("sets the typeface, the weight and the case over the letters", () => {
    const on = store();
    apply(on, [bind("label", "font_family", "serif"), bind("label", "font_weight", "strong"), bind("label", "text_case", "caps")]);
    const text = seen(on, "label").text!;
    expect(text.font_id).toContain("inter");
    expect(text.font_id).toContain("bold");
    expect(text.runs).toEqual([{ start: 0, end: 5, case: "upper", underline: true }, { start: 5, end: 11, case: "upper" }]);
    apply(on, [bind("label", "text_case", "as-typed")]);
    expect(seen(on, "label").text!.runs).toEqual([{ start: 0, end: 5, underline: true }]);
  });

  it("stands over a text style of the layer too", () => {
    const on = store();
    const body = { font_family: "Noto Sans Hebrew", font_size: 20, font_weight: 400, line_height: 24 };
    apply(on, [{ kind: "CreateToken", token: token("body", "typography", body) }]);
    apply(on, [bind("label", "typography", "body"), bind("label", "font_family", "serif"), bind("label", "font_weight", "strong")]);
    const label = on.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "label")!;
    expect(resolveNodeTypography(on.getDocument(), label, "light")).toMatchObject({ font_family: "Inter", font_weight: 700, font_size: 20 });
  });

  it("refuses another kind, and a text property on a layer without text", () => {
    const on = store();
    expect(refused(on, bind("box", "shadow", "faded"))).toContain("shadow");
    expect(refused(on, bind("box", "opacity", "lift"))).toContain("number");
    expect(refused(on, bind("label", "font_size", "strong"))).toContain("font_weight");
    expect(refused(on, bind("box", "text_case", "caps"))).toContain("text layers");
  });

  it("is declared by name, and reads back", () => {
    const on = store();
    const used = () => computeRequiredFeatures(on.getDocument()).filter((name) => name.startsWith("tokens."));
    expect(used()).toEqual(["tokens.types.1", "tokens.types.2"]);
    apply(on, [bind("box", "opacity", "faded")]);
    expect(used()).toEqual(["tokens.bindings.3", "tokens.types.1", "tokens.types.2"]);
    const read = parseDocumentJson(toJson(on.getDocument()));
    expect(read.ok && toJson(read.value)).toBe(toJson(on.getDocument()));
  });

  it("refuses to delete one in use", () => {
    const on = store();
    apply(on, [bind("box", "shadow", "lift")]);
    expect(refused(on, { kind: "DeleteToken", id: parseId("lift") })).toContain("box");
  });
});

describe("an instance faded by a token", () => {
  const faded = (own: Partial<Node>): DocumentStore => {
    const on = store();
    apply(on, [
      { kind: "CreateComponent", component: { id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], nodes: [node("root", "frame", own)] } },
      { kind: "CreateNode", page_id: parseId("page-1"), node: node("use", "instance", { component_ref: parseId("card") }) },
      bind("use", "opacity", "faded"),
    ]);
    return on;
  };

  it.each([
    ["a component that does not fade itself", {}, 0.4, "faded"],
    ["a component that fades itself", { opacity: 0.5 }, 0.2, undefined],
  ] as const)("looks the same after detach, over %s", (_, own, opacity, bound) => {
    const on = faded(own);
    apply(on, [{ kind: "DetachInstance", instance_id: parseId("use") }]);
    const stored = on.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "use")!;
    expect(seen(on, "use").opacity).toBeCloseTo(opacity, 10);
    expect(stored.token_bindings?.opacity?.value).toBe(bound);
  });
});
