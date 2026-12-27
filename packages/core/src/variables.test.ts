// V5-F05 (0.3.0): number, text and on/off variables and the layer values they set.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  PLANNED_FORMAT_FEATURES,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  exportTokensToDtcg,
  importTokensFromDtcg,
  parseDocumentJson,
  parseId,
  parseTypedTokenValue,
  resolveInstance,
  resolveNodeLayout,
  resolveNodeRadius,
  resolveNodeTypography,
  toJson,
  tokenUsage,
  withBoundValues,
  type Component,
  type Document,
  type Node,
  type Operation,
  type Token,
  type TokenBindingProperty,
  type TokenKind,
} from "./index";

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

const token = (id: string, kind: TokenKind["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, ...extra });

const TOKENS: Token[] = [
  token("num", "number", 24),
  token("negative", "number", -5),
  token("weight", "number", 700),
  token("space", "spacing", 12),
  token("round", "radius", 6),
  token("words", "text", "From a variable"),
  token("family", "text", "Inter"),
  token("off", "boolean", false),
  token("ink", "color", "#112233"),
];

const LAYERS: Node[] = [
  node("frame", "frame", null, { layout: { kind: "wrap", gap: 4, row_gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" } }),
  node("box", "rect", "frame"),
  node("label", "text", "frame", { text: { characters: "Typed", font_size: 16, font_id: PINNED_FONT_ID } }),
];

function emptyDocument(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-vars"), project_id: parseId("proj-vars"), title: "vars",
      created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
}

function store(tokens: Token[] = TOKENS): DocumentStore {
  const made = new DocumentStore({ document: emptyDocument() });
  apply(made, [
    ...tokens.map((item): Operation => ({ kind: "CreateToken", token: item })),
    ...LAYERS.map((item): Operation => ({ kind: "CreateNode", node: item, page_id: parseId("page-1") })),
  ]);
  return made;
}

function apply(on: DocumentStore, operations: Operation[]): void {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

/** The message of a refused batch; the document must not change. */
function refusal(on: DocumentStore, operations: Operation[]): string {
  const before = toJson(on.getDocument());
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  expect(result.ok).toBe(false);
  expect(toJson(on.getDocument())).toBe(before);
  return result.ok ? "" : result.error.message;
}

const bind = (nodeId: string, property: TokenBindingProperty, tokenId: string | null, override_key?: string): Operation => ({
  kind: "BindToken", node_id: parseId(nodeId), property, token_id: tokenId ? parseId(tokenId) : null,
  ...(override_key ? { override_key } : {}),
});

const nodeOf = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;

describe("number, text and on/off tokens", () => {
  it("takes a finite number, a string and true or false", () => {
    expect(parseTypedTokenValue("number", -3.5)).toEqual({ ok: true, value: { kind: "number", value: -3.5 } });
    expect(parseTypedTokenValue("text", "")).toEqual({ ok: true, value: { kind: "text", value: "" } });
    expect(parseTypedTokenValue("boolean", false)).toEqual({ ok: true, value: { kind: "boolean", value: false } });
    for (const [kind, value] of [["number", "4"], ["number", Number.NaN], ["number", 2e9], ["text", 4], ["text", "a".repeat(10_001)], ["boolean", 0], ["boolean", "true"]] as const) {
      expect(parseTypedTokenValue(kind, value).ok, `${kind} ${String(value).slice(0, 20)}`).toBe(false);
    }
  });

  it("follows references and light and dark values within one kind", () => {
    const on = store();
    apply(on, [
      { kind: "CreateToken", token: token("pick", "number", null, { alias: parseId("num"), modes: { dark: 40 } }) },
      bind("box", "width", "pick"),
    ]);
    expect(nodeOf(withBoundValues(on.getDocument(), "light"), "box").geometry.width).toBe(24);
    expect(nodeOf(withBoundValues(on.getDocument(), "dark"), "box").geometry.width).toBe(40);
    expect(refusal(on, [{ kind: "UpdateToken", id: parseId("pick"), patch: { alias: parseId("words") } }])).toContain("pick");
    expect(refusal(on, [{ kind: "UpdateToken", id: parseId("num"), patch: { alias: parseId("pick") } }])).toContain("num → pick → num");
  });
});

describe("binding", () => {
  it("refuses a kind the value does not take and names the layer, the value and the kind", () => {
    const on = store();
    for (const [property, tokenId, kind] of [["width", "words", "text"], ["visible", "num", "number"], ["characters", "off", "boolean"], ["font_weight", "space", "spacing"], ["gap", "ink", "color"]] as const) {
      const message = refusal(on, [bind(property === "characters" || property === "font_weight" ? "label" : "frame", property, tokenId)]);
      expect(message).toContain(property);
      expect(message).toContain(kind);
    }
    expect(refusal(on, [bind("box", "characters", "words")])).toContain("box");
  });

  it("takes a number, a spacing and a radius wherever a number goes", () => {
    const on = store();
    apply(on, [bind("frame", "gap", "num"), bind("frame", "padding", "round"), bind("box", "radius", "space"), bind("box", "height", "round")]);
    const document = on.getDocument();
    const layout = resolveNodeLayout(document, nodeOf(document, "frame"), "light");
    expect(layout).toMatchObject({ gap: 24, row_gap: 4, padding: { top: 6, right: 6, bottom: 6, left: 6 } });
    expect(resolveNodeRadius(document, nodeOf(document, "box"), "light")).toBe(12);
    expect(nodeOf(withBoundValues(document, "light"), "box").geometry.height).toBe(6);
  });

  it("lets one side win over the padding and brings a value into the range of its field", () => {
    const on = store();
    apply(on, [bind("frame", "padding", "space"), bind("frame", "padding_left", "num"), bind("frame", "row_gap", "negative"), bind("box", "width", "negative")]);
    const document = on.getDocument();
    expect(resolveNodeLayout(document, nodeOf(document, "frame"), "light")).toMatchObject({ row_gap: 0, padding: { top: 12, right: 12, bottom: 12, left: 24 } });
    expect(nodeOf(withBoundValues(document, "light"), "box").geometry.width).toBe(0);
  });

  it("writes the values a layer is seen with and leaves the stored layer as it was", () => {
    const on = store();
    const stored = nodeOf(on.getDocument(), "box");
    apply(on, [
      bind("box", "width", "num"), bind("box", "min_height", "space"), bind("box", "max_width", "num"), bind("box", "visible", "off"),
      bind("label", "characters", "words"), bind("label", "font_size", "num"), bind("label", "line_height", "num"),
      bind("label", "letter_spacing", "negative"), bind("label", "paragraph_spacing", "space"), bind("label", "paragraph_indent", "negative"),
      bind("label", "font_family", "family"), bind("label", "font_weight", "weight"),
    ]);
    const document = on.getDocument();
    expect(nodeOf(document, "box").geometry).toEqual(stored.geometry);
    expect(nodeOf(document, "box").visible).toBe(true);
    const shown = withBoundValues(document, "light");
    expect(nodeOf(shown, "box")).toMatchObject({ visible: false, geometry: { width: 24 }, min: [0, 12], max: [24, 10000] });
    const text = nodeOf(shown, "label").text!;
    expect(text).toMatchObject({ characters: "From a variable", font_size: 24, line_height: 24, letter_spacing: -5, paragraph_spacing: 12, font_id: "inter-bold-4.0" });
    expect(text.paragraph_indent).toBeUndefined();
    expect(nodeOf(document, "label").text!.characters).toBe("Typed");
    // A layer without a new key is the same object; a document without one is the same document.
    expect(nodeOf(shown, "frame")).toBe(nodeOf(document, "frame"));
    const plain = store().getDocument();
    expect(withBoundValues(plain, "light")).toBe(plain);
  });

  it("wins over the same value of a text style", () => {
    const on = store([...TOKENS, token("body", "typography", { font_family: "Inter", font_size: 14, line_height: 20, font_weight: 400 })]);
    apply(on, [bind("label", "typography", "body"), bind("label", "font_size", "num"), bind("label", "font_weight", "weight")]);
    const document = on.getDocument();
    expect(resolveNodeTypography(document, nodeOf(document, "label"), "light")).toEqual({ font_family: "Inter", font_size: 24, line_height: 20, font_weight: 700 });
  });

  it("is one undo step, and unbinding removes the key", () => {
    const on = store();
    apply(on, [bind("box", "width", "num")]);
    apply(on, [bind("box", "width", null)]);
    expect(nodeOf(on.getDocument(), "box").token_bindings).toBeUndefined();
    expect(on.undo().ok).toBe(true);
    expect(nodeOf(on.getDocument(), "box").token_bindings).toEqual({ width: { value: "num" } });
  });
});

describe("a variable in use", () => {
  it("is not deleted, and the refusal names the layers", () => {
    const on = store();
    apply(on, [bind("box", "visible", "off"), bind("label", "characters", "words")]);
    expect(refusal(on, [{ kind: "DeleteToken", id: parseId("off") }])).toContain("box");
    expect(refusal(on, [{ kind: "DeleteToken", id: parseId("words") }])).toContain("label");
    apply(on, [bind("label", "characters", null), { kind: "DeleteToken", id: parseId("words") }]);
  });

  it("is listed with every layer that uses it", () => {
    const on = store();
    apply(on, [bind("box", "width", "num"), bind("label", "font_size", "num")]);
    expect(tokenUsage(on.getDocument(), parseId("num")).node_bindings.map((ref) => [ref.node_id.value, ref.property])).toEqual([["box", "width"], ["label", "font_size"]]);
  });
});

const CARD: Component = {
  id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
  nodes: [
    node("card-root", "frame", null, { children: [parseId("card-label")] }),
    node("card-label", "text", "card-root", {
      text: { characters: "Card", font_size: 16, font_id: PINNED_FONT_ID },
      token_bindings: { characters: parseId("words"), visible: parseId("off") },
    }),
  ],
  overrides_whitelist: ["card-label.text.characters", "card-label.visible", "card-label.token_bindings.characters", "card-label.token_bindings.visible"],
};

describe("instances", () => {
  function withCard(overrides: Record<string, unknown>): { document: Document; label: Node } {
    const on = store();
    apply(on, [
      { kind: "CreateComponent", component: CARD },
      { kind: "CreateInstance", id: parseId("use"), component_id: parseId("card"), page_id: parseId("page-1"), overrides },
    ]);
    const document = on.getDocument();
    const label = resolveInstance(document, nodeOf(document, "use"), "light").resolved_nodes.find((item) => item.template_node_id.value === "card-label")!.node;
    return { document, label };
  }

  it("shows the values of the variables of the component", () => {
    const { label } = withCard({});
    expect(label).toMatchObject({ visible: false, text: { characters: "From a variable" } });
  });

  it("may override a bound value, in either order with its own binding", () => {
    expect(withCard({ "card-label.visible": true, "card-label.text.characters": "Own" }).label).toMatchObject({ visible: true, text: { characters: "Own" } });
    const both = withCard({ "card-label.text.characters": "Own", "card-label.token_bindings.characters": { token_id: "family" } });
    expect(both.label.text!.characters).toBe("Own");
    expect(withCard({ "card-label.token_bindings.characters": { token_id: "family" } }).label.text!.characters).toBe("Inter");
    expect(withCard({ "card-label.token_bindings.characters": null }).label.text!.characters).toBe("Card");
  });

  it("refuses an override with a wrong kind, and a variable it uses is in use", () => {
    const on = store();
    apply(on, [{ kind: "CreateComponent", component: CARD }, { kind: "CreateInstance", id: parseId("use"), component_id: parseId("card"), page_id: parseId("page-1") }]);
    expect(refusal(on, [{ kind: "SetOverride", instance_id: parseId("use"), key: "card-label.token_bindings.visible", value: { token_id: "words" } }])).toContain("text");
    apply(on, [{ kind: "SetOverride", instance_id: parseId("use"), key: "card-label.token_bindings.characters", value: { token_id: "family" } }]);
    expect(refusal(on, [{ kind: "DeleteToken", id: parseId("family") }])).toContain("use");
  });
});

describe("required features", () => {
  const needs = (document: Document) => computeRequiredFeatures(document).filter((name) => name.startsWith("tokens."));

  it("names the new kinds and the new bindings, and nothing for an old document", () => {
    expect(SUPPORTED_FORMAT_FEATURES).toEqual(expect.arrayContaining(["tokens.types.1", "tokens.bindings.2"]));
    expect(PLANNED_FORMAT_FEATURES.map((item) => item.name)).toEqual(expect.arrayContaining(["tokens.types.2", "tokens.bindings.3", "tokens.modes.2"]));
    const old = store([token("space", "spacing", 12), token("round", "radius", 6)]);
    apply(old, [bind("frame", "gap", "space"), bind("box", "radius", "round")]);
    expect(needs(old.getDocument())).toEqual([]);
    expect(needs(store([token("off", "boolean", true)]).getDocument())).toEqual(["tokens.types.1"]);
    for (const operations of [[bind("frame", "row_gap", "space")], [bind("frame", "gap", "round")], [bind("box", "radius", "space")], [bind("box", "width", "space")]]) {
      const on = store([token("space", "spacing", 12), token("round", "radius", 6)]);
      apply(on, operations);
      expect(needs(on.getDocument()), JSON.stringify(operations)).toEqual(["tokens.bindings.2"]);
    }
  });

  it("survives a save and a load", () => {
    const on = store();
    apply(on, [bind("box", "visible", "off"), bind("label", "characters", "words")]);
    const json = toJson(on.getDocument());
    const loaded = parseDocumentJson(json);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(toJson(loaded.value)).toBe(json);
  });
});

describe("design tokens (DTCG)", () => {
  const out = (tokens: Token[]) => exportTokensToDtcg({ ...emptyDocument(), tokens });

  it("gives back every token as it was, its name and its place included", () => {
    const tokens: Token[] = [
      token("num", "number", -3.5),
      token("words", "text", "A {brace} text"),
      token("literal", "text", "{num}"),
      token("empty", "text", ""),
      token("on", "boolean", false),
      { ...token("spaced", "number", 1), name: "Card title/size" },
      { ...token("rem", "spacing", "1.5rem"), name: "card.gap" },
      token("hex", "color", "#112233"),
      { ...token("dark-only", "number", null), modes: { dark: 2 } },
      token("pick", "number", null, { alias: parseId("num"), modes: { light: 7, dark: { alias: "spaced" } } }),
      { ...token("leaf", "number", 1), name: "card" },
    ];
    const exported = out(tokens);
    const read = importTokensFromDtcg(exported.dtcg);
    expect(read.errors).toEqual([]);
    expect(read.tokens).toEqual(tokens);
    expect(exported.warnings.map((warning) => warning.code)).toContain("NONSTANDARD_DTCG_TYPE");
  });

  it("reads a number, a string and a boolean of another tool and reports a type it does not have", () => {
    const read = importTokensFromDtcg({
      n: { $type: "number", $value: 4 },
      s: { $type: "string", $value: "hi" },
      b: { $type: "boolean", $value: true },
      d: { $type: "duration", $value: "1s" },
    });
    expect(read.tokens.map((item) => [item.name, item.kind.kind, item.value])).toEqual([["n", "number", 4], ["s", "text", "hi"], ["b", "boolean", true]]);
    expect(read.warnings.map((warning) => [warning.code, warning.path])).toEqual([["UNSUPPORTED_DTCG_TYPE", "d"]]);
  });

  it("takes a value changed in the file over the one it kept", () => {
    const exported = out([{ ...token("rem", "spacing", "1.5rem") }]).dtcg as Record<string, { $value: unknown }>;
    exported.rem!.$value = "40px";
    expect(importTokensFromDtcg(exported).tokens[0]!.value).toBe(40);
  });
});
