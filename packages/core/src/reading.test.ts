import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/screen-reader-cases.json";
import {
  DocumentStore, buildDetachedSubtree, computeRequiredFeatures, copyNodeStyle, parseClipboardPayload, parseDocumentJson, parseId,
  planClipboardPaste, serializeClipboard, serializeClipboardPayload, toJson, type Document, type Node, type Operation,
} from "./index";
import { EXPORT_READING_FEATURE, lostDescriptions, mergedAccessibility, shownAccessibility, withheldLayerIds } from "./reading";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type Raw = {
  components: { id: string; nodes: Record<string, unknown>[] }[];
  manifest: Record<string, unknown> & { pages: (Record<string, unknown> & { ordered_root_ids: string[]; nodes: Record<string, unknown>[] })[] };
};

function load(change?: (doc: Raw) => void): Document {
  const raw = clone(cases.document) as unknown as Raw;
  change?.(raw);
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

const nodeOf = (document: Document, id: string): Node => {
  const node = [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)].find((n) => n.id.value === id);
  if (!node) throw new Error(`no layer ${id}`);
  return node;
};

const wire = (document: Document): Raw => JSON.parse(toJson(document)) as Raw;
const stored = (document: Document, id: string): unknown =>
  wire(document).manifest.pages.flatMap((page) => page.nodes).find((node) => node.id === id)?.accessibility;
const unstamped = (document: Document): string => toJson(document).replace(/"revision":\d+,/, "").replace(/"updated_at":"[^"]*",?/, "");

const owner = { id: "me", kind: "owner", scopes: ["write", "undo_redo"] } as const;
const run = (store: DocumentStore, operations: Operation[]) =>
  store.applyBatch({ expected_revision: store.current.manifest.revision, operations }, { ...owner, scopes: [...owner.scopes] });

describe("screen reader settings in a file (export.reading.1)", () => {
  for (const item of cases.load) {
    it(item.name, () => {
      // A layer of its own, so that the layer of each case is of the kind it names.
      const raw = clone(cases.document) as unknown as Raw;
      const layer: Record<string, unknown> = {
        ...raw.manifest.pages[0]!.nodes.find((node) => node.id === "photo")!,
        id: "probe",
        kind: item.kind,
        accessibility: item.accessibility,
        ...(item.kind === "text" ? { text: { characters: "a", font_id: "inter-regular-4.0", font_size: 16 } } : {}),
      };
      raw.manifest.pages[0]!.nodes = [layer];
      raw.manifest.pages[0]!.ordered_root_ids = ["probe"];
      const parsed = parseDocumentJson(JSON.stringify(raw));
      expect(parsed.ok, parsed.ok ? "" : parsed.error.message).toBe(item.ok);
      if (!parsed.ok) return;
      expect(stored(parsed.value, "probe")).toEqual(("kept" in item && item.kept) || undefined);
    });
  }

  for (const item of cases.languages) {
    it(`${item.ok ? "takes" : "refuses"} the language ${JSON.stringify(item.value)}, of the project and of a page`, () => {
      for (const where of ["manifest", "page"] as const) {
        const raw = clone(cases.document) as unknown as Raw;
        (where === "manifest" ? raw.manifest : raw.manifest.pages[1]!).language = item.value;
        const parsed = parseDocumentJson(JSON.stringify(raw));
        expect(parsed.ok, `${where}: ${parsed.ok ? "" : parsed.error.message}`).toBe(item.ok);
        if (!parsed.ok) continue;
        const back = wire(parsed.value);
        expect((where === "manifest" ? back.manifest : back.manifest.pages[1]!).language).toBe(item.value);
      }
    });
  }

  it("leaves a file without any of this as it was", () => {
    const raw = clone(cases.document) as unknown as Raw;
    for (const node of [...raw.manifest.pages.flatMap((page) => page.nodes), ...raw.components.flatMap((component) => component.nodes)]) delete node.accessibility;
    const parsed = parseDocumentJson(JSON.stringify(raw));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const text = toJson(parsed.value);
    expect(text).not.toMatch(/"accessibility"|"language"/);
    expect(computeRequiredFeatures(parsed.value)).not.toContain(EXPORT_READING_FEATURE);
  });

  it("is named by a document that uses a description, or a language of the project or of a page", () => {
    const bare = (change: (doc: Raw) => void) =>
      computeRequiredFeatures(
        load((raw) => {
          for (const node of [...raw.manifest.pages.flatMap((page) => page.nodes), ...raw.components.flatMap((component) => component.nodes)]) delete node.accessibility;
          change(raw);
        }),
      );
    expect(computeRequiredFeatures(load())).toContain(EXPORT_READING_FEATURE);
    expect(bare((raw) => (raw.manifest.language = "pl"))).toContain(EXPORT_READING_FEATURE);
    expect(bare((raw) => (raw.manifest.pages[1]!.language = "pl"))).toContain(EXPORT_READING_FEATURE);
    expect(bare((raw) => (raw.components[0]!.nodes[1]!.accessibility = { alt: "A hill" }))).toContain(EXPORT_READING_FEATURE);
  });
});

describe("screen reader settings by command", () => {
  for (const item of cases.commands) {
    it(item.name, () => {
      const store = new DocumentStore({ document: load() });
      // "null removes" starts from a layer that has a record.
      run(store, [{ kind: "UpdateNode", id: { value: "card" }, patch: { accessibility: { label: "Before" } } }]);
      const before = toJson(store.current);
      const result = run(store, [{ kind: "UpdateNode", id: { value: item.target }, patch: { accessibility: item.accessibility as never } }]);
      expect(result.ok, result.ok ? "" : result.error.message).toBe(item.ok);
      if (!item.ok) return expect(toJson(store.current)).toBe(before);
      expect(stored(store.current, item.target)).toEqual(("kept" in item && item.kept) || undefined);
    });
  }

  for (const item of cases.set_language) {
    it(item.name, () => {
      const store = new DocumentStore({ document: load() });
      const before = toJson(store.current);
      const operation: Operation = {
        kind: "SetLanguage",
        ...("page_id" in item && item.page_id ? { page_id: { value: item.page_id } } : {}),
        language: item.language,
      };
      const result = run(store, [operation]);
      expect(result.ok, result.ok ? "" : result.error.message).toBe(item.ok);
      if (!item.ok) return expect(toJson(store.current)).toBe(before);
      const where = () => ("page_id" in item && item.page_id ? wire(store.current).manifest.pages[1]! : wire(store.current).manifest);
      expect(where().language).toBe(item.language);
      // Taking the choice back removes the key.
      expect(run(store, [{ ...operation, language: null }]).ok).toBe(true);
      expect("language" in where()).toBe(false);
    });
  }

  it("takes one undo step for a description and one for a language", () => {
    const store = new DocumentStore({ document: load() });
    const before = unstamped(store.current);
    run(store, [{ kind: "UpdateNode", id: { value: "photo" }, patch: { accessibility: { alt: "A lake" } } }]);
    store.undo({ actor: { ...owner, scopes: [...owner.scopes] } });
    expect(unstamped(store.current)).toBe(before);
    run(store, [{ kind: "SetLanguage", language: "pl" }]);
    store.undo({ actor: { ...owner, scopes: [...owner.scopes] } });
    expect(unstamped(store.current)).toBe(before);
  });
});

describe("what an instance says (export.reading.1)", () => {
  for (const item of cases.detach) {
    it(item.name, () => {
      const document = load((raw) => {
        const instance = raw.manifest.pages[0]!.nodes.find((node) => node.id === item.instance)!;
        if (item.own) instance.accessibility = item.own;
        else delete instance.accessibility;
        if ("swap" in item && item.swap) instance.overrides = { icon: { icon: item.swap, drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [{ id: "c1", p0: { x: 3, y: 3 }, p1: { x: 21, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 } }] } };
      });
      // The same before it is detached, and after.
      expect(shownAccessibility(document, nodeOf(document, item.instance))).toEqual(item.kept);
      const store = new DocumentStore({ document });
      const result = run(store, [{ kind: "DetachInstance", instance_id: { value: item.instance } }]);
      expect(result.ok, result.ok ? "" : result.error.message).toBe(true);
      expect(stored(store.current, item.instance)).toEqual(item.kept);
    });
  }

  it("detaches the layers inside with their descriptions", () => {
    const document = load();
    const detached = buildDetachedSubtree(document, nodeOf(document, "one"), new Set());
    expect(detached.ok && detached.children.map((node) => node.accessibility)).toEqual([{ alt: "A mountain" }]);
  });

  it("carries the fields into a published release", () => {
    const store = new DocumentStore({ document: load() });
    expect(run(store, [{ kind: "PublishLibraryRelease", version: "1.0.0" }]).ok).toBe(true);
    expect(store.current.library!.releases[0]!.components[0]!.nodes[1]!.accessibility).toEqual({ alt: "A mountain" });
    expect(computeRequiredFeatures(store.current)).toContain(EXPORT_READING_FEATURE);
  });
});

describe("a picture changed on an instance", () => {
  const swapped = { icon: { icon: { set: "lucide", name: "bell", version: "1", license: "ISC" }, drawing_box: { width: 24, height: 24, line_width: 2 }, curves: [] } };
  const lens = (change: Record<string, unknown>) => load((raw) => Object.assign(raw.manifest.pages[0]!.nodes.find((node) => node.id === "lens")!, change));
  const ids = (before: Document, after: Document) => lostDescriptions(before, after).map((id) => id.value);

  it("names the instance that now needs a description of its own", () => {
    expect(ids(load(), lens({ overrides: swapped }))).toEqual(["lens"]);
    // Also one that arrives with another drawing.
    const without = load((raw) => {
      const page = raw.manifest.pages[0]!;
      page.nodes = page.nodes.filter((node) => node.id !== "lens");
      page.ordered_root_ids = page.ordered_root_ids.filter((id) => id !== "lens");
    });
    expect(ids(without, lens({ overrides: swapped }))).toEqual(["lens"]);
  });

  it("names one that loses the label of the component's icon (icons.1)", () => {
    const labelled = (change: Record<string, unknown>) => load((raw) => {
      const id = raw.manifest.pages[0]!.nodes.find((node) => node.id === "lens")!.component_ref;
      const component = raw.components.find((item) => item.id === id)!;
      const root = component.nodes[0]!;
      delete root.accessibility;
      (root.icon as { label?: string }).label = "Search";
      Object.assign(raw.manifest.pages[0]!.nodes.find((node) => node.id === "lens")!, change);
    });
    const before = labelled({});
    expect(ids(before, labelled({ overrides: swapped }))).toEqual(["lens"]);
    expect(ids(before, labelled({ overrides: swapped, accessibility: { label: "Alerts" } }))).toEqual([]);
    const own = { icon: { ...swapped.icon, icon: { ...swapped.icon.icon, label: "Alerts" } } };
    expect(ids(before, labelled({ overrides: own }))).toEqual([]);
    expect(ids(before, before)).toEqual([]);
  });

  it("names nothing when the instance has its own, keeps the drawing, is private or was already without one", () => {
    expect(ids(load(), lens({ overrides: swapped, accessibility: { label: "Alerts" } }))).toEqual([]);
    expect(ids(load(), load())).toEqual([]);
    expect(ids(load(), lens({ overrides: swapped, semantic_role: "private" }))).toEqual([]);
    expect(ids(lens({ overrides: swapped }), lens({ overrides: swapped }))).toEqual([]);
  });
});

describe("an instance over its component", () => {
  it.each([
    ["words of its own say that the picture is not decorative", { alt: "Our shop" }, { decorative: true as const }, { alt: "Our shop" }],
    ["a label of its own too", { label: "Logo" }, { decorative: true as const, selected: true as const }, { label: "Logo", selected: true }],
    ["without words the component's choice stands", { selected: true as const }, { decorative: true as const }, { decorative: true, selected: true }],
    ["an instance may call a described picture decorative", { decorative: true as const }, { alt: "A face" }, { alt: "A face", decorative: true }],
  ])("%s", (_name, own, component, merged) => {
    expect(mergedAccessibility(own, component)).toEqual(merged);
  });
});

describe("a preview of a language change", () => {
  it.each([
    ["the project's", { kind: "SetLanguage", language: "de" }, ["doc"]],
    ["a page's", { kind: "SetLanguage", page_id: { value: "second" }, language: "de" }, ["second"]],
  ] as const)("names %s", (_name, operation, changed) => {
    const document = load();
    const store = new DocumentStore({ document });
    const operations = [structuredClone(operation) as unknown as Operation];
    if ("page_id" in operations[0]! && operations[0].page_id) operations[0].page_id = document.manifest.pages[1]!.id;
    const preview = store.previewBatch({ operations, expected_revision: store.getRevision() });
    if (!preview.ok) throw new Error(preview.error.message);
    const wanted = changed[0] === "doc" ? document.manifest.document_id.value : document.manifest.pages[1]!.id.value;
    expect(preview.value.diff.modified_ids.map((id) => id.value)).toEqual([wanted]);
  });
});

describe("what stays private", () => {
  it("withholds private and confidential layers, instances of them and everything inside", () => {
    const document = load();
    expect([...withheldLayerIds(document)].sort()).toEqual(cases.withheld.export);
    expect([...withheldLayerIds(document, { hidden: true })].sort()).toEqual(cases.withheld.agent);
  });
});

describe("screen reader settings travel with a layer", () => {
  const empty = (): Document => ({
    manifest: {
      format_version: 1, document_id: parseId("other-doc"), project_id: parseId("other-proj"), title: "Other",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("there"), name: "There", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [], components: [],
  });

  it.each([
    ["into the same project (copy and paste, duplicate)", () => load(), "page-1"],
    ["into another project", empty, "there"],
  ] as const)("%s", (_name, target, pageId) => {
    const from = load();
    const payload = serializeClipboard(from, from.manifest.pages[0]!.id, ["card", "one", "lens"]);
    const read = parseClipboardPayload(serializeClipboardPayload(payload));
    if (!read.ok) throw new Error(read.message);
    const into = target();
    let next = 0;
    const planned = planClipboardPaste({ document: into, pageId, payload: read.payload, idFactory: () => parseId(`copy-${next++}`) });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: into });
    const applied = run(store, planned.operations);
    expect(applied.ok, applied.ok ? "" : applied.error.message).toBe(true);
    const said = (id: string) => nodeOf(store.current, planned.id_map[id]!).accessibility;
    expect([said("face"), said("one"), said("lens")]).toEqual([{ alt: "A face" }, undefined, undefined]);
    // The components come along with their descriptions.
    expect(store.current.components.flatMap((component) => component.nodes.map((node) => node.accessibility)).filter(Boolean).slice(0, 2))
      .toEqual([{ label: "Card" }, { alt: "A mountain" }]);
    expect(computeRequiredFeatures(store.current)).toContain(EXPORT_READING_FEATURE);
  });

  it("stays behind when only the style is copied", () => {
    expect(JSON.stringify(copyNodeStyle(nodeOf(load(), "face")))).not.toContain("A face");
  });

  it("is refused in a clipboard when it does not fit", () => {
    const document = load();
    const payload = serializeClipboard(document, document.manifest.pages[0]!.id, ["card"]);
    const text = serializeClipboardPayload(payload).replace('"A face"', "5");
    expect(parseClipboardPayload(text)).toMatchObject({ ok: false, reason: "invalid" });
  });
});
