import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  computeRequiredFeatures,
  fromJson,
  nodeForRange,
  parseId,
  resetToTextStyle,
  replaceValue,
  resolveNodeTypography,
  selectionValues,
  documentForRange,
  textStyleDeviations,
  toJson,
  validate,
  widthOverrideBatch,
  widthOverrideSetError,
  widthOverridesError,
  type Document,
  type Node,
  type Operation,
  type WidthOverrideSet,
} from "./index";

// The shared cases of `layout.width-text.1`; the Rust core and engine read the same file.
const cases = JSON.parse(readFileSync(new URL("./__fixtures__/width-text-cases.json", import.meta.url), "utf8")) as {
  validation: { name: string; set: unknown; error: string | null }[];
  merge: { name: string; start: WidthOverrideSet; patch: WidthOverrideSet; result: WidthOverrideSet | null }[];
  layout: { document: Record<string, unknown> };
};

const load = (): Document => {
  const loaded = fromJson(JSON.stringify(cases.layout.document));
  return loaded;
};
const nodeOf = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const run = (store: DocumentStore, operation: Operation) => store.applyBatch(widthOverrideBatch(store.getDocument(), operation));

describe("width-text-cases.json", () => {
  it.each(cases.validation)("$name", ({ set, error }) => {
    const found = widthOverrideSetError(set, "set");
    if (error === null) expect(found).toBeNull();
    else expect(found).toContain(error);
  });

  it("opens the shared document, keeps it through JSON and names the feature", () => {
    const document = load();
    expect(validate(document).ok).toBe(true);
    expect(computeRequiredFeatures(document)).toContain("layout.width-text.1");
    const again = fromJson(toJson(document));
    expect(nodeOf(again, "title").width_overrides).toEqual(nodeOf(document, "title").width_overrides);
  });

  it("refuses text values of a range on a layer that has no text", () => {
    const node = { kind: "frame", width_overrides: [{ range_ids: [parseId("narrow")], set: { text: { font_size: 12 } } }] };
    expect(widthOverridesError(node, "node x")).toContain("set.text is only for text layers");
  });

  it.each(cases.merge)("$name", ({ start, patch, result }) => {
    const store = new DocumentStore({ document: load() });
    const id = parseId("plain");
    const range_ids = [parseId("narrow")];
    expect(run(store, { kind: "ClearWidthOverride", id, range_ids }).ok).toBe(true);
    expect(run(store, { kind: "SetWidthOverride", id, range_ids, set: start }).ok).toBe(true);
    expect(run(store, { kind: "SetWidthOverride", id, range_ids, set: patch }).ok).toBe(true);
    expect(nodeOf(store.getDocument(), "plain").width_overrides?.[0]?.set ?? null).toEqual(result);
  });

  it("clears the text of a range by its name and undoes it in one step", () => {
    const store = new DocumentStore({ document: load() });
    const before = toJson(store.getDocument());
    expect(run(store, { kind: "ClearWidthOverride", id: parseId("title"), range_ids: [parseId("narrow")], properties: ["text"] }).ok).toBe(true);
    expect(nodeOf(store.getDocument(), "title").width_overrides ?? null).toBeNull();
    store.undo();
    expect(nodeOf(store.getDocument(), "title").width_overrides).toEqual(nodeOf(fromJson(before), "title").width_overrides);
  });

  it("orders base, text style and then the value of the range", () => {
    const document = load();
    const styled = nodeOf(document, "styled");
    expect(resolveNodeTypography(document, styled, "light")).toMatchObject({ font_size: 32, line_height: 40 });
    const narrow = nodeForRange(styled, "narrow");
    expect(resolveNodeTypography(document, narrow, "light")).toMatchObject({ font_size: 12, line_height: 14, font_weight: 400 });
    // What the range does not say stays the style's.
    const title = nodeForRange(nodeOf(document, "title"), "narrow");
    expect(title.text).toMatchObject({ font_size: 20, line_height: 24 });
    expect(nodeForRange(nodeOf(document, "spaced"), "narrow").text).toMatchObject({ font_size: 16, line_height: 20, letter_spacing: 2 });
    // The stored layer is not changed.
    expect(nodeOf(document, "title").text).toMatchObject({ font_size: 32, line_height: 40 });
  });

  it("takes the place of a variable of the size in that range", () => {
    const document = load();
    const node = { ...nodeOf(document, "title"), token_bindings: { font_size: parseId("size") } } as Node;
    const ranged = nodeForRange(node, "narrow");
    expect(ranged.token_bindings?.font_size).toBeUndefined();
    expect(ranged.text?.font_size).toBe(20);
  });

  it("leaves a document without it as it was", () => {
    const document = load();
    for (const node of document.manifest.pages[0]!.nodes) delete node.width_overrides;
    expect(computeRequiredFeatures(document)).not.toContain("layout.width-text.1");
    expect(toJson(fromJson(toJson(document)))).toBe(toJson(document));
  });
});

describe("reset to text style and the values of a width range", () => {
  it("lists what a range says over the style and takes it away in one batch, and nothing else", () => {
    const store = new DocumentStore({ document: load() });
    const styled = () => nodeOf(store.getDocument(), "styled");
    const found = textStyleDeviations(store.getDocument(), styled());
    expect(found).toEqual([
      { field: "font_size", source: "range", rangeIds: ["narrow"], seen: 12, style: 32 },
      { field: "line_height", source: "range", rangeIds: ["narrow"], seen: 14, style: 40 },
    ]);
    const built = resetToTextStyle(store.getDocument(), styled());
    expect(store.applyBatch(built.batch).ok).toBe(true);
    expect(styled().width_overrides).toBeUndefined();
    expect(textStyleDeviations(store.getDocument(), styled())).toEqual([]);
    expect(store.undo().ok).toBe(true);
    expect(textStyleDeviations(store.getDocument(), styled())).toEqual(found);
  });
});

describe("the values of a selection and the sizes of a width range", () => {
  const sizes = (document: Document) =>
    selectionValues(document, document.manifest.pages[0]!.id, [parseId("title")]).rows.filter((row) => row.kind === "text_size");

  it("names the size a range gives, and replaces it in the range only", () => {
    const store = new DocumentStore({ document: load() });
    const rows = sizes(store.getDocument());
    expect(rows.map((row) => [row.value, row.uses])).toEqual([
      [20, [{ layer: "title", property: "text", field: "font_size", rangeIds: ["narrow"] }]],
      [32, [{ layer: "title", property: "text", field: "font_size" }]],
    ]);
    const built = replaceValue(store.getDocument(), rows[0]!.uses, { kind: "value", value: 18 });
    if (!built.ok) throw new Error(built.reason);
    expect(store.applyBatch(built.batch).ok).toBe(true);
    const title = nodeOf(store.getDocument(), "title");
    expect(title.text!.font_size).toBe(32);
    expect(title.width_overrides![0]!.set.text).toEqual({ font_size: 18, line_height: 24 });
  });

  it("refuses a token for the size of a range", () => {
    const document = load();
    document.tokens.push({ id: parseId("n"), name: "N", kind: { kind: "number" }, value: 18, alias: null });
    const uses = sizes(document)[0]!.uses;
    expect(replaceValue(document, uses, { kind: "token", token_id: "n" })).toMatchObject({ ok: false, reason: "range_cannot_bind" });
  });

  it("reads the document of a range as that range draws it, once", () => {
    const rows = sizes(documentForRange(load(), "narrow"));
    expect(rows.map((row) => [row.value, row.uses.length])).toEqual([[20, 1]]);
  });
});
