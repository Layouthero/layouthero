// Opacity of a layer (`paint.opacity.1`): the layer and what is in it fade as one picture.
//
// Storage is the optional `Node.opacity`, 0 to 1. Absent means 1, `format_version` stays 1 and a
// document that uses it declares the feature (see addedFeatures.ts). Nested opacities multiply. An
// older file may carry a value nobody checked: it stays in the file without an effect, and commands
// refuse to write one. Mirrors `opacity.rs`.
import type { Operation } from "./commands";
import type { Component, Document, Node } from "./index";

export const PAINT_OPACITY_FEATURE = "paint.opacity.1";

/** Null when `value` may be the opacity of a layer; `null` is the absent value. */
export function opacityError(value: unknown): string | null {
  return value === null || (typeof value === "number" && value >= 0 && value <= 1)
    ? null
    : "opacity must be a number from 0 to 1";
}

/** How opaque the layer is drawn: 1 without a usable value. */
export function layerOpacity(node: { readonly opacity?: unknown } | null | undefined): number {
  const value = node?.opacity;
  return value != null && opacityError(value) === null ? (value as number) : 1;
}

/** The opacity of a layer that is inside another, as a layer holds it. */
export function combinedOpacity(
  outer: { readonly opacity?: unknown },
  inner: { readonly opacity?: number | null },
): number | undefined {
  if (outer.opacity == null) return inner.opacity ?? undefined;
  const both = layerOpacity(outer) * layerOpacity(inner);
  return both < 1 ? both : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Whether `key` names the opacity of a layer, directly or behind a layer path. */
const isOpacityKey = (key: unknown): boolean => typeof key === "string" && /(^|[./])opacity$/.test(key);
const hasOpacityKey = (properties: unknown): boolean =>
  isRecord(properties) && Object.keys(properties).some(isOpacityKey);

/** Whether a raw layer needs the feature: its own field or an override on it. */
export function nodeUsesOpacity(node: Record<string, unknown>): boolean {
  return (node.opacity != null && opacityError(node.opacity) === null) || hasOpacityKey(node.overrides);
}

/** Whether a raw component needs the feature, apart from its layers: variants, allowed keys and property targets. */
export function componentUsesOpacity(component: Record<string, unknown>): boolean {
  return (
    list(component.variants).some((variant) => isRecord(variant) && hasOpacityKey(variant.properties)) ||
    list(component.overrides_whitelist).some(isOpacityKey) ||
    list(component.properties).some((property) => isRecord(property) && isOpacityKey(property.target))
  );
}

const usableProperties = (properties: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(properties).filter(([key, value]) => !isOpacityKey(key) || opacityError(value) === null));

/** `node` ready to be created again: an opacity that is not valid is left out. */
export function withUsableOpacity(node: Node): Node {
  const { opacity, ...rest } = node;
  return {
    ...rest,
    overrides: usableProperties(node.overrides),
    ...(opacity != null && opacityError(opacity) === null ? { opacity } : {}),
  };
}

/** The same for a component: its layers and variants. */
export function componentWithUsableOpacity(component: Component): Component {
  return {
    ...component,
    nodes: component.nodes.map(withUsableOpacity),
    ...(component.variants
      ? { variants: component.variants.map((v) => ({ ...v, properties: usableProperties(v.properties) })) }
      : {}),
  };
}

/** The first value of `next` that is not valid; a value that was already there is left alone. */
function propertiesIssue(next: unknown, before?: unknown): string | null {
  if (!isRecord(next)) return null;
  for (const [key, value] of Object.entries(next)) {
    if (!isOpacityKey(key) || (isRecord(before) && before[key] === value)) continue;
    const issue = opacityError(value);
    if (issue) return issue;
  }
  return null;
}

function layerIssue(next: unknown, before?: unknown): string | null {
  if (!isRecord(next)) return null;
  const old = isRecord(before) ? before : undefined;
  const value = next.opacity;
  const own = value === undefined || value === old?.opacity ? null : opacityError(value);
  return own ?? propertiesIssue(next.overrides, old?.overrides);
}

function firstIssue(items: unknown, issue: (item: Record<string, unknown>) => string | null): string | null {
  for (const item of list(items)) {
    const found = isRecord(item) ? issue(item) : null;
    if (found) return found;
  }
  return null;
}

/** Why a command must not run: it writes an opacity that is not valid. */
export function opacityOperationIssue(document: Document | null, operation: Operation): string | null {
  const layers = () => [
    ...(document?.manifest.pages.flatMap((page) => page.nodes) ?? []),
    ...(document?.components.flatMap((component) => component.nodes) ?? []),
  ];
  const variantsIssue = (next: unknown, before: unknown) =>
    firstIssue(next, (variant) => {
      const known = list(before).find(
        (old) => isRecord(old) && JSON.stringify(old.combination) === JSON.stringify(variant.combination),
      );
      return propertiesIssue(variant.properties, isRecord(known) ? known.properties : undefined);
    });
  switch (operation.kind) {
    case "CreateNode":
      return layerIssue(operation.node);
    case "UpdateNode": {
      const { opacity, overrides } = operation.patch;
      if (opacity === undefined && !overrides) return null;
      return layerIssue(operation.patch, layers().find((node) => node.id.value === operation.id.value));
    }
    case "SetOverride":
      return propertiesIssue({ [operation.key]: operation.value });
    case "CreateComponent":
      return (
        firstIssue(operation.component.nodes, (node) => layerIssue(node)) ??
        variantsIssue(operation.component.variants, undefined)
      );
    case "UpdateComponent": {
      const before = document?.components.find((component) => component.id.value === operation.id.value);
      const known = (id: unknown) =>
        before?.nodes.find((node) => isRecord(id) && node.id.value === id.value);
      return (
        firstIssue(operation.patch.node_patches, (item) => layerIssue(item.patch, known(item.id))) ??
        firstIssue(operation.patch.nodes, (node) => layerIssue(node, known(node.id))) ??
        variantsIssue(operation.patch.variants, before?.variants)
      );
    }
    default:
      return null;
  }
}
