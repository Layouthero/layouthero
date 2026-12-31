import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/page-structure-cases.json";
import {
  DocumentStore, buildDetachedSubtree, computeRequiredFeatures, copyNodeStyle, parseClipboardPayload, parseDocumentJson, parseId,
  planClipboardPaste, serializeClipboard, serializeClipboardPayload, toJson, type Document, type Node, type Operation,
} from "./index";
import { askedTag, controlRole, tagsFor, EXPORT_ELEMENTS_FEATURE } from "./elements";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The document of the cases, with `change` applied to its wire form. */
function load(change?: (doc: typeof cases.document) => void): Document {
  const raw = clone(cases.document);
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

const stored = (document: Document, id: string): unknown => {
  const raw = JSON.parse(toJson(document)) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
  return raw.manifest.pages.flatMap((page) => page.nodes).find((node) => node.id === id)?.element;
};

const run = (store: DocumentStore, operations: Operation[]) =>
  store.applyBatch(
    { expected_revision: store.current.manifest.revision, operations },
    { id: "me", kind: "owner", scopes: ["write", "undo_redo"] },
  );

describe("element settings in a file (export.elements.1)", () => {
  for (const item of cases.load) {
    it(item.name, () => {
      // A card of its own, so that the layer of each case is of the kind it names.
      const raw = clone(cases.document) as unknown as { components: unknown[]; manifest: { pages: { ordered_root_ids: string[]; nodes: Record<string, unknown>[] }[] } };
      const base = raw.manifest.pages[0]!.nodes[0]!;
      const layer: Record<string, unknown> = {
        ...base,
        id: "probe",
        kind: item.kind,
        element: item.element,
        ...(item.kind === "text" ? { text: { characters: "a", font_id: "inter-regular-4.0", font_size: 16 } } : {}),
        ...(item.kind === "instance" ? { component_ref: "card-component" } : {}),
      };
      raw.manifest.pages[0]!.nodes = [layer];
      raw.manifest.pages[0]!.ordered_root_ids = ["probe"];
      const parsed = parseDocumentJson(JSON.stringify(raw));
      expect(parsed.ok, parsed.ok ? "" : parsed.error.message).toBe(item.ok);
      if (!parsed.ok) return;
      expect(stored(parsed.value, "probe")).toEqual(("kept" in item && item.kept) || undefined);
    });
  }
});

describe("element settings by command", () => {
  for (const item of cases.commands) {
    it(item.name, () => {
      const store = new DocumentStore({ document: load() });
      // "null removes" starts from a layer that has a record.
      run(store, [{ kind: "UpdateNode", id: { value: "card" }, patch: { element: { tag: "section" } } }]);
      const before = toJson(store.current);
      const result = run(store, [{ kind: "UpdateNode", id: { value: item.target }, patch: { element: item.element as never } }]);
      expect(result.ok, result.ok ? "" : result.error.message).toBe(item.ok);
      if (!item.ok) return expect(toJson(store.current)).toBe(before);
      expect(stored(store.current, item.target)).toEqual(("kept" in item && item.kept) || undefined);
    });
  }

  it("is one undo step", () => {
    const store = new DocumentStore({ document: load() });
    const before = toJson(store.current).replace(/"revision":\d+,/, "").replace(/"updated_at":"[^"]*",?/, "");
    run(store, [{ kind: "UpdateNode", id: { value: "title" }, patch: { element: { tag: "h1" } } }]);
    store.undo({ actor: { id: "me", kind: "owner", scopes: ["write", "undo_redo"] } });
    expect(toJson(store.current).replace(/"revision":\d+,/, "").replace(/"updated_at":"[^"]*",?/, "")).toBe(before);
  });

  it("is refused by CreateNode when the tag does not fit", () => {
    const store = new DocumentStore({ document: load() });
    const node = { ...nodeOf(store.current, "photo"), id: { value: "second" }, element: { tag: "nav" as const } };
    const result = run(store, [{ kind: "CreateNode", node, page_id: { value: "page-1" } }]);
    expect(result.ok).toBe(false);
  });
});

describe("the required feature", () => {
  it("is named when a layer or a component holds a record", () => {
    expect(computeRequiredFeatures(load())).toContain(EXPORT_ELEMENTS_FEATURE);
    expect(toJson(load())).toContain(`"${EXPORT_ELEMENTS_FEATURE}"`);
  });

  it("is not named without one, and the file keeps its bytes", () => {
    const plain = load((doc) => {
      delete (doc.components[0]!.nodes[0] as { element?: unknown }).element;
    });
    expect(computeRequiredFeatures(plain)).not.toContain(EXPORT_ELEMENTS_FEATURE);
    const text = toJson(plain);
    expect(text).not.toContain("element");
    const again = parseDocumentJson(text);
    expect(again.ok && toJson(again.value)).toBe(text);
  });
});

describe("tags", () => {
  it("lists what each kind takes", () => {
    expect(tagsFor("text")).toEqual(["p", "h1", "h2", "h3", "h4", "h5", "h6", "span", "blockquote", "li", "button", "a"]);
    expect(tagsFor("frame")).toEqual(["div", "section", "article", "nav", "main", "header", "footer", "aside", "figure", "ul", "ol", "li", "form", "button", "a"]);
    expect(tagsFor("group")).toEqual(tagsFor("frame"));
    expect(tagsFor("rect")).toEqual([]);
    expect(tagsFor("image")).toEqual([]);
  });

  it("lets the tag win over the role, which stays", () => {
    const title = { ...nodeOf(load(), "title"), element: { tag: "h1" as const } };
    expect(askedTag(title)).toBe("h1");
    expect(askedTag(nodeOf(load(), "title"))).toBe("h2");
    expect(askedTag(nodeOf(load(), "card"))).toBeUndefined();
    expect(askedTag({ semantic_role: "private" })).toBeUndefined();
  });

  it("takes a layer tagged as a button or a link for a control", () => {
    expect(controlRole({ element: { tag: "button" }, semantic_role: null })).toBe("button");
    expect(controlRole({ element: { tag: "a" }, semantic_role: null })).toBe("link");
    expect(controlRole({ element: { tag: "div" }, semantic_role: "button" })).toBeNull();
    expect(controlRole({ semantic_role: "link" })).toBe("link");
    expect(controlRole({ element: { role: "tab" }, semantic_role: "textbox" })).toBe("textbox");
  });
});

describe("components", () => {
  it("gives a detached layer the values of the instance over those of the component, key by key", () => {
    const document = load((doc) => {
      (doc.manifest.pages[0]!.nodes[3] as { element?: unknown }).element = { tag: "li" };
    });
    const detached = buildDetachedSubtree(document, nodeOf(document, "one"), new Set());
    expect(detached.ok && detached.root.element).toEqual({ tag: "li", role: "group" });
  });

  it("keeps the component's record on a detached layer that has none of its own", () => {
    const document = load();
    const detached = buildDetachedSubtree(document, nodeOf(document, "one"), new Set());
    expect(detached.ok && detached.root.element).toEqual({ tag: "article", role: "group" });
  });

  it("does not copy the component's record onto a new instance", () => {
    const store = new DocumentStore({ document: load() });
    const result = run(store, [{ kind: "CreateInstance", id: { value: "two" }, component_id: { value: "card-component" }, page_id: { value: "page-1" } }]);
    expect(result.ok).toBe(true);
    expect(nodeOf(store.current, "two").element).toBeUndefined();
  });

  it("carries the record into a published release", () => {
    const store = new DocumentStore({ document: load() });
    expect(run(store, [{ kind: "PublishLibraryRelease", version: "1.0.0" }]).ok).toBe(true);
    expect(store.current.library!.releases[0]!.components[0]!.nodes[0]!.element).toEqual({ tag: "article", role: "group" });
  });
});

describe("element settings travel with a layer", () => {
  const source = (): Document => {
    const store = new DocumentStore({ document: load() });
    const result = run(store, [
      { kind: "UpdateNode", id: parseId("card"), patch: { element: { tag: "nav", role: "tablist" } } },
      { kind: "UpdateNode", id: parseId("title"), patch: { element: { tag: "h3" } } },
      { kind: "UpdateNode", id: parseId("one"), patch: { element: { tag: "section" } } },
    ]);
    if (!result.ok) throw new Error(result.error.message);
    return store.current;
  };
  const empty = (): Document => ({
    manifest: {
      format_version: 1, document_id: parseId("other-doc"), project_id: parseId("other-proj"), title: "Other",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("there"), name: "There", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [], components: [],
  });

  it.each([
    ["into the same project (copy and paste, duplicate)", source, (document: Document) => document.manifest.pages[0]!.id.value],
    ["into another project", empty, () => "there"],
  ] as const)("%s", (_name, target, pageOf) => {
    const from = source();
    const page = from.manifest.pages[0]!;
    const payload = serializeClipboard(from, page.id, ["card", "title", "one"]);
    const read = parseClipboardPayload(serializeClipboardPayload(payload));
    if (!read.ok) throw new Error(read.message);
    const into = target();
    let next = 0;
    const planned = planClipboardPaste({ document: into, pageId: pageOf(into), payload: read.payload, idFactory: () => parseId(`copy-${next++}`) });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: into });
    const applied = run(store, planned.operations);
    expect(applied.ok, applied.ok ? "" : applied.error.message).toBe(true);
    const element = (id: string) => nodeOf(store.current, planned.id_map[id]!).element;
    expect([element("card"), element("title"), element("one")]).toEqual([{ tag: "nav", role: "tablist" }, { tag: "h3" }, { tag: "section" }]);
    // The card of the component comes along with its record.
    expect(store.current.components[0]!.nodes[0]!.element).toEqual({ tag: "article", role: "group" });
    expect(computeRequiredFeatures(store.current)).toContain(EXPORT_ELEMENTS_FEATURE);
  });

  it("stays behind when only the style is copied", () => {
    const document = source();
    const style = copyNodeStyle(nodeOf(document, "title"));
    expect(JSON.stringify(style)).not.toContain("element");
  });

  it("is refused in a clipboard when its words are not known", () => {
    const document = source();
    const payload = serializeClipboard(document, document.manifest.pages[0]!.id, ["title"]);
    const text = serializeClipboardPayload(payload).replaceAll('"h3"', '"h9"');
    expect(parseClipboardPayload(text)).toMatchObject({ ok: false, reason: "invalid" });
  });
});

describe("detaching an instance with a record (export.elements.1)", () => {
  for (const item of cases.detach) {
    it(item.name, () => {
      const document = load((doc) => {
        const raw = doc as unknown as { components: { nodes: Record<string, unknown>[] }[]; manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
        raw.components[0]!.nodes[0]!.element = item.component;
        raw.manifest.pages[0]!.nodes.find((node) => node.id === "one")!.element = item.instance;
      });
      const store = new DocumentStore({ document });
      expect(run(store, [{ kind: "DetachInstance", instance_id: { value: "one" } }]).ok).toBe(true);
      expect(stored(store.current, "one")).toEqual(item.kept);
    });
  }
});
