import { isAnchored, type Geometry, type Node, type Page } from "@layouthero/core";
import { rectInParent } from "./turnedBox.ts";
import { byId } from "./byId.ts";
import type { SceneBox } from "./types.ts";

const parentOf = (page: Page, node: Node): Node | undefined =>
  node.parent_id ? byId(page.nodes).get(node.parent_id.value) : undefined;

/** Whether the frame around the layer puts it in its place, so that its own X and Y do nothing. */
export function isLaidOut(page: Page, node: Node): boolean {
  const parent = parentOf(page, node);
  return parent !== undefined && parent.layout.kind !== "none" && !isAnchored(node);
}

/**
 * The boxes of the canvas with the sizes of the screen shown at another width, for the layers that are on that screen.
 * The places stay those of the canvas.
 */
export function sizedAs(sceneNodes: readonly SceneBox[] | null | undefined, atWidth: readonly SceneBox[] | null | undefined): readonly SceneBox[] | null | undefined {
  if (!sceneNodes || !atWidth) return sceneNodes;
  const there = byId(atWidth);
  return sceneNodes.map((box) => {
    const other = there.get(box.id);
    return other ? { ...box, width: other.width, height: other.height, ...(other.slots ? { slots: other.slots } : {}), ...(other.tracks ? { tracks: other.tracks } : {}) } : box;
  });
}

/** The boxes of a drawn scene, each grid with its columns and rows. */
export function sceneBoxes(scene: { nodes: SceneBox[]; grids?: { id: string; columns: [number, number][]; rows: [number, number][] }[] }): SceneBox[] {
  if (!scene.grids?.length) return scene.nodes;
  const grids = byId(scene.grids);
  return scene.nodes.map((box) => {
    const grid = grids.get(box.id);
    return grid ? { ...box, tracks: { columns: grid.columns, rows: grid.rows } } : box;
  });
}

/**
 * The numbers of a layer as the canvas shows them. The document keeps what was typed last, also for a side that hugs or
 * fills and for a layer that an auto layout puts in its place; there the engine has the real ones.
 */
export function shownGeometry(page: Page, node: Node, sceneNodes: readonly SceneBox[] | null | undefined, fine = 100): Geometry {
  const own = node.geometry;
  // By index: with thousands of layers chosen, a search through the list for each one is too slow.
  const boxes = sceneNodes ? byId(sceneNodes) : null;
  const box = boxes?.get(node.id.value);
  if (!box) return own;
  const pick = (real: number, typed: number) => (Math.abs(real - typed) < 0.01 ? typed : Math.round(real * fine) / fine + 0);
  const laidOut = isLaidOut(page, node);
  const placed = laidOut || isAnchored(node);
  const parent = placed ? parentOf(page, node) : undefined;
  const local = parent ? rectInParent(box, boxes!.get(parent.id.value) ?? parent.geometry) : null;
  const measured = laidOut || node.kind === "instance";
  return {
    x: local ? pick(local.x, own.x) : own.x,
    y: local ? pick(local.y, own.y) : own.y,
    width: measured || node.size_mode[0] !== "fixed" || node.size_rel?.width ? pick(box.width, own.width) : own.width,
    height: measured || node.size_mode[1] !== "fixed" || node.size_rel?.height ? pick(box.height, own.height) : own.height,
    rotation: own.rotation,
  };
}
