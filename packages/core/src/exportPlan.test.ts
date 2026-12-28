import { describe, expect, it } from "vitest";
import {
  computeRequiredFeatures,
  copyNodeStyle,
  DocumentStore,
  EXPORT_SETTINGS_FEATURE,
  exportRowsOf,
  FORMAT_VERSION,
  parseClipboardPayload,
  parseId,
  planClipboardPaste,
  planExportAll,
  resolveInstance,
  serializeClipboard,
  serializeClipboardPayload,
  withoutWithheld,
  type Document,
  type ExportRow,
  type Node,
  type Operation,
} from "./index";

const id = parseId;
const PAGE = id("page-1");

function node(name: string, parent: string | null = null, extra: Partial<Node> = {}): Node {
  return {
    id: id(name), kind: "rect", name, parent_id: parent ? id(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
    ...extra,
  };
}
const create = (name: string, parent: string | null = null, extra: Partial<Node> = {}): Operation =>
  ({ kind: "CreateNode", node: node(name, parent, extra), page_id: PAGE });
const rows = (target: string, ...list: ExportRow[]): Operation => ({ kind: "UpdateNode", id: id(target), patch: { export_settings: list } });
const area = (name: string, ...list: ExportRow[]): Operation[] => [
  { kind: "CreateExportArea", page_id: PAGE, id: id(name), name, rect: { x: 0, y: 0, width: 50, height: 50 } },
  { kind: "UpdateExportArea", page_id: PAGE, id: id(name), patch: { export_settings: list } },
];
const component = (name: string, extra: Partial<Node> = {}, children: Node[] = []): Operation => ({
  kind: "CreateComponent",
  component: {
    id: id(name), name, root_node_id: id(`${name}-root`), overrides_whitelist: ["name", "visible"],
    nodes: [node(`${name}-root`, null, { kind: "frame", children: children.map((child) => child.id), ...extra }), ...children],
  },
});
const instance = (name: string, of: string): Operation => ({ kind: "CreateInstance", id: id(name), component_id: id(of), page_id: PAGE });

const EMPTY: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("proj"), title: "Plan",
    created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
    pages: [{ id: PAGE, name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [],
  components: [],
};

function build(operations: Operation[], from: Document = EMPTY): Document {
  const store = new DocumentStore({ document: from });
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(`${operation.kind}: ${result.error.message}`);
  }
  return store.getDocument();
}
const listed = (document: Document, choice?: Parameters<typeof planExportAll>[1]) =>
  planExportAll(document, choice).map((entry) => [entry.id, entry.row, entry.path, ...(entry.missing ? [entry.missing] : [])]);

describe("what Export all makes", () => {
  const document = build([
    create("screen", null, { kind: "frame" }),
    create("icon", "screen", { name: "icons/Close" }),
    create("other", null, { name: "icons/Close" }),
    create("plain"),
    ...area("Header", { format: "jpg" }),
    rows("screen", { prefix: "a-" }),
    rows("icon", {}, { size: { by: "scale", value: 2 }, suffix: "@2x" }),
    rows("other", {}),
  ]);

  it("is every row of every layer, in the order of the tree, then of every area", () => {
    expect(listed(document)).toEqual([
      ["screen", 0, "a-screen.png"],
      ["icon", 0, "icons/Close.png"],
      ["icon", 1, "icons/Close@2x.png"],
      ["other", 0, "icons/Close-2.png"],
      ["Header", 0, "Header.jpg"],
    ]);
  });

  it("asks for the picture each row says", () => {
    const entry = planExportAll(document).find((item) => item.id === "icon" && item.row === 1)!;
    expect(entry.request).toEqual({
      page_id: "page-1", source: { kind: "layers", layer_ids: ["icon"] }, format: "png", size: { by: "scale", value: 2 },
      quality: 90, lossless: false, background: "transparent", resampling: "smooth", outside: true, frame_fill: true, trim: false,
    });
  });

  it("can be asked for some layers and areas only", () => {
    expect(listed(document, { ids: new Set(["other", "Header"]) })).toEqual([["other", 0, "icons/Close.png"], ["Header", 0, "Header.jpg"]]);
  });

  it("lists a hidden layer, and one inside a hidden frame, as missing", () => {
    const hidden = build([{ kind: "UpdateNode", id: id("screen"), patch: { visible: false } }], document);
    expect(listed(hidden).map((entry) => entry[3])).toEqual(["The layer is hidden.", "The layer is hidden.", "The layer is hidden.", undefined, undefined]);
  });

  it("is nothing for a design without rows", () => {
    expect(planExportAll(build([create("plain")]))).toEqual([]);
  });
});

describe("the rows of an instance", () => {
  const base = build([component("badge", { export_settings: [{ suffix: "-badge" }] }), instance("use", "badge")]);
  const use = (document: Document) => document.manifest.pages[0]!.nodes.find((item) => item.id.value === "use")!;

  it("are those of the root of its component, until it has its own", () => {
    expect(exportRowsOf(base, use(base))).toEqual([{ suffix: "-badge" }]);
    const own = build([rows("use", { suffix: "-use" })], base);
    expect(exportRowsOf(own, use(own))).toEqual([{ suffix: "-use" }]);
    expect(listed(own)).toEqual([["use", 0, "badge_Instance-use.png"]]);
  });

  it("are those of the published component while a library version is pinned", () => {
    const pinned = build(
      [
        { kind: "PublishLibraryRelease", version: "1.0.0" },
        { kind: "PinLibraryRelease", version: "1.0.0" },
        { kind: "UpdateComponent", id: id("badge"), patch: { nodes: [node("badge-root", null, { kind: "frame", export_settings: [{ suffix: "-later" }] })] } },
      ] as Operation[],
      base,
    );
    expect(exportRowsOf(pinned, use(pinned))).toEqual([{ suffix: "-badge" }]);
    expect(computeRequiredFeatures(pinned)).toContain(EXPORT_SETTINGS_FEATURE);
  });

  it("stay on the layers when it is detached", () => {
    const detached = build([{ kind: "DetachInstance", instance_id: id("use") }], base);
    const root = detached.manifest.pages[0]!.nodes.find((item) => item.parent_id === null)!;
    expect(root.export_settings).toEqual([{ suffix: "-badge" }]);
    const own = build([rows("use", { suffix: "-use" }), { kind: "DetachInstance", instance_id: id("use") }], base);
    expect(own.manifest.pages[0]!.nodes.find((item) => item.parent_id === null)!.export_settings).toEqual([{ suffix: "-use" }]);
  });
});

describe("copy and paste", () => {
  const source = build([create("card"), rows("card", { format: "webp" })]);

  it("takes the rows of a layer into another project", () => {
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source, "page-1", ["card"])));
    if (!parsed.ok) throw new Error(parsed.message);
    const target = build([], { ...EMPTY, manifest: { ...EMPTY.manifest, document_id: id("doc-2"), project_id: id("proj-2") } });
    const plan = planClipboardPaste({ document: target, pageId: "page-1", payload: parsed.payload });
    if (!plan.ok) throw new Error(plan.message);
    const pasted = build(plan.operations, target);
    expect(pasted.manifest.pages[0]!.nodes[0]!.export_settings).toEqual([{ format: "webp" }]);
    expect(computeRequiredFeatures(pasted)).toContain(EXPORT_SETTINGS_FEATURE);
  });

  it("does not take them with the style alone", () => {
    expect(JSON.stringify(copyNodeStyle(source.manifest.pages[0]!.nodes[0]!))).not.toContain("export_settings");
  });
});

describe("the required feature", () => {
  it("is named while there are rows or presets, and not after", () => {
    const named = (document: Document) => computeRequiredFeatures(document).includes(EXPORT_SETTINGS_FEATURE);
    const plain = build([create("card"), ...area("Header", {}).slice(0, 1)]);
    expect(named(plain)).toBe(false);
    const onLayer = build([rows("card", {})], plain);
    expect(named(onLayer)).toBe(true);
    expect(named(build([rows("card")], onLayer))).toBe(false);
    expect(named(build(area("Side", {}), plain))).toBe(true);
    expect(named(build([{ kind: "SetExportPresets", presets: [{ id: id("p"), name: "Web", rows: [{}] }] }], plain))).toBe(true);
  });
});

describe("what an agent may have", () => {
  const document = build([
    create("screen", null, { kind: "frame" }),
    create("open", "screen"),
    create("secret", "screen", { kind: "frame", semantic_role: "private" }),
    create("inside", "secret"),
    create("sealed", null, { semantic_role: "confidential" }),
    component("badge", { semantic_role: "private" }),
    instance("use", "badge"),
    rows("open", {}),
    rows("secret", {}),
    rows("inside", {}),
    rows("sealed", {}),
    rows("use", {}),
    ...area("Header", {}),
  ]);
  const { document: cleaned, withheld } = withoutWithheld(document);
  const at = (name: string) => cleaned.manifest.pages[0]!.nodes.find((item) => item.id.value === name)!;

  it("has no row and no paint of a private or confidential layer, or of anything in one", () => {
    expect([...withheld].filter((name) => !name.startsWith("badge")).sort()).toEqual(["inside", "sealed", "secret", "use"]);
    for (const name of ["secret", "inside", "sealed", "use"]) {
      expect(at(name).opacity, name).toBe(0);
      expect(at(name).export_settings, name).toBeUndefined();
    }
    expect(at("open").export_settings).toEqual([{}]);
    expect(listed(cleaned).map((entry) => entry[0])).toEqual(["open", "Header"]);
  });

  it("leaves a design without such layers as it is", () => {
    const plain = build([create("card"), rows("card", {})]);
    const result = withoutWithheld(plain);
    expect(result.withheld.size).toBe(0);
    expect(result.document).toEqual(plain);
  });

  it("does not show the outline of a layer through what it shapes", () => {
    const shaped = build([
      create("group", null, { kind: "group" }),
      create("outline", "group", { semantic_role: "private" }),
      create("image", "group"),
      { kind: "UpdateNode", id: id("image"), patch: { surface: { mask: { mask_id: "outline", kind: "alpha" } } } } as unknown as Operation,
      rows("image", {}),
    ]);
    const result = withoutWithheld(shaped);
    expect(result.withheld.has("image")).toBe(true);
    expect(planExportAll(result.document)).toEqual([]);
  });

  it("is not told of an instance that is private, or lies in a private layer, though its component has rows", () => {
    const placed = build([
      component("badge", { export_settings: [{}] }),
      create("vault", null, { kind: "frame", semantic_role: "confidential" }),
      instance("own", "badge"),
      instance("kept", "badge"),
      instance("shown", "badge"),
      { kind: "UpdateNode", id: id("own"), patch: { semantic_role: "private" } },
      { kind: "MoveNode", id: id("kept"), parent_id: id("vault"), index: 0 },
    ] as Operation[]);
    const result = withoutWithheld(placed);
    expect(planExportAll(result.document, { without: result.withheld }).map((entry) => entry.id)).toEqual(["shown"]);
  });

  it("cannot be shown a private layer of a component by what an instance overrides", () => {
    const badge: Operation = {
      kind: "CreateComponent",
      component: {
        id: id("badge"), name: "badge", root_node_id: id("badge-root"), overrides_whitelist: ["badge-note.opacity", "badge-note.text.characters"],
        nodes: [node("badge-root", null, { kind: "frame", children: [id("badge-note")] }), node("badge-note", "badge-root", { semantic_role: "private" })],
      },
    };
    const placed = build([badge, instance("use", "badge"), { kind: "SetOverride", instance_id: id("use"), key: "badge-note.opacity", value: 0.9 } as Operation]);
    const cleaned = withoutWithheld(placed).document;
    const use = cleaned.manifest.pages[0]!.nodes.find((item) => item.id.value === "use")!;
    const note = resolveInstance(cleaned, use).resolved_nodes.find((item) => item.template_node_id.value === "badge-note")!;
    expect(note.node.opacity).toBe(0);
  });

  it("cannot be shown such a layer by a variant of the component either", () => {
    const badge: Operation = {
      kind: "CreateComponent",
      component: {
        id: id("badge"), name: "badge", root_node_id: id("badge-root"), overrides_whitelist: [],
        variant_axes: [{ name: "state", values: ["plain", "open"], default_value: "plain" }],
        variants: [{ combination: { state: "plain" }, properties: {} }, { combination: { state: "open" }, properties: { "badge-note.opacity": 0.9 } }],
        nodes: [node("badge-root", null, { kind: "frame", children: [id("badge-note")] }), node("badge-note", "badge-root", { semantic_role: "private" })],
      },
    };
    const placed = build([badge, instance("use", "badge"), { kind: "SetInstanceVariant", instance_id: id("use"), variant: { state: "open" } } as Operation]);
    const cleaned = withoutWithheld(placed).document;
    const use = cleaned.manifest.pages[0]!.nodes.find((item) => item.id.value === "use")!;
    expect(resolveInstance(cleaned, use).resolved_nodes.find((item) => item.template_node_id.value === "badge-note")!.node.opacity).toBe(0);
  });

  it("lists an instance that its component or an override hides as hidden", () => {
    const hidden = build([
      component("badge", { export_settings: [{}] }),
      instance("use", "badge"),
      { kind: "SetOverride", instance_id: id("use"), key: "visible", value: false } as Operation,
    ]);
    expect(planExportAll(hidden).map((entry) => entry.missing)).toEqual(["The layer is hidden."]);
  });
});
