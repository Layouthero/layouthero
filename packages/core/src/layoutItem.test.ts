import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  computeRequiredFeatures,
  fromJson,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type Node,
  type Operation,
  type Page,
} from "./index";
import { alignSelfError, keepsSpaceError, layoutItemSetError, marginError, normalizedKeepsSpace, normalizedMargin, normalizedSizeRel, nodeUsesLayoutItem, sizeRelError } from "./layoutItem";
import { planClipboardPaste, serializeClipboard } from "./clipboard";

const pad = { top: 0, right: 0, bottom: 0, left: 0 };

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  };
}

function documentWith(nodes: Node[]): Document {
  const page: Page = { id: parseId("page"), name: "Page", nodes, ordered_root_ids: [nodes[0]!.id] };
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [page], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}

function rowDocument(child: Partial<Node> = {}): Document {
  const parent = node("root", {
    kind: "frame", children: [parseId("child")],
    layout: { kind: "row", gap: 8, padding: pad, align: "start" },
    geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, size_mode: ["fixed", "fixed"],
  });
  return documentWith([parent, node("child", { parent_id: parseId("root"), ...child })]);
}

const apply = (store: DocumentStore, operations: Operation[]) =>
  store.applyBatch({ expected_revision: store.getRevision(), operations });

describe("align_self validation", () => {
  it.each(["start", "center", "end", "baseline"] as const)("accepts %s", (value) => {
    expect(alignSelfError({ align_self: value }, "node child")).toBeNull();
  });
  it.each([undefined, null] as const)("accepts %s as absent", (value) => {
    expect(alignSelfError({ align_self: value }, "node child")).toBeNull();
  });
  it.each(["justify", "stretch", 1, true] as const)("refuses %s", (value) => {
    expect(alignSelfError({ align_self: value }, "node child")).toContain("align_self");
  });
  it("refuses a bad value in a stored document", () => {
    const doc = rowDocument({ align_self: "justify" as never });
    expect(validateStrict(doc).ok).toBe(false);
  });
});

describe("align_self in files", () => {
  it("writes the field only when used and declares layout.item.1", () => {
    const withAlign = rowDocument({ align_self: "end" });
    expect(validateStrict(withAlign).ok).toBe(true);
    expect(computeRequiredFeatures(withAlign)).toContain("layout.item.1");
    expect(JSON.parse(toJson(withAlign)).manifest.pages[0].nodes[1]).toMatchObject({ align_self: "end" });
    const plain = rowDocument();
    expect(computeRequiredFeatures(plain)).not.toContain("layout.item.1");
    expect(JSON.parse(toJson(plain)).manifest.pages[0].nodes[1]).not.toHaveProperty("align_self");
    // The wire form reads back to the same node.
    expect(fromJson(toJson(withAlign)).manifest.pages[0].nodes[1]).toMatchObject({ align_self: "end" });
  });
  it("detects the field in a width range", () => {
    expect(nodeUsesLayoutItem({ width_overrides: [{ range_ids: ["r"], set: { align_self: "center" } }] })).toBe(true);
    expect(nodeUsesLayoutItem({ align_self: null })).toBe(false);
  });
});

describe("margin validation", () => {
  it("accepts whole and decimal numbers, and missing sides", () => {
    expect(marginError({ margin: { top: 4, left: 8.5 } }, "node child")).toBeNull();
    expect(marginError({ margin: { left: -1000, right: 1000 } }, "node child")).toBeNull();
    expect(marginError({ margin: undefined }, "node child")).toBeNull();
    expect(marginError({ margin: null }, "node child")).toBeNull();
  });
  it("refuses out-of-range, non-number and unknown sides", () => {
    expect(marginError({ margin: { top: 1000.5 } }, "node child")).toContain("margin");
    expect(marginError({ margin: { top: "4" } }, "node child")).toContain("margin");
    expect(marginError({ margin: { middle: 1 } }, "node child")).toContain("margin");
    expect(marginError({ margin: { top: Number.NaN } }, "node child")).toContain("margin");
  });
  it("normalises to the non-zero sides, or nothing when all four are 0", () => {
    expect(normalizedMargin({ top: 4, right: 0, bottom: 0, left: 0 })).toEqual({ top: 4 });
    expect(normalizedMargin({})).toBeUndefined();
    expect(normalizedMargin({ top: 0, left: -2.5 })).toEqual({ left: -2.5 });
    expect(normalizedMargin(undefined)).toBeUndefined();
  });
  it("stores the field only when used, and never all four 0", () => {
    const withMargin = rowDocument({ margin: { top: 4, left: 8 } });
    expect(validateStrict(withMargin).ok).toBe(true);
    expect(computeRequiredFeatures(withMargin)).toContain("layout.item.1");
    expect(JSON.parse(toJson(withMargin)).manifest.pages[0].nodes[1]).toMatchObject({ margin: { top: 4, left: 8 } });
    expect(fromJson(toJson(withMargin)).manifest.pages[0].nodes[1]).toMatchObject({ margin: { top: 4, left: 8 } });
    expect(normalizedMargin({ top: 0, right: 0, bottom: 0, left: 0 })).toBeUndefined();
  });
  it("sets and clears margin through SetLayoutItem in one undo step", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { margin: { left: 10, right: 6 } } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ margin: { left: 10, right: 6 } });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { margin: { top: 4, right: 0, bottom: 0, left: 0 } } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ margin: { top: 4 } });
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ margin: { left: 10, right: 6 } });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { margin: null } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).not.toHaveProperty("margin");
  });
  it("refuses an all-zero margin set", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { margin: { top: 0, left: 0 } } }]).ok).toBe(false);
  });
});

describe("keeps_space validation", () => {
  it("accepts true and absent, refuses anything else", () => {
    expect(keepsSpaceError({ keeps_space: true }, "node child")).toBeNull();
    expect(keepsSpaceError({ keeps_space: undefined }, "node child")).toBeNull();
    expect(keepsSpaceError({ keeps_space: false }, "node child")).toBeNull();
    expect(keepsSpaceError({ keeps_space: "yes" }, "node child")).toContain("keeps_space");
    expect(normalizedKeepsSpace(true)).toBe(true);
    expect(normalizedKeepsSpace(false)).toBeUndefined();
    expect(normalizedKeepsSpace(undefined)).toBeUndefined();
  });
  it("stores the field only when true", () => {
    const kept = rowDocument({ visible: false, keeps_space: true });
    expect(validateStrict(kept).ok).toBe(true);
    expect(computeRequiredFeatures(kept)).toContain("layout.item.1");
    expect(JSON.parse(toJson(kept)).manifest.pages[0].nodes[1]).toMatchObject({ keeps_space: true });
    const plain = rowDocument({ visible: false });
    expect(computeRequiredFeatures(plain)).not.toContain("layout.item.1");
    expect(JSON.parse(toJson(plain)).manifest.pages[0].nodes[1]).not.toHaveProperty("keeps_space");
  });
  it("sets and clears through SetLayoutItem in one undo step", () => {
    const store = new DocumentStore({ document: rowDocument({ visible: false }) });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { keeps_space: true } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ keeps_space: true });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { keeps_space: false } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).not.toHaveProperty("keeps_space");
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ keeps_space: true });
  });
});

describe("layout item fields travel with layers", () => {
  it("survive a copy and paste into another auto layout", () => {
    const source = node("child", {
      parent_id: parseId("root-a"), visible: false, keeps_space: true, align_self: "end", margin: { left: 10, top: 4 },
      size_rel: { width: { percent: 50, of: "parent" } },
    });
    const rowFrame = (id: string, children: Node[]) => node(id, {
      kind: "frame", children: children.map((child) => child.id),
      layout: { kind: "row", gap: 8, padding: pad, align: "start" },
      geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, size_mode: ["fixed", "fixed"],
    });
    const document: Document = {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
        pages: [{ id: parseId("page"), name: "Page", nodes: [rowFrame("root-a", [source]), rowFrame("root-b", []), source], ordered_root_ids: [parseId("root-a"), parseId("root-b")] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    };
    const payload = serializeClipboard(document, "page", ["child"]);
    const store = new DocumentStore({ document });
    let next = 0;
    const planned = planClipboardPaste({
      document, pageId: "page", payload, parentId: "root-b", mode: "in-place",
      zoom: 1, idFactory: () => ({ value: `pasted-${++next}` }),
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations }).ok).toBe(true);
    const pasted = store.getDocument().manifest.pages[0].nodes.find((item) => item.id.value === planned.root_ids[0]!.value)!;
    expect(pasted).toMatchObject({ visible: false, keeps_space: true, align_self: "end", margin: { left: 10, top: 4 }, size_rel: { width: { percent: 50, of: "parent" } } });
  });
});

describe("SetLayoutItem for align_self", () => {
  it("sets, changes and clears the field in one undo step", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { align_self: "center" } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ align_self: "center" });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { align_self: "end" } }]).ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ align_self: "center" });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { align_self: null } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).not.toHaveProperty("align_self");
  });
  it("refuses unknown keys, empty sets and bad values", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { baseline: true } as never }]).ok).toBe(false);
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: {} }]).ok).toBe(false);
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { align_self: "justify" as never } }]).ok).toBe(false);
    expect(layoutItemSetError({ align_self: "center", other: 1 }, "set")).toContain("other");
  });
  it("refuses a locked layer and a layer that is no item of an auto layout", () => {
    const locked = new DocumentStore({ document: rowDocument({ locked: true }) });
    const lockedResult = apply(locked, [{ kind: "SetLayoutItem", id: parseId("child"), set: { align_self: "center" } }]);
    expect(lockedResult.ok).toBe(false);
    if (!lockedResult.ok) expect(lockedResult.error.code).toBe("LOCKED");
    const free = new DocumentStore({ document: documentWith([node("lonely")]) });
    const freeResult = apply(free, [{ kind: "SetLayoutItem", id: parseId("lonely"), set: { align_self: "center" } }]);
    expect(freeResult.ok).toBe(false);
    if (!freeResult.ok) {
      expect(freeResult.error.code).toBe("VALIDATION");
      expect(freeResult.error.message).toContain("not an item of a row, column, wrapping or grid auto layout");
    }
  });
});

describe("layout baseline", () => {
  const baselineRow = () =>
    documentWith([
      node("root", {
        kind: "frame", children: [parseId("child")],
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, size_mode: ["fixed", "fixed"],
      }),
      node("child", { parent_id: parseId("root") }),
    ]);

  it("stores baseline only when true and declares layout.item.1", () => {
    const doc = baselineRow();
    expect(validateStrict(doc).ok).toBe(true);
    expect(computeRequiredFeatures(doc)).toContain("layout.item.1");
    expect(JSON.parse(toJson(doc)).manifest.pages[0].nodes[0]).toMatchObject({ layout: { row: { baseline: true } } });
    expect(fromJson(toJson(doc)).manifest.pages[0].nodes[0]).toMatchObject({
      layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
    });
    const plain = rowDocument();
    expect(JSON.parse(toJson(plain)).manifest.pages[0].nodes[0].layout.row).not.toHaveProperty("baseline");
    expect(nodeUsesLayoutItem({ layout: { kind: "row", baseline: true } })).toBe(true);
    expect(nodeUsesLayoutItem({ layout: { kind: "row" } })).toBe(false);
  });

  it("keeps baseline when the layout kind changes, without effect in a column", () => {
    const store = new DocumentStore({ document: baselineRow() });
    expect(apply(store, [{ kind: "SetLayout", id: parseId("root"), layout: { kind: "column", gap: 4, padding: pad, align: "center" } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[0].layout).toMatchObject({ kind: "column", baseline: true });
    expect(apply(store, [{ kind: "SetLayout", id: parseId("root"), layout: { kind: "none" } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[0].layout).toEqual({ kind: "none" });
  });

  it("sets align_self baseline through SetLayoutItem in one undo step", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { align_self: "baseline" } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ align_self: "baseline" });
    store.undo();
    expect(store.getDocument().manifest.pages[0].nodes[1]).not.toHaveProperty("align_self");
  });
});

describe("size_rel validation", () => {
  it("can be taken away also where nothing could give a percent: from a layer of the page itself", () => {
    const store = new DocumentStore({ document: rowDocument() });
    const root = store.getDocument().manifest.pages[0].nodes.find((node) => !node.parent_id)!;
    const set = (size_rel: Node["size_rel"]) => apply(store, [{ kind: "SetLayoutItem", id: root.id, set: { size_rel } }]).ok;
    expect(set(null)).toBe(true);
    expect(set({ width: { percent: 50, of: "parent" } })).toBe(false);
  });

  it("accepts a percent of the parent or of the main frame, on one or both axes", () => {
    expect(sizeRelError({ size_rel: { width: { percent: 50, of: "parent" } } }, "node child")).toBeNull();
    expect(sizeRelError({ size_rel: { height: { percent: 1000, of: "main_frame" } } }, "node child")).toBeNull();
    expect(sizeRelError({ size_rel: { width: { percent: 0, of: "parent" }, height: { percent: 25.5, of: "parent" } } }, "node child")).toBeNull();
  });
  it.each([
    { width: { percent: 1001, of: "parent" } },
    { width: { percent: -1, of: "parent" } },
    { width: { percent: Number.NaN, of: "parent" } },
    { width: { percent: 50, of: "root" } },
    { width: { percent: 50 } },
    { width: { of: "parent" } },
    { width: null },
    { other: { percent: 50, of: "parent" } },
  ] as const)("refuses %j", (size_rel) => {
    expect(sizeRelError({ size_rel }, "node child")).toContain("size_rel");
  });
  it("normalizes an empty object and a missing axis away", () => {
    expect(normalizedSizeRel({})).toBeUndefined();
    expect(normalizedSizeRel({ width: { percent: 50, of: "parent" } })).toEqual({ width: { percent: 50, of: "parent" } });
    expect(normalizedSizeRel(null)).toBeUndefined();
    expect(normalizedSizeRel(undefined)).toBeUndefined();
  });
  it("declares layout.item.1 when used", () => {
    expect(nodeUsesLayoutItem({ size_rel: { width: { percent: 50, of: "parent" } } })).toBe(true);
    expect(nodeUsesLayoutItem({})).toBe(false);
  });
  it("round-trips through the wire and keeps format_version 1", () => {
    const doc = rowDocument({ size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 25, of: "main_frame" } } });
    expect(validateStrict(doc).ok).toBe(true);
    const parsed = JSON.parse(toJson(doc));
    expect(parsed.manifest.format_version).toBe(1);
    expect(parsed.manifest.pages[0].nodes[1]).toMatchObject({ size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 25, of: "main_frame" } } });
    expect(fromJson(toJson(doc)).manifest.pages[0].nodes[1]).toMatchObject({ size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 25, of: "main_frame" } } });
    expect(computeRequiredFeatures(doc)).toContain("layout.item.1");
  });
});

describe("SetLayoutItem for size_rel", () => {
  it("sets, changes and clears the field in one undo step", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { width: { percent: 50, of: "parent" } } } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ size_rel: { width: { percent: 50, of: "parent" } } });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { height: { percent: 25, of: "main_frame" } } } }]).ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).toMatchObject({ size_rel: { width: { percent: 50, of: "parent" } } });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: null } }]).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0].nodes[1]).not.toHaveProperty("size_rel");
  });
  it("refuses a root layer and bad values", () => {
    const store = new DocumentStore({ document: rowDocument() });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("root"), set: { size_rel: { width: { percent: 50, of: "parent" } } } }]).ok).toBe(false);
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { width: { percent: 1001, of: "parent" } } } }]).ok).toBe(false);
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: {} } }]).ok).toBe(false);
  });
  it("refuses outside auto layout when the parent hugs that axis", () => {
    const hugParent = documentWith([
      node("root", {
        kind: "frame", children: [parseId("child")], layout: { kind: "none" },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 }, size_mode: ["hug", "fixed"],
      }),
      node("child", { parent_id: parseId("root") }),
    ]);
    const store = new DocumentStore({ document: hugParent });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { width: { percent: 50, of: "parent" } } } }]).ok).toBe(false);
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { height: { percent: 50, of: "parent" } } } }]).ok).toBe(true);
  });
  it("allows size_rel alone on an instance, and no other field", () => {
    const store = new DocumentStore({ document: rowDocument({ kind: "instance" }) });
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { width: { percent: 50, of: "parent" } } } }]).ok).toBe(true);
    expect(apply(store, [{ kind: "SetLayoutItem", id: parseId("child"), set: { size_rel: { width: { percent: 50, of: "parent" } }, align_self: "center" } }]).ok).toBe(false);
  });
});
