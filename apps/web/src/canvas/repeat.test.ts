// V5-F08, 0.4.7: "make a grid" repeats one layer into columns and rows, in one step.
import { beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { repeatCommand, REPEAT_LIMIT } from "./duplicate.ts";

const card = (over: Partial<Node> = {}): Node =>
  boxNode("card", "f", [], { kind: "rect", geometry: { x: 10, y: 10, width: 100, height: 60, rotation: 0 }, ...over });

function setup(nodes: Node[]) {
  const store = new DocumentStore({ document: boxDocument(nodes) });
  let count = 0;
  const run = (columns: number, rows: number, gap: number, id = "card") =>
    repeatCommand({ document: store.getDocument(), pageId: "pg", id, columns, rows, gap, sceneNodes: null, makeId: () => `copy-${(count += 1)}` });
  const layers = () => store.getDocument().manifest.pages[0]!.nodes;
  return { store, run, layers };
}

beforeEach(() => setLocale("en"));

describe("repeatCommand", () => {
  it("makes copies in columns and rows, above the original, as one step", () => {
    const { store, run, layers } = setup([boxNode("f", null, ["card", "top"]), card(), boxNode("top", "f", [], { kind: "rect" })]);
    const built = run(3, 2, 16);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(store.applyBatch(built.batch).ok).toBe(true);
    const at = new Map(layers().map((node) => [node.id.value, [node.geometry.x, node.geometry.y]]));
    expect(built.newIds.map((id) => at.get(id))).toEqual([[126, 10], [242, 10], [10, 86], [126, 86], [242, 86]]);
    expect(layers().find((node) => node.id.value === "f")!.children.map((child) => child.value)).toEqual(["card", ...built.newIds, "top"]);
    store.undo();
    expect(layers()).toHaveLength(3);
  });

  it("makes copies at whole steps under pixel snapping, with a typed fraction rounded", () => {
    const store = new DocumentStore({ document: boxDocument([boxNode("f", null, ["card"]), card({ geometry: { x: 10, y: 10, width: 100.3, height: 60, rotation: 0 } })]) });
    const built = repeatCommand({ document: store.getDocument(), pageId: "pg", id: "card", columns: 3, rows: 1, gap: 10.4, sceneNodes: null, whole: true });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(store.applyBatch(built.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.filter((node) => node.parent_id).map((node) => node.geometry.x)).toEqual([10, 121, 232]);
  });

  it("refuses more than 200 copies, a layer that a layout places, and a grid of one", () => {
    const { run } = setup([boxNode("f", null, ["card"]), card()]);
    expect(run(21, 10, 0)).toEqual({ ok: false, message: `At most ${REPEAT_LIMIT} copies can be made in one step.` });
    expect(run(201, 1, 0).ok).toBe(true);
    expect(run(1, 1, 0)).toEqual({ ok: false, message: "Choose two or more columns or rows." });
    const placed = setup([boxNode("f", null, ["card"], { layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }), card()]);
    expect(placed.run(2, 1, 0)).toEqual({ ok: false, message: "An auto layout places this layer; duplicate it there instead." });
  });
});
