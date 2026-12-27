// What does not leave the device by default: one rule for the assistant and for agents connected over MCP.
import type { Document, Node } from "./index";
import { resolveInstance, seenLayer } from "./components";
import { documentInUse } from "./library";
import { effectiveArtworkTheme } from "./tokens";
import type { ResolvedValues } from "./variables";

export interface WithheldOptions {
  /** A person may let an agent read hidden layers. Private and confidential ones stay withheld. */
  includeHidden?: boolean;
}

/**
 * Whether a layer is hidden as a person sees it, in the theme the project is shown in: an on/off variable
 * decides over what the layer stores, and an instance whose component's root is hidden draws nothing. What a
 * layer contains is hidden with it; the caller follows the parents. Everything that holds back hidden layers
 * asks here.
 */
export function hiddenLayers(document: Document): (node: Node) => boolean {
  const theme = effectiveArtworkTheme(document);
  const values: ResolvedValues = new Map();
  let used: Document | null = null;
  const rootHidden = (node: Node): boolean => {
    if (node.kind !== "instance" || !node.component_ref) return false;
    used ??= documentInUse(document);
    const component = used.components.find((item) => item.id.value === node.component_ref!.value);
    if (!component) return false;
    const root = resolveInstance(used, node, theme).resolved_nodes.find((item) => item.template_node_id.value === component.root_node_id.value);
    return root !== undefined && !root.node.visible;
  };
  return (node) => !seenLayer(document, node, values).visible || rootHidden(node);
}

const secret = (node: Node): boolean => node.semantic_role === "private" || node.semantic_role === "confidential";

/**
 * The components whose root is private or confidential, as they are now or as a pinned release shows them, also
 * through a root that is an instance of one. An instance draws that root, whatever role it has itself.
 */
function secretComponents(document: Document): Set<string> {
  const used = documentInUse(document);
  const components = [...document.components, ...(used === document ? [] : used.components)];
  const found = new Set<string>();
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    for (const component of components) {
      const root = component.nodes.find((node) => node.id.value === component.root_node_id?.value);
      if (root && (secret(root) || found.has(root.component_ref?.value ?? ""))) found.add(component.id.value);
    }
  }
  return found;
}

/**
 * Ids of private, confidential or hidden layers and of all they contain, on pages and in components, and of the
 * instances of a component whose root is private or confidential.
 */
export function withheldLayerIds(document: Document, options: WithheldOptions = {}): string[] {
  const nodes = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) nodes.set(node.id.value, node);
  for (const component of document.components) for (const node of component.nodes) nodes.set(node.id.value, node);
  const known = new Map<string, boolean>();
  const hidden = options.includeHidden ? null : hiddenLayers(document);
  const secrets = secretComponents(document);
  const isWithheld = (node: Node, seen: Set<string>): boolean => {
    const id = node.id.value;
    const before = known.get(id);
    if (before !== undefined) return before;
    const parent = node.parent_id ? nodes.get(node.parent_id.value) : undefined;
    const result =
      (hidden !== null && hidden(node)) ||
      secret(node) ||
      (node.kind === "instance" && secrets.has(node.component_ref?.value ?? "")) ||
      (parent !== undefined && !seen.has(id) && isWithheld(parent, seen.add(id)));
    known.set(id, result);
    return result;
  };
  return [...nodes.values()].filter((node) => isWithheld(node, new Set())).map((node) => node.id.value);
}
