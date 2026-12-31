import { describe, expect, it } from "vitest";
import { DocumentStore, type Placement } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { reparentCommand } from "./hierarchyCommand.ts";
import { typedPinnedOperations, updateNodesGeometryCommand, type MultiGeometryField } from "./nodeCommand.ts";
import { pinnedBox } from "./pinsByHand.ts";
import { groupContentOperations, resizeOperations } from "./scaleLayers.ts";
import type { Operation } from "@layouthero/core";

const start = (offset: number) => ({ kind: "start", offset }) as const;
const end = (offset: number) => ({ kind: "end", offset }) as const;
const center = (offset: number) => ({ kind: "center", offset }) as const;
const stretch = (from: number, to: number) => ({ kind: "stretch", start: from, end: to }) as const;

/** A frame of 400 × 300 with one layer pinned in it. */
function pinned(placement: Placement, holder: "frame" | "group" = "frame") {
  const store = new DocumentStore({ document: documentOf("Pins", [[
    layer(holder, "Card", [100, 50, 400, 300]),
    layer("rect", "Badge", [7, 7, 80, 40], { inside: "Card" }),
    layer("frame", "Other", [600, 50, 200, 200]),
  ]]) });
  const run = (operations: Operation[]) => {
    const done = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!done.ok) throw new Error(done.error.message);
  };
  run([{ kind: "SetPlacement", id: { value: "Badge" }, placement }]);
  const page = () => store.getDocument().manifest.pages[0]!;
  const badge = () => page().nodes.find((node) => node.name === "Badge")!;
  const box = () => {
    const { x, y, width, height } = pinnedBox(page(), badge(), null);
    return [x, y, width, height];
  };
  return { store, run, page, badge, box };
}

describe("a pinned layer", () => {
  it.each([
    ["left", { x: start(20), y: start(10) }],
    ["right", { x: end(20), y: end(10) }],
    ["the middle", { x: center(5), y: center(-5) }],
    ["both sides", { x: stretch(20, 30), y: stretch(10, 40) }],
  ] as [string, Placement][])("ends where a handle leaves it, and stays pinned to %s", (_name, placement) => {
    const { run, page, badge, box } = pinned(placement);
    const kinds = [placement.x.kind, placement.y.kind];
    // The left upper handle, then the right lower one; the box is on the page.
    for (const rect of [{ x: 110, y: 58, width: 131, height: 77 }, { x: 110, y: 58, width: 90, height: 201 }]) {
      run(resizeOperations(page(), null, new Map([["Badge", rect]])));
      expect(box()).toEqual([rect.x - 100, rect.y - 50, rect.width, rect.height]);
      expect([badge().placement!.x.kind, badge().placement!.y.kind]).toEqual(kinds);
    }
  });

  it.each([
    ["x", 33, [33, 10, 80, 40], [33, 250, 80, 40], [33, 10, 350, 250]],
    ["width", 100, [20, 10, 100, 40], [280, 250, 100, 40], [20, 10, 100, 250]],
  ] as [MultiGeometryField, number, number[], number[], number[]][])("takes a typed %s", (field, value, left, right, both) => {
    for (const [placement, wanted] of [[{ x: start(20), y: start(10) }, left], [{ x: end(20), y: end(10) }, right], [{ x: stretch(20, 30), y: stretch(10, 40) }, both]] as [Placement, number[]][]) {
      const { run, page, badge, box } = pinned(placement);
      run(typedPinnedOperations(page(), badge(), null, field, () => value));
      expect(box()).toEqual(wanted);
    }
  });

  it("moves with other layers by a typed step", () => {
    const { store, run, page, box } = pinned({ x: end(20), y: start(10) });
    const built = updateNodesGeometryCommand({ document: store.getDocument(), pageId: page().id.value, ids: ["Badge", "Other"], field: "x", delta: 10, sceneNodes: null });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    expect(box()).toEqual([310, 10, 80, 40]);
    expect(page().nodes.find((node) => node.name === "Other")!.geometry.x).toBe(610);
  });

  it("leaves its pins behind in the layer list, on the page and in another frame", () => {
    for (const [parentId, x] of [[null, 400], ["Other", -200]] as const) {
      const { store, run, page, badge } = pinned({ x: end(20), y: stretch(10, 40) });
      const scene = [
        { id: "Card", kind: "frame", x: 100, y: 50, width: 400, height: 300 },
        { id: "Badge", kind: "rect", x: 400, y: 60, width: 80, height: 250 },
        { id: "Other", kind: "frame", x: 600, y: 50, width: 200, height: 200 },
      ] as never;
      const built = reparentCommand({ document: store.getDocument(), pageId: page().id.value, ids: ["Badge"], parentId, index: 0, sceneNodes: scene });
      if (!built.ok) throw new Error(built.message);
      run(built.batch.operations);
      expect(badge()).not.toHaveProperty("placement");
      expect(badge()).toMatchObject({ geometry: { x, y: parentId ? 10 : 60, width: 80, height: 250 }, size_mode: ["fixed", "fixed"] });
    }
  });

  it("is scaled with the group around it", () => {
    const { run, page, box } = pinned({ x: end(20), y: stretch(10, 40) }, "group");
    const operations = groupContentOperations(page(), null, "Card", 2, 0.5);
    run([{ kind: "UpdateNode", id: { value: "Card" }, patch: { geometry: { x: 100, y: 50, width: 800, height: 150, rotation: 0 } } }, ...operations]);
    expect(box()).toEqual([600, 5, 160, 125]);
  });
});
