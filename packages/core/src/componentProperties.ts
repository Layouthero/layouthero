// V5-F10: component properties. A property is a named way to values an instance can set already; this module
// has what a definition may be and what a value may be. Mirrors `component_properties.rs`.
import type { ComponentProperty, ComponentPropertyType } from "./components";
import type { Component, Node, Token } from "./index";

/** The required feature of the fields below. */
export const COMPONENT_PROPERTIES_2_FEATURE = "components.properties.2";

export const MAX_PROPERTIES = 100;
export const MAX_PROPERTY_NAME = 64;
export const MAX_CHOICES = 100;
export const MAX_CHOICE_LENGTH = 200;
export const MAX_PROPERTY_LAYERS = 20;
export const MAX_PREFERRED = 50;
export const MAX_NESTED_PROPERTIES = 20;
export const MAX_PROPERTY_TEXT = 10_000;

/** What a property sets on a layer. */
export type PropertyField = "text.characters" | "visible" | "component";

/** The fields a property of each kind drives. A later kind of value is one more name here. */
export const PROPERTY_FIELDS: Readonly<Record<ComponentPropertyType, readonly PropertyField[]>> = {
  boolean: ["visible"],
  text: ["text.characters"],
  select: ["text.characters"],
  instance: ["component"],
};

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const LEGACY_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

const isKind = (type: unknown): type is ComponentPropertyType => typeof type === "string" && Object.hasOwn(PROPERTY_FIELDS, type);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
/** For a message: what was given, without turning an object into a text. */
const shown = (value: unknown): string => (typeof value === "string" ? value : typeof value);

/** The key under which instances keep the value: the name, where the property has no id of its own. */
export const propertyKey = (property: Pick<ComponentProperty, "id" | "name">): string => property.id ?? property.name;

export const propertyTargets = (property: ComponentProperty): string[] =>
  property.targets ?? (property.target === undefined ? [] : [property.target]);

export const findProperty = (component: Component, key: string): ComponentProperty | undefined =>
  (component.properties ?? []).find((property) => propertyKey(property) === key);

/** The layer and field a target names; a target without a layer is the root. Null when it names none. */
export function parseTarget(component: Component, target: string): { layer: Node; field: PropertyField } | null {
  const fields: readonly string[] = Object.values(PROPERTY_FIELDS).flat();
  const dot = target.indexOf(".");
  const [layerId, field] = fields.includes(target)
    ? [component.root_node_id.value, target]
    : [target.slice(0, Math.max(dot, 0)), target.slice(dot + 1)];
  const layer = component.nodes.find((node) => node.id.value === layerId);
  return layer && fields.includes(field) ? { layer, field: field as PropertyField } : null;
}

/** Why `target` cannot be driven by a property of `type`; null when it can. */
export function targetIssue(component: Component, type: ComponentPropertyType, target: string): string | null {
  const parsed = parseTarget(component, target);
  if (!parsed) return `'${target}' names no layer value of the component`;
  const { layer, field } = parsed;
  if (!isKind(type) || !PROPERTY_FIELDS[type].includes(field)) return `'${target}' is not what a ${type} property sets`;
  if (field === "visible" && layer.id.value === component.root_node_id.value) return "the root is shown by each instance itself";
  if (field === "text.characters" && layer.kind !== "text") return `layer '${layer.name}' is not a text`;
  if (field === "component") {
    if (layer.kind !== "instance" || !layer.component_ref) return `layer '${layer.name}' is not a component inside this one`;
    if (layer.children.length > 0) return `layer '${layer.name}' has content in its slot, so it cannot be swapped`;
  }
  return null;
}

/** `{token_id}` as a value of a property, or null. */
export function tokenValueId(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  const id = (value as { token_id?: unknown }).token_id;
  return keys.length === 1 && typeof id === "string" ? id : null;
}

/** Why `value` is not a value of `property`; null when it is. `tokens` lets a variable give a text or a yes/no. */
export function propertyValueIssue(property: ComponentProperty, value: unknown, tokens?: readonly Token[]): string | null {
  const { name, type } = property;
  const tokenId = tokenValueId(value);
  if (tokenId !== null && tokens && property.id !== undefined && (type === "text" || type === "boolean")) {
    const token = tokens.find((item) => item.id.value === tokenId);
    if (!token) return `property '${name}' references unknown token '${tokenId}'`;
    return token.kind.kind === type ? null : `property '${name}' requires a ${type} token, got ${token.kind.kind}`;
  }
  if (type === "boolean") return typeof value === "boolean" ? null : `property '${name}' expects boolean, got ${typeof value}`;
  if (type === "text") {
    if (typeof value !== "string") return `property '${name}' expects text, got ${typeof value}`;
    return property.id !== undefined && [...value].length > MAX_PROPERTY_TEXT ? `property '${name}' holds at most ${MAX_PROPERTY_TEXT} characters` : null;
  }
  if (type === "select") {
    if (typeof value !== "string") return `property '${name}' expects select string, got ${typeof value}`;
    const options = property.options ?? [];
    return options.includes(value) ? null : `property '${name}' value '${value}' is not one of [${options.join(", ")}]`;
  }
  if (type === "instance") {
    return typeof value === "string" && ID_PATTERN_COMPONENT.test(value) ? null : `property '${name}' expects the id of a component`;
  }
  return `property '${name}' has unsupported type '${String(type)}'`;
}

const ID_PATTERN_COMPONENT = /^[A-Za-z0-9_.:-]{1,128}$/;

function choicesIssue(property: ComponentProperty): string | null {
  const { name, options } = property;
  if (property.type !== "select") {
    return options === undefined ? null : `property '${name}' of type '${property.type}' cannot declare options`;
  }
  if (!Array.isArray(options) || options.length === 0) return `select property '${name}' must declare non-empty options`;
  if (property.id !== undefined && options.length > MAX_CHOICES) return `select property '${name}' has more than ${MAX_CHOICES} options`;
  const seen = new Set<string>();
  for (const option of options) {
    if (typeof option !== "string" || option.trim().length === 0) return `select property '${name}' has blank option`;
    if (property.id !== undefined && [...option].length > MAX_CHOICE_LENGTH) return `select property '${name}' has an option over ${MAX_CHOICE_LENGTH} characters`;
    if (seen.has(option)) return `select property '${name}' has duplicate option '${option}'`;
    seen.add(option);
  }
  return null;
}

function preferredIssue(property: ComponentProperty): string | null {
  const { name, preferred } = property;
  if (preferred === undefined) return null;
  if (property.type !== "instance" || property.id === undefined) return `property '${name}' cannot prefer components`;
  if (!Array.isArray(preferred) || preferred.length > MAX_PREFERRED) return `property '${name}' prefers at most ${MAX_PREFERRED} components`;
  if (!preferred.every((id) => typeof id === "string" && ID_PATTERN_COMPONENT.test(id))) return `property '${name}' prefers what is not a component id`;
  return new Set(preferred).size === preferred.length ? null : `property '${name}' prefers a component twice`;
}

/** Targets of a property with an id. The one `target` of an older property is checked as it always was. */
function targetsIssue(component: Component, property: ComponentProperty, driven: Set<string>): string | null {
  const { name, targets } = property;
  if (property.id === undefined) {
    if (targets !== undefined) return `property '${name}' needs an id to drive a list of layers`;
    return property.type === "instance" ? `property '${name}' needs an id to swap a component` : null;
  }
  if (property.target !== undefined) return `property '${name}' has an id, so its layers stand in 'targets'`;
  if (targets === undefined) return null;
  if (!Array.isArray(targets) || targets.length > MAX_PROPERTY_LAYERS) return `property '${name}' drives at most ${MAX_PROPERTY_LAYERS} layers`;
  for (const target of targets) {
    if (typeof target !== "string") return `property '${name}' target must be a string`;
    const issue = targetIssue(component, property.type, target);
    if (issue) return `property '${name}' target: ${issue}`;
    const { layer, field } = parseTarget(component, target)!;
    const value = `${layer.id.value}.${field}`;
    if (driven.has(value)) return `property '${name}' target: '${target}' is driven already`;
    driven.add(value);
  }
  return null;
}

/** A change from an agent is read here before the check of the document, so the shape comes first. */
function shapeIssue(component: Component): string | null {
  const { properties, variant_axes: axes, overrides_whitelist: allowed } = component as unknown as Record<string, unknown>;
  if (!Array.isArray(allowed)) return "has override keys that are not a list";
  if (properties !== undefined && properties !== null && !Array.isArray(properties)) return "has properties that are not a list";
  for (const [index, property] of ((properties as unknown[] | null | undefined) ?? []).entries()) {
    if (!isObject(property)) return `properties[${index}] is not a property`;
    if (property.target !== undefined && typeof property.target !== "string") return `properties[${index}] has a target that is not a text`;
  }
  if (axes !== undefined && axes !== null && !(Array.isArray(axes) && axes.every((axis) => isObject(axis) && Array.isArray(axis.values)))) {
    return "has variant axes that are not a list of axes";
  }
  return null;
}

/** What is wrong with the properties, the shown nested layers and the switches of a component; null when nothing. */
export function propertyDefinitionsIssue(component: Component): string | null {
  const shape = shapeIssue(component);
  if (shape) return shape;
  const names = new Set<string>();
  const keys = new Set<string>();
  const driven = new Set<string>();
  const properties = component.properties ?? [];
  if (properties.filter((property) => property.id !== undefined).length > MAX_PROPERTIES) return `more than ${MAX_PROPERTIES} properties`;
  for (const [index, property] of properties.entries()) {
    const { id, name, type } = property;
    const named =
      typeof name === "string" &&
      (id === undefined ? LEGACY_NAME_PATTERN.test(name) : name.trim().length > 0 && [...name].length <= MAX_PROPERTY_NAME && !CONTROL.test(name));
    if (!named) return `properties[${index}] has invalid name '${shown(name)}'`;
    if (id !== undefined && !(typeof id === "string" && ID_PATTERN.test(id))) return `property '${name}' has invalid id '${shown(id)}'`;
    if (names.has(name) || keys.has(propertyKey(property))) return `has duplicate property '${name}'`;
    names.add(name);
    keys.add(propertyKey(property));
    if (component.overrides_whitelist.includes(propertyKey(property))) return `property '${name}' collides with overrides_whitelist key`;
    if (!isKind(type)) return `property '${name}' has unsupported type '${shown(type)}'`;
    const issue = choicesIssue(property) ?? targetsIssue(component, property, driven) ?? preferredIssue(property);
    if (issue) return issue;
    const wrong = propertyValueIssue(property, property.default);
    if (wrong) return `property '${name}' default: ${wrong}`;
  }
  const nested = component.nested_properties;
  if (nested !== undefined && nested !== null) {
    if (!Array.isArray(nested) || nested.length > MAX_NESTED_PROPERTIES) return `shows the properties of at most ${MAX_NESTED_PROPERTIES} layers`;
    if (new Set(nested).size !== nested.length) return "shows the properties of a layer twice";
    for (const path of nested) {
      const segments = typeof path === "string" ? path.split("/") : [];
      const layer = component.nodes.find((node) => node.id.value === segments[0]);
      if (segments.some((segment) => segment.length === 0) || layer?.kind !== "instance") {
        return `shows the properties of '${String(path)}', which is not a component inside this one`;
      }
    }
  }
  for (const axis of component.variant_axes ?? []) {
    if (axis.switch_on === undefined) continue;
    if (axis.values.length !== 2 || !axis.values.includes(axis.switch_on)) return `axis '${axis.name}' can be a switch only with two values, one of them on`;
  }
  return null;
}

type Raw = Record<string, unknown>;
const records = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((item): item is Raw => typeof item === "object" && item !== null) : []);

/** Whether a raw component holds a field of `components.properties.2`. */
export function componentUsesProperties2(component: Raw): boolean {
  return (
    component.nested_properties != null ||
    records(component.variant_axes).some((axis) => axis.switch_on != null) ||
    records(component.properties).some((property) => property.id != null || property.targets != null || property.preferred != null || property.type === "instance")
  );
}
