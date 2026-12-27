import { propertyKey, type Component, type Document, type Node } from "@layouthero/core";

/** A field an instance could set on a component, and the instances whose local value used it. */
export interface RemovedField {
  kind: "override" | "property" | "variantAxis" | "slot" | "layer";
  name: string;
  instances: Array<{ nodeId: string; nodeName: string; pageId: string | null; container: string }>;
}

/**
 * Fields `before` offered that `after` no longer does (`after` null: the whole component is gone),
 * with the instances of the component that hold a local value for each. Read only.
 */
export function removedFields(document: Document, before: Component, after: Component | null): RemovedField[] {
  const gone = (names: readonly string[], kept: readonly string[]) => names.filter((name) => !kept.includes(name));
  const uses = (node: Node, field: RemovedField["kind"], name: string): boolean => {
    if (field === "variantAxis") return node.variant?.[name] !== undefined;
    if (field === "layer") return Object.keys(node.overrides).some((key) => key.startsWith(`${name}.`) || key.startsWith(`${name}/`));
    return Object.prototype.hasOwnProperty.call(node.overrides, name);
  };
  const fields: Array<[RemovedField["kind"], string[]]> = [
    ["override", gone(before.overrides_whitelist, after?.overrides_whitelist ?? [])],
    // A property is the same one while its key is: an instance stores its value under it, and a name can change.
    ["property", gone((before.properties ?? []).map(propertyKey), (after?.properties ?? []).map(propertyKey))],
    ["variantAxis", gone((before.variant_axes ?? []).map((a) => a.name), (after?.variant_axes ?? []).map((a) => a.name))],
    ["slot", gone((before.slots ?? []).map((s) => s.name), (after?.slots ?? []).map((s) => s.name))],
    ["layer", gone(before.nodes.map((n) => n.id.value), (after?.nodes ?? []).map((n) => n.id.value))],
  ];
  const containers = [
    ...document.manifest.pages.map((page) => ({ pageId: page.id.value as string | null, name: page.name, nodes: page.nodes })),
    ...document.components.map((component) => ({ pageId: null, name: component.name, nodes: component.nodes })),
  ];
  /** What a person calls the field that is stored as `key`. */
  const named = (kind: RemovedField["kind"], key: string): string => {
    if (kind === "layer") return before.nodes.find((n) => n.id.value === key)?.name ?? key;
    if (kind === "property") return before.properties?.find((p) => propertyKey(p) === key)?.name ?? key;
    return key;
  };
  return fields.flatMap(([kind, names]) =>
    names.map((name) => ({
      kind,
      name: named(kind, name),
      instances: containers.flatMap((container) =>
        container.nodes
          .filter((node) => node.kind === "instance" && node.component_ref?.value === before.id.value && uses(node, kind, name))
          .map((node) => ({ nodeId: node.id.value, nodeName: node.name, pageId: container.pageId, container: container.name })),
      ),
    })),
  );
}
