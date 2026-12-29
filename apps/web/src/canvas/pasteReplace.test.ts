// V5-F11, 0.4.10: "Paste to replace" — what takes the place of the replaced layer, and what followed it there.
import { describe, expect, it } from "vitest";
import {
  componentLayerId, componentLayersFrom, createId, DocumentStore, FORMAT_VERSION, parseId, planClipboardPaste, serializeClipboard,
  type ClipboardPagePlace, type Component, type Document, type Node, type NodeKind, type PrototypeLink,
} from "@layouthero/core";
import { boxesOf } from "../test/sceneBoxes.ts";
import { makeWorld, worldRect } from "./hierarchyCommand.ts";
import { planReplace, replaceFacts } from "./pasteReplace.ts";

function node(id: string, kind: NodeKind, parent: string | null, at: [number, number, number, number], over: Partial<Node> = {}): Node {
  const [x, y, width, height] = at;
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  };
}

const link = (id: string, source: string, target: string): PrototypeLink => ({ id: parseId(id), source_node_id: parseId(source), trigger: "click", target_frame_id: parseId(target) });

/**
 * Two screens. In the first: `back`, `old` (a frame with `button` in it) and `front`, masked by `old`. Elsewhere:
 * `art`, a small rect, and `panel`, a frame, to copy from.
 */
function design(extra: Node[] = []): Document {
  const nodes = [
    node("one", "frame", null, [0, 0, 400, 400]),
    node("back", "rect", "one", [0, 0, 10, 10]),
    node("old", "frame", "one", [40, 50, 200, 100]),
    node("button", "rect", "old", [1, 2, 20, 20]),
    node("front", "rect", "one", [5, 5, 10, 10], { surface: { mask: { kind: "alpha", mask_id: "old" } } as Node["surface"] }),
    node("two", "frame", null, [500, 0, 400, 400]),
    node("art", "rect", "two", [300, 300, 30, 40]),
    node("panel", "frame", "two", [10, 10, 60, 70]),
    ...extra,
  ];
  for (const item of nodes) item.children = nodes.filter((other) => other.parent_id?.value === item.id.value).map((other) => other.id);
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id) }],
    },
    tokens: [], components: [],
  };
}

/** Copies `sources`, replaces `targets` with them and applies the one batch. */
function replace(document: Document, sources: string[], targets: string[], drawn: Record<string, ClipboardPagePlace> = {}) {
  const page = document.manifest.pages[0]!;
  // Where the sources are drawn, as a copy made in the editor records it.
  const world = makeWorld(page, boxesOf(page.nodes));
  const box = (id: string) => ({ rotation: 0, ...worldRect(world, id) });
  const pagePlaces = new Map(sources.map((id): [string, ClipboardPagePlace] => {
    const parent = page.nodes.find((item) => item.id.value === id)!.parent_id;
    return [id, drawn[id] ?? { box: box(id), parent: parent ? box(parent.value) : null }];
  }));
  const payload = serializeClipboard(document, "page-1", sources, { pagePlaces });
  const plan = planClipboardPaste({ document, pageId: "page-1", payload, copies: targets.length, idFactory: createId });
  if (!plan.ok) throw new Error(plan.message);
  const replaced = planReplace({
    page, targets, operations: plan.operations, rootIds: plan.root_ids.map((id) => id.value),
    layers: payload.subtrees.map(({ root, page_place }) => ({ geometry: root.geometry, drawn: page_place })), newId: createId,
  });
  const store = new DocumentStore({ document });
  const result = store.applyBatch({ expected_revision: 1, operations: replaced.operations });
  if (!result.ok) throw new Error(result.error.message);
  const after = store.getDocument().manifest.pages[0]!;
  const get = (id: string) => after.nodes.find((item) => item.id.value === id);
  return { store, after, get, roots: replaced.rootIds, moved: replaced.linksMoved, removed: replaced.linksRemoved };
}

const childrenOf = (node: Node | undefined) => node!.children.map((child) => child.value);

describe("Paste to replace", () => {
  it("in a turned frame keeps the copied layers as they lay to each other in it", () => {
    const turned = node("turned", "frame", null, [0, 500, 400, 400]);
    turned.geometry.rotation = 90;
    const inside = [node("left", "rect", "turned", [10, 20, 30, 30]), node("right", "rect", "turned", [110, 20, 30, 30]), node("spot", "rect", "turned", [200, 200, 30, 30])];
    // As the engine draws them: the frame's turn puts `right` under `left`.
    const parent = { x: 0, y: 500, width: 400, height: 400, rotation: 90 };
    const at = (x: number, y: number): ClipboardPagePlace => ({ box: { x, y, width: 30, height: 30, rotation: 90 }, parent });
    const { get, roots } = replace(design([turned, ...inside]), ["left", "right"], ["spot"], { left: at(350, 510), right: at(350, 610) });
    expect(roots.map((id) => [get(id)!.geometry.x, get(id)!.geometry.y])).toEqual([[200, 200], [300, 200]]);
  });

  it("takes the parent, the place in the order and the top left corner, and keeps its own size and name", () => {
    const { get, roots, store } = replace(design(), ["art"], ["old"]);
    const [made] = roots;
    expect(childrenOf(get("one"))).toEqual(["back", made, "front"]);
    expect(get(made!)!.geometry).toEqual({ x: 40, y: 50, width: 30, height: 40, rotation: 0 });
    expect(get(made!)!.name).toBe("art");
    expect(get("old")).toBeUndefined();
    expect(get("button")).toBeUndefined();
    // The layer that was masked by the replaced one is masked by the new one.
    expect(get("front")!.surface?.mask?.mask_id).toBe(made);
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getDocument().manifest.pages[0]).toEqual(design().manifest.pages[0]);
  });

  it("replaces several, each with its own copy, in one step", () => {
    const { get, roots, store } = replace(design(), ["art"], ["back", "old"]);
    expect(childrenOf(get("one"))).toEqual([roots[0], roots[1], "front"]);
    expect(roots.map((id) => get(id)!.geometry.x)).toEqual([0, 40]);
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(design().manifest.pages[0]!.nodes.length);
  });

  it("puts several copied layers in the one place, as they lay to each other", () => {
    const { get, roots } = replace(design(), ["art", "panel"], ["old"]);
    expect(childrenOf(get("one"))).toEqual(["back", ...roots, "front"]);
    // `art` lay 290 right of and 290 below the corner of the two.
    expect(roots.map((id) => [get(id)!.geometry.x, get(id)!.geometry.y])).toEqual([[330, 340], [40, 50]]);
  });

  it("keeps the cell of the place it replaces", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    page.nodes.find((item) => item.id.value === "one")!.layout = { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
    const old = page.nodes.find((item) => item.id.value === "old")!;
    old.grid_cell = { column: 2, row: 1, rows: 2 };
    old.grid_span = { columns: 1 };
    const art = page.nodes.find((item) => item.id.value === "art")!;
    art.grid_cell = { column: 1, row: 1 };
    const { get, roots } = replace(document, ["art"], ["old"]);
    expect(get(roots[0]!)!.grid_cell).toEqual({ column: 2, row: 1, rows: 2 });
    expect(get(roots[0]!)!.grid_span).toEqual({ columns: 1 });
  });

  it("takes pins so that the corner stays, and the grid cell", () => {
    const document = design();
    const old = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "old")!;
    document.manifest.pages[0]!.nodes.find((item) => item.id.value === "one")!.layout = { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } as unknown as Node["layout"];
    old.placement = { x: { kind: "end", offset: 160 }, y: { kind: "stretch", start: 50, end: 250 } };
    old.size_mode = ["fixed", "fill"];
    const { get, roots } = replace(document, ["art"], ["old"]);
    // Right edge: 160 kept the 200 wide layer at 40; a 30 wide one stays there with 330.
    expect(get(roots[0]!)!.placement).toEqual({ x: { kind: "end", offset: 330 }, y: { kind: "start", offset: 50 } });
    expect(get(roots[0]!)!.size_mode).toEqual(["fixed", "fixed"]);
  });

  it("moves links and the start of the prototype to the new frame, and counts those it cannot keep", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    page.prototype = { start_frame_id: parseId("old"), links: [link("out", "old", "two"), link("in", "art", "old"), link("inner", "button", "two")] };
    page.sections = [{ id: parseId("s"), name: "S", frame_ids: [parseId("one"), parseId("two")] }];
    const { after, roots, moved, removed } = replace(document, ["panel"], ["old"]);
    const [made] = roots;
    expect(after.prototype!.start_frame_id?.value).toBe(made);
    expect(after.prototype!.links.map((item) => [item.source_node_id.value, item.target_frame_id.value])).toEqual([[made, "two"], ["art", made]]);
    expect([moved, removed]).toEqual([2, 1]);
  });

  it("removes links to a replaced frame when what comes in is no frame", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    page.prototype = { start_frame_id: parseId("old"), links: [link("in", "art", "old")] };
    const { after, moved, removed } = replace(document, ["art"], ["old"]);
    expect(after.prototype?.links ?? []).toEqual([]);
    expect(after.prototype?.start_frame_id).toBeUndefined();
    expect([moved, removed]).toEqual([0, 1]);
  });

  it("replaces content of a slot in an instance under the rules of the slot", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    const box = node("box", "frame", null, [0, 0, 10, 10]);
    document.components = [{
      id: parseId("cmp"), name: "Card", root_node_id: parseId("box"), nodes: [box], overrides_whitelist: [], slots: [{ name: "Body", node_id: parseId("box"), allowed_kinds: ["rect"] }],
    } as unknown as Component];
    const holder = node("holder", "instance", "two", [0, 100, 10, 10], { component_ref: parseId("cmp") });
    page.nodes.find((item) => item.id.value === "two")!.children.push(parseId("holder"));
    page.nodes.push({ ...holder, children: [parseId("in-slot")] }, node("in-slot", "rect", "holder", [0, 0, 1, 1]));
    const { get, roots } = replace(document, ["art"], ["in-slot"]);
    expect(childrenOf(get("holder"))).toEqual(roots);
    expect(get("in-slot")).toBeUndefined();
  });

  it("keeps a top frame in its section, and a locked copy locked", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    page.sections = [{ id: parseId("s"), name: "S", frame_ids: [parseId("one")] }];
    page.nodes.find((item) => item.id.value === "two")!.locked = true;
    const { after, roots, get } = replace(document, ["two"], ["one"]);
    expect(after.sections![0]!.frame_ids.map((id) => id.value)).toEqual(roots);
    expect(get(roots[0]!)!.locked).toBe(true);
    expect(after.ordered_root_ids.map((id) => id.value)).toEqual([roots[0], "two"]);
  });

  it("drops the per-width place of the copy, which was a place where it was copied from", () => {
    const document = design();
    document.manifest.breakpoints = [{ id: parseId("sm"), name: "Phone", min_width: 0, max_width: 500 } as never];
    const art = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "art")!;
    const pins = { x: { kind: "start" as const, offset: 1 }, y: { kind: "start" as const, offset: 2 } };
    art.width_overrides = [{ range_ids: [parseId("sm")], set: { placement: pins, size: { width: 15 } } }];
    const { get, roots } = replace(document, ["art"], ["old"]);
    // Its size at that width is its own and stays.
    expect(get(roots[0]!)!.width_overrides).toEqual([{ range_ids: [parseId("sm")], set: { size: { width: 15 } } }]);
  });

  it("replaces the mask of a copied layer with that layer, which is then cut by nothing", () => {
    const { get, roots } = replace(design(), ["front"], ["old"]);
    // `front` stays as it was, now cut by the copy; the copy cannot be cut by what it replaced.
    expect(get(roots[0]!)!.surface?.mask).toBeUndefined();
    expect(get("front")!.surface?.mask?.mask_id).toBe(roots[0]);
  });

  it("takes links and the start of the prototype to the first frame among several copies", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    page.prototype = { start_frame_id: parseId("old"), links: [link("in", "art", "old")] };
    const { after, roots, moved, removed } = replace(document, ["back", "panel"], ["old"]);
    expect(after.prototype!.start_frame_id?.value).toBe(roots[1]);
    expect(after.prototype!.links.map((item) => item.target_frame_id.value)).toEqual([roots[1]]);
    expect([moved, removed]).toEqual([1, 0]);
  });
});

describe("what Paste to replace says before it does", () => {
  it("counts the layers inside and the links", () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    page.prototype = { links: [link("out", "old", "two"), link("inner", "button", "two"), link("other", "art", "two")] };
    expect(replaceFacts(document, page, ["old", "button"])).toEqual({ layers: 1, inside: 1, links: 2, risks: [] });
  });

  it("names the component that is made from a replaced layer, its slot and its property", () => {
    const document = design([node("content", "text", "old", [0, 0, 10, 10], { text: { characters: "a", font_size: 16, font_id: "inter-regular-4.0" } })]);
    const page = document.manifest.pages[0]!;
    const source = page.nodes.find((item) => item.id.value === "old")!;
    const inner = componentLayerId("cmp", "button");
    const component: Component = {
      id: parseId("cmp"), name: "Card", root_node_id: parseId(componentLayerId("cmp", "old")), nodes: componentLayersFrom("cmp", page, source), overrides_whitelist: [],
      slots: [{ name: "Body", node_id: parseId(inner) }],
      properties: [{ name: "Label", type: "text", target: `${componentLayerId("cmp", "content")}.text.characters`, default: "a" }],
    } as unknown as Component;
    document.components = [component];
    const instance = node("copy", "instance", "two", [0, 100, 10, 10], { component_ref: parseId("cmp") });
    page.nodes.push({ ...instance, children: [parseId("in-slot")] }, node("in-slot", "rect", "copy", [0, 0, 1, 1]));

    expect(replaceFacts(document, page, ["old"]).risks).toEqual([{ kind: "source", component: "Card", instances: 1 }]);
    expect(replaceFacts(document, page, ["button"]).risks).toEqual([{ kind: "slot", component: "Card", name: "Body", instances: 1, filled: 1 }]);
    expect(replaceFacts(document, page, ["content"]).risks).toEqual([{ kind: "property", component: "Card", name: "Label", instances: 1 }]);
    expect(replaceFacts(document, page, ["back"]).risks).toEqual([]);
  });
});
