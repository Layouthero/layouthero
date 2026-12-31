// What a screen reader hears, and the language of a page (`export.reading.1`).
//
// Storage is the optional `Node.accessibility` = `{ label?, alt?, decorative?, selected? }` and the optional
// `language` of the manifest and of a page. `format_version` stays 1 and a document that uses one declares the
// feature (see addedFeatures.ts). Mirrors `reading.rs`.
import type { Operation } from "./commands";
import { componentRoot } from "./elements";
import type { Document, Id, Node, NodeKind } from "./index";

export const EXPORT_READING_FEATURE = "export.reading.1";
/** In code points. */
export const MAX_ALT_TEXT = 2000;
export const MAX_ACCESSIBLE_LABEL = 200;
export const MAX_LANGUAGE_TAG = 35;

/** What a screen reader hears of a layer. Each key is left out when it says nothing. */
export interface AccessibilitySettings {
  /** The name of a control, a landmark or a drawing. */
  label?: string;
  /** What a picture shows. */
  alt?: string;
  /** A picture that says nothing: it is hidden from a screen reader. */
  decorative?: true;
  /** A tab that is the chosen one. */
  selected?: true;
}

const KEYS = new Set(["label", "alt", "decorative", "selected"]);
/** A language and its subtags, `pl` or `pt-BR` or `zh-Hant-TW`. */
const LANGUAGE = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Why a layer of this kind cannot hold this record; null when it can. `null` and no record are fine. */
export function accessibilityError(kind: unknown, value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  const at = `${context}.accessibility`;
  if (!isRecord(value)) return `${at} must be an object`;
  const extra = Object.keys(value).find((key) => !KEYS.has(key));
  if (extra !== undefined) return `${at}.${extra} is not a key of accessibility`;
  for (const [key, max] of [["label", MAX_ACCESSIBLE_LABEL], ["alt", MAX_ALT_TEXT]] as const) {
    const text = value[key];
    if (text === undefined) continue;
    if (typeof text !== "string") return `${at}.${key} must be a text`;
    if (text.length > max && [...text].length > max) return `${at}.${key} is longer than ${max} characters`;
  }
  for (const key of ["decorative", "selected"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") return `${at}.${key} must be true or false`;
  }
  if (kind === "text") {
    if (value.alt !== undefined && value.alt !== "") return `${at}.alt is for a picture, not for a text`;
    if (value.decorative === true) return `${at}.decorative is for a picture, not for a text`;
  }
  return null;
}

/** The record as it is stored: in one order, without empty texts and defaults; undefined when nothing is left. */
export function normalizedAccessibility(value: AccessibilitySettings | null | undefined): AccessibilitySettings | undefined {
  if (!value) return undefined;
  const out: AccessibilitySettings = {};
  if (value.label !== undefined && value.label.trim() !== "") out.label = value.label;
  if (value.alt !== undefined && value.alt.trim() !== "") out.alt = value.alt;
  if (value.decorative === true) out.decorative = true;
  if (value.selected === true) out.selected = true;
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * An instance's own values over those of its component, key by key. Words of its own also say that its picture
 * is not decorative: a record has no other way to say so.
 */
export function mergedAccessibility(
  own: AccessibilitySettings | null | undefined,
  component: AccessibilitySettings | null | undefined,
): AccessibilitySettings | undefined {
  const merged = { ...component, ...own };
  if ((own?.label?.trim() || own?.alt?.trim()) && !own.decorative) delete merged.decorative;
  return normalizedAccessibility(merged);
}

/** What a layer shows as a picture: its file, its icon drawing and the images it is filled with. */
function pictureOf(node: Node): string {
  const images = (node.surface?.fills ?? []).flatMap((fill) => (fill.paint.kind === "image" ? [fill.paint.asset_ref] : []));
  return JSON.stringify([node.asset_ref ?? null, node.icon ? [node.icon.set, node.icon.name] : null, images]);
}

/**
 * The part of a component layer's record that holds for what an instance shows in its place. A layer that shows
 * another picture than the component's does not take its description: it needs its own.
 */
export function keptAccessibility(shown: Node, template: Node): AccessibilitySettings | undefined {
  if (!template.accessibility || pictureOf(shown) === pictureOf(template)) return normalizedAccessibility(template.accessibility);
  return normalizedAccessibility(template.accessibility.selected ? { selected: true } : undefined);
}

export function nodeUsesAccessibility(node: Record<string, unknown>): boolean {
  return isRecord(node.accessibility) && normalizedAccessibility(node.accessibility as AccessibilitySettings) !== undefined;
}

export function documentUsesLanguage(document: Record<string, unknown>): boolean {
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  const owners = [manifest, ...(Array.isArray(manifest.pages) ? manifest.pages.filter(isRecord) : [])];
  return owners.some((owner) => typeof owner.language === "string" && owner.language !== "");
}

/** Why this cannot be the language of the project or of a page; null when it can. Absent is fine. */
export function languageError(value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_LANGUAGE_TAG || !LANGUAGE.test(value)) {
    return `${context} must be a language tag such as "pl" or "pt-BR"`;
  }
  return null;
}

/** A layer marked so that the assistant and others do not read it. */
export function isPrivateLayer(node: { semantic_role?: string | null }): boolean {
  return node.semantic_role === "private" || node.semantic_role === "confidential";
}

/**
 * The layers whose description an agent, or an export for others, must not get: private and confidential ones,
 * instances of a component whose root is, and everything inside any of them. With `hidden`, hidden layers too.
 */
export function withheldLayerIds(document: Document, options: { hidden?: boolean } = {}): Set<string> {
  const layers = [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
  const byId = new Map(layers.map((node) => [node.id.value, node]));
  const privateRoot = (node: Node): boolean => {
    let id = node.kind === "instance" ? node.component_ref?.value : undefined;
    for (let depth = 0; id && depth < 16; depth += 1) {
      const component = document.components.find((item) => item.id.value === id);
      const root = component?.nodes.find((item) => item.id.value === component.root_node_id.value);
      if (!root) return false;
      if (isPrivateLayer(root) || (options.hidden === true && !root.visible)) return true;
      id = root.kind === "instance" ? root.component_ref?.value : undefined;
    }
    return false;
  };
  const withheld = new Set<string>();
  const stack = layers.filter((node) => isPrivateLayer(node) || (options.hidden === true && !node.visible) || privateRoot(node));
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (withheld.has(node.id.value)) continue;
    withheld.add(node.id.value);
    for (const child of node.children) {
      const found = byId.get(child.value);
      if (found) stack.push(found);
    }
  }
  return withheld;
}

/**
 * The record a layer on a page is shown with: an instance's own values over those of its component's root,
 * for those who judge the layers as they stand. A drawing swapped on the instance takes no description along.
 */
export function shownAccessibility(document: Document, node: Node): AccessibilitySettings | undefined {
  if (node.kind !== "instance" || !node.component_ref) return normalizedAccessibility(node.accessibility);
  let id: string | undefined = node.component_ref.value;
  let inherited: AccessibilitySettings | undefined;
  for (let depth = 0; id && depth < 16; depth += 1) {
    const component = document.components.find((item) => item.id.value === id);
    const root = component?.nodes.find((item) => item.id.value === component.root_node_id.value);
    if (!root) break;
    inherited = mergedAccessibility(inherited, root.accessibility);
    id = root.kind === "instance" ? root.component_ref?.value : undefined;
  }
  if (swapsDrawing(document, node)) inherited = inherited?.selected ? { selected: true } : undefined;
  return mergedAccessibility(node.accessibility, inherited);
}

/**
 * The instances whose changed picture leaves them without the description their component has: each needs its own.
 * Private and confidential ones are not named.
 */
export function lostDescriptions(before: Document, after: Document): Id[] {
  const said = (value: AccessibilitySettings | undefined) => value?.label !== undefined || value?.alt !== undefined;
  const earlier = new Map(before.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const withheld = withheldLayerIds(after);
  // The label of the component's icon (`icons.1`) is a description too, and does not follow another drawing.
  const named = (document: Document, node: Node) =>
    said(shownAccessibility(document, node)) || (node.overrides?.icon as { icon?: { label?: string } } | undefined)?.icon?.label !== undefined;
  return after.manifest.pages.flatMap((page) => page.nodes).flatMap((node) => {
    if (node.kind !== "instance" || withheld.has(node.id.value) || named(after, node)) return [];
    if (!swapsDrawing(after, node)) return [];
    const was = earlier.get(node.id.value);
    if (was && swapsDrawing(before, was) && !named(before, was)) return [];
    // What the component would have given it with the component's own drawing.
    return said(shownAccessibility(after, { ...node, overrides: {} })) || rootIcon(after, node)?.label !== undefined ? [node.id] : [];
  });
}

/** The icon of the root of the instance's component. */
function rootIcon(document: Document, node: Node): Node["icon"] {
  const component = document.components.find((item) => item.id.value === node.component_ref?.value);
  return component?.nodes.find((item) => item.id.value === component.root_node_id.value)?.icon;
}

/** Whether the instance shows another icon than its component. */
function swapsDrawing(document: Document, node: Node): boolean {
  const swap = (node.overrides?.icon as { icon?: { set: string; name: string } } | undefined)?.icon;
  const own = swap && rootIcon(document, node);
  return !!swap && !!own && (swap.set !== own.set || swap.name !== own.name);
}

/** The kind an instance is drawn as, through components whose root is an instance. */
function drawnKind(document: Document, node: { kind: NodeKind; component_ref: { value: string } | null }): NodeKind {
  if (node.kind !== "instance" || !node.component_ref) return node.kind;
  return componentRoot(document.components, node.component_ref.value)?.kind ?? node.kind;
}

/**
 * Why a command must not run: a record it writes does not fit its layer, or a language is no tag. The record is
 * checked as it was sent, before it is put in order, so a key nobody knows is refused and not dropped.
 */
export function readingOperationIssue(document: Document, operation: Operation): string | null {
  const layers = () => [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
  // Only where there is a record: a command with layers that are not whole has its own refusal.
  const written = (node: Node | null | undefined): string | null => {
    const value: unknown = node?.accessibility;
    if (!node || value === undefined || value === null) return null;
    return accessibilityError(drawnKind(document, node), value, `node ${node.id?.value}`);
  };
  const patched = (id: { value: string }, patch: { accessibility?: AccessibilitySettings | null }, known: () => readonly Node[]): string | null => {
    if (patch.accessibility === undefined) return null;
    const node = known().find((item) => item.id.value === id.value);
    return node ? written({ ...node, accessibility: patch.accessibility ?? undefined }) : null;
  };
  const all = (nodes: readonly Node[] | undefined): string | null => {
    for (const node of nodes ?? []) {
      const issue = written(node);
      if (issue) return issue;
    }
    return null;
  };
  switch (operation.kind) {
    case "SetLanguage":
      return operation.language === null ? null : languageError(operation.language ?? "", "language");
    case "CreateNode":
      return written(operation.node);
    case "UpdateNode":
      return patched(operation.id, operation.patch, layers);
    case "CreateComponent":
      return all(operation.component.nodes);
    case "UpdateComponent": {
      const own = () => document.components.find((component) => component.id.value === operation.id.value)?.nodes ?? [];
      for (const item of operation.patch.node_patches ?? []) {
        const issue = patched(item.id, item.patch, own);
        if (issue) return issue;
      }
      return all(operation.patch.nodes);
    }
    default:
      return null;
  }
}
