// V5-F10: what the editor does to the properties of a component. Each change is one batch, so one undo step.
import {
  componentSource,
  createId,
  MAX_PROPERTY_NAME,
  parseTarget,
  PROPERTY_FIELDS,
  propertyKey,
  propertyTargets,
  sourceLayers,
  type Component,
  type ComponentPatch,
  type ComponentProperty,
  type ComponentPropertyType,
  type Document,
  type Node,
  type Operation,
  type PropertyField,
  type VariantAxis,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";

/** The layer of the component that a layer of its source stands for; null until the component is updated. */
export function templateLayerOf(document: Document, component: Component, sourceNodeId: string): Node | null {
  const source = componentSource(document, component);
  if (!source) return null;
  for (const [id, layer] of sourceLayers(component, source)) {
    if (layer.id.value === sourceNodeId) return component.nodes.find((node) => node.id.value === id) ?? null;
  }
  return null;
}

/** The values of a layer that a property can set. */
export function fieldsOf(component: Component, layer: Node): PropertyField[] {
  const inside = layer.id.value !== component.root_node_id.value;
  return [
    ...(layer.kind === "text" ? (["text.characters"] as const) : []),
    ...(inside ? (["visible"] as const) : []),
    // A component with content of its own in a slot cannot be exchanged.
    ...(inside && layer.kind === "instance" && layer.component_ref && layer.children.length === 0 ? (["component"] as const) : []),
  ];
}

export const kindsFor = (field: PropertyField): ComponentPropertyType[] =>
  (Object.keys(PROPERTY_FIELDS) as ComponentPropertyType[]).filter((kind) => PROPERTY_FIELDS[kind].includes(field));

const sets = (component: Component, path: string, layerId: string, field: PropertyField): boolean => {
  const parsed = parseTarget(component, path);
  return parsed?.layer.id.value === layerId && parsed.field === field;
};

export const drivenBy = (component: Component, layerId: string, field: PropertyField): ComponentProperty | undefined =>
  (component.properties ?? []).find((property) => propertyTargets(property).some((path) => sets(component, path, layerId, field)));

/** An older property takes an id before anything new is done with it: its name, so that every value keeps its key. */
function withId(property: ComponentProperty): ComponentProperty {
  if (property.id !== undefined) return property;
  const { target, ...rest } = property;
  return { ...rest, id: property.name, targets: target === undefined ? [] : [target] };
}

const changed = (component: Component, key: string, change: (property: ComponentProperty) => ComponentProperty): ComponentProperty[] =>
  (component.properties ?? []).map((property) => (propertyKey(property) === key ? change(withId(property)) : property));

/** One change of the definition. The command writes new defaults into the layers of the component and of its source. */
export function changeComponent(_document: Document, component: Component, patch: ComponentPatch): Operation[] {
  return [{ kind: "UpdateComponent", id: component.id, patch }];
}

/** A name no property of the component has yet: the wanted one, or it with a number. */
export function freeName(component: Component, wanted: string): string {
  const taken = new Set((component.properties ?? []).map((property) => property.name));
  const base = wanted.trim().slice(0, MAX_PROPERTY_NAME - 4) || translateNow("compprops.name.default");
  if (!taken.has(base)) return base;
  let number = 2;
  while (taken.has(`${base} ${number}`)) number += 1;
  return `${base} ${number}`;
}

const drawnValue = (layer: Node, field: PropertyField): string | boolean =>
  field === "visible" ? layer.visible : field === "component" ? layer.component_ref!.value : (layer.text?.characters ?? "");

/** A new property for one value of a layer. It starts with what the layer shows, so nothing changes on the canvas. */
export function addProperty(document: Document, component: Component, layer: Node, type: ComponentPropertyType): Operation[] {
  const field = PROPERTY_FIELDS[type][0]!;
  const value = drawnValue(layer, field);
  // A choice cannot be blank.
  const word = type === "select" && typeof value === "string" && value.trim() === "" ? translateNow("compprops.choice.default") : value;
  const property: ComponentProperty = {
    id: `p${createId().value}`,
    name: freeName(component, layer.name),
    type,
    default: word,
    targets: [`${layer.id.value}.${field}`],
    ...(type === "select" ? { options: [String(word)] } : {}),
  };
  return changeComponent(document, component, { properties: [...(component.properties ?? []), property] });
}

export function attachProperty(document: Document, component: Component, key: string, layerId: string, field: PropertyField): Operation[] {
  return changeComponent(document, component, {
    properties: changed(component, key, (property) => ({ ...property, targets: [...propertyTargets(property), `${layerId}.${field}`] })),
  });
}

export function detachProperty(document: Document, component: Component, key: string, layerId: string, field: PropertyField): Operation[] {
  return changeComponent(document, component, {
    properties: changed(component, key, (property) => ({ ...property, targets: propertyTargets(property).filter((path) => !sets(component, path, layerId, field)) })),
  });
}

export function renameProperty(document: Document, component: Component, key: string, name: string): Operation[] {
  return changeComponent(document, component, { properties: changed(component, key, (property) => ({ ...property, name })) });
}

export function moveProperty(document: Document, component: Component, key: string, by: -1 | 1): Operation[] {
  const properties = [...(component.properties ?? [])];
  const from = properties.findIndex((property) => propertyKey(property) === key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= properties.length) return [];
  [properties[from], properties[to]] = [properties[to]!, properties[from]!];
  return changeComponent(document, component, { properties });
}

export function removeProperty(document: Document, component: Component, key: string): Operation[] {
  return changeComponent(document, component, { properties: (component.properties ?? []).filter((property) => propertyKey(property) !== key) });
}

export function setPreferred(document: Document, component: Component, key: string, preferred: string[]): Operation[] {
  return changeComponent(document, component, {
    properties: changed(component, key, ({ preferred: _old, ...property }) => (preferred.length > 0 ? { ...property, preferred } : property)),
  });
}

export function addChoice(document: Document, component: Component, key: string, word: string): Operation[] {
  return changeComponent(document, component, { properties: changed(component, key, (property) => ({ ...property, options: [...(property.options ?? []), word] })) });
}

export function removeChoice(document: Document, component: Component, key: string, word: string): Operation[] {
  return changeComponent(document, component, {
    properties: changed(component, key, (property) => {
      const options = (property.options ?? []).filter((option) => option !== word);
      return { ...property, options, default: property.default === word ? (options[0] ?? "") : property.default };
    }),
  });
}

/** A new word for a choice. Every instance that has it gets the new word in the same step. */
export function renameChoice(document: Document, component: Component, key: string, from: string, to: string): Operation[] {
  if (to === from) return [];
  const renamed = (property: ComponentProperty): ComponentProperty => ({
    ...property,
    options: (property.options ?? []).map((option) => (option === from ? to : option)),
    default: property.default === from ? to : property.default,
  });
  return changeComponent(document, component, { properties: changed(component, key, renamed), renamed_choices: [{ property: key, from, to }] });
}

export function showNested(component: Component, path: string, shown: boolean): Operation[] {
  const rest = (component.nested_properties ?? []).filter((item) => item !== path);
  const paths = shown ? [...rest, path] : rest;
  return [{ kind: "UpdateComponent", id: component.id, patch: { nested_properties: paths.length > 0 ? paths : null } }];
}

/** An axis of two values as a yes/no switch: `on` is the value that means yes; null lists the values again. */
export function setSwitch(component: Component, axisName: string, on: string | null): Operation[] {
  const axes = (component.variant_axes ?? []).map((axis): VariantAxis => {
    if (axis.name !== axisName) return axis;
    const { switch_on: _old, ...rest } = axis;
    return on === null ? rest : { ...rest, switch_on: on };
  });
  return [{ kind: "UpdateComponent", id: component.id, patch: { variant_axes: axes } }];
}
