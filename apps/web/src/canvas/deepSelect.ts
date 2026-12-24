import type { Page } from "@layouthero/core";
import { paintOrder, sceneBoxContains, selectionBlock, type SelectBlockReason } from "./selection.ts";
import type { SceneBox } from "./types.ts";

export interface DeepHit {
  id: string;
  name: string;
  kind: string;
  depth: number;
  locked: boolean;
  blockedReason: SelectBlockReason | null;
  selectable: boolean;
}

function nodeDepth(byId: Map<string, { parent_id: { value: string } | null }>, id: string): number {
  let depth = 0;
  const seen = new Set<string>();
  let parent = byId.get(id)?.parent_id ?? null;
  while (parent && !seen.has(parent.value)) {
    seen.add(parent.value);
    depth += 1;
    parent = byId.get(parent.value)?.parent_id ?? null;
  }
  return depth;
}

function effectivelyHidden(
  byId: Map<string, { visible: boolean; parent_id: { value: string } | null }>,
  id: string,
): boolean {
  const seen = new Set<string>();
  let current: string | null = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    const node = byId.get(current);
    if (!node) return false;
    if (!node.visible) return true;
    current = node.parent_id?.value ?? null;
  }
  return false;
}

/**
 * List all painted objects under a point, from the topmost painted object to
 * the bottom one. Hidden objects and their descendants are omitted. Locked
 * objects and objects under a locked ancestor are kept and marked blocked.
 */
export function deepHitStack(
  page: Page,
  sceneNodes: readonly SceneBox[],
  x: number,
  y: number,
): DeepHit[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map(sceneNodes.map((node) => [node.id, node]));
  const order = paintOrder(page);
  const indexed: Array<{ hit: DeepHit; paintIndex: number }> = [];
  order.forEach((id, paintIndex) => {
    const node = byId.get(id);
    const box = sceneById.get(id);
    if (!node || !box || !box.painted) return;
    if (effectivelyHidden(byId, id)) return;
    if (!sceneBoxContains(box, node, x, y)) return;
    const block = selectionBlock(page, id);
    indexed.push({
      paintIndex,
      hit: {
        id,
        name: node.name,
        kind: node.kind,
        depth: nodeDepth(byId, id),
        locked:
          node.locked ||
          (block.ok ? false : block.reason === "locked" || block.reason === "locked-ancestor"),
        blockedReason: block.ok ? null : block.reason,
        selectable: block.ok,
      },
    });
  });
  indexed.sort((a, b) => b.paintIndex - a.paintIndex);
  return indexed.map((entry) => entry.hit);
}

/**
 * Select the next selectable object below the current selection in the hit
 * stack. With no matching current selection the topmost selectable hit is used.
 */
export function nextDeepHit(stack: readonly DeepHit[], currentIds?: readonly string[]): DeepHit | null {
  if (stack.length === 0) return null;
  let start = 0;
  if (currentIds && currentIds.length > 0) {
    const currentIndex = stack.findIndex((hit) => currentIds.includes(hit.id));
    if (currentIndex >= 0) start = currentIndex + 1;
  }
  for (let index = start; index < stack.length; index += 1) {
    const hit = stack[index]!;
    if (hit.selectable) return hit;
  }
  return null;
}

/**
 * Enter a group from the current selection: pick the topmost selectable
 * descendant of `groupId` under the point. Returns null when the point does
 * not touch a child of that group.
 */
export function enterGroupHit(
  page: Page,
  sceneNodes: readonly SceneBox[],
  x: number,
  y: number,
  groupId: string,
): DeepHit | null {
  const stack = deepHitStack(page, sceneNodes, x, y);
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  for (const hit of stack) {
    if (hit.id === groupId || !hit.selectable) continue;
    const chain = new Set<string>();
    const seen = new Set<string>();
    let current: string | null = byId.get(hit.id)?.parent_id?.value ?? null;
    while (current && !seen.has(current)) {
      seen.add(current);
      chain.add(current);
      current = byId.get(current)?.parent_id?.value ?? null;
    }
    if (chain.has(groupId)) return hit;
  }
  return null;
}

/** The bottom-most selectable object in the stack (lowest in paint order). */
export function deepestSelectableHit(stack: readonly DeepHit[]): DeepHit | null {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index]!.selectable) return stack[index]!;
  }
  return null;
}

/** Move selection to the parent of each selected node; clears at page roots. */
export function exitSelectionToParent(
  page: Page,
  selection: readonly string[],
): { selection: string[]; exited: boolean } {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const parents: string[] = [];
  for (const id of selection) {
    const parent = byId.get(id)?.parent_id?.value;
    if (parent && !parents.includes(parent)) parents.push(parent);
  }
  if (parents.length === 0) return { selection: [], exited: false };
  return { selection: parents, exited: true };
}

/** Ancestor chain from page root to the node, including the node. */
export function selectionAncestry(page: Page, id: string): string[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.unshift(current);
    current = byId.get(current)?.parent_id?.value ?? null;
  }
  return chain;
}
