// What an instance holds under a variable, written out before the variable is deleted: an instance has its other
// values from its component, so each one goes into the values the instance keeps of its own.
import {
  componentAtPath,
  effectiveArtworkTheme,
  findComponentProperty,
  modesAt,
  nestedValues,
  nodeTokenRefs,
  ownValueLocked,
  parsePropertyPath,
  propertyTargets,
  resolveInstance,
  resolveToken,
  validateOverrideEntry,
  withTokenWrittenOut,
  type ColorValue,
  type Component,
  type Document,
  type Id,
  type ModeChoice,
  type Node,
  type TokenBindingProperty,
} from "@layouthero/core";

/** A layer of an instance as it is seen, with the component it belongs to. */
interface SeenLayer {
  node: Node;
  component: Component;
  templateId: string;
}

export interface InstanceRewrite {
  /** The values of the instance without the variable. */
  overrides: Record<string, unknown>;
  /** Keys a component has to let instances change, so that this one keeps its look. */
  allow: Array<{ component: Id; layer: string; key: string }>;
  /** Layers of the instance that nothing can keep as they are: by name. */
  lost: string[];
}

/** The values that keep the look of `layer` without the token of `property`, by the names an instance holds them under. */
export type KeptValues = (layer: Node, property: TokenBindingProperty, choice: ModeChoice) => Record<string, unknown> | null;

/**
 * The layer a key of the instance speaks of, as it is seen. `hops` are the instances inside the component the key
 * walks through. Null where the instance shows no such layer now: a value kept for another choice.
 */
function seenAt(document: Document, instance: Node, hops: readonly string[], layerId: string | null): SeenLayer | null {
  let node = instance;
  let component = document.components.find((item) => item.id.value === node.component_ref?.value);
  for (const hop of hops) {
    if (!component) return null;
    const resolved = resolveInstance(document, node);
    const layer = resolved.resolved_nodes.find((item) => item.template_node_id.value === hop)?.node;
    const next = layer?.kind === "instance" ? document.components.find((item) => item.id.value === layer.component_ref?.value) : undefined;
    if (!layer || !next) return null;
    // The resolved layer is a copy that knows the modes in force where it stands.
    layer.overrides = nestedValues(component, hop, next.id.value, node.overrides, resolved.overridden_keys, document.tokens, document.components);
    node = layer;
    component = next;
  }
  if (!component) return null;
  const templateId = layerId ?? component.root_node_id.value;
  const found = resolveInstance(document, node).resolved_nodes.find((item) => item.template_node_id.value === templateId)?.node;
  return found ? { node: found, component, templateId } : null;
}

/** What a property of the instance shows: a yes or no, or the words. */
function propertyValue(document: Document, instance: Node, owner: Component, hops: readonly string[], key: string): unknown {
  const property = owner && findComponentProperty(owner, key);
  if (!property) return undefined;
  for (const path of propertyTargets(property)) {
    const layerId = path.split(".")[0]!;
    const seen = seenAt(document, instance, hops, layerId)?.node;
    if (!seen) continue;
    if (property.type === "boolean") return seen.visible;
    if (seen.text) return seen.text.characters;
  }
  return undefined;
}

/** The component at the end of the way `hops` leads inside the component of an instance. */
function ownerAt(document: Document, instance: Node, component: Component, hops: readonly string[]): Component | null {
  return componentAtPath(component, hops, document.components, instance.overrides);
}

/**
 * The values of `instance` without the variable `tokenId`; null when it holds nothing under it. `kept` says what a
 * layer needs to look the same without the variable of one property.
 */
export function instanceWithout(
  document: Document,
  instance: Node,
  tokenId: string,
  given: (choice: ModeChoice) => [ColorValue | null, number | null],
  kept: KeptValues,
): InstanceRewrite | null {
  if (instance.kind !== "instance") return null;
  const component = document.components.find((item) => item.id.value === instance.component_ref?.value);
  const refs = nodeTokenRefs(instance, document.tokens).filter((ref) => ref.tokenId === tokenId && ref.property !== "variant" && !ref.baseline_grid);
  if (!component || refs.length === 0) return null;

  const overrides: Record<string, unknown> = { ...instance.overrides };
  const allow: InstanceRewrite["allow"] = [];
  const lost = new Set<string>();
  let touched = false;

  /** Writes one value the instance has to hold; false where the component cannot be made to take it. */
  const hold = (prefix: string, target: Component, base: string, name: string, value: unknown): boolean => {
    const key = `${prefix}${base}${name}`;
    const next = { ...overrides, [key]: value };
    if (ownValueLocked(document, { ...instance, overrides: next }, key)) return false;
    const takes = (components: readonly Component[]) =>
      validateOverrideEntry(components.find((item) => item.id.value === component.id.value)!, key, value, document.tokens, components, next).ok;
    if (!takes(document.components)) {
      const local = `${base}${name}`;
      const widened = document.components.map((item) => (item.id.value === target.id.value ? { ...item, overrides_whitelist: [...item.overrides_whitelist, local] } : item));
      if (!takes(widened) || holds(document, instance, target, local)) return false;
      allow.push({ component: target.id, layer: base.slice(0, -1) || target.root_node_id.value, key: local });
    }
    overrides[key] = value;
    return true;
  };

  for (const ref of refs) {
    if (ref.property === "variant") continue;
    const key = ref.override_key;
    if (ref.item) {
      // An instance's own surface is written like that of any layer.
      if (!key) continue;
      const list = ref.item.list;
      const value = overrides[key];
      if (!Array.isArray(value)) continue;
      const hops = key.split("/").slice(0, -1);
      const final = key.slice(key.lastIndexOf("/") + 1);
      const owner = ownerAt(document, instance, component, hops);
      const path = owner ? parsePropertyPath(owner, final) : null;
      const seen = path?.ok ? seenAt(document, instance, hops, path.targetNodeId.value)?.node : undefined;
      overrides[key] = withTokenWrittenOut({ [list]: value }, tokenId, ...given(modesAt(document, seen ?? instance)))[list];
      touched = true;
      continue;
    }

    // A binding of the instance layer itself, which the root of the component takes where it has none.
    const written = key ?? `${component.root_node_id.value}.token_bindings.${ref.property}`;
    const hops = written.split("/").slice(0, -1);
    const prefix = hops.map((hop) => `${hop}/`).join("");
    const final = written.slice(prefix.length);
    const owner = ownerAt(document, instance, component, hops);
    if (!owner) {
      if (key) delete overrides[key];
      touched ||= Boolean(key);
      continue;
    }

    if (key && findComponentProperty(owner, final)) {
      const value = propertyValue(document, instance, owner, hops, final);
      if (value === undefined) delete overrides[key];
      else overrides[key] = value;
      touched = true;
      continue;
    }

    const path = parsePropertyPath(owner, final);
    const seen = path.ok ? seenAt(document, instance, hops, path.targetNodeId.value) : null;
    if (!path.ok || !seen) {
      if (key) delete overrides[key];
      touched ||= Boolean(key);
      continue;
    }

    if (key && !path.propName.startsWith("token_bindings.")) {
      // A value of the layer given by a variable: the words it shows, or whether it is shown.
      const value = path.propName === "visible" ? seen.node.visible : seen.node.text?.characters;
      if (value === undefined) delete overrides[key];
      else overrides[key] = value;
      touched = true;
      continue;
    }

    const template = seen.component.nodes.find((node) => node.id.value === seen.templateId);
    // The layer of the component has a variable of its own here: without this it would count again.
    const shadowed = template?.token_bindings?.[ref.property] !== undefined;
    if (!key) {
      // Only the root of a component that binds nothing itself takes the variable of the instance.
      if (shadowed && template!.token_bindings![ref.property]!.value !== tokenId) continue;
    } else if (shadowed) {
      overrides[key] = null;
      touched = true;
    } else {
      delete overrides[key];
      touched = true;
    }
    const values = kept(seen.node, ref.property, modesAt(document, seen.node));
    if (!values) continue;
    const base = final.slice(0, final.length - path.propName.length) || (key ? "" : `${seen.templateId}.`);
    const entries = Object.entries(values);
    if (entries.length === 0 || !entries.map(([name, value]) => hold(prefix, seen.component, base, name, value)).every(Boolean)) {
      lost.add(seen.templateId === seen.component.root_node_id.value ? instance.name : `${instance.name} › ${seen.node.name}`);
    }
    touched = true;
  }

  return touched ? { overrides, allow, lost: [...lost] } : null;
}

/** Whether another instance of the component already holds a value under this key, which letting it in would show. */
function holds(document: Document, but: Node, target: Component, local: string): boolean {
  return [...document.manifest.pages, ...document.components].some((holder) =>
    holder.nodes.some(
      (node) => node.id.value !== but.id.value && node.kind === "instance" && node.component_ref?.value === target.id.value && local in node.overrides,
    ),
  );
}

/** The value a variable gives where `choice` is in force, as the items of a surface take it. */
export function itemValues(document: Document, tokenId: Id, choice?: ModeChoice): [ColorValue | null, number | null] {
  const given = resolveToken(document.tokens, tokenId, effectiveArtworkTheme(document), choice);
  const typed = given.ok ? given.value.typed : null;
  return [typed?.kind === "color" ? typed.value : null, typed?.kind === "number" || typed?.kind === "spacing" || typed?.kind === "radius" ? Math.max(0, typed.value) : null];
}
