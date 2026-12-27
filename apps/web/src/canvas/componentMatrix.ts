import { translateNow } from "../i18n/index.ts";
import { propertyKey, validateVariantSelection, type Component, type Document } from "@layouthero/core";

/** The sample that shows how a long label wraps, in the language of the interface. */
export const longLabelText = (): string => translateNow("matrix.longLabelSample");

export interface ComponentMatrixCell {
  combination: Record<string, string>;
  label: string;
  supported: boolean;
  error: string | null;
  standardLabel: string;
  longLabel: string;
  hasLongLabelOverride: boolean;
}

function cartesian(values: readonly string[][]): string[][] {
  let combos: string[][] = [[]];
  for (const list of values) {
    const next: string[][] = [];
    for (const current of combos) {
      for (const value of list) {
        next.push([...current, value]);
        if (next.length > 256) break;
      }
      if (next.length > 256) break;
    }
    combos = next;
  }
  return combos;
}

function combinationsFor(component: Component): Array<Record<string, string>> {
  const axes = component.variant_axes ?? [];
  if (axes.length === 0) return [{}];
  return cartesian(axes.map((axis) => axis.values)).map((values) => {
    const combo: Record<string, string> = {};
    axes.forEach((axis, index) => {
      const value = values[index];
      if (value !== undefined) combo[axis.name] = value;
    });
    return combo;
  });
}

export function combinationLabel(combination: Record<string, string>): string {
  const entries = Object.entries(combination).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "default";
  return entries.map(([key, value]) => `${key}=${value}`).join(", ");
}

/** The text properties of a component: what an instance is meant to change its words by. */
const textPropertyKeys = (component: Component): string[] =>
  (component.properties ?? []).filter((property) => property.type === "text").map(propertyKey);

/** Whether an instance can carry a long text at all. */
export const takesLongLabel = (component: Component): boolean =>
  textPropertyKeys(component).length > 0 || longLabelOverrideKey(component) !== null;

/** Find an override key that can carry a long label without detaching the instance. */
export function longLabelOverrideKey(component: Component): string | null {
  const whitelist = component.overrides_whitelist;
  const direct = whitelist.find(
    (key) => key === "text.characters" || key.endsWith(".text.characters"),
  );
  if (direct) return direct;
  if (whitelist.includes("text")) return "text";
  return null;
}

export function buildLongLabelOverride(
  component: Component,
  longLabel: string = longLabelText(),
): Record<string, unknown> | null {
  const properties = textPropertyKeys(component);
  if (properties.length > 0) return Object.fromEntries(properties.map((key) => [key, longLabel]));
  const key = longLabelOverrideKey(component);
  if (!key) return null;
  if (key === "text") {
    const textNode = component.nodes.find((node) => node.kind === "text" && node.text);
    const base = textNode?.text;
    return {
      text: {
        font_id: base?.font_id ?? "inter-regular-4.0",
        characters: longLabel,
        // The alignment and line height stay as in the component: the override does not name them.
        font_size: base?.font_size ?? 14,
      },
    };
  }
  return { [key]: longLabel };
}

export function buildComponentMatrix(
  _document: Document,
  component: Component,
): ComponentMatrixCell[] {
  return combinationsFor(component).map((combination) => {
    const validation = validateVariantSelection(component, combination);
    const standardLabel =
      component.nodes.find((node) => node.kind === "text" && node.text?.characters)?.text
        ?.characters ?? component.name;
    const supported = validation.ok;
    return {
      combination,
      label: combinationLabel(combination),
      supported,
      error: validation.ok ? null : validation.error,
      standardLabel,
      longLabel: longLabelText(),
      hasLongLabelOverride: takesLongLabel(component),
    };
  });
}
