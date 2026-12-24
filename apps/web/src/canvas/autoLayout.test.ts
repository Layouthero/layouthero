// Shift+A and "Frame selection": the layout comes from where the layers lie, so nothing jumps.
import { describe, expect, it } from "vitest";
import { DocumentStore, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { autoLayoutCommand, layoutLike } from "./autoLayout.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { groupSelectionCommand } from "./hierarchyCommand.ts";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe("the layout that is like the boxes", () => {
  it("reads a row and a column in the order of the eye, with their usual gap and side", () => {
    expect(layoutLike([box(120, 10, 40, 20), box(0, 0, 50, 40), box(62, 5, 46, 30)], null)).toEqual({ order: [1, 2, 0], layout: { kind: "row", gap: 12, padding: none, align: "center" } });
    expect(layoutLike([box(0, 60, 200, 20), box(0, 0, 80, 40)], null)).toEqual({ order: [1, 0], layout: { kind: "column", gap: 20, padding: none, align: "start" } });
    expect(layoutLike([box(100, 0, 20, 20), box(80, 30, 40, 20)], null).layout).toMatchObject({ kind: "column", gap: 10, align: "end" });
  });

  it("measures the room around the layers in a frame, and never less than nothing", () => {
    expect(layoutLike([box(16, 12, 100, 20), box(16, 40, 60, 20)], { width: 200, height: 80 }).layout).toEqual({ kind: "column", gap: 8, align: "start", padding: { top: 12, right: 84, bottom: 20, left: 16 } });
    expect(layoutLike([box(-5, -5, 300, 90)], { width: 200, height: 80 }).layout).toMatchObject({ padding: none, gap: 8 });
    expect(layoutLike([box(0, 0, 50, 50), box(40, 5, 50, 50)], null).layout).toMatchObject({ kind: "row", gap: 0 });
  });
});

function setup(layers: Node[]) {
  const store = new DocumentStore({ document: documentOf("Layout", [layers]) });
  const page = () => store.getDocument().manifest.pages[0]!;
  const named = (name: string) => page().nodes.find((node) => node.name === name)!;
  const input = (...selection: string[]) => ({ document: store.getDocument(), pageId: page().id.value, selection, makeId: () => "new" });
  return { store, page, named, input };
}

describe("auto layout for the selection", () => {
  const card = () => [
    layer("frame", "Card", [100, 100, 200, 120]),
    layer("rect", "Second", [16, 60, 100, 40], { inside: "Card" }),
    layer("rect", "First", [16, 16, 100, 32], { inside: "Card" }),
  ];

  it("gives a frame the layout its layers have, in one step", () => {
    const { store, named, input } = setup(card());
    const before = store.getDocument();
    const built = autoLayoutCommand(input("Card"));
    if (!built.ok) throw new Error(built.message);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    expect(named("Card").layout).toEqual({ kind: "column", gap: 12, align: "start", padding: { top: 16, right: 84, bottom: 20, left: 16 } });
    expect(named("Card").children.map((id) => id.value)).toEqual(["First", "Second"]);
    expect(named("Card").size_mode).toEqual(["fixed", "fixed"]);
    expect(built.selection).toEqual(["Card"]);
    expect(autoLayoutCommand(input("Card"))).toMatchObject({ ok: false });
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toEqual(before.manifest.pages);
  });

  it("puts loose layers into a new frame that is as large as they are", () => {
    const { store, page, named, input } = setup([layer("rect", "Under", [0, 0, 10, 10]), layer("rect", "Right", [90, 20, 50, 20]), layer("rect", "Left", [20, 20, 60, 20])]);
    const built = autoLayoutCommand(input("Right", "Left"));
    if (!built.ok) throw new Error(built.message);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    const frame = page().nodes.find((node) => node.id.value === "new")!;
    expect(frame).toMatchObject({ kind: "frame", size_mode: ["hug", "hug"], paint: { kind: "none" }, layout: { kind: "row", gap: 10, align: "start" }, geometry: { x: 20, y: 20, width: 120, height: 20 } });
    expect(frame.children.map((id) => id.value)).toEqual(["Left", "Right"]);
    expect(page().ordered_root_ids.map((id) => id.value)).toEqual(["Under", "new"]);
    expect(named("Right").parent_id?.value).toBe("new");
  });

  it("refuses a frame with a locked layer and leaves a hidden one out", () => {
    const cardWith = (over: Partial<Node>, others: Partial<Node> = {}) => {
      const [frame, second, first] = card() as [Node, Node, Node];
      return setup([frame, { ...second, ...others }, { ...first, ...over }]);
    };
    expect(autoLayoutCommand(cardWith({ locked: true }).input("Card")).ok).toBe(false);
    const hidden = cardWith({ visible: false });
    const built = autoLayoutCommand(hidden.input("Card"));
    expect(built).toMatchObject({ ok: true, batch: { operations: [{ kind: "SetLayout", layout: { gap: 8, padding: { top: 60 } } }] } });
    const empty = cardWith({ visible: false }, { visible: false });
    expect(autoLayoutCommand(empty.input("Card")).ok).toBe(false);
  });
});

it("frame selection keeps the picture: a frame without a fill, layers where they were", () => {
  const { store, page, named, input } = setup([layer("rect", "A", [30, 40, 50, 20]), layer("rect", "B", [100, 90, 20, 20])]);
  const built = groupSelectionCommand({ ...input("A", "B"), into: "frame" });
  if (!built.ok) throw new Error(built.message);
  expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
  expect(page().nodes.find((node) => node.id.value === "new")).toMatchObject({ kind: "frame", paint: { kind: "none" }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], geometry: { x: 30, y: 40, width: 90, height: 70 } });
  expect([named("A").geometry.x, named("A").geometry.y, named("B").geometry.x, named("B").geometry.y]).toEqual([0, 0, 70, 50]);
});
