// What the editor offers for a screen reader on one layer (`export.reading.1`): the fields the export writes for
// it, and whatever the layer or its component already holds, so that it can be read and taken away.
import {
  documentInUse, isPrivateLayer, shownAccessibility, withheldLayerIds,
  type AccessibilitySettings, type Document, type Node,
} from "@layouthero/core";
import { planElements, tagOf } from "./elements";
import { expandInstances } from "./expandInstances";
import { holdsContent } from "./html";

export interface AccessibilityChoice {
  alt: boolean;
  label: boolean;
  decorative: boolean;
  selected: boolean;
  /** What the layer holds itself. */
  record: AccessibilitySettings | undefined;
  /** For an instance: what its component says, which holds where the instance says nothing. */
  inherited: AccessibilitySettings | undefined;
  /** An instance that shows another drawing than its component and so has to be given its own words. */
  needsOwn: boolean;
  /** Private or confidential: nothing of this is exported or read by an agent. */
  withheld: boolean;
}

const CONTROLS: ReadonlySet<string> = new Set(["button", "a"]);
const LANDMARKS: ReadonlySet<string> = new Set(["nav", "main", "header", "footer", "aside", "section", "article", "form", "figure"]);

const isPicture = (node: Node): boolean =>
  node.kind === "image" || !!node.asset_ref || (node.surface?.fills ?? []).some((fill) => fill.paint.kind === "image");
const isDrawing = (node: Node): boolean =>
  !!node.icon || (node.surface?.curves?.length ?? 0) > 0 || !!node.surface?.network || !!node.surface?.boolean;

export function accessibilityChoice(source: Document, nodeId: string): AccessibilityChoice | null {
  const used = documentInUse(source);
  const own = [...used.manifest.pages, ...used.components].find((owner) => owner.nodes.some((node) => node.id.value === nodeId));
  const node = own?.nodes.find((item) => item.id.value === nodeId);
  if (!own || !node) return null;
  // The layers of a component are looked at as a page of their own.
  const page = used.manifest.pages.find((item) => item === own) ?? {
    id: own.id,
    name: own.name,
    nodes: own.nodes,
    ordered_root_ids: own.nodes.filter((item) => item.parent_id === null).map((item) => item.id),
  };
  const expanded = expandInstances({ ...used, manifest: { ...used.manifest, pages: [page] } }).document;
  const shown = planElements(expanded).document.manifest.pages[0]!.nodes.find((item) => item.id.value === nodeId) ?? node;

  const record = node.accessibility ?? undefined;
  const instance = node.kind === "instance";
  const inherited = instance ? shownAccessibility(used, { ...node, accessibility: undefined }) : undefined;
  const said = (value: AccessibilitySettings | undefined) => value?.label !== undefined || value?.alt !== undefined;
  const needsOwn = instance && !said(shownAccessibility(used, node)) && said(shownAccessibility(used, { ...node, overrides: {} }));

  const tag = tagOf(shown);
  const role = shown.element?.role;
  const text = shown.kind === "text";
  const control = CONTROLS.has(tag) || role !== undefined;
  const picture = !text && isPicture(shown) && !holdsContent(shown, expanded);
  const drawing = !text && isDrawing(shown);
  // An icon layer has its own name field, which the export writes on the drawing.
  const iconField = !!node.icon;
  const has = (key: keyof AccessibilitySettings) => record?.[key] !== undefined || inherited?.[key] !== undefined;
  const alt = picture || has("alt");
  return {
    alt,
    label: has("label") || (!alt && (control || LANDMARKS.has(tag) || (drawing && !iconField))) || needsOwn,
    decorative: ((picture || drawing) && !CONTROLS.has(tag)) || has("decorative"),
    selected: role === "tab" || has("selected"),
    record,
    inherited,
    needsOwn,
    withheld: isPrivateLayer(node) || withheldLayerIds(source, { includeHidden: true }).includes(nodeId),
  };
}
