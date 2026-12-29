// V5-F08, 0.4.8, N021: the size a layer gets from the keys. The top left corner stays where it is.
import { beforeEach, describe, expect, it } from "vitest";
import type { Document, Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { resizeLayers } from "./keyResize.ts";
import { turnPoint } from "./turnedBox.ts";

beforeEach(() => setLocale("en"));

const rect = (id: string, parent: string | null, more: Partial<Node> = {}): Node =>
  boxNode(id, parent, [], { kind: "rect", geometry: { x: 10, y: 20, width: 100, height: 60, rotation: 0 }, ...more });
const frame = (id: string, children: string[], more: Partial<Node> = {}): Node =>
  boxNode(id, null, children, { geometry: { x: 0, y: 0, width: 600, height: 400, rotation: 0 }, ...more });

/** The batch for the keys, on a page that draws every layer at its stored size unless `shown` says otherwise. */
function resize(nodes: Node[], selection: string[], dw: number, dh: number, shown: Record<string, { width: number; height: number }> = {}, components?: Document["components"]) {
  const document = boxDocument(nodes);
  if (components) document.components = components;
  const page = document.manifest.pages[0]!;
  const sceneNodes = page.nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, ...shown[n.id.value], painted: true }));
  return resizeLayers({ document, page, sceneNodes, selection, dw, dh, locale: "en" });
}
const patches = (result: ReturnType<typeof resize>) =>
  Object.fromEntries((result.batch?.operations ?? []).map((op) => (op.kind === "UpdateNode" ? [`${op.id.value}`, op.patch] : [`${(op as { id: { value: string } }).id.value}:${op.kind}`, op])));

describe("resizing from the keys", () => {
  it("grows and shrinks to the right and down, each chosen layer by itself", () => {
    const result = resize([rect("a", null), rect("b", null, { geometry: { x: 300, y: 20, width: 40, height: 60, rotation: 0 } })], ["a", "b"], 10, 0);
    expect(patches(result)).toEqual({
      a: { geometry: { x: 10, y: 20, width: 110, height: 60, rotation: 0 } },
      b: { geometry: { x: 300, y: 20, width: 50, height: 60, rotation: 0 } },
    });
    expect(result.message).toBe("Resized 2 layers.");

    expect(patches(resize([rect("a", null)], ["a"], 0, -0.5))).toEqual({ a: { geometry: { x: 10, y: 20, width: 100, height: 59.5, rotation: 0 } } });
    expect(resize([rect("a", null)], ["a"], 0, -0.5).message).toBe("a is now 100 × 59.5 px.");
  });

  it("keeps the top left corner of a turned layer, along its own sides", () => {
    const turned = rect("a", null, { geometry: { x: 0, y: 10, width: 100, height: 60, rotation: 90 } });
    const corner = (g: { x: number; y: number; width: number; height: number; rotation: number }) =>
      turnPoint({ x: g.x, y: g.y }, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, g.rotation);
    const after = patches(resize([turned], ["a"], 10, 0)).a as { geometry: Node["geometry"] };
    expect(after.geometry).toEqual({ x: -5, y: 15, width: 110, height: 60, rotation: 90 });
    expect(corner(after.geometry).x).toBeCloseTo(corner(turned.geometry).x, 2);
    expect(corner(after.geometry).y).toBeCloseTo(corner(turned.geometry).y, 2);
  });

  it("makes a side that hugs or fills fixed, starting from the size on screen, and says so", () => {
    const nodes = [
      frame("f", ["a"], { layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
      rect("a", "f", { size_mode: ["fill", "fixed"] }),
    ];
    const result = resize(nodes, ["a"], -10, 0, { a: { width: 600, height: 60 } });
    // The place is the layout's: X and Y stay as they are stored.
    expect(patches(result)).toEqual({ a: { geometry: { x: 10, y: 20, width: 590, height: 60, rotation: 0 }, size_mode: ["fixed", "fixed"] } });
    expect(result.message).toBe("a is now 590 × 60 px. Width is now fixed, no longer hug or fill.");
  });

  it("counts a second press that comes before the new picture", () => {
    // The picture still shows 100 px: a side set by hand is what the document says by now.
    const resized = rect("a", null, { geometry: { x: 10, y: 20, width: 110, height: 60, rotation: 0 } });
    expect(patches(resize([resized], ["a"], 10, 0, { a: { width: 100, height: 60 } })).a).toEqual({ geometry: { x: 10, y: 20, width: 120, height: 60, rotation: 0 } });
    // A side between two pins is as large as they leave of the frame, whatever the old picture says.
    const pinned = [
      frame("f", ["a"]),
      rect("a", "f", { size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 30, end: 30 }, y: { kind: "start", offset: 20 } } }),
    ];
    const again = resize(pinned, ["a"], 10, 0, { a: { width: 530, height: 60 } });
    expect(again.message).toBe("a is now 550 × 60 px.");
    expect((patches(again)["a:SetPlacement"] as { placement: Node["placement"] }).placement?.x).toEqual({ kind: "stretch", start: 30, end: 20 });
  });

  it("stops at the minimum and the maximum of a layer, and says which", () => {
    const bounded = rect("a", null, { min: [95, 0], max: [105, 60] });
    expect(patches(resize([bounded], ["a"], 10, 0)).a).toEqual({ geometry: { x: 10, y: 20, width: 105, height: 60, rotation: 0 } });
    expect(patches(resize([bounded], ["a"], -10, 0)).a).toEqual({ geometry: { x: 10, y: 20, width: 95, height: 60, rotation: 0 } });
    expect(resize([bounded], ["a"], 0, 1)).toEqual({ batch: null, message: "a is at its maximum height, so it was not resized." });
    expect(resize([rect("a", null, { geometry: { x: 0, y: 0, width: 1, height: 60, rotation: 0 } })], ["a"], -1, 0)).toEqual({
      batch: null,
      message: "a is at its minimum width, so it was not resized.",
    });
    // A line has no height: shrinking it does not give it one.
    expect(resize([rect("a", null, { geometry: { x: 0, y: 0, width: 100, height: 0, rotation: 0 } })], ["a"], 0, -1).batch).toBeNull();
  });

  it("leaves a side that the component of an instance sets", () => {
    const template = boxNode("t", null, [], { geometry: { x: 0, y: 0, width: 100, height: 60, rotation: 0 }, size_mode: ["hug", "fixed"] });
    const components = [{ id: { value: "c" }, name: "Card", root_node_id: { value: "t" }, nodes: [template] }] as unknown as Document["components"];
    const card = rect("a", null, { kind: "instance", component_ref: { value: "c" } } as Partial<Node>);
    expect(resize([card], ["a"], 10, 0, {}, components)).toEqual({ batch: null, message: "The component of a sets its width, so it was not resized." });
    // The other side is the instance's own.
    expect(patches(resize([card], ["a"], 0, 10, {}, components)).a).toEqual({ geometry: { x: 10, y: 20, width: 100, height: 70, rotation: 0 } });
  });

  it("moves the anchors of a pinned layer, so that its top left corner stays", () => {
    const pinned = (x: NonNullable<Node["placement"]>["x"], more: Partial<Node> = {}) =>
      [frame("f", ["a"]), rect("a", "f", { placement: { x, y: { kind: "start", offset: 20 } }, ...more })];
    const anchors = (result: ReturnType<typeof resize>) => (patches(result)["a:SetPlacement"] as { placement: Node["placement"] } | undefined)?.placement?.x;

    // From the start nothing moves; from the end and the centre the offset follows the new width.
    expect(anchors(resize(pinned({ kind: "start", offset: 30 }), ["a"], 10, 0))).toBeUndefined();
    expect(anchors(resize(pinned({ kind: "end", offset: 30 }), ["a"], 10, 0))).toEqual({ kind: "end", offset: 20 });
    expect(anchors(resize(pinned({ kind: "center", offset: 0 }), ["a"], 10, 0))).toEqual({ kind: "center", offset: 5 });

    // A side that stretches between two edges stays so: its far edge moves.
    const stretched = resize(pinned({ kind: "stretch", start: 30, end: 40 }, { size_mode: ["fill", "fixed"] }), ["a"], 10, 0, { a: { width: 530, height: 60 } });
    expect(anchors(stretched)).toEqual({ kind: "stretch", start: 30, end: 30 });
    expect((patches(stretched).a as { size_mode?: unknown } | undefined)?.size_mode).toBeUndefined();
    expect(stretched.message).toBe("a is now 540 × 60 px.");
  });

  it("leaves locked and hidden layers out and counts them", () => {
    const nodes = [rect("a", null), rect("b", null, { locked: true }), rect("c", null, { visible: false })];
    const result = resize(nodes, ["a", "b", "c"], 10, 0);
    expect(Object.keys(patches(result))).toEqual(["a"]);
    expect(result.message).toBe("a is now 110 × 60 px. 2 locked or hidden layers were left out.");
    expect(resize(nodes, ["b"], 10, 0).batch).toBeNull();
    expect(resize(nodes, ["b"], 10, 0).message).toMatch(/b.*locked/i);
  });
});

describe("a layer held by both sides of its frame, at a limit of its own", () => {
  const pinned = (more: Partial<Node>) =>
    rect("a", "f", { placement: { x: { kind: "stretch", start: 0, end: 0 }, y: { kind: "start", offset: 20 } }, size_mode: ["fill", "fixed"], ...more });
  const placed = (result: ReturnType<typeof resize>) => (patches(result)["a:SetPlacement"] as { placement: { x: unknown } } | undefined)?.placement.x;

  it("gets the size the keys say when it shrinks from its maximum, not only other pins", () => {
    const nodes = [frame("f", ["a"]), pinned({ max: [200, 100000] })];
    const result = resize(nodes, ["a"], -10, 0, { a: { width: 200, height: 60 } });
    expect(result.message).toBe("a is now 190 × 60 px.");
    // 600 - 0 - 410 = 190: the pins leave just what is said.
    expect(placed(result)).toEqual({ kind: "stretch", start: 0, end: 410 });
  });

  it("and when it grows from its minimum", () => {
    const nodes = [frame("f", ["a"], { geometry: { x: 0, y: 0, width: 100, height: 400, rotation: 0 } }), pinned({ min: [150, 0] })];
    const result = resize(nodes, ["a"], 10, 0, { a: { width: 150, height: 60 } });
    expect(result.message).toBe("a is now 160 × 60 px.");
    expect(placed(result)).toEqual({ kind: "stretch", start: 0, end: -60 });
  });
});
