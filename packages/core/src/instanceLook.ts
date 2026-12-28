// 0.3.6: what an instance may change on one layer of a component, in the sections the screens show.
// The allow rule of part 1 decides it: the look keys follow `paint`, text follows `text.characters`,
// and a lock in `locked_overrides` keeps new values out. The instance panel and the source-layer
// section read the same table, so they cannot disagree.

import { needsCjkFont } from "./cjkText";

export type LookSectionId = "text" | "textSize" | "textStyle" | "fill" | "stroke" | "effects" | "picture" | "shown";

export interface LookSectionDefinition {
  id: LookSectionId;
  /** The allow-list key a section's values follow; without it in the list the section is off. */
  gate: string;
  /** The key suffixes of the section, without the layer id. */
  keys: readonly string[];
  /** The layer kinds the section fits. */
  kinds: readonly string[];
  /** Every key stands in the allow list by itself, as a component may allow only some of them. */
  each?: true;
}

export const LOOK_SECTIONS: readonly LookSectionDefinition[] = [
  { id: "text", gate: "text.characters", keys: ["text.characters"], kinds: ["text"] },
  { id: "textSize", gate: "text.font_size", keys: ["text.font_size", "text.align", "text.line_height", "text.letter_spacing", "text.language"], kinds: ["text"], each: true },
  { id: "textStyle", gate: "paint", keys: ["style"], kinds: ["text"] },
  { id: "fill", gate: "paint", keys: ["paint", "surface.fills"], kinds: ["frame", "rect", "ellipse", "text", "image", "line", "path"] },
  { id: "stroke", gate: "paint", keys: ["surface.strokes"], kinds: ["frame", "rect", "ellipse", "text", "image", "line", "path"] },
  { id: "effects", gate: "paint", keys: ["surface.shadows", "surface.blur", "surface.more_blur", "effect_style"], kinds: ["frame", "rect", "ellipse", "text", "image", "line", "path"] },
  { id: "picture", gate: "paint", keys: ["asset_ref"], kinds: ["image"] },
  { id: "shown", gate: "visible", keys: ["visible"], kinds: ["frame", "rect", "ellipse", "text", "image", "line", "path", "group", "instance"] },
];

type LookOwner = {
  root_node_id?: { value: string };
  nodes: readonly { id: { value: string }; kind: string; text?: { characters?: string; language?: unknown } | null }[];
  overrides_whitelist: readonly string[];
  locked_overrides?: readonly string[];
};

/** Whether a text has a language to set: letters that need one of the Japanese or Korean fonts, or a language already. */
const takesLanguage = (text: LookOwner["nodes"][number]["text"]): boolean => text?.language != null || needsCjkFont(text?.characters ?? "");

/**
 * The spellings of one key. The main layer of a component has two that mean the same: `paint`, which the allow
 * list of a new component holds, and `<main layer>.paint`. Every other layer has one.
 */
export function lookKeySpellings(component: LookOwner, layerId: string, suffix: string): string[] {
  const full = `${layerId}.${suffix}`;
  return component.root_node_id?.value === layerId ? [suffix, full] : [full];
}

/** The key to write a value with: the spelling whose gate the allow list holds, so the core takes it. */
export function lookKeyFor(component: LookOwner, layerId: string, suffix: string): string {
  const section = LOOK_SECTIONS.find((item) => item.keys.includes(suffix));
  const gate = section && !section.each ? section.gate : suffix;
  const gates = lookKeySpellings(component, layerId, gate);
  const at = gates.findIndex((key) => component.overrides_whitelist.includes(key));
  const keys = lookKeySpellings(component, layerId, suffix);
  return keys[at] ?? keys[keys.length - 1]!;
}

/** Whether an instance may set a value that stands in the allow list by itself, and no lock holds it. */
export function lookKeyEditable(component: LookOwner, layerId: string, suffix: string): boolean {
  const keys = lookKeySpellings(component, layerId, suffix);
  return keys.some((key) => component.overrides_whitelist.includes(key)) && !keys.some((key) => component.locked_overrides?.includes(key));
}

export interface LookSectionState extends LookSectionDefinition {
  /** The keys of the section as an instance writes them. */
  fullKeys: string[];
  /** The same keys in every spelling: what a lock covers and what an instance may hold. */
  allKeys: string[];
  /** The gate key is in the allow list; for a section of single keys, all of them. */
  allowed: boolean;
  /** A key of the section is locked. */
  locked: boolean;
  /** The section can be changed: allowed and not locked. */
  editable: boolean;
}

/** The sections of one layer of a component, with whether an instance may change them. */
export function lookSectionsForLayer(
  component: LookOwner,
  layerId: string,
): LookSectionState[] {
  const layer = component.nodes.find((node) => node.id.value === layerId);
  if (!layer) return [];
  const locks = new Set(component.locked_overrides ?? []);
  const main = component.root_node_id?.value === layerId;
  // Whether an instance is shown is set on the instance itself; a value on the main layer would do nothing.
  return LOOK_SECTIONS.filter((section) => section.kinds.includes(layer.kind) && !(main && section.id === "shown")).map((section) => {
    const fullKeys = section.keys.map((key) => lookKeyFor(component, layerId, key));
    const allKeys = section.keys.flatMap((key) => lookKeySpellings(component, layerId, key));
    // The language is asked for only of a layer whose letters take one: a component made before 0.3.10
    // does not name it, and stays on for every other text.
    const asked = section.each ? section.keys.filter((key) => key !== "text.language" || takesLanguage(layer.text)) : [section.gate];
    const allowed = asked.every((gate) =>
      lookKeySpellings(component, layerId, gate).some((key) => component.overrides_whitelist.includes(key)),
    );
    const locked = allKeys.some((key) => locks.has(key));
    return { ...section, fullKeys, allKeys, allowed, locked, editable: allowed && !locked };
  });
}
