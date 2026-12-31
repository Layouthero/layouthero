// A group is as large as what lies in it, whatever moves, grows, leaves or joins, and it stretches its layers.
import { describe, expect, it } from "vitest";
import { DocumentStore, type Geometry, type Node, type Operation } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { withFittedGroups } from "./groupFit.ts";
import { turnedBounds, turnPoint, centreOf } from "./turnedBox.ts";

function setup(layers: Node[]) {
  const store = new DocumentStore({ document: documentOf("Groups", [layers]) });
  const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
  const named = (name: string) => nodes().find((node) => node.name === name);
  const run = (...operations: Operation[]) => {
    const document = store.getDocument();
    const batch = withFittedGroups(document, { expected_revision: document.manifest.revision, operations }, null);
    const applied = applyCanvasCommand(store, batch);
    if (!applied.ok) throw new Error(applied.error.message);
    return batch.operations.length;
  };
  const place = (name: string, patch: Partial<Geometry>): Operation => ({ kind: "UpdateNode", id: { value: name }, patch: { geometry: { ...named(name)!.geometry, ...patch } } });
  const box = (name: string) => {
    const { x, y, width, height } = named(name)!.geometry;
    return [x, y, width, height];
  };
  /** Where a layer lies on the page, through every turned group around it. */
  const corners = (name: string): string => {
    const at = named(name)!;
    let points = [
      [0, 0],
      [at.geometry.width, at.geometry.height],
    ].map(([x, y]) => ({ x: x!, y: y! }));
    for (let node: Node | undefined = at; node; node = node.parent_id ? named(node.parent_id.value) : undefined) {
      const { geometry } = node;
      points = points.map((point) => turnPoint({ x: point.x + geometry.x, y: point.y + geometry.y }, centreOf(geometry), geometry.rotation));
    }
    return points.map(({ x, y }) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`).join(" ");
  };
  return { store, named, run, place, box, corners };
}

const pair = () => [
  layer("group", "Group", [100, 100, 200, 100]),
  layer("rect", "Left", [0, 0, 80, 100], { inside: "Group" }),
  layer("rect", "Right", [120, 20, 80, 40], { inside: "Group" }),
];

describe("a group follows what lies in it", () => {
  it("grows and moves its corner when a layer goes out of it, and nothing else moves on the page", () => {
    const { store, run, place, box, corners } = setup(pair());
    const before = store.getDocument();
    const still = corners("Right");
    run(place("Left", { x: -50, y: -30 }));
    expect(box("Group")).toEqual([50, 70, 250, 100]);
    expect(box("Left")).toEqual([0, 0, 80, 100]);
    expect(corners("Right")).toBe(still);
    expect(corners("Left")).toBe("50,70 130,170");
    store.undo();
    expect(store.getDocument().manifest.pages).toEqual(before.manifest.pages);
  });

  it("keeps a locked layer where it is on the page, and locked, when its corner moves", () => {
    const { store, named, run, place, box, corners } = setup(pair());
    run({ kind: "UpdateNode", id: { value: "Left" }, patch: { locked: true } });
    const before = store.getDocument();
    const left = corners("Left");
    run(place("Right", { x: -30, y: -20 }));
    expect(box("Group")).toEqual([70, 80, 110, 120]);
    expect(corners("Left")).toBe(left);
    expect(named("Left")!.locked).toBe(true);
    store.undo();
    expect(store.getDocument().manifest.pages).toEqual(before.manifest.pages);
  });

  it("shrinks when a layer is deleted or leaves, and goes away with its last layer", () => {
    const { run, box, named } = setup([...pair(), layer("frame", "Frame", [400, 0, 100, 100])]);
    run({ kind: "DeleteNode", id: { value: "Left" } });
    expect(box("Group")).toEqual([220, 120, 80, 40]);
    run({ kind: "MoveNode", id: { value: "Right" }, parent_id: { value: "Frame" } });
    expect(named("Group")).toBeUndefined();
    expect(named("Right")!.parent_id).toEqual({ value: "Frame" });
  });

  it("holds in groups inside groups and in a turned group", () => {
    const { run, place, box, corners } = setup([
      layer("group", "Outer", [0, 0, 300, 100]),
      layer("rect", "Beside", [200, 0, 100, 100], { inside: "Outer" }),
      layer("group", "Inner", [0, 0, 100, 50], { inside: "Outer" }),
      layer("rect", "One", [0, 0, 40, 50], { inside: "Inner" }),
      layer("rect", "Two", [60, 0, 40, 50], { inside: "Inner" }),
    ]);
    run(place("Two", { y: 130 }));
    expect(box("Inner")).toEqual([0, 0, 100, 180]);
    expect(box("Outer")).toEqual([0, 0, 300, 180]);

    run(place("Outer", { rotation: 30 }));
    const still = corners("Beside");
    run(place("One", { x: -40 }));
    expect(corners("Beside")).toBe(still);
    expect(box("Inner").slice(2)).toEqual([140, 180]);
  });

  it("counts the room that a turned layer takes", () => {
    const { run, place, named } = setup(pair());
    run(place("Right", { rotation: 90 }));
    const right = turnedBounds(named("Right")!.geometry);
    expect([right.width, right.height].map(Math.round)).toEqual([40, 80]);
    expect(named("Group")!.geometry.width).toBeCloseTo(right.x + right.width, 2);
  });
});

describe("a group stretches what lies in it", () => {
  it("in the groups inside it too, but a frame keeps its layers; a side that was stretched is fixed", () => {
    const { run, place, box, named } = setup([
      layer("group", "Group", [100, 100, 200, 100]),
      { ...layer("rect", "Left", [0, 0, 80, 100], { inside: "Group" }), size_mode: ["fill", "hug"] },
      layer("group", "Inner", [120, 20, 80, 40], { inside: "Group" }),
      layer("rect", "Deep", [0, 0, 80, 40], { inside: "Inner" }),
      layer("frame", "Frame", [100, 0, 20, 100], { inside: "Group" }),
      layer("rect", "In frame", [5, 5, 10, 10], { inside: "Frame" }),
    ]);
    run(place("Group", { width: 400 }));
    expect(box("Group")).toEqual([100, 100, 400, 100]);
    expect(box("Left")).toEqual([0, 0, 160, 100]);
    expect(named("Left")!.size_mode).toEqual(["fixed", "hug"]);
    expect(box("Inner")).toEqual([240, 20, 160, 40]);
    expect(box("Deep")).toEqual([0, 0, 160, 40]);
    expect(box("Frame")).toEqual([200, 0, 40, 100]);
    expect(box("In frame")).toEqual([5, 5, 10, 10]);
  });
});

it("leaves every other edit as it was", () => {
  const { run, place } = setup([...pair(), layer("rect", "Alone", [500, 0, 10, 10])]);
  expect(run(place("Alone", { x: 510 })), "no group around it").toBe(1);
  expect(run(place("Group", { x: 20 })), "the group only moves").toBe(1);
  expect(run(place("Left", { height: 90 })), "a side that nothing depends on").toBe(2);
  expect(run({ kind: "UpdateNode", id: { value: "Left" }, patch: { name: "Renamed" } })).toBe(1);
});
