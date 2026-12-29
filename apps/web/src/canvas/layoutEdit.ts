// V5-F08, 0.4.7: a new gap or padding of an auto layout as operations. A token that says the value is let go in the
// same step, or it would go on saying the old one.
import type { Layout, Node, Operation } from "@layouthero/core";

/** What a token may say on its own: `padding` for all sides, or one side of it. */
export type LayoutValue = "gap" | "row_gap" | "padding" | "padding_top" | "padding_right" | "padding_bottom" | "padding_left";

export interface LayoutEdit {
  operations: Operation[];
  /** A token was let go. */
  released: boolean;
}

/** `changed` names the values the person set; only their tokens are let go. */
export function layoutEdit(node: Node, layout: Layout, changed: readonly LayoutValue[]): LayoutEdit {
  const bound = changed.filter((property) => node.token_bindings?.[property]);
  return {
    operations: [
      ...bound.map((property): Operation => ({ kind: "BindToken", node_id: node.id, property, token_id: null })),
      { kind: "SetLayout", id: node.id, layout },
    ],
    released: bound.length > 0,
  };
}
