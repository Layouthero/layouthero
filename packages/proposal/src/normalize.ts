// Operation normalisation shared by preview and apply.
// A model that emits `SetStyle` on a node whose fill is bound to a token would see no change:
// the token binding wins when the node is rendered. The editor Inspector solves this by sending
// `[BindToken(fill, null), SetStyle]`; this does the same for every proposal so that the
// operations stored in a proposal (and therefore previewed and applied) are identical.
import type { Document, Id, Operation } from "@layouthero/core";

function fillBoundNodeIds(doc: Document): Set<string> {
  const bound = new Set<string>();
  const visit = (nodes: Document["manifest"]["pages"][number]["nodes"]) => {
    for (const node of nodes) if (node.token_bindings?.fill) bound.add(node.id.value);
  };
  for (const page of doc.manifest.pages) visit(page.nodes);
  for (const comp of doc.components) visit(comp.nodes);
  return bound;
}

export function normalizeOperations(base: Document, operations: readonly Operation[]): Operation[] {
  const bound = fillBoundNodeIds(base);
  const out: Operation[] = [];
  for (const op of operations) {
    if (op.kind === "BindToken" && !op.override_key?.trim() && op.property === "fill") {
      if (op.token_id === null) bound.delete(op.node_id.value);
      else bound.add(op.node_id.value);
    } else if (op.kind === "SetStyle" && bound.has(op.id.value)) {
      const detach: { kind: "BindToken"; node_id: Id; property: "fill"; token_id: null } = {
        kind: "BindToken",
        node_id: op.id,
        property: "fill",
        token_id: null,
      };
      out.push(detach);
      bound.delete(op.id.value);
    } else if (op.kind === "CreateNode" && op.node.token_bindings?.fill) {
      bound.add(op.node.id.value);
    } else if (op.kind === "DeleteNode") {
      bound.delete(op.id.value);
    }
    out.push(op);
  }
  return out;
}
