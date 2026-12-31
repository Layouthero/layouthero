// Replace missing fonts: what the document names and nothing here can draw, and one batch that replaces it.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  LICENSE_NOT_STATED,
  createOwnerActor,
  lettersLacking,
  missingFonts,
  parseId,
  planFontReplacement,
  projectFaceId,
  toJson,
  type Component,
  type Document,
  type FontLetters,
  type Node,
  type ProjectFont,
  type Token,
} from "./index";

const sha = (byte: string): string => byte.repeat(32);
const BOX: ProjectFont = { sha256: sha("ab"), family: "Box Sans", name: "box.ttf", weight: 400, license: LICENSE_NOT_STATED, source: { kind: "file" } };
const GONE = `font:${sha("cd")}@700`;

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    text: { characters: "Zażółć", font_size: 16, font_id: "inter-regular-4.0" }, ...extra,
  };
}

const text = (characters: string, fontId: string, more: Record<string, unknown> = {}) => ({ characters, font_size: 16, font_id: fontId, ...more });

const style = (id: string, family: string, extra: Partial<Token> = {}): Token => ({
  id: parseId(id), name: id, kind: { kind: "typography" },
  value: { font_family: family, font_size: 16, line_height: 24, font_weight: 700 }, alias: null, ...extra,
});

function documentWith(nodes: Node[], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "Fonts", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page"), name: "Main", nodes, ordered_root_ids: nodes.filter((item) => item.parent_id === null).map((item) => item.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [], fonts: [BOX], ...extra,
  };
}

const storeOf = (document: Document) => new DocumentStore({ document, defaultActor: createOwnerActor("owner") });

/** Applies the plan as one batch; answers the store. */
function replace(document: Document, choices: { from: string; family: string }[]) {
  const planned = planFontReplacement(document, choices);
  if (!planned.ok) throw new Error(planned.error);
  const store = storeOf(document);
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.plan.operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return { store, plan: planned.plan };
}

const layer = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const summary = (document: Document) => missingFonts(document).map((font) => ({ name: font.name, uses: font.uses.map((use) => `${use.kind}:${use.id}`) }));

describe("missingFonts", () => {
  it("is empty when every name is bundled or in the project", () => {
    const document = documentWith(
      [node("a"), node("b", { text: text("A", projectFaceId(BOX.sha256, 400), { runs: [{ start: 0, end: 1, font_family: "amiri" }] }) })],
      { tokens: [style("s", "Box Sans"), style("t", "Inter"), style("u", "noto-sans-hebrew-3.001")] },
    );
    expect(missingFonts(document)).toEqual([]);
  });

  it("names each family or face once, whatever its spelling, with every place that uses it", () => {
    const component: Component = {
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: ["text.font_id"],
      nodes: [node("root", { text: text("Ab", "Helvetica") })],
      variant_axes: [{ name: "size", values: ["big"] }],
      variants: [{ combination: { size: "big" }, properties: { "text.font_id": "Futura" } }],
      properties: [{ name: "face", type: "text", default: "Futura", target: "root.text.font_id" }],
    };
    const document = documentWith(
      [
        node("own", { text: text("Ab", GONE) }),
        node("ranged", { text: text("Abcd", "inter-regular-4.0", { runs: [{ start: 0, end: 2, font_family: "helvetica" }] }) }),
        node("overridden", { kind: "instance", text: null, component_ref: parseId("card"), overrides: { "text.font_id": "Futura" } }),
      ],
      {
        components: [component],
        tokens: [
          style("heading", "Helvetica"),
          style("dark-only", "Inter", { modes: { dark: { font_family: "Garamond", font_size: 16, line_height: 24, font_weight: 400 } } }),
          { id: parseId("face"), name: "brand/face", kind: { kind: "font_family" }, value: "Garamond", alias: null },
        ],
      },
    );
    expect(summary(document)).toEqual([
      { name: `font:${sha("cd")}`, uses: ["layer:own"] },
      { name: "helvetica", uses: ["range:ranged", "component:card", "style:heading"] },
      { name: "Futura", uses: ["override:overridden", "variant:card", "default:card"] },
      { name: "Garamond", uses: ["style:dark-only", "variable:face"] },
    ]);
  });
});

describe("an override that the component no longer allows", () => {
  it("is not drawn, so it is not listed and does not stop a replacement elsewhere", () => {
    const component: Component = { id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: ["root.visible"], nodes: [node("root", { text: text("Ab", "Helvetica") })] };
    const document = documentWith(
      [
        node("stale", { kind: "instance", text: null, component_ref: parseId("card"), overrides: { "root.text.font_id": "Futura" } }),
      ],
      { components: [component] },
    );
    expect(summary(document)).toEqual([{ name: "Helvetica", uses: ["component:card"] }]);
    const { store } = replace(document, [{ from: "Helvetica", family: "Inter" }]);
    const after = store.getDocument() as Document;
    expect(after.components[0]!.nodes[0]!.text!.font_id).toBe("inter-regular-4.0");
    expect(after.manifest.pages[0]!.nodes.find((item) => item.id.value === "stale")!.overrides).toEqual({ "root.text.font_id": "Futura" });
  });
});

describe("what is not a place of a font", () => {
  it("counts a text variable only where a layer takes its typeface from it", () => {
    const words: Token = { id: parseId("words"), name: "copy/title", kind: { kind: "text" }, value: "Helvetica", alias: null };
    const face: Token = { id: parseId("face"), name: "brand/face", kind: { kind: "text" }, value: "Garamond", alias: null };
    const document = documentWith([node("a", { token_bindings: { characters: parseId("words"), font_family: parseId("face") } })], { tokens: [words, face] });
    expect(summary(document)).toEqual([{ name: "Garamond", uses: ["variable:face"] }]);
    const { store } = replace(document, [{ from: "Garamond", family: "Inter" }]);
    expect((store.getDocument() as Document).tokens.map((token) => token.value)).toEqual(["Helvetica", "Inter"]);
  });

  it("leaves published releases of the library as they are", () => {
    const component: Component = { id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], nodes: [node("root", { text: text("Ab", "Helvetica") })] };
    const release = { version: "1.0.0", published_at: "0", components: [component], tokens: [style("heading", "Helvetica")] };
    const document = documentWith([], { library: { releases: [release] } as unknown as Document["library"] });
    expect(missingFonts(document)).toEqual([]);
  });

  it("does not change the document it was asked about", () => {
    const document = documentWith([node("a", { text: text("Ab", "Helvetica") })]);
    const before = toJson(document);
    expect(planFontReplacement(document, [{ from: "Helvetica", family: "Inter" }]).ok).toBe(true);
    expect(toJson(document)).toBe(before);
  });
});

describe("planFontReplacement", () => {
  const full = () => {
    const component: Component = {
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: ["text.font_id"],
      nodes: [node("root", { text: text("Ab", "Helvetica") })],
      variant_axes: [{ name: "size", values: ["big"] }],
      variants: [{ combination: { size: "big" }, properties: { "text.font_id": "Helvetica" } }],
    };
    return documentWith(
      [
        node("own", { text: text("Zażółć", GONE) }),
        node("ranged", { text: text("Abcd", "inter-regular-4.0", { runs: [{ start: 0, end: 2, font_family: "Helvetica", underline: true }] }) }),
        node("instance", { kind: "instance", text: null, component_ref: parseId("card"), overrides: { "text.font_id": "Helvetica" } }),
        node("styled", { token_bindings: { typography: parseId("heading") } }),
      ],
      {
        components: [component],
        tokens: [
          style("heading", "Helvetica", { modes: { dark: { font_family: "Garamond", font_size: 16, line_height: 24, font_weight: 400 } } }),
          { id: parseId("face"), name: "brand/face", kind: { kind: "font_family" }, value: "Garamond", alias: null },
        ],
      },
    );
  };
  const choices = [
    { from: `font:${sha("cd")}`, family: "Box Sans" },
    { from: "Helvetica", family: "Box Sans" },
    { from: "Garamond", family: "Amiri" },
  ];

  it("replaces every place in one batch that one undo takes back", () => {
    const document = full();
    const before = toJson(document);
    const { store, plan } = replace(document, choices);
    const after = store.getDocument() as Document;
    const box = projectFaceId(BOX.sha256, 400);

    expect(missingFonts(after)).toEqual([]);
    expect(layer(after, "own").text!.font_id).toBe(box);
    expect(layer(after, "ranged").text!.runs).toEqual([{ start: 0, end: 2, font_family: "Box Sans", underline: true }]);
    expect(layer(after, "instance").overrides["text.font_id"]).toBe(box);
    expect(after.components[0]!.nodes[0]!.text!.font_id).toBe(box);
    expect(after.components[0]!.variants![0]!.properties["text.font_id"]).toBe(box);
    // The weight a style asks for stays; a bundled face that a style can only name by its id is written so.
    expect(after.tokens[0]!.value).toMatchObject({ font_family: "Box Sans", font_weight: 700 });
    expect(after.tokens[0]!.modes!.dark).toMatchObject({ font_family: "amiri-regular-1.001", font_weight: 400 });
    expect(after.tokens[1]!.value).toBe("Amiri");
    expect(plan.kept).toEqual([]);

    expect(store.undo().ok).toBe(true);
    const undone = JSON.parse(toJson(store.getDocument() as Document));
    const first = JSON.parse(before);
    expect(undone.manifest.pages).toEqual(first.manifest.pages);
    expect(undone.components).toEqual(first.components);
    expect(undone.tokens).toEqual(first.tokens);
  });

  it("finds and replaces a name that only a mode of a variable holds", () => {
    const inBox = (family: string) => ({ font_family: family, font_size: 16, line_height: 24, font_weight: 400 });
    const collection = parseId("theme");
    const inModes = (entry: Record<string, unknown>) => ({ collection, mode_values: { night: entry } });
    const family = (id: string, value: string, extra: Partial<Token> = {}): Token => ({ id: parseId(id), name: id, kind: { kind: "font_family" }, value, alias: null, ...extra });
    const document = documentWith([node("a", { token_bindings: { font_family: parseId("face") } })], {
      token_collections: [{ id: collection, name: "Theme", default_mode: "day", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }],
      tokens: [
        style("heading", "Inter", inModes({ value: inBox("Garamond"), modes: { dark: inBox("Baskerville") } })),
        family("face", "Inter", inModes({ value: "Helvetica" })),
        family("base", "Inter", { collection }),
        family("second", "Inter", { alias: parseId("base"), ...inModes({ value: "Palatino" }) }),
      ],
    });
    expect(summary(document)).toEqual([
      { name: "Garamond", uses: ["style:heading"] },
      { name: "Baskerville", uses: ["style:heading"] },
      { name: "Helvetica", uses: ["variable:face"] },
      { name: "Palatino", uses: ["variable:second"] },
    ]);
    const { store } = replace(document, ["Baskerville", "Garamond", "Helvetica", "Palatino"].map((from) => ({ from, family: "Inter" })));
    expect(missingFonts(store.getDocument() as Document)).toEqual([]);
  });

  it("says how many layers of the pages are drawn with another face", () => {
    const { plan } = replace(full(), choices);
    // "own", "ranged", "instance" and "styled".
    expect(plan.changedLayers).toBe(4);
  });

  it("does not count a layer that is drawn as before", () => {
    // A style with a missing family already draws the face of the layer.
    const document = documentWith([node("styled", { token_bindings: { typography: parseId("body") } })], {
      tokens: [{ ...style("body", "Helvetica"), value: { font_family: "Helvetica", font_size: 16, line_height: 24, font_weight: 400 } }],
    });
    expect(replace(document, [{ from: "Helvetica", family: "Inter" }]).plan.changedLayers).toBe(0);
  });

  it("leaves a locked layer and a property default as they are, and says so", () => {
    const component: Component = {
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [],
      nodes: [node("root")],
      properties: [{ name: "face", type: "text", default: "Helvetica", target: "root.text.font_id" }],
    };
    const document = documentWith(
      [node("free", { text: text("Ab", "Helvetica") }), node("held", { locked: true, text: text("Ab", "Helvetica") })],
      { components: [component] },
    );
    const { store, plan } = replace(document, [{ from: "Helvetica", family: "Inter" }]);
    expect(plan.kept.map((use) => [use.id, use.reason])).toEqual([["held", "locked"], ["card", "property_default"]]);
    expect(layer(store.getDocument() as Document, "held").text!.font_id).toBe("Helvetica");
    expect(summary(store.getDocument() as Document)).toEqual([{ name: "Helvetica", uses: ["layer:held", "default:card"] }]);
  });

  it("keeps the locked layers of a component too, also what a variant writes into them, and names them", () => {
    const component: Component = {
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: ["held.text.font_id", "free.text.font_id"],
      nodes: [
        node("root", { kind: "frame", text: null, children: [parseId("box"), parseId("free")] }),
        node("box", { kind: "frame", text: null, locked: true, parent_id: parseId("root"), children: [parseId("held")] }),
        node("held", { parent_id: parseId("box"), text: text("Ab", "Helvetica") }),
        node("free", { parent_id: parseId("root"), text: text("Ab", "Helvetica") }),
      ],
      variant_axes: [{ name: "size", values: ["big"] }],
      variants: [{ combination: { size: "big" }, properties: { "held.text.font_id": "Helvetica", "free.text.font_id": "Helvetica" } }],
    };
    const { store, plan } = replace(documentWith([], { components: [component] }), [{ from: "Helvetica", family: "Inter" }]);
    const after = (store.getDocument() as Document).components[0]!;
    expect(after.nodes.map((item) => item.text?.font_id).filter(Boolean)).toEqual(["Helvetica", "inter-regular-4.0"]);
    expect(after.variants![0]!.properties).toEqual({ "held.text.font_id": "Helvetica", "free.text.font_id": "inter-regular-4.0" });
    expect(plan.kept.map((use) => [use.kind, use.id, use.name, use.reason])).toEqual([
      ["component", "card", "Card / held", "locked"],
      ["variant", "card", "Card / held", "locked"],
    ]);
  });

  it("finds a font that a property of a nested component writes through an instance", () => {
    const inner: Component = {
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], nodes: [node("root")],
      properties: [{ name: "face", type: "text", default: "inter-regular-4.0", target: "root.text.font_id" }],
    };
    const outer: Component = {
      id: parseId("shell"), name: "Shell", root_node_id: parseId("frame"), overrides_whitelist: [],
      nodes: [
        node("frame", { kind: "frame", text: null, children: [parseId("inside")] }),
        node("inside", { kind: "instance", text: null, component_ref: parseId("card"), parent_id: parseId("frame") }),
      ],
    };
    const document = documentWith([node("copy", { kind: "instance", text: null, component_ref: parseId("shell"), overrides: { "inside/face": "Helvetica" } })], { components: [inner, outer] });
    expect(summary(document)).toEqual([{ name: "Helvetica", uses: ["override:copy"] }]);
    const { store } = replace(document, [{ from: "Helvetica", family: "Box Sans" }]);
    expect(layer(store.getDocument() as Document, "copy").overrides["inside/face"]).toBe(projectFaceId(BOX.sha256, 400));
  });

  it("keeps an italic range when the new family has no italic, and counts it", () => {
    const document = documentWith([node("a", { text: text("Abcd", "inter-regular-4.0", { runs: [{ start: 0, end: 2, font_family: "Helvetica", italic: true }] }) })]);
    const { store, plan } = replace(document, [{ from: "Helvetica", family: "Box Sans" }]);
    expect(layer(store.getDocument() as Document, "a").text!.runs).toEqual([{ start: 0, end: 2, font_family: "Box Sans", italic: true }]);
    expect(plan.uprightRanges).toBe(1);
  });

  it("refuses a family that is not there and a name that is not missing", () => {
    const document = documentWith([node("a", { text: text("Ab", "Helvetica") })]);
    expect(planFontReplacement(document, [{ from: "Helvetica", family: "Nowhere" }])).toEqual({ ok: false, error: 'there is no typeface named "Nowhere" in the project' });
    expect(planFontReplacement(document, [{ from: "Inter", family: "Amiri" }])).toEqual({ ok: false, error: '"Inter" is not a missing font of this document' });
  });
});

describe("lettersLacking", () => {
  /** Letters of a made-up face: those in `has`. */
  const has = (letters: string): FontLetters => (code) => letters.includes(String.fromCodePoint(code));

  it("names the letters the new font lacks, and those no font here has", () => {
    const document = documentWith([node("a", { text: text("Zażółć 漢", "Helvetica") })]);
    const planned = planFontReplacement(document, [{ from: "Helvetica", family: "Box Sans" }]);
    if (!planned.ok) throw new Error(planned.error);
    const faces = new Map<string, FontLetters>([
      [projectFaceId(BOX.sha256, 400), has("Za")],
      ["inter-regular-4.0", has("Zażółć")],
      ["noto-sans-hebrew-3.001", has("")],
      ["amiri-regular-1.001", has("")],
    ]);
    expect(lettersLacking(planned.plan, (id) => faces.get(id))).toEqual([
      { family: "Box Sans", missing: ["ż", "ó", "ł", "ć", "漢"], boxes: ["漢"], unchecked: false },
    ]);
    expect(lettersLacking(planned.plan, () => undefined)).toEqual([{ family: "Box Sans", missing: [], boxes: [], unchecked: true }]);
  });

  it("is empty when the new font has every letter", () => {
    const planned = planFontReplacement(documentWith([node("a", { text: text("Ab", "Helvetica") })]), [{ from: "Helvetica", family: "Inter" }]);
    if (!planned.ok) throw new Error(planned.error);
    expect(lettersLacking(planned.plan, () => has("Ab"))).toEqual([]);
  });
});
