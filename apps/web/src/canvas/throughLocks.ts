// A lock keeps a layer from being edited by hand, not from what its parent does: a layout switched off writes where
// the layout had put a locked layer, so that it stays there.
import type { Node, Operation } from "@layouthero/core";

/** `operations` on `node`, with its lock lifted for them. */
export function throughLocks(node: Node, operations: Operation[]): Operation[] {
  if (!node.locked || operations.length === 0) return operations;
  const lock = (locked: boolean): Operation => ({ kind: "UpdateNode", id: node.id, patch: { locked } });
  return [lock(false), ...operations, lock(true)];
}
