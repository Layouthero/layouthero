import { chosenComponentId, levelValues, propertyKey, type Component, type Document, type PushPreviewKept, type PushPreviewValue } from "@layouthero/core";
import { pl } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import type { MessageKey, MessageParams } from "../i18n/index.ts";

export type Translate = (key: MessageKey, params?: MessageParams) => string;

/** The word for a field suffix, or the generic field word when the catalog has none for it. */
export function fieldWord(t: Translate, suffix: string): string {
  return suffix && `instPush.field.${suffix}` in pl ? t(`instPush.field.${suffix}` as MessageKey) : t("instPush.field.field");
}

/** One value in words: a field of a layer, or a property by name. */
export function valueWords(t: Translate, value: PushPreviewValue | PushPreviewKept): string {
  if (value.kind === "property") return t("instPush.property", { name: value.propertyName ?? "" });
  const field = fieldWord(t, value.suffix);
  return value.layerNames.length > 0 ? t("instPush.valueOf", { field, layer: value.layerNames.join(" › ") }) : field;
}

/**
 * An override key in words, for a status line: a property by its name, or a field of a layer by
 * layer names from the outside in. A segment whose name cannot be found is left out; a key never
 * shows as an id or a dotted path.
 */
export function keyInWords(t: Translate, document: Document, component: Component, key: string, values: Record<string, unknown> = {}): string {
  const own = (component.properties ?? []).find((property) => propertyKey(property) === key);
  if (own) return t("instPush.property", { name: own.name });
  const segments = key.split("/");
  const names: string[] = [];
  let current: Component | undefined = component;
  let level = values;
  for (const segment of segments.slice(0, -1)) {
    const layer = current?.nodes.find((item) => item.id.value === segment);
    if (!layer) return t("instPush.field.field");
    names.push(layerWord(layer.name));
    const chosen = chosenComponentId(current!, layer, level, document.components);
    current = document.components.find((item) => item.id.value === chosen);
    level = levelValues(layer, level);
    if (!current) return t("instPush.field.field");
  }
  const last = segments.at(-1)!;
  const dot = last.indexOf(".");
  // A key that is a field and no more stands on the main layer.
  const bare = current !== undefined && `instPush.field.${last}` in pl && !current.nodes.some((item) => item.id.value === last.split(".")[0]);
  const layerId = bare ? current!.root_node_id.value : dot === -1 ? last : last.slice(0, dot);
  const suffix = bare ? last : dot === -1 ? "" : last.slice(dot + 1);
  const layer = current?.nodes.find((item) => item.id.value === layerId);
  if (layer) names.push(layerWord(layer.name));
  return names.length > 0 ? t("instPush.valueOf", { field: fieldWord(t, suffix), layer: names.join(" › ") }) : fieldWord(t, suffix);
}
