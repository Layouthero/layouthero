// 0.3.6 "change once" (C009): withFollowingComponents carries an UpdateComponent for a source that was in step.
import { describe, expect, it } from "vitest";
import { addedFeaturesOf } from "./addedFeatures";
import {
  DocumentStore,
  PINNED_FONT_ID,
  componentContractHash,
  componentLayerChanges,
  componentLayersFromSource,
  createLibraryRelease,
  parseId,
  withFollowingComponents,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "./index";

const node = (id: string, kind: Node["kind"], parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((c) => parseId(c)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...extra,
});

/** A component and its source on the page, in step: the source ids are `src-` plus the template ids. */
function componentWithSource(compId: string, layerCount = 2, extra: Partial<Component> = {}) {
  const rootId = `tpl-${compId}-root`;
  const layerIds = Array.from({ length: layerCount }, (_, i) => `tpl-${compId}-l${i}`);
  const component: Component = {
    id: parseId(compId), name: compId, root_node_id: parseId(rootId),
    nodes: [node(rootId, "frame", null, layerIds), ...layerIds.map((id) => node(id, "rect", rootId))],
    overrides_whitelist: [],
    ...extra,
  };
  // A source layer keeps the name of the template layer it stands for.
  const sourceNodes = [
    node(`src-${rootId}`, "frame", null, layerIds.map((id) => `src-${id}`), { name: rootId }),
    ...layerIds.map((id) => node(`src-${id}`, "rect", `src-${rootId}`, [], { name: id })),
  ];
  return { component, sourceNodes, rootId, layerIds };
}

function makeDocument(parts: Array<ReturnType<typeof componentWithSource>>): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page"), name: "Page",
        ordered_root_ids: parts.map((part) => parseId(`src-${part.rootId}`)),
        nodes: parts.flatMap((part) => part.sourceNodes),
      }],
    },
    tokens: [], components: parts.map((part) => part.component),
  };
}

const move = (id: string, x: number): Operation => ({
  kind: "UpdateNode", id: parseId(id),
  patch: { geometry: { x, y: 0, width: 40, height: 40, rotation: 0 } },
});

describe("withFollowingComponents", () => {
  it("carries an UpdateComponent when a source that was in step changes", () => {
    const part = componentWithSource("card");
    const document = makeDocument([part]);
    const batch = [move("src-tpl-card-l0", 12)];
    const { batch: followed, waiting } = withFollowingComponents(document, batch);
    expect(waiting).toEqual([]);
    expect(followed).toHaveLength(2);
    const update = followed[1] as Extract<Operation, { kind: "UpdateComponent" }>;
    expect(update.id.value).toBe("card");
    const moved = update.patch.nodes?.find((n) => n.id.value === "tpl-card-l0");
    expect(moved?.geometry.x).toBe(12);
    // The returned batch applies in one undo step, and the input is untouched.
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: 1, operations: followed }).ok).toBe(true);
    expect(store.getDocument().components[0]!.nodes.find((n) => n.id.value === "tpl-card-l0")?.geometry.x).toBe(12);
    expect(document.components[0]!.nodes.find((n) => n.id.value === "tpl-card-l0")?.geometry.x).toBe(0);
    expect(batch).toHaveLength(1);
  });

  it("follows a layer that leaves its source for another page, which the cut document does not hold", () => {
    const part = componentWithSource("card");
    const document = makeDocument([part]);
    document.manifest.pages.push({ id: parseId("other"), name: "Other", ordered_root_ids: [], nodes: [] });
    const { batch: followed, waiting } = withFollowingComponents(document, [
      { kind: "MoveNodeToPage", id: parseId("src-tpl-card-l1"), page_id: parseId("other") },
    ]);
    expect(waiting).toEqual([]);
    const update = followed[1] as Extract<Operation, { kind: "UpdateComponent" }>;
    expect(update.patch.nodes?.map((item) => item.id.value)).toEqual(["tpl-card-root", "tpl-card-l0"]);
  });

  it("does not follow a source that was already behind", () => {
    const part = componentWithSource("card");
    // The source already differs from the component before the batch.
    part.sourceNodes[1]!.geometry = { x: 9, y: 0, width: 40, height: 40, rotation: 0 };
    const document = makeDocument([part]);
    const { batch, waiting } = withFollowingComponents(document, [move("src-tpl-card-l1", 5)]);
    expect(batch).toHaveLength(1);
    expect(waiting).toEqual([{ component: parseId("card"), reason: "already-behind" }]);
  });

  it("does not follow a pinned component", () => {
    const part = componentWithSource("card");
    const document = makeDocument([part]);
    document.library = { pin: "1.0.0", releases: [createLibraryRelease("1.0.0", [part.component], null)] };
    const { batch, waiting } = withFollowingComponents(document, [move("src-tpl-card-l0", 5)]);
    expect(batch).toHaveLength(1);
    expect(waiting).toEqual([{ component: parseId("card"), reason: "pinned" }]);
  });

  it("does not follow when the author turns on update by hand", () => {
    const part = componentWithSource("card", 2, { update_by_hand: true });
    const document = makeDocument([part]);
    const { batch, waiting } = withFollowingComponents(document, [move("src-tpl-card-l0", 5)]);
    expect(batch).toHaveLength(1);
    expect(waiting).toEqual([{ component: parseId("card"), reason: "update-by-hand" }]);
  });

  it("does not follow a locked source layer", () => {
    const part = componentWithSource("card");
    part.sourceNodes[1]!.locked = true;
    const document = makeDocument([part]);
    const { waiting } = withFollowingComponents(document, [move("src-tpl-card-l0", 5)]);
    expect(waiting).toEqual([{ component: parseId("card"), reason: "locked" }]);
  });

  it("does not follow when the update would take a property away", () => {
    const part = componentWithSource("card");
    part.component.properties = [{ name: "label", type: "text", default: "Hi", target: "tpl-card-l0.paint" }];
    const document = makeDocument([part]);
    const { batch, waiting } = withFollowingComponents(document, [
      { kind: "DeleteNode", id: parseId("src-tpl-card-l0") },
    ]);
    expect(batch).toHaveLength(1);
    expect(waiting[0]?.component.value).toBe("card");
    expect(waiting[0]?.reason.startsWith("in-use")).toBe(true);
  });

  it("updates only the member of a set whose source changed", () => {
    const a = componentWithSource("card-a");
    const b = componentWithSource("card-b");
    const document = makeDocument([a, b]);
    document.component_sets = [{
      id: parseId("set-1"), name: "Cards",
      axes: [{ name: "tone", values: ["a", "b"], switch_on: "a" }],
      members: [
        { component_id: parseId("card-a"), values: ["a"] },
        { component_id: parseId("card-b"), values: ["b"] },
      ],
    }];
    const { batch, waiting } = withFollowingComponents(document, [move("src-tpl-card-a-l0", 3)]);
    expect(waiting).toEqual([]);
    const updates = batch.filter((op) => op.kind === "UpdateComponent");
    expect(updates.map((op) => (op as Extract<Operation, { kind: "UpdateComponent" }>).id.value)).toEqual(["card-a"]);
  });

  it("follows the inner component before the outer one", () => {
    const inner = componentWithSource("inner");
    const outer = componentWithSource("outer");
    // The outer source holds an instance of the inner component.
    outer.sourceNodes[0]!.children.push(parseId("src-tpl-outer-inst"));
    outer.sourceNodes.push(node("src-tpl-outer-inst", "instance", "src-tpl-outer-root", [], { component_ref: parseId("inner"), name: "tpl-outer-inst" }));
    outer.component.nodes[0]!.children.push(parseId("tpl-outer-inst"));
    outer.component.nodes.push(node("tpl-outer-inst", "instance", "tpl-outer-root", [], { component_ref: parseId("inner") }));
    const document = makeDocument([inner, outer]);
    const { batch, waiting } = withFollowingComponents(document, [
      move("src-tpl-outer-l0", 1),
      move("src-tpl-inner-l0", 2),
    ]);
    expect(waiting).toEqual([]);
    const updates = batch.filter((op) => op.kind === "UpdateComponent");
    expect(updates.map((op) => (op as Extract<Operation, { kind: "UpdateComponent" }>).id.value)).toEqual(["inner", "outer"]);
  });

  it("leaves the batch alone when nothing in it touches a source", () => {
    const part = componentWithSource("card");
    const document = makeDocument([part]);
    const batch = [move("src-tpl-card-l0", 12), move("src-tpl-card-l0", 12)];
    // A change that returns the layer to where it was is not a change.
    const { batch: followed, waiting } = withFollowingComponents(document, [move("src-tpl-card-l0", 0)]);
    expect(followed).toHaveLength(1);
    expect(waiting).toEqual([]);
    expect(batch).toHaveLength(2);
  });

  it("measures under 5 ms outside any source and under 50 ms inside one, on 200 components of 20 layers", () => {
    const parts = Array.from({ length: 200 }, (_, c) => componentWithSource(`comp-${String(c).padStart(3, "0")}`, 20));
    const document = makeDocument(parts);
    // A stray layer on the page that no component's source holds.
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("stray"));
    document.manifest.pages[0]!.nodes.push(node("stray", "rect", null));
    const median = (run: () => void): number => {
      run();
      const runs: number[] = [];
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        run();
        runs.push(performance.now() - start);
      }
      runs.sort((a, b) => a - b);
      return runs[2];
    };
    expect(median(() => withFollowingComponents(document, [move("stray", 5)]))).toBeLessThan(5);
    expect(median(() => withFollowingComponents(document, [move("src-tpl-comp-000-l3", 5)]))).toBeLessThan(50);
  });
});

describe("every operation kind that can touch a source", () => {
  /** A card source with a rect, a text layer, an icon layer and an instance, in step with the component. */
  function richDocument(): Document {
    const chip: Component = {
      id: parseId("chip"), name: "chip", root_node_id: parseId("tpl-chip-root"),
      nodes: [node("tpl-chip-root", "frame", null, ["tpl-chip-box"]), node("tpl-chip-box", "rect", "tpl-chip-root")],
      overrides_whitelist: [], variant_axes: [{ name: "tone", values: ["a", "b"] }],
    };
    const other: Component = {
      id: parseId("other"), name: "other", root_node_id: parseId("tpl-other-root"),
      nodes: [node("tpl-other-root", "frame", null, ["tpl-other-box"]), node("tpl-other-box", "rect", "tpl-other-root")],
      overrides_whitelist: [], variant_axes: [{ name: "tone", values: ["a", "b"] }],
    };
    const layers: Array<[string, Node["kind"], Partial<Node>]> = [
      ["tpl-card-box", "rect", { width_overrides: [{ range_ids: [parseId("bp-1")], set: { size: { width: 120 } } }], surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 40, b: 20, a: 255 } } }] } }],
      ["tpl-card-label", "text", { text: { characters: "Hello", font_size: 16, font_id: PINNED_FONT_ID } }],
      ["tpl-card-icon", "rect", { icon: { set: "lucide", name: "home", version: "1", license: "ISC" }, surface: { drawing_box: { width: 24, height: 24 } } }],
      ["tpl-card-child", "rect", { layout: { kind: "row", gap: 2, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }],
      ["tpl-card-inst", "instance", { component_ref: parseId("chip"), variant: { tone: "a" } }],
    ];
    const cardNodes = [node("tpl-card-root", "frame", null, layers.map(([id]) => id)), ...layers.map(([id, kind, extra]) => node(id, kind, "tpl-card-root", [], extra))];
    const sourceNodes = [
      node("src-tpl-card-root", "frame", null, layers.map(([id]) => `src-${id}`), { name: "tpl-card-root" }),
      ...layers.map(([id, kind, extra]) => node(`src-${id}`, kind, "src-tpl-card-root", [], { ...extra, name: id })),
    ];
    return {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
        created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        breakpoints: [{ id: parseId("bp-1"), name: "small", min_width: 0, max_width: 480 }],
        pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId("src-tpl-card-root")], nodes: sourceNodes }],
      },
      tokens: [{ id: parseId("tok-brand"), name: "brand", kind: { kind: "color" }, value: { r: 10, g: 160, b: 64, a: 255 }, alias: null }],
      components: [
        { id: parseId("card"), name: "card", root_node_id: parseId("tpl-card-root"), nodes: cardNodes, overrides_whitelist: [] },
        chip, other,
      ],
    };
  }

  const cases: Array<[string, Operation]> = [
    ["SetLayout", { kind: "SetLayout", id: parseId("src-tpl-card-child"), layout: { kind: "column", gap: 6, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "center" } }],
    // A frame's guides are a part of the component it is the source of.
    ["AddGuide", { kind: "AddGuide", page_id: parseId("page"), node_id: parseId("src-tpl-card-root"), guide: { id: parseId("g"), axis: "x", position: 8 } }],
    ["SetPlacement", { kind: "SetPlacement", id: parseId("src-tpl-card-box"), placement: { x: { kind: "start", offset: 8 }, y: { kind: "start", offset: 8 } } }],
    ["SetGridSpan", { kind: "SetGridSpan", id: parseId("src-tpl-card-box"), grid_span: { columns: 2 } }],
    ["SetGridCell", { kind: "SetGridCell", id: parseId("src-tpl-card-box"), grid_cell: { column: 1, row: 1 } }],
    ["SetWidthOverride", { kind: "SetWidthOverride", id: parseId("src-tpl-card-box"), range_ids: [parseId("bp-1")], set: { size: { width: 140 } } }],
    ["ClearWidthOverride", { kind: "ClearWidthOverride", id: parseId("src-tpl-card-box"), range_ids: [parseId("bp-1")] }],
    ["SetStyle", { kind: "SetStyle", id: parseId("src-tpl-card-box"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } }],
    ["BindToken", { kind: "BindToken", node_id: parseId("src-tpl-card-box"), property: "fill", token_id: parseId("tok-brand") }],
    ["BindItemToken", { kind: "BindItemToken", node_id: parseId("src-tpl-card-box"), list: "fills", item: "f1", property: "color", token_id: parseId("tok-brand") }],
    ["FormatText", { kind: "FormatText", id: parseId("src-tpl-card-label"), start: 0, end: 5, format: { font_size: 20 } }],
    ["FormatList", { kind: "FormatList", id: parseId("src-tpl-card-label"), from: 0, to: 1, list: { kind: "bullet" } }],
    ["SetTextRuns", { kind: "SetTextRuns", id: parseId("src-tpl-card-label"), runs: [{ start: 0, end: 5, font_size: 20 }] }],
    ["SwapIcon", { kind: "SwapIcon", id: parseId("src-tpl-card-icon"), drawing: { icon: { set: "lucide", name: "star", version: "1", license: "ISC" }, drawing_box: { width: 24, height: 24 }, curves: [{ id: "c1", p0: { x: 0, y: 0 }, c1: { x: 1, y: 1 }, c2: { x: 2, y: 2 }, p1: { x: 3, y: 3 } }] } }],
    ["SetIconStyle", { kind: "SetIconStyle", id: parseId("src-tpl-card-icon"), style: { color: { r: 9, g: 8, b: 7, a: 255 } } }],
    ["CreateInstance", { kind: "CreateInstance", id: parseId("src-tpl-card-new"), component_id: parseId("chip"), parent_id: parseId("src-tpl-card-root") }],
    ["SwapInstance", { kind: "SwapInstance", instance_id: parseId("src-tpl-card-inst"), target_component_id: parseId("other") }],
    ["SetInstanceVariant", { kind: "SetInstanceVariant", instance_id: parseId("src-tpl-card-inst"), variant: { tone: "b" } }],
    ["DetachInstance", { kind: "DetachInstance", instance_id: parseId("src-tpl-card-inst") }],
  ];

  for (const [name, operation] of cases) {
    it(`${name} follows into the component in one undo step`, () => {
      const document = richDocument();
      const { batch, waiting } = withFollowingComponents(document, [operation]);
      expect(waiting, `${name} waiting`).toEqual([]);
      expect(batch, `${name} batch`).toHaveLength(2);
      const store = new DocumentStore({ document });
      const applied = store.applyBatch({ expected_revision: 1, operations: batch });
      expect(applied.ok, `${name}: ${applied.ok ? "" : JSON.stringify((applied as { error: unknown }).error)}`).toBe(true);
      // The component equals the source after the edit.
      const after = store.getDocument();
      const card = after.components[0]!;
      const sourcePage = after.manifest.pages[0]!;
      const sourceRoot = sourcePage.nodes.find((n) => n.id.value === "src-tpl-card-root")!;
      expect(componentLayerChanges(card, componentLayersFromSource(card, { page: sourcePage, root: sourceRoot }))).toEqual({ added: [], changed: [], removed: [] });
      // One undo takes both the edit and the follow back.
      expect(store.undo({ expected_revision: 2 }).ok).toBe(true);
      expect(store.getDocument().components[0]!.nodes).toEqual(document.components[0]!.nodes);
    });
  }
});

describe("operation kinds and sources", () => {
  // Adding an operation kind breaks this type until somebody has said whether it can name a layer
  // of a source. Every kind that can is followed by the scratch run; the rest return at the cheap look.
  const NAMES_A_LAYER: Record<Operation["kind"], boolean> = {
    SetPageWeb: true, SetSite: false, PutSiteFile: false, DeleteSiteFile: false,
    AddProjectFont: false, BindItemToken: true, BindToken: true, ClearQualityReview: false, ClearWidthOverride: true,
    CreateComponent: false, CreateComponentSet: false, CreateExportArea: true, CreateInstance: true, CreateNode: true,
    CreatePage: false, CreatePrototypeLink: true, CreateSection: false, CreateStyle: false, CreateToken: false,
    CreateTokenCollection: false, DefineBreakpoint: false, DuplicatePage: false, MoveNodeToPage: true, DeleteBreakpoint: false, DeleteComponent: false,
    DeleteComponentSet: false, DeleteExportArea: true, DeleteNode: true, DeletePage: false, DeletePrototypeLink: true,
    DeleteSection: false, DeleteStyle: false, DeleteToken: false, DeleteTokenCollection: false,
    DetachInstance: true, FormatList: true, FormatText: true, MigrateInstances: false, MoveNode: true, MoveTokens: false,
    MoveStyle: false, MoveTokenCollection: false, PinLibraryRelease: false, PublishLibraryRelease: false, PushOverrides: true,
    RecordCodeConsistency: false, RemoveProjectFont: false, RenamePage: false, RenameSection: false,
    ReorderPage: false, ResetOverride: true, SetArtworkTheme: false, SetExportPresets: false, SetFallbackFonts: false, SetLanguage: false, SetGridCell: true, SetGridSpan: true, SetIconStyle: true, SetLayoutItem: false,
    SetAnimatedPictures: false, SetInstanceVariant: true, SetLayout: true, SetOverride: true, SetPageCanvas: false, SetPageModes: false, SetPlacement: true,
    SetPrototypeStartFrame: true, SetQualityReview: false, SetSectionFrames: true, SetStyle: true,
    SetTextRuns: true, SetWidthOverride: true, SwapIcon: true, SwapInstance: true, UpdateBreakpoint: false,
    UpdateComponent: true, UpdateComponentSet: false, UpdateExportArea: true, UpdateNode: true,
    UpdateStyle: false, UpdateToken: false,
    UpdateTokenCollection: false, SetProjectFontLicense: false, AddGuide: true, UpdateGuide: true, RemoveGuide: true,
  };

  it("classifies every operation kind", () => {
    expect(Object.keys(NAMES_A_LAYER).length).toBeGreaterThan(50);
    for (const [kind, names] of Object.entries(NAMES_A_LAYER)) {
      expect(typeof names, kind).toBe("boolean");
    }
  });
});

describe("update_by_hand", () => {
  it("sets and clears through UpdateComponent, and names the feature", () => {
    const part = componentWithSource("card");
    const document = makeDocument([part]);
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: 1, operations: [{ kind: "UpdateComponent", id: parseId("card"), patch: { update_by_hand: true } }] }).ok).toBe(true);
    expect(store.getDocument().components[0]!.update_by_hand).toBe(true);
    expect(addedFeaturesOf(store.getDocument())).toContain("components.follow.1");
    expect(store.applyBatch({ expected_revision: 2, operations: [{ kind: "UpdateComponent", id: parseId("card"), patch: { update_by_hand: null } }] }).ok).toBe(true);
    expect(store.getDocument().components[0]!.update_by_hand).toBeUndefined();
  });

  it("does not change the contract hash", () => {
    const part = componentWithSource("card");
    const document = makeDocument([part]);
    const before = componentContractHash(document.components[0]!);
    part.component.update_by_hand = true;
    expect(componentContractHash(part.component)).toBe(before);
  });
});
