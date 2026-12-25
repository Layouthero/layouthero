// The rules of lists (`text.lists.1`), from cases the Rust core reads too.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/text-lists-cases.json";
import { DocumentStore, parseId, resolveInstance, type Component, type Document, type Node, type Operation, type TextBody } from "./index";
import { carryListItems, formatList, listPlaces, spliceListItems, listItemsError, listMarkers, normalizeListItems, type TextListFormat, type TextListItem } from "./textLists";

const items = (value: unknown) => value as TextListItem[];

describe("list items", () => {
  it.each(cases.normalize)("normal form: $name", (entry) => {
    expect(normalizeListItems(items(entry.items), entry.paragraphs)).toEqual(entry.expected);
  });

  it.each(cases.carry)("a change of the characters: $name", (entry) => {
    expect(carryListItems(entry.before, entry.after, items(entry.items))).toEqual(entry.expected);
  });

  it.each(cases.format)("FormatList: $name", (entry) => {
    expect(formatList(entry.characters, items(entry.items), entry.from, entry.to, entry.list as TextListFormat | null)).toEqual(entry.expected);
  });

  it.each(cases.markers)("markers: $name", (entry) => {
    const markers = listMarkers(items(entry.items), entry.paragraphs);
    expect(markers.map((marker) => marker && [marker.marker, marker.level, marker.indent])).toEqual(entry.expected);
  });

  it.each(cases.refused)("refused: $name", (entry) => {
    expect(listItemsError(entry.items, entry.characters)).not.toBeNull();
  });

  it("accepts every normal form the other cases expect", () => {
    for (const entry of [...cases.normalize, ...cases.format, ...cases.carry]) {
      const characters = "paragraphs" in entry ? "\n".repeat(entry.paragraphs - 1) : "after" in entry ? entry.after : entry.characters;
      if (entry.expected.length > 0) expect(listItemsError(entry.expected, characters), entry.name).toBeNull();
    }
  });

  it("holds no more than 1,000 items", () => {
    const many = Array.from({ length: 1001 }, (_, paragraph) => ({ paragraph, kind: "bullet" as const }));
    expect(listItemsError(many, "\n".repeat(1000))).toContain("1000");
    expect(listItemsError(many.slice(0, 1000), "\n".repeat(999))).toBeNull();
  });
});

/** A store with one text layer `t`. */
function storeWith(text: Record<string, unknown>) {
  const node = (id: string, parent: string | null, children: string[], over: Partial<Node>): Node =>
    ({
      id: parseId(id), kind: parent ? "text" : "frame", name: id,
      parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
      layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
      paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
    }) as Node;
  const body = { characters: "a\nb\nc", font_size: 16, font_id: "inter-regular-4.0", ...text } as TextBody;
  const document = {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", ordered_root_ids: [parseId("root")], nodes: [node("root", null, ["t"], {}), node("t", "root", [], { text: body })] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
  const store = new DocumentStore({ document });
  const run = (...operations: Operation[]) => store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations }).ok;
  const text_ = () => store.getDocument().manifest.pages[0]!.nodes[1]!.text as TextBody;
  const format = (from: number, to: number, list: TextListFormat | null) => run({ kind: "FormatList", id: parseId("t"), from, to, list });
  const write = (patch: Record<string, unknown>) => run({ kind: "UpdateNode", id: parseId("t"), patch: { text: { ...text_(), ...patch } as TextBody } });
  return { store, run, text: text_, format, write };
}

describe("list commands", () => {
  const bullets = [{ paragraph: 0, kind: "bullet" }, { paragraph: 1, kind: "bullet" }, { paragraph: 2, kind: "bullet" }];

  it("makes a list with FormatList and takes it back with one undo", () => {
    const layer = storeWith({});
    expect(layer.format(0, 3, { kind: "bullet" })).toBe(true);
    expect(layer.text().list_items).toEqual(bullets);
    expect(layer.store.undo()).toBeTruthy();
    expect(layer.text().list_items).toBeUndefined();
    expect(layer.store.redo()).toBeTruthy();
    expect(layer.text().list_items).toEqual(bullets);
  });

  it("refuses paragraphs the text does not have, values out of range and layers without text", () => {
    const layer = storeWith({});
    for (const [from, to, list] of [[0, 4, {}], [1, 1, {}], [-1, 1, {}], [0, 1, { level: 9 }], [0, 1, { colour: "x" }]] as const) {
      expect(layer.format(from, to, list as TextListFormat), JSON.stringify([from, to, list])).toBe(false);
    }
    expect(layer.run({ kind: "FormatList", id: parseId("root"), from: 0, to: 1, list: {} })).toBe(false);
  });

  it("moves the items along with an edit of the characters, and removes them by an empty list", () => {
    const layer = storeWith({ list_items: bullets.slice(0, 2) });
    expect(layer.write({ characters: "a\n\nb\nc" })).toBe(true);
    expect(layer.text().list_items).toEqual(bullets);
    expect(layer.write({ list_items: [] })).toBe(true);
    expect(layer.text().list_items).toBeUndefined();
  });

  it("writes items given by a command only in their normal form", () => {
    const layer = storeWith({});
    expect(layer.write({ list_items: [bullets[1], bullets[0]] })).toBe(false);
    expect(layer.write({ list_items: bullets })).toBe(true);
    expect(layer.write({ characters: "x", list_items: null })).toBe(true);
    expect(layer.text().list_items).toBeUndefined();
  });

  it("closes the forced breaks of a text that stops being blocks", () => {
    const layer = storeWith({ characters: "a\u2028b", list_items: [bullets[0]] });
    expect(layer.format(0, 1, null)).toBe(true);
    expect(layer.text()).toEqual({ characters: "a\nb", font_size: 16, font_id: "inter-regular-4.0" });
  });
});

describe("an edit at a known place", () => {
  const items = [{ paragraph: 0, kind: "bullet" as const }, { paragraph: 1, kind: "number" as const }];

  it("gives Enter at the end of an item another of its kind, also between equal lines", () => {
    expect(spliceListItems("a\na", 1, 0, "\n", items)).toEqual([items[0], { paragraph: 1, kind: "bullet" }, { paragraph: 2, kind: "number" }]);
    expect(spliceListItems("a\na", 3, 0, "\n", items)).toEqual([...items, { paragraph: 2, kind: "number" }]);
  });

  it("keeps the first item of two merged paragraphs and leaves items alone without a line feed", () => {
    expect(spliceListItems("a\nb", 1, 1, "", items)).toEqual([items[0]]);
    expect(spliceListItems("a\nb", 0, 1, "xyz", items)).toEqual(items);
  });

  it("adds the indents of the lists around an item and takes the outer one off when bullets hang", () => {
    const nested = [{ paragraph: 0, kind: "bullet" as const }, { paragraph: 1, kind: "number" as const, level: 1 }];
    expect(listPlaces(nested, 3, false).map((place) => place && [place.marker, place.indent])).toEqual([["•", 1.5], ["1.", 3.1], null]);
    expect(listPlaces(nested, 2, true).map((place) => place!.indent)).toEqual([0, 1.6]);
  });
});

describe("lists in components", () => {
  const bullets = [{ paragraph: 0, kind: "bullet" as const }, { paragraph: 1, kind: "bullet" as const }];
  /** A component whose text is a list of two, with one instance that may set the text. */
  function withInstance(overrides: Record<string, unknown> = {}, of: Record<string, unknown> = {}) {
    const made = storeWith({});
    const master = (id: string, parent: string | null, children: string[], over: Partial<Node>) =>
      ({
        ...made.store.getDocument().manifest.pages[0]!.nodes[1]!, id: parseId(id), name: id, parent_id: parent ? parseId(parent) : null,
        children: children.map(parseId), ...over,
      }) as Node;
    const component = {
      id: parseId("c"), name: "Card", root_node_id: parseId("c-root"),
      nodes: [
        master("c-root", null, ["c-text"], { kind: "frame", text: undefined }),
        master("c-text", "c-root", [], { text: { characters: "x\ny", font_size: 16, font_id: "inter-regular-4.0", list_items: bullets, ...of } }),
      ],
      overrides_whitelist: ["c-text.text", "c-text.text.characters"], variants: [],
    } as unknown as Component;
    const instance = master("i", "root", [], { kind: "instance", text: undefined, component_ref: parseId("c"), overrides: overrides as Node["overrides"] });
    expect(made.run({ kind: "CreateComponent", component }, { kind: "CreateNode", node: instance, page_id: parseId("pg") })).toBe(true);
    const drawn = () => {
      const document = made.store.getDocument();
      const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "i")!;
      return resolveInstance(document, node, "light").resolved_nodes.find((item) => item.node.kind === "text")!.node.text!;
    };
    return { ...made, drawn };
  }

  it("draws the list of the component, keeps it under other words and lets an override bring or take one", () => {
    expect(withInstance().drawn().list_items).toEqual(bullets);
    expect(withInstance({ "c-text.text.characters": "one\ntwo\nthree" }).drawn().list_items).toEqual([...bullets, { paragraph: 2, kind: "bullet" }]);
    const text = { characters: "p\nq", font_size: 16, font_id: "inter-regular-4.0" };
    expect(withInstance({ "c-text.text": text }).drawn().list_items).toEqual(bullets);
    expect(withInstance({ "c-text.text": { ...text, list_items: [] } }).drawn().list_items).toBeUndefined();
    expect(withInstance({ "c-text.text": { ...text, list_items: [{ paragraph: 1, kind: "number" }] } }).drawn().list_items).toEqual([{ paragraph: 1, kind: "number" }]);
  });

  it("gives its instances the line limit and the wrapping of the component, which an override may change", () => {
    const of = { line_limit: 2, wrap: "balance" };
    const text = { characters: "p\nq", font_size: 16, font_id: "inter-regular-4.0" };
    expect(withInstance({}, of).drawn()).toMatchObject(of);
    expect(withInstance({ "c-text.text": text }, of).drawn()).toMatchObject(of);
    expect(withInstance({ "c-text.text": { ...text, line_limit: 1 } }, of).drawn()).toMatchObject({ line_limit: 1, wrap: "balance" });
    const cleared = withInstance({ "c-text.text": { ...text, line_limit: null, wrap: null } }, of).drawn();
    expect(cleared.line_limit ?? null).toBeNull();
    expect(cleared.wrap ?? null).toBeNull();
  });

  it("keeps the list when an instance is detached", () => {
    const { run, store } = withInstance();
    expect(run({ kind: "DetachInstance", instance_id: parseId("i") })).toBe(true);
    const texts = store.getDocument().manifest.pages[0]!.nodes.filter((node) => node.text?.list_items);
    expect(texts.map((node) => node.text!.list_items)).toEqual([bullets]);
  });
});
