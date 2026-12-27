// V5-F11: the same layer in another screen, or in another variant of a component.
import { describe, expect, it } from "vitest";
import { LayerPaths, parseId, screenCounterparts, type Node, type NodeKind, type Page } from "./index";

/** A layer written as `[kind, name, id, children]`. */
type Spec = [NodeKind, string, string, Spec[]?];

function page(...roots: Spec[]): Page {
  const nodes: Node[] = [];
  const add = ([kind, name, id, children = []]: Spec, parent: string | null): void => {
    nodes.push({
      id: parseId(id), kind, name, parent_id: parent === null ? null : parseId(parent),
      children: children.map((child) => parseId(child[2])), visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    });
    for (const child of children) add(child, id);
  };
  for (const root of roots) add(root, null);
  return { id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: roots.map((root) => parseId(root[2])) };
}

/** A screen with a card: a title, two lines of one name and a badge with its own label. */
const screen = (n: number, extra: Spec[] = []): Spec => [
  "frame", `Screen ${n}`, `s${n}`,
  [["frame", "Card", `card${n}`, [
    ...extra,
    ["rect", "Title", `bg${n}`],
    ["text", "Title", `title${n}`],
    ["text", "Line", `first${n}`],
    ["text", "Line", `second${n}`],
    ["group", "Badge", `badge${n}`, [["text", "Label", `label${n}`]]],
  ]]],
];

describe("counterparts of a layer in other screens", () => {
  it("are found by the names below the screen and the kind", () => {
    const found = screenCounterparts(page(screen(1), screen(2), screen(3)), ["title1"]);
    expect(found).toEqual({ ids: ["title1", "title2", "title3"], screens: 3, total: 3 });
    expect(screenCounterparts(page(screen(1), screen(2)), ["label2"]).ids).toEqual(["label1", "label2"]);
  });

  it("keep siblings of one name in their order", () => {
    expect(screenCounterparts(page(screen(1), screen(2)), ["second1"]).ids).toEqual(["second1", "second2"]);
  });

  it("do not move when a sibling of the same name and another kind is added", () => {
    const extra: Spec[] = [["ellipse", "Title", "dot"]];
    expect(screenCounterparts(page(screen(1), screen(2, extra)), ["title1"]).ids).toEqual(["title1", "title2"]);
  });

  it("say in how many screens they were found", () => {
    const empty: Spec = ["frame", "Empty", "s9", [["frame", "Card", "card9"]]];
    const loose: Spec = ["text", "Title", "loose"];
    expect(screenCounterparts(page(screen(1), empty, screen(2), loose), ["title1"])).toEqual({ ids: ["title1", "title2"], screens: 2, total: 3 });
  });

  it("join the answers for several chosen layers", () => {
    expect(screenCounterparts(page(screen(1), screen(2)), ["title1", "first2"])).toEqual({ ids: ["title1", "title2", "first1", "first2"], screens: 2, total: 2 });
  });

  it("are none for a screen itself and for a layer outside every screen, which stay chosen", () => {
    const grouped: Spec = ["group", "Loose", "g", [["text", "Title", "inGroup"]]];
    const two = page(screen(1), screen(2), grouped);
    expect(screenCounterparts(two, ["s1"])).toEqual({ ids: ["s1"], screens: 0, total: 2 });
    expect(screenCounterparts(two, ["inGroup"])).toEqual({ ids: ["inGroup"], screens: 0, total: 2 });
    expect(screenCounterparts(two, ["s1", "title1"]).ids).toEqual(["s1", "title1", "title2"]);
  });

  it("do not reach inside an instance", () => {
    const withInstance = (n: number): Spec => ["frame", `Screen ${n}`, `s${n}`, [["instance", "Button", `i${n}`, [["text", "Label", `l${n}`]]]]];
    const two = page(withInstance(1), withInstance(2));
    expect(screenCounterparts(two, ["i1"]).ids).toEqual(["i1", "i2"]);
    expect(screenCounterparts(two, ["l1"])).toEqual({ ids: ["l1"], screens: 0, total: 2 });
  });

  it("answer quickly in a page of 10,000 layers", () => {
    const wide = (n: number): Spec => ["frame", `Screen ${n}`, `w${n}`, Array.from({ length: 999 }, (_, i): Spec => ["text", "Row", `w${n}r${i}`])];
    const large = page(...Array.from({ length: 10 }, (_, n) => wide(n)));
    const chosen = Array.from({ length: 999 }, (_, i) => `w0r${i}`);
    const start = performance.now();
    const found = screenCounterparts(large, chosen);
    expect(performance.now() - start).toBeLessThan(100);
    expect(found.ids).toHaveLength(9990);
    expect(found.screens).toBe(10);
  });
});

describe("the address of a layer below any root", () => {
  // What variants of a component use: two sets of layers, each with its own root.
  it("finds the same layer below another root, also among the layers of a component", () => {
    const nodes = page(screen(1), screen(2)).nodes;
    const paths = new LayerPaths(nodes);
    const address = paths.address("card1", "label1")!;
    expect(address).toEqual({ steps: [{ name: "Badge", place: 0 }, { name: "Label", place: 0 }], kind: "text" });
    expect(paths.at("card2", address)).toBe("label2");
    expect(paths.address("card1", "card1")).toBeNull();
    expect(paths.address("card2", "label1")).toBeNull();
    expect(paths.at("card2", { steps: [{ name: "Badge", place: 1 }], kind: "group" })).toBeNull();
  });
});
