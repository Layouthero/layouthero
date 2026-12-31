import { findComponentProperty, parsePropertyPath, resolveInstance, resolveNestedInstances, type ResolvedInstance, type ResolvedNestedInstance } from "./components";
import { propertyTargets } from "./componentProperties";
import { documentInUse } from "./library";
import type { Component, Document, Node } from "./index";

interface Scope {
  component: Component;
  nodes: readonly Node[];
  nested?: readonly ResolvedNestedInstance[];
}

/** Identify the destination of a write by its template path or named component property. */
export function withheldWrites(document: Document, withheld: ReadonlySet<string>, includeHidden = false) {
  const used = documentInUse(document);
  const componentById = new Map(used.components.map((component) => [component.id.value, component]));
  const source = (node: Node) => componentById.get(node.component_ref?.value ?? "");
  const nodesOf = (resolved: Pick<ResolvedInstance, "resolved_nodes">) => resolved.resolved_nodes.map((item) => item.node);
  const isOwnHeld = (node: Node): boolean =>
    withheld.has(node.id.value) || node.semantic_role === "private" || node.semantic_role === "confidential" || (!includeHidden && !node.visible);
  const isHeld = (scope: Scope, id: string): boolean => {
    const byId = new Map(scope.nodes.map((node) => [node.id.value, node]));
    const visited = new Set<string>();
    for (let node = byId.get(id); node && !visited.has(node.id.value); node = byId.get(node.parent_id?.value ?? "")) {
      if (isOwnHeld(node)) return true;
      visited.add(node.id.value);
    }
    return withheld.has(id);
  };
  const writes = (scope: Scope, key: string, depth: number): boolean => {
    if (depth > 32) return false;
    const property = findComponentProperty(scope.component, key);
    if (property) {
      const targets = propertyTargets(property);
      return targets.length > 0 && targets.every((target) => writes(scope, target, depth + 1));
    }
    const target = parsePropertyPath(scope.component, key);
    if (target.ok) return isHeld(scope, target.targetNodeId.value);
    // Compare with whole IDs before treating a dot or slash as a path separator.
    const node = scope.nodes.filter((part) => key.startsWith(`${part.id.value}.`) || key.startsWith(`${part.id.value}/`))
      .sort((a, b) => b.id.value.length - a.id.value.length)[0];
    if (!node) return false;
    if (isHeld(scope, node.id.value)) return true;
    const suffix = key.slice(node.id.value.length);
    if (!suffix.startsWith("/")) return false;
    const resolved = scope.nested?.find((part) => part.template_node_id.value === node.id.value);
    const component = resolved ? componentById.get(resolved.component_id?.value ?? "") : source(node);
    if (!component) return false;
    return writes({ component, nodes: resolved ? nodesOf(resolved) : component.nodes, nested: resolved?.nested }, suffix.slice(1), depth + 1);
  };

  const scopes = new Map<string, Scope>();
  // Text content cannot change which template parts are shown. Reuse the resolved visibility
  // for simple instances with the same variant and other writes.
  const shareScopes = !used.token_collections?.some((collection) => collection.modes?.length);
  return {
    /** The layers of a component, also of one in a release, that are withheld or stand in one that is. */
    layersOf: (component: Component): ReadonlySet<string> => {
      const held = new Set<string>();
      const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
      const known = new Set<string>();
      for (const start of component.nodes) {
        const path: string[] = [];
        let node: Node | undefined = start;
        while (node && !known.has(node.id.value) && !isOwnHeld(node)) {
          known.add(node.id.value);
          path.push(node.id.value);
          node = byId.get(node.parent_id?.value ?? "");
        }
        if (!node || (known.has(node.id.value) && !held.has(node.id.value))) continue;
        for (const id of [...path, node.id.value]) held.add(id);
      }
      return held;
    },
    component: (component: Component, key: string) => writes({ component, nodes: component.nodes }, key, 0),
    instance: (instance: Node): ReadonlySet<string> => {
      const component = source(instance);
      const keys = Object.keys(instance.overrides);
      if (!component || keys.length === 0) return new Set();
      const nested = component.nodes.some((node) => node.component_ref);
      const share = shareScopes && !nested;
      const signature = share ? JSON.stringify([
        component.id.value, instance.variant, instance.variant_tokens, instance.token_bindings, instance.style, instance.effect_style,
        Object.entries(instance.overrides).filter(([key]) => {
          if (!key.endsWith("text.characters") || key.includes("/") || findComponentProperty(component, key)) return true;
          const path = parsePropertyPath(component, key);
          return !path.ok || path.propName !== "text.characters";
        }),
      ]) : undefined;
      let scope = signature ? scopes.get(signature) : undefined;
      if (!scope) {
        scope = {
          component,
          nodes: nodesOf(resolveInstance(used, instance)),
          nested: nested ? resolveNestedInstances(used, instance).nested : undefined,
        };
        if (signature) scopes.set(signature, scope);
      }
      return new Set(keys.filter((key) => writes(scope, key, 0)));
    },
  };
}
