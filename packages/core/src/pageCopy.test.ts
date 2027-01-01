// V5-F11: a page is duplicated (`DuplicatePage`). The cases are read by the native core too
// (benchmarks/native/commands/tests/page_move.rs).
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/page-copy-cases.json";
import linkCases from "./__fixtures__/page-copy-link-cases.json";
import { DocumentStore, parseDocumentJson, parseId, type Document, type Node, type Operation, type Page } from "./index";

function load(): Document {
  const parsed = parseDocumentJson(JSON.stringify(cases.document));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const row = (node: Node) => [
  node.id.value, node.parent_id?.value ?? null, node.geometry.x, node.geometry.y, node.geometry.width, node.geometry.height,
  ...node.size_mode,
];

const state = (page: Page) => ({
  id: page.id.value,
  roots: page.ordered_root_ids.map((id) => id.value),
  layers: page.nodes.map(row),
  sections: Object.fromEntries((page.sections ?? []).map((s) => [s.id.value, s.frame_ids.map((id) => id.value)])),
  start: page.prototype?.start_frame_id?.value ?? null,
  links: Object.fromEntries((page.prototype?.links ?? []).map((l) => [l.id.value, [l.source_node_id.value, l.target_frame_id.value]])),
});

function apply(store: DocumentStore, operations: unknown) {
  return store.applyBatch({ expected_revision: store.getRevision(), operations: operations as Operation[] });
}

const duplicate = (store: DocumentStore) => apply(store, [{ kind: "DuplicatePage", id: parseId("p-a"), new_id: parseId("p-c"), name: "A copy" }]);

/** `value` with every `{ value: id }` in `ids` replaced. */
function renamed(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => renamed(item, ids));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, key === "value" && typeof item === "string" ? (ids.get(item) ?? item) : renamed(item, ids)])
  );
}

describe("DuplicatePage", () => {
  for (const item of cases.cases) {
    it(item.name, () => {
      const store = new DocumentStore({ document: load() });
      const before = JSON.stringify(store.getDocument().manifest.pages);
      const result = apply(store, item.operations);
      if ("error" in item) {
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.message.toLowerCase()).toContain(item.error!.toLowerCase());
        expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
        return;
      }
      expect(result).toMatchObject({ ok: true });
      expect(store.getDocument().manifest.pages.map(state)).toEqual(item.pages);
      expect(store.undo().ok).toBe(true);
      expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
    });
  }

  it("gives new ids to guides and export areas", () => {
    const store = new DocumentStore({ document: load() });
    expect(duplicate(store)).toMatchObject({ ok: true });
    const copy = store.getDocument().manifest.pages[1]!;
    expect(copy.guides!.map((guide) => guide.id.value)).toEqual(cases.guides.page);
    const [layer, guide] = cases.guides.layer;
    expect(copy.nodes.find((node) => node.id.value === layer)!.guides!.map((g) => g.id.value)).toEqual([guide]);
    expect(copy.export_areas!.map((area) => area.id.value)).toEqual([cases.area]);
  });

  it("points the copy's masks and boolean shapes at the copies", () => {
    const document = load();
    const layer = (id: string) => document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
    layer("label").surface = { mask: { kind: "alpha", mask_id: "back" } };
    layer("screen1").surface = { boolean: { op: "union", argument_ids: ["card", "inst"] } };
    const store = new DocumentStore({ document });
    expect(duplicate(store)).toMatchObject({ ok: true });
    const [original, copy] = store.getDocument().manifest.pages as [Page, Page];
    // The copy of the layer at the same place in the page.
    const twin = (id: string) => copy.nodes[original.nodes.findIndex((node) => node.id.value === id)]!;
    expect(twin("label").surface!.mask!.mask_id).toBe(twin("back").id.value);
    expect(twin("screen1").surface!.boolean!.argument_ids).toEqual([twin("card").id.value, twin("inst").id.value]);
    expect(layer("label").surface!.mask!.mask_id).toBe("back");
  });

  it("points the links of the copy at the copied layers and at the copied page", () => {
    const document = load();
    for (const node of document.manifest.pages[0]!.nodes) {
      const link = (linkCases.links as Record<string, string[]>)[node.id.value];
      if (link) node.link = { to: link[0]! };
    }
    const before = JSON.stringify(document.manifest.pages[0]!.nodes);
    const store = new DocumentStore({ document });
    expect(duplicate(store)).toMatchObject({ ok: true });
    const [original, copy] = store.getDocument().manifest.pages as [Page, Page];
    const twin = (id: string) => copy.nodes[original.nodes.findIndex((node) => node.id.value === id)]!;
    for (const [id, [, to]] of Object.entries(linkCases.links)) {
      expect(twin(id).link!.to, id).toBe(to!.startsWith("node:@") ? `node:${twin(to!.slice(6)).id.value}` : to);
    }
    expect(JSON.stringify(original.nodes)).toBe(before);
  });

  // A field of a later release must come along without this command knowing it.
  it("copies every field of the page and of its layers, also ones it does not know", () => {
    const document = load();
    const page = document.manifest.pages[0]! as Page & Record<string, unknown>;
    page.a_later_field = { modes: ["dark"] };
    (page.nodes[0]! as Node & Record<string, unknown>).another_later_field = 7;
    const store = new DocumentStore({ document });
    expect(duplicate(store)).toMatchObject({ ok: true });
    const [original, copy] = store.getDocument().manifest.pages as [Page, Page];
    // Back to the old ids: what differs now is what the copy lacks or added.
    const back = new Map<string, string>([["p-c", "p-a"]]);
    copy.nodes.forEach((node, index) => back.set(node.id.value, original.nodes[index]!.id.value));
    back.set(copy.sections![0]!.id.value, "sec");
    back.set(copy.export_areas![0]!.id.value, "area");
    back.set(copy.guides![0]!.id.value, "g");
    back.set(cases.guides.layer[1]!, "g");
    const kept = original.prototype!.links.filter((link) => link.id.value !== "l-gone");
    copy.prototype!.links.forEach((link, index) => back.set(link.id.value, kept[index]!.id.value));
    expect(renamed(copy, back)).toEqual({ ...original, name: "A copy", prototype: { ...original.prototype!, links: kept } });
  });

  it("can be moved, saved and read again", () => {
    const store = new DocumentStore({ document: load() });
    expect(duplicate(store)).toMatchObject({ ok: true });
    expect(parseDocumentJson(JSON.stringify(store.getDocument()))).toMatchObject({ ok: true });
  });

  it("copies 5,000 layers in under a second", () => {
    const document = load();
    const page = document.manifest.pages[1]!;
    const layer = page.nodes[0]!;
    page.nodes = Array.from({ length: 5_000 }, (_, i) => ({ ...layer, id: parseId(`n${i}`), children: [] }));
    page.ordered_root_ids = page.nodes.map((node) => node.id);
    const store = new DocumentStore({ document });
    const start = performance.now();
    expect(apply(store, [{ kind: "DuplicatePage", id: parseId("p-b"), new_id: parseId("p-c"), name: "B copy" }])).toMatchObject({ ok: true });
    const took = performance.now() - start;
    console.log(`DuplicatePage of 5,000 layers: ${took.toFixed(0)} ms`);
    expect(took).toBeLessThan(1_000);
  });
});

describe("DuplicatePage with what the format got since", () => {
  it("copies the modes of the page, the export rows of its areas and its guides", () => {
    const loaded = load();
    loaded.token_collections = [{ id: parseId("brand"), name: "Brand", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] }];
    const page = loaded.manifest.pages[0]!;
    page.modes = { brand: "night" };
    page.export_areas![0]!.export_settings = [{ format: "png", outside: true }];
    const store = new DocumentStore({ document: loaded });
    expect(duplicate(store).ok).toBe(true);
    const [before, copy] = store.getDocument().manifest.pages as [Page, Page];
    expect(copy.modes).toEqual({ brand: "night" });
    expect(copy.canvas_color).toEqual(before.canvas_color);
    expect(copy.export_areas!.map(({ name, rect, export_settings }) => ({ name, rect, export_settings })))
      .toEqual(before.export_areas!.map(({ name, rect, export_settings }) => ({ name, rect, export_settings })));
    expect(copy.guides!.map(({ axis, position }) => ({ axis, position }))).toEqual(before.guides!.map(({ axis, position }) => ({ axis, position })));
  });
});
