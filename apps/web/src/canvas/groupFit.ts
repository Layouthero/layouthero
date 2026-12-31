/**
 * A group is as large as what lies in it. An edit that changes the size of a group stretches its layers, and an
 * edit that moves, resizes, adds or removes a layer of a group gives the group its new size. Both belong to the
 * same batch, so they are one undo step.
 */
import type { Document, Geometry, Node, Operation, Page } from "@layouthero/core";
import { unionBounds } from "@layouthero/renderer";
import { groupContentOperations, stretchesContent } from "./scaleLayers.ts";
import { throughLocks } from "./throughLocks.ts";
import { centreOf, turnPoint, turnedBounds } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;
const near = (a: number, b: number) => Math.abs(a - b) < 0.002;

/** The size of these comes from the group itself, so fitting the group to them would change the picture. */
function fits(node: Node): boolean {
  return stretchesContent(node) && !node.surface?.mask && !node.surface?.boolean;
}

/** The page after the batch, only as far as sizes, parents and the lists of layers go. */
class After {
  private readonly changed = new Map<string, Node | null>();
  private readonly before: ReadonlyMap<string, Node>;
  constructor(before: ReadonlyMap<string, Node>) {
    this.before = before;
  }

  get(id: string): Node | undefined {
    const own = this.changed.get(id);
    return own === null ? undefined : (own ?? this.before.get(id));
  }

  set(id: string, patch: Partial<Node>): void {
    const node = this.get(id);
    if (node) this.changed.set(id, { ...node, ...patch });
  }

  take(id: string): void {
    const parent = this.get(id)?.parent_id?.value;
    if (parent) this.set(parent, { children: this.get(parent)!.children.filter((child) => child.value !== id) });
  }

  put(node: Node, parentId: string | null): void {
    const id = node.id.value;
    this.changed.set(id, { ...node, parent_id: parentId === null ? null : { value: parentId } });
    const parent = parentId === null ? undefined : this.get(parentId);
    if (parent && !parent.children.some((child) => child.value === id)) this.set(parentId!, { children: [...parent.children, { value: id }] });
  }

  remove(id: string): void {
    this.take(id);
    this.changed.set(id, null);
  }
}

export function withFittedGroups(document: Document, batch: CanvasBatch, sceneNodes: readonly SceneBox[] | null): CanvasBatch {
  const page = document.manifest.pages.find((item) => batch.operations.some((operation) => touchesPage(item, operation)));
  if (!page || !page.nodes.some(fits)) return batch;
  const before = new Map(page.nodes.map((node) => [node.id.value, node]));
  const scene = new Map((sceneNodes ?? []).map((box) => [box.id, box]));

  const operations: Operation[] = [];
  const named = new Set(batch.operations.flatMap((operation) => ("id" in operation && operation.id ? [(operation.id as { value: string }).value] : [])));
  const resizedByHand = new Set<string>();
  for (const operation of batch.operations) {
    operations.push(operation);
    if (operation.kind !== "UpdateNode" || !operation.patch.geometry) continue;
    const id = operation.id.value;
    const node = before.get(id);
    if (!node || !stretchesContent(node)) continue;
    const [sx, sy] = [operation.patch.geometry.width / Math.max(node.geometry.width, 1e-6), operation.patch.geometry.height / Math.max(node.geometry.height, 1e-6)];
    if (near(sx, 1) && near(sy, 1)) continue;
    resizedByHand.add(id);
    // A batch that already says what happens to the content is left alone.
    if (node.children.some((child) => named.has(child.value))) continue;
    operations.push(...groupContentOperations(page, sceneNodes, id, sx, sy));
  }

  const after = new After(before);
  const parents = new Set<string>();
  const sized = new Set<string>();
  // What is pasted or imported comes with groups of the right size.
  const created = new Set(batch.operations.flatMap((operation) => (operation.kind === "CreateNode" ? [operation.node.id.value] : [])));
  const touch = (parentId: string | null | undefined) => {
    if (parentId && !created.has(parentId)) parents.add(parentId);
  };
  for (const operation of operations) {
    if (operation.kind === "UpdateNode" && operation.patch.geometry) {
      const id = operation.id.value;
      after.set(id, { geometry: operation.patch.geometry, ...(operation.patch.size_mode ? { size_mode: operation.patch.size_mode } : {}) });
      sized.add(id);
      touch(after.get(id)?.parent_id?.value);
    } else if (operation.kind === "DeleteNode") {
      touch(after.get(operation.id.value)?.parent_id?.value);
      after.remove(operation.id.value);
    } else if (operation.kind === "MoveNodeToPage") {
      for (const id of [operation.id, ...(operation.with ?? [])]) {
        touch(after.get(id.value)?.parent_id?.value);
        after.remove(id.value);
      }
    } else if (operation.kind === "MoveNode") {
      const node = after.get(operation.id.value);
      if (!node) continue;
      touch(node.parent_id?.value);
      after.take(operation.id.value);
      after.put(node, operation.parent_id?.value ?? null);
      touch(operation.parent_id?.value);
    } else if (operation.kind === "CreateNode") {
      after.put(operation.node, operation.node.parent_id?.value ?? null);
      sized.add(operation.node.id.value);
      touch(operation.node.parent_id?.value);
    }
  }

  const update = (id: string, geometry: Geometry) => {
    after.set(id, { geometry });
    // A locked layer in a group whose corner moves gets the numbers that keep it where it is on the page.
    operations.push(...throughLocks(after.get(id)!, [{ kind: "UpdateNode", id: { value: id }, patch: { geometry } }]));
  };
  /** The deepest groups first: their size counts in the groups around them. */
  const depth = (id: string): number => {
    const parent = after.get(id)?.parent_id?.value;
    return parent ? depth(parent) + 1 : 0;
  };
  while (parents.size > 0) {
    const id = [...parents].reduce((deepest, item) => (depth(item) > depth(deepest) ? item : deepest));
    parents.delete(id);
    const group = after.get(id);
    if (!group || !fits(group) || resizedByHand.has(id)) continue;
    const children = group.children.flatMap(({ value }) => after.get(value) ?? []);
    if (children.length === 0) {
      // The last layer went elsewhere: an empty group would stay behind as a box that nothing shows.
      if (before.get(id)?.children.length) {
        touch(group.parent_id?.value);
        after.remove(id);
        operations.push({ kind: "DeleteNode", id: { value: id } });
      }
      continue;
    }
    const content = unionBounds(
      children.map((child) => {
        const shown = sized.has(child.id.value) && child.size_mode.every((mode) => mode === "fixed") ? undefined : scene.get(child.id.value);
        return turnedBounds({ ...child.geometry, ...(shown ? { width: shown.width, height: shown.height } : {}) });
      }),
    );
    const old = group.geometry;
    if (near(content.x, 0) && near(content.y, 0) && near(content.width, old.width) && near(content.height, old.height)) continue;
    for (const child of children) {
      if (near(content.x, 0) && near(content.y, 0)) break;
      update(child.id.value, { ...child.geometry, x: round(child.geometry.x - content.x), y: round(child.geometry.y - content.y) });
    }
    // The group turns around its middle, and the middle has moved.
    const centre = turnPoint(centreOf({ ...content, x: old.x + content.x, y: old.y + content.y }), centreOf(old), old.rotation);
    update(id, { ...old, x: round(centre.x - content.width / 2), y: round(centre.y - content.height / 2), width: round(content.width), height: round(content.height) });
    sized.add(id);
    touch(group.parent_id?.value);
  }
  return operations.length === batch.operations.length ? batch : { ...batch, operations };
}

function touchesPage(page: Page, operation: Operation): boolean {
  if (operation.kind === "UpdateNode") return operation.patch.geometry !== undefined && page.nodes.some((node) => node.id.value === operation.id.value);
  if (operation.kind === "DeleteNode" || operation.kind === "MoveNode" || operation.kind === "MoveNodeToPage") return page.nodes.some((node) => node.id.value === operation.id.value);
  if (operation.kind !== "CreateNode" || !operation.node.parent_id) return false;
  const parentId = operation.node.parent_id.value;
  return page.nodes.some((node) => node.id.value === parentId);
}
