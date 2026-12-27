// V5-E02: layers pasted into another project, and a section moved there, take the files of their fonts with them.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FONT_LIMITS,
  LICENSE_NOT_STATED,
  createOwnerActor,
  fontUses,
  parseClipboardPayload,
  parseId,
  planClipboardPaste,
  projectFaceId,
  serializeClipboard,
  serializeClipboardPayload,
  type AssetEntry,
  type ClipboardPayload,
  type Component,
  type Document,
  type Node,
  type PastePlanOptions,
  type ProjectFont,
  type Token,
} from "./index";

const sha = (byte: string): string => byte.repeat(32);
const font = (byte: string, family: string, weight = 400): ProjectFont => ({ sha256: sha(byte), family, name: "box.ttf", weight, license: LICENSE_NOT_STATED, source: { kind: "file" } });
const asset = (byte: string, size = 1000): AssetEntry => ({ sha256: sha(byte), mime_type: "font/ttf", byte_size: size, dimensions: { width: 0, height: 0 } });

function textNode(id: string, fontId: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: { characters: "A", font_size: 14, font_id: fontId }, ...extra,
  };
}

function makeDoc(id: string, nodes: Node[] = [], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId(id), project_id: parseId(`project-${id}`), title: "Fonts",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page"), name: "Main", nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
    ...extra,
  };
}

const regular = font("aa", "Box Sans");
const source = () => makeDoc("source", [textNode("title", projectFaceId(sha("aa"), 400))], { fonts: [regular, font("bb", "Unused")] });
const manifest = { [sha("aa")]: asset("aa"), [sha("bb")]: asset("bb") };
const copied = (from = source(), assets: Record<string, AssetEntry> = manifest): ClipboardPayload => {
  const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(from, "page", ["title"], { assets })));
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.payload;
};
const planned = (target: Document, payload: ClipboardPayload, options: Partial<PastePlanOptions> = {}) => {
  const plan = planClipboardPaste({ document: target, pageId: "page", payload, ...options });
  if (!plan.ok) throw new Error(plan.message);
  return plan;
};
function applied(target: Document, operations: ReturnType<typeof planned>["operations"]): Document {
  const store = new DocumentStore({ document: target, defaultActor: createOwnerActor("owner") });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
  return store.getSnapshot() as Document;
}

describe("a copy of layers in a project font", () => {
  it("holds the entry and the file of the fonts it names, and no other", () => {
    const payload = copied();
    expect(payload.fonts).toEqual([regular]);
    expect(Object.keys(payload.assets)).toEqual([sha("aa")]);
  });

  it("without a project font is what it was before", () => {
    const plain = makeDoc("plain", [textNode("title", "inter-regular-4.0")], { fonts: [regular] });
    expect(serializeClipboard(plain, "page", ["title"], { assets: manifest })).not.toHaveProperty("fonts");
  });

  it("brings the font into another project before the layer that names it", () => {
    const plan = planned(makeDoc("target"), copied());
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["AddProjectFont", "CreateNode"]);
    expect(Object.keys(plan.assets)).toEqual([sha("aa")]);
    expect(plan.missing_fonts).toEqual([]);
    expect(applied(makeDoc("target"), plan.operations).fonts).toEqual([regular]);
  });

  it("adds nothing where the project has the file already", () => {
    const target = makeDoc("target", [], { fonts: [regular] });
    const plan = planned(target, copied(), { targetAssetHashes: [sha("aa")] });
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["CreateNode"]);
    expect(plan.assets).toEqual({});
    expect(plan.missing_fonts).toEqual([]);
  });

  it("says which font stays behind where the project has another file for the same weight", () => {
    const target = makeDoc("target", [], { fonts: [font("cc", "Box Sans")] });
    const plan = planned(target, copied());
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["CreateNode"]);
    expect(plan.assets).toEqual({});
    expect(plan.missing_fonts).toEqual(["Box Sans"]);
  });

  it("says so where the fonts of the project would take more than they may", () => {
    const plan = planned(makeDoc("target"), copied(), { targetFontBytes: FONT_LIMITS.maxProjectBytes - 999 });
    expect(plan.missing_fonts).toEqual(["Box Sans"]);
    expect(plan.assets).toEqual({});
  });

  it("says so where the file was not there to be copied", () => {
    const payload = copied(source(), {});
    expect(payload.fonts).toEqual([regular]);
    expect(planned(makeDoc("target"), payload).missing_fonts).toEqual(["Box Sans"]);
  });

  it("says so for a copy that names a font and does not describe it, as an older build writes it", () => {
    const payload = copied();
    delete payload.fonts;
    payload.assets = {};
    expect(planned(makeDoc("target"), payload).missing_fonts).toEqual([sha("aa").slice(0, 8)]);
  });

  it("takes along the font of a component and of a copied text style", () => {
    const heading: Token = { id: parseId("heading"), name: "text.heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Box Sans", font_size: 20, line_height: 24, font_weight: 700 } } as Token;
    const badge: Component = { id: parseId("badge"), name: "Badge", root_node_id: parseId("badge-text"), nodes: [textNode("badge-text", projectFaceId(sha("dd"), 400))], properties: [], variants: [] } as unknown as Component;
    const from = makeDoc(
      "source",
      [textNode("title", "inter-regular-4.0", { token_bindings: { typography: parseId("heading") } }), textNode("instance", "inter-regular-4.0", { component_ref: parseId("badge") })],
      { fonts: [font("aa", "Box Sans", 700), font("dd", "Box Badge")], tokens: [heading], components: [badge] },
    );
    const payload = serializeClipboard(from, "page", ["title", "instance"], { assets: { [sha("aa")]: asset("aa"), [sha("dd")]: asset("dd") } });
    expect(payload.fonts?.map((entry) => entry.family)).toEqual(["Box Sans", "Box Badge"]);
    expect(Object.keys(payload.assets).sort()).toEqual([sha("aa"), sha("dd")]);
  });

  it("is refused as a whole when its list of fonts is not one a document holds", () => {
    const text = JSON.parse(serializeClipboardPayload(copied())) as { fonts: Array<Record<string, unknown>> };
    text.fonts[0]!.family = "a\"b";
    expect(parseClipboardPayload(JSON.stringify(text))).toMatchObject({ ok: false, reason: "invalid" });
  });
});

describe("a font that only a range of a text names", () => {
  const dark = { characters: "Ab", font_size: 14, font_id: "inter-regular-4.0" };
  const ranged = (id: string, base: object, run: object, extra: Partial<Node> = {}): Node =>
    textNode(id, "inter-regular-4.0", { text: { ...dark, ...base, runs: [{ start: 0, end: 1, ...run }] }, ...extra });
  const files = (...bytes: string[]) => Object.fromEntries(bytes.map((byte) => [sha(byte), asset(byte)]));
  const families = (from: Document, assets: Record<string, AssetEntry>, ...ids: string[]) =>
    serializeClipboard(from, "page", ids, { assets }).fonts?.map((entry) => `${entry.family} ${entry.weight}`);

  it("goes along with a copy by its family, and comes before the layer in the other project", () => {
    const from = makeDoc("source", [ranged("title", {}, { font_family: "Box Sans" })], { fonts: [regular, font("bb", "Unused")] });
    const payload = copied(from);
    expect(payload.fonts).toEqual([regular]);
    const plan = planned(makeDoc("target"), payload);
    expect(plan.operations.map((operation) => operation.kind)).toEqual(["AddProjectFont", "CreateNode"]);
    expect(plan.missing_fonts).toEqual([]);
    expect(applied(makeDoc("target"), plan.operations).fonts).toEqual([regular]);
  });

  it("is the italic or the heavier file of the family the text is written in", () => {
    const fonts = [regular, font("bb", "Box Sans", 700), font("cc", "Box Sans Italic")];
    const own = { font_id: projectFaceId(sha("aa"), 400) };
    const italic = makeDoc("source", [ranged("title", own, { italic: true })], { fonts });
    expect(families(italic, files("aa", "bb", "cc"), "title")).toEqual(["Box Sans 400", "Box Sans Italic 400"]);
    const bold = makeDoc("source", [ranged("title", own, { font_weight: 700 })], { fonts });
    expect(families(bold, files("aa", "bb", "cc"), "title")).toEqual(["Box Sans 400", "Box Sans 700"]);
  });

  it("is resolved against the text style of the layer, also one the target already has", () => {
    const heading: Token = { id: parseId("heading"), name: "text.heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Box Sans", font_size: 20, line_height: 24, font_weight: 400 } } as Token;
    const fonts = [regular, font("bb", "Box Sans", 700)];
    const from = makeDoc("source", [ranged("title", {}, { font_weight: 700 }, { token_bindings: { typography: parseId("heading") } })], { fonts, tokens: [heading] });
    const payload = copied(from, files("aa", "bb"));
    expect(payload.fonts?.map((entry) => entry.weight)).toEqual([400, 700]);
    const target = makeDoc("target", [], { tokens: [heading] });
    // The style the target has keeps what it had; the range brings the file it needs itself.
    const added = planned(target, payload).operations.flatMap((operation) => (operation.kind === "AddProjectFont" ? [operation.font.weight] : []));
    expect(added).toEqual([700]);
  });

  it("is found in what a variant of a component writes", () => {
    const text = { characters: "Ab", runs: [{ start: 0, end: 1, font_family: "Box Sans" }] };
    const badge = {
      id: parseId("badge"), name: "Badge", root_node_id: parseId("badge-text"), nodes: [textNode("badge-text", "inter-regular-4.0")],
      variants: [{ combination: {}, properties: { label: text } }],
    } as unknown as Component;
    const from = makeDoc("source", [textNode("instance", "inter-regular-4.0", { component_ref: parseId("badge") })], { fonts: [regular], components: [badge] });
    expect(families(from, files("aa"), "instance")).toEqual(["Box Sans 400"]);
    expect(fontUses(from, sha("aa")).layers).toEqual([{ id: "badge", name: "Badge" }]);
  });

  it("is in use, so its file is not removed from under the range", () => {
    const doc = makeDoc("source", [ranged("title", {}, { font_family: "Box Sans" })], { fonts: [regular] });
    expect(fontUses(doc, sha("aa")).layers).toEqual([{ id: "title", name: "title" }]);
  });
});

describe("a copy of layers whose font only a variable names", () => {
  const family: Token = { id: parseId("v-family"), name: "Family", kind: { kind: "text" }, value: "Inter", alias: null, modes: { dark: "Box Sans" } };
  const label = textNode("label", "inter-regular-4.0", { token_bindings: { font_family: parseId("v-family") } });
  const into = (from: Document, ids: string[]) => {
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(from, "page", ids, { assets: manifest })));
    if (!parsed.ok) throw new Error(parsed.message);
    const plan = planned(makeDoc("target"), parsed.payload);
    return { plan, document: applied(makeDoc("target"), plan.operations) };
  };
  const carried = ({ plan, document }: ReturnType<typeof into>) => ({ missing: plan.missing_fonts, fonts: (document.fonts ?? []).map((entry) => entry.sha256) });

  it("takes the file along", () => {
    const from = makeDoc("source", [label], { fonts: [regular, font("bb", "Unused")], tokens: [family] });
    expect(carried(into(from, ["label"]))).toEqual({ missing: [], fonts: [sha("aa")] });
  });

  it("takes it with an instance of a component that holds the layer", () => {
    const root: Node = { ...textNode("chip-root", "inter-regular-4.0"), kind: "frame", text: undefined, children: [parseId("label")] };
    const chip: Component = { id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), nodes: [root, { ...label, parent_id: parseId("chip-root") }], overrides_whitelist: [] };
    const use: Node = { ...root, id: parseId("use"), name: "use", kind: "instance", children: [], component_ref: parseId("chip") };
    const from = makeDoc("source", [use], { fonts: [regular], tokens: [family], components: [chip] });
    expect(carried(into(from, ["use"]))).toEqual({ missing: [], fonts: [sha("aa")] });
  });

  it("says which font is missing when the file is not at hand", () => {
    const from = makeDoc("source", [label], { fonts: [regular], tokens: [family] });
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(from, "page", ["label"], {})));
    if (!parsed.ok) throw new Error(parsed.message);
    expect(planned(makeDoc("target"), parsed.payload).missing_fonts).toEqual(["Box Sans"]);
  });
});
