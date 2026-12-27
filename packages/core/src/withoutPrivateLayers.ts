// The document as an export may show it: private and confidential layers left out, by default.
// The caller's document is never changed, and when nothing is private the same object comes back.
import type { Component, Document, Node, Page } from "./index";
import {
  findComponentProperty,
  parsePropertyPath,
  resolveNestedOverridePath,
} from "./components";
import { documentInUse } from "./library";
import { withheldLayerIds } from "./withheld";

export interface LeftOutLayer {
  id: string;
  name: string;
  where: "page" | "component";
  holderId: string;
  holderName: string;
  /** Layers inside it. */
  inside: number;
}

export interface PublicDocument {
  document: Document;
  left: LeftOutLayer[];
}

/** A part of a key that is a left-out layer, when the key cannot be resolved as a path. */
function keyPartsNameLeftOut(key: string, left: ReadonlySet<string>): boolean {
  return key.split(/[./]/).some((part) => left.has(part));
}

/** One path in one component (`<layer id>.text.characters`, or a root property). */
function singleKeyNamesLeftOut(component: Component, key: string, left: ReadonlySet<string>): boolean {
  const parsed = parsePropertyPath(component, key);
  return parsed.ok ? left.has(parsed.targetNodeId.value) : keyPartsNameLeftOut(key, left);
}

/**
 * Whether a key names a layer that is left out, following nested paths through the components
 * (`a/b.text`: `a` is an instance layer in the component, `b` a layer of its component). A key that
 * cannot be resolved still goes when one of its parts is a left-out layer: an override not on the
 * whitelist can hold a value for such a layer.
 */
function keyNamesLeftOut(
  component: Component,
  key: string,
  components: readonly Component[],
  left: ReadonlySet<string>,
): boolean {
  if (!key.includes("/")) return singleKeyNamesLeftOut(component, key, left);
  const nested = resolveNestedOverridePath(component, key, components);
  if (!nested.ok) return keyPartsNameLeftOut(key, left);
  if (nested.chain.some((segment) => left.has(segment.value))) return true;
  const declared = findComponentProperty(nested.targetComponent, nested.finalKey);
  if (declared) return declared.target !== undefined && keyNamesLeftOut(nested.targetComponent, declared.target, components, left);
  return singleKeyNamesLeftOut(nested.targetComponent, nested.finalKey, left);
}

/** Whether a component property writes into a layer that is left out. */
function propertyWritesLeftOut(
  component: Component,
  target: string | undefined,
  components: readonly Component[],
  left: ReadonlySet<string>,
): boolean {
  return target !== undefined && keyNamesLeftOut(component, target, components, left);
}

/** Whether an override key of an instance names a layer that is left out. */
function overrideNamesLeftOut(
  component: Component,
  key: string,
  components: readonly Component[],
  left: ReadonlySet<string>,
): boolean {
  if (key.includes("/")) return keyNamesLeftOut(component, key, components, left);
  const declared = findComponentProperty(component, key);
  if (declared) return propertyWritesLeftOut(component, declared.target, components, left);
  return singleKeyNamesLeftOut(component, key, left);
}

function countInside(node: Node, byId: ReadonlyMap<string, Node>): number {
  let count = 0;
  const stack = [...node.children.map((child) => child.value)];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    count += 1;
    const child = byId.get(id);
    if (child) stack.push(...child.children.map((entry) => entry.value));
  }
  return count;
}

/** Private material in a list of components alone, as in a stored library or a release beside the one in use. */
function hasPrivateInComponents(components: readonly Component[]): boolean {
  if (components.length === 0) return false;
  const probe = { manifest: { pages: [] }, components } as unknown as Document;
  return withheldLayerIds(probe, { includeHidden: true }).length > 0;
}

export function withoutPrivateLayers(document: Document): PublicDocument {
  const used = documentInUse(document);
  const left = new Set(withheldLayerIds(used, { includeHidden: true }));
  if (left.size === 0) {
    // The same object only when nothing is private anywhere in the file: a stored component beside a
    // pinned release, or a release that is not the one in use, can still hold private layers, and an
    // archive packs them along. Then the document in use comes back without its library.
    const outside =
      document.library !== undefined &&
      document.library !== null &&
      (hasPrivateInComponents(document.components) ||
        document.library.releases.some((release) => hasPrivateInComponents(release.components)));
    if (!outside) return { document, left: [] };
    const reduced = { ...used };
    delete reduced.library;
    return { document: reduced, left: [] };
  }

  const byId = new Map<string, Node>();
  for (const page of used.manifest.pages) for (const node of page.nodes) byId.set(node.id.value, node);
  for (const component of used.components) for (const node of component.nodes) byId.set(node.id.value, node);
  const componentById = new Map(used.components.map((component) => [component.id.value, component]));
  const allNodes = [...byId.values()];

  /** Adds a layer and all inside it; true when the layer was not already left out. */
  const addWithInside = (id: string): boolean => {
    if (left.has(id)) return false;
    left.add(id);
    const stack = [id];
    while (stack.length > 0) {
      const current = byId.get(stack.pop()!);
      if (!current) continue;
      for (const child of current.children) {
        if (!left.has(child.value)) {
          left.add(child.value);
          stack.push(child.value);
        }
      }
    }
    return true;
  };

  // Grow until nothing changes: a mask or a boolean shape that names a left-out layer would show
  // parts nobody was meant to see, a slot fill placed for a left-out host stands for nothing, and
  // an instance of a component whose root is left out draws that root.
  for (;;) {
    const goneComponents = new Set(
      used.components.filter((component) => left.has(component.root_node_id.value)).map((component) => component.id.value),
    );
    let changed = false;
    for (const node of allNodes) {
      if (left.has(node.id.value)) continue;
      const surface = node.surface;
      if (surface?.mask && left.has(surface.mask.mask_id)) {
        addWithInside(node.id.value);
        changed = true;
        continue;
      }
      if (surface?.boolean?.argument_ids.some((argument) => left.has(argument))) {
        addWithInside(node.id.value);
        changed = true;
        continue;
      }
      if (node.kind !== "instance" || !node.component_ref) continue;
      if (goneComponents.has(node.component_ref.value)) {
        addWithInside(node.id.value);
        changed = true;
        continue;
      }
      const component = componentById.get(node.component_ref.value);
      if (component?.slots?.some((slot) => left.has(slot.node_id.value))) {
        for (const child of node.children) if (addWithInside(child.value)) changed = true;
      }
    }
    if (!changed) break;
  }

  const goneComponents = new Set(
    used.components.filter((component) => left.has(component.root_node_id.value)).map((component) => component.id.value),
  );

  const cleanOverrides = (node: Node): Node => {
    if (node.kind !== "instance" || !node.component_ref || Object.keys(node.overrides).length === 0) return node;
    const component = componentById.get(node.component_ref.value);
    if (!component) return node;
    const overrides = Object.fromEntries(
      Object.entries(node.overrides).filter(([key]) => !overrideNamesLeftOut(component, key, used.components, left)),
    );
    return Object.keys(overrides).length === Object.keys(node.overrides).length ? node : { ...node, overrides };
  };

  const cleanNode = (node: Node): Node => {
    const kept = { ...node, children: node.children.filter((child) => !left.has(child.value)) };
    return cleanOverrides(kept);
  };

  const cleanPage = (page: Page): Page => {
    const kept: Page = {
      ...page,
      nodes: page.nodes.filter((node) => !left.has(node.id.value)).map(cleanNode),
      ordered_root_ids: page.ordered_root_ids.filter((id) => !left.has(id.value)),
    };
    if (page.sections) {
      kept.sections = page.sections.map((section) => ({
        ...section,
        frame_ids: section.frame_ids.filter((id) => !left.has(id.value)),
      }));
    }
    if (page.prototype) {
      const { start_frame_id, links } = page.prototype;
      kept.prototype = {
        ...(start_frame_id && !left.has(start_frame_id.value) ? { start_frame_id } : {}),
        links: links.filter(
          (link) =>
            !left.has(link.source_node_id.value) &&
            !left.has(link.target_frame_id.value) &&
            (link.variant_change === undefined || !left.has(link.variant_change.instance_node_id.value)),
        ),
      };
    }
    return kept;
  };

  const cleanComponent = (component: Component): Component => {
    const kept: Component = {
      ...component,
      nodes: component.nodes.filter((node) => !left.has(node.id.value)).map(cleanNode),
      overrides_whitelist: component.overrides_whitelist.filter((key) => !keyNamesLeftOut(component, key, used.components, left)),
    };
    if (component.properties) {
      kept.properties = component.properties.filter((property) => !propertyWritesLeftOut(component, property.target, used.components, left));
    }
    if (component.variants) {
      kept.variants = component.variants.map((variant) => ({
        ...variant,
        properties: Object.fromEntries(
          Object.entries(variant.properties).filter(([key]) => !keyNamesLeftOut(component, key, used.components, left)),
        ),
      }));
    }
    if (component.slots) {
      kept.slots = component.slots
        .filter((slot) => !left.has(slot.node_id.value))
        .map((slot) => ({
          ...slot,
          ...(slot.allowed_components
            ? { allowed_components: slot.allowed_components.filter((id) => !goneComponents.has(id.value)) }
            : {}),
        }));
    }
    if (component.deprecation?.replacement_id && goneComponents.has(component.deprecation.replacement_id.value)) {
      kept.deprecation = { ...component.deprecation, replacement_id: null };
    }
    return kept;
  };

  const result: PublicDocument = {
    document: {
      ...used,
      manifest: { ...used.manifest, pages: used.manifest.pages.map(cleanPage) },
      components: used.components.filter((component) => !left.has(component.root_node_id.value)).map(cleanComponent),
      ...(used.quality_reviews
        ? { quality_reviews: used.quality_reviews.filter((review) => !left.has(review.node_id.value)) }
        : {}),
    },
    left: [],
  };
  // The releases of a pinned library still hold the private layers; a reduced document has none.
  delete (result.document as { library?: unknown }).library;

  const listed: LeftOutLayer[] = [];
  const hasLeftOutAncestor = (node: Node): boolean => {
    let parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    const seen = new Set<string>();
    while (parent && !seen.has(parent.id.value)) {
      if (left.has(parent.id.value)) return true;
      seen.add(parent.id.value);
      parent = parent.parent_id ? byId.get(parent.parent_id.value) : undefined;
    }
    return false;
  };
  for (const page of used.manifest.pages) {
    for (const node of page.nodes) {
      if (!left.has(node.id.value) || hasLeftOutAncestor(node)) continue;
      listed.push({
        id: node.id.value,
        name: node.name,
        where: "page",
        holderId: page.id.value,
        holderName: page.name,
        inside: countInside(node, byId),
      });
    }
  }
  for (const component of used.components) {
    for (const node of component.nodes) {
      if (!left.has(node.id.value) || hasLeftOutAncestor(node)) continue;
      listed.push({
        id: node.id.value,
        name: node.name,
        where: "component",
        holderId: component.id.value,
        holderName: component.name,
        inside: countInside(node, byId),
      });
    }
  }
  result.left = listed;
  return result;
}
