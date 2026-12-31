/** Resizing and turning one or several layers at once: the edits that give each of them its new box. */
import { isAnchored, type Node, type Operation, type Page } from "@layouthero/core";
import { normalizeRotation } from "./arrange.ts";
import { rectInParent, turnPoint, centreOf } from "./turnedBox.ts";
import { isLaidOut } from "./shownGeometry.ts";
import { percentGives, releasePercent } from "./percentByHand.ts";
import { pinnedBox, pinnedOperations, scaledPins } from "./pinsByHand.ts";
import type { Rect, SceneBox } from "./types.ts";

export type TurnedRect = Rect & { rotation: number };

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** How much the sides of a layer turned by `rotation` grow when the page around it is stretched by `sx`, `sy`. */
function sideScale(rotation: number, sx: number, sy: number): { width: number; height: number } {
  if (sx === sy) return { width: sx, height: sx };
  const angle = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { width: Math.hypot(sx * cos, sy * sin), height: Math.hypot(sx * sin, sy * cos) };
}

/** Where a box goes when the area `from` that holds it becomes the area `to`. */
export function scaledRect(rect: TurnedRect, from: Rect, to: Rect): Rect {
  const sx = to.width / Math.max(from.width, 1e-6);
  const sy = to.height / Math.max(from.height, 1e-6);
  const sides = sideScale(rect.rotation, sx, sy);
  const width = Math.max(1, rect.width * sides.width);
  const height = Math.max(1, rect.height * sides.height);
  const centre = centreOf(rect);
  return {
    x: round(to.x + (centre.x - from.x) * sx - width / 2),
    y: round(to.y + (centre.y - from.y) * sy - height / 2),
    width: round(width),
    height: round(height),
  };
}

/** The edit for a new size and place in the parent. A side that is set by hand no longer hugs or fills. */
export function sizeOperation(node: Node, shown: { width: number; height: number }, wanted: Rect): Operation | null {
  const old = node.geometry;
  // A percent that stays keeps the stored size below it: the drawn one, written there, would read as one set by hand.
  const rect = { ...wanted };
  for (const side of ["width", "height"] as const) if (percentGives(node, side) && rect[side] === round(shown[side])) rect[side] = old[side];
  const mode: Node["size_mode"] = [
    wanted.width !== round(shown.width) ? "fixed" : node.size_mode[0],
    wanted.height !== round(shown.height) ? "fixed" : node.size_mode[1],
  ];
  const sameMode = mode[0] === node.size_mode[0] && mode[1] === node.size_mode[1];
  if (sameMode && rect.x === old.x && rect.y === old.y && rect.width === old.width && rect.height === old.height) return null;
  return {
    kind: "UpdateNode",
    id: { value: node.id.value },
    patch: { geometry: { ...old, ...rect }, ...(sameMode ? {} : { size_mode: mode }) },
  };
}

/** The same edit, with the percent taken off a side that is set by hand. */
export function sizeOperations(node: Node, shown: { width: number; height: number }, rect: Rect): Operation[] {
  const release = releasePercent(node, (["width", "height"] as const).filter((side) => percentGives(node, side) && rect[side] !== round(shown[side])));
  const edit = sizeOperation(node, shown, rect);
  return [...(release ? [release] : []), ...(edit ? [edit] : [])];
}

interface Boxes {
  byId: ReadonlyMap<string, Node>;
  scene: ReadonlyMap<string, SceneBox>;
}

function boxesOf(page: Page, sceneNodes: readonly SceneBox[] | null): Boxes {
  return {
    byId: new Map(page.nodes.map((node) => [node.id.value, node])),
    scene: new Map((sceneNodes ?? []).map((box) => [box.id, box])),
  };
}

function inParent({ byId, scene }: Boxes, node: Node, rect: Rect): Rect {
  const parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
  if (!parent) return rect;
  const local = rectInParent(rect, scene.get(parent.id.value) ?? { x: parent.geometry.x, y: parent.geometry.y });
  return { x: round(local.x), y: round(local.y), width: rect.width, height: rect.height };
}

/** What lies in a group is stretched with it, also in the groups inside it. A frame keeps what lies in it. */
export function groupContentOperations(page: Page, sceneNodes: readonly SceneBox[] | null, groupId: string, sx: number, sy: number): Operation[] {
  const boxes = boxesOf(page, sceneNodes);
  return contentOperations(boxes, groupId, sx, sy);
}

function contentOperations(boxes: Boxes, groupId: string, sx: number, sy: number): Operation[] {
  const operations: Operation[] = [];
  for (const { value: id } of boxes.byId.get(groupId)?.children ?? []) {
    const child = boxes.byId.get(id);
    if (!child) continue;
    const { x, y, rotation } = child.geometry;
    const { width, height } = boxes.scene.get(id) ?? child.geometry;
    const rect = scaledRect({ x, y, width, height, rotation }, { x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 0, width: sx, height: sy });
    if (child.placement) {
      // Only the size: the pins grow with the group, and a side between two of them follows.
      const size = pinnedOperations(child, { x: 0, y: 0, width, height }, { x: 0, y: 0, width: rect.width, height: rect.height });
      operations.push(...size.filter((operation) => operation.kind !== "SetPlacement"));
      operations.push({ kind: "SetPlacement", id: { value: id }, placement: scaledPins(child.placement, sx, sy) });
    } else {
      operations.push(...sizeOperations(child, { width, height }, rect));
    }
    if (stretchesContent(child)) {
      operations.push(...contentOperations(boxes, id, rect.width / Math.max(width, 1e-6), rect.height / Math.max(height, 1e-6)));
    }
  }
  return operations;
}

export function stretchesContent(node: Node): boolean {
  return node.kind === "group" && node.layout.kind === "none";
}

/** The edits that give each layer its new box on the page. */
export function resizeOperations(page: Page, sceneNodes: readonly SceneBox[] | null, targets: ReadonlyMap<string, Rect>): Operation[] {
  const boxes = boxesOf(page, sceneNodes);
  const operations: Operation[] = [];
  for (const [id, rect] of targets) {
    const node = boxes.byId.get(id);
    if (!node) continue;
    if (node.placement) {
      operations.push(...pinnedOperations(node, pinnedBox(page, node, sceneNodes), inParent(boxes, node, rect)));
      continue;
    }
    // A layer that its frame puts in its place is not where X and Y say, so those stay.
    const { x, y } = isLaidOut(page, node) ? node.geometry : inParent(boxes, node, rect);
    operations.push(...sizeOperations(node, boxes.scene.get(id) ?? node.geometry, { ...rect, x, y }));
  }
  return operations;
}

/** The angle of a drag around `centre`, from the point where it began, in degrees. */
export function turnedBy(centre: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }): number {
  const angle = (point: { x: number; y: number }) => Math.atan2(point.y - centre.y, point.x - centre.x);
  return normalizeRotation(((angle(to) - angle(from)) * 180) / Math.PI);
}

/** A turn that ends on a whole degree, or with `steps` on a multiple of 15. */
export function settledTurn(base: number, degrees: number, steps: boolean): number {
  const step = steps ? 15 : 1;
  return normalizeRotation(Math.round((base + degrees) / step) * step - base);
}

/** Where the box of a layer goes when the selection is turned around one centre. */
export function turnedRect(rect: TurnedRect, centre: { x: number; y: number }, degrees: number): TurnedRect {
  const at = turnPoint(centreOf(rect), centre, degrees);
  return { x: at.x - rect.width / 2, y: at.y - rect.height / 2, width: rect.width, height: rect.height, rotation: normalizeRotation(rect.rotation + degrees) };
}

/** The edits that turn the layers around one centre. A layer that its frame lays out turns where it is. */
export function turnOperations(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  targets: ReadonlyMap<string, TurnedRect>,
  centre: { x: number; y: number },
  degrees: number,
): Operation[] {
  if (degrees === 0) return [];
  const boxes = boxesOf(page, sceneNodes);
  const operations: Operation[] = [];
  for (const [id, rect] of targets) {
    const node = boxes.byId.get(id);
    if (!node) continue;
    const parent = node.parent_id ? boxes.byId.get(node.parent_id.value) : undefined;
    const placed = isAnchored(node) || (parent !== undefined && parent.layout.kind !== "none");
    const local = placed || targets.size === 1 ? node.geometry : inParent(boxes, node, turnedRect(rect, centre, degrees));
    operations.push({
      kind: "UpdateNode",
      id: { value: id },
      patch: { geometry: { ...node.geometry, x: local.x, y: local.y, rotation: normalizeRotation(node.geometry.rotation + degrees) } },
    });
  }
  return operations;
}
