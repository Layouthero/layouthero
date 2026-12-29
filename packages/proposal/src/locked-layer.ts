// A locked layer is not got around. The cores refuse a change of one, but not on these ways: unlocking it in the
// same change, or changing a layer of a component through the component. What an agent or the assistant proposes is
// checked here, where every proposal is made.
import { canonicalJson, type Document, type Node, type Operation } from "@layouthero/core";

const refusal = (node: Node): string => `Layer ${node.name} is locked; a person unlocks it in the editor`;

/** Why the list may not be proposed, or null. `after` is the document it makes. */
export function lockedLayer(before: Document, after: Document, operations: readonly Operation[]): string | null {
  const layers = new Map(
    [...before.manifest.pages.flatMap((page) => page.nodes), ...before.components.flatMap((component) => component.nodes)].map((node) => [node.id.value, node]),
  );
  for (const operation of operations) {
    if (operation.kind === "UpdateNode" && operation.patch.locked === false) {
      const node = layers.get(operation.id.value);
      if (node?.locked) return refusal(node);
    }
    if (operation.kind !== "UpdateComponent") continue;
    const component = before.components.find((entry) => entry.id.value === operation.id.value);
    const locked = component?.nodes.filter((node) => node.locked) ?? [];
    const patched = locked.find((node) => operation.patch.node_patches?.some((patch) => patch.id.value === node.id.value));
    if (patched) return refusal(patched);
    if (!operation.patch.nodes) continue;
    // The whole layers of the component are given again: a locked one has to come back as it was.
    const made = after.components.find((entry) => entry.id.value === operation.id.value)?.nodes ?? [];
    const changed = locked.find((node) => canonicalJson(made.find((entry) => entry.id.value === node.id.value) ?? null) !== canonicalJson(node));
    if (changed) return refusal(changed);
  }
  return null;
}
