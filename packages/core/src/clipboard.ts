// Structural clipboard, paste-in-place, copy style, cross-document paste and
// system clipboard validation — ED01, ED05, ED03, ED04, ED02.
// Framework-independent: no DOM, React, SDK or network imports.
//
// Reuses the existing M2-02 asset/archive validation modules:
// `validateImage`, `sanitizeSvg`, `validateSvgXml`, `sha256Hex`, `MAX_ASSET_BYTES`
// and the `AssetEntry` / `AssetManifest` types.
import { ownSizeError } from "./ownSize";
import { dropItemTokens, itemTokenIds, itemTokenUses, remapItemTokens } from "./surfaceTokens";
import {
  MAX_COORDINATE,
  MAX_NODE_DEPTH,
  PINNED_FONT_ID,
  canonicalJson,
  createId,
  isValidId,
  validateTextBody,
  type Component,
  type Document,
  type FormatVersion,
  type Geometry,
  type Id,
  type Layout,
  type Node,
  type NodeKind,
  type Paint,
  type SizeMode,
  type TextBody,
  type Token,
} from "./index";
import { componentAtPath, resolveInstance, slotComponent, swapValues, validateOverrideEntry } from "./components";
import { applySlotKeys } from "./slotCommands";
import { followSlots } from "./slots";
import { componentSetsIssue, matchLayer, ownRuleChoices, ownsKey, restsFor, setComponents, setOfComponent, siblingsOf, type ComponentSet, type ComponentSetMember } from "./componentSets";
import { findProperty, propertyKey, tokenValueId } from "./componentProperties";
import type { NodePatch, Operation } from "./commands";
import { fitCollections, fitStyles, leanedOnCollections, modeAliases, namedStyles, pointModeValues, sameOrCopy, styleTokenIds } from "./clipboardLibrary";
import { modeListShapeError } from "./modes";
import { detachedStylePatch, styledNode, styleShapeError, type SavedStyle, type StyleField, type StyleKind } from "./styles";
import { instanceValueUses, overrideProperty } from "./instanceValues";
import { scopeAllows, type TokenCollection } from "./tokenLibrary";
import { componentWithUsableOpacity, withUsableOpacity } from "./opacity";
import { TEXT_LAYOUT_KEYS } from "./textLayout";
import { componentWithUsableText, usableTextBody, withUsableText } from "./textParagraph";
import {
  effectiveArtworkTheme,
  resolveNodePaint,
  resolveNodeLayout,
  resolveNodeTypography,
  bindingAccepts,
  TEXT_BINDING_PROPERTIES,
  TOKEN_BINDING_PROPERTIES,
  parseModeAlias,
  type TokenBindingProperty,
  type TokenBindings,
} from "./tokens";
import { pictureRefs } from "./assetRefs";
import { restoreIcons, withPlainIcons } from "./clipboardIcons";
import type { AssetEntry, AssetManifest } from "./types";
import { MAX_ASSET_BYTES } from "./types";
import { gifInfo, validateImage } from "./image";
import { sanitizeSvg } from "./svg";
import { svgSize } from "./svgSize";
import { isSvgText, validateSvgXml } from "./image";
import { sha256Hex } from "./hash";
import { ADDED_BLEND_MODES, normalizedSurface, pointToCopies, type FillLayer, type BlurEffect, type NodeSurface, type ShadowEffect, type StrokeLayer } from "./surface";
import { instanceSurface, nodeUsesAddedEffects, nodeUsesTextEffects } from "./paintFields";
import { instanceSizeMode } from "./ownSize";
import { keepModes } from "./modes";
import { boundNode } from "./variables";
import { familyFace } from "./variableRanges";
import { FONT_LIMITS } from "./fontFile";
import { parseProjectFace, projectFontsError, type ProjectFont } from "./projectFonts";
import { namedFontFiles } from "./fontUses";

export const CLIPBOARD_FORMAT_VERSION = 1 as const;
export const CLIPBOARD_KIND = "layouthero.clipboard" as const;
export const STYLE_CLIPBOARD_KIND = "layouthero.style" as const;

const MAX_CLIPBOARD_NODES = 5000;
const VALID_NODE_KINDS = new Set<string>([
  "frame",
  "group",
  "rect",
  "ellipse",
  "text",
  "image",
  "instance",
]);
const VALID_SIZE_MODES = new Set<string>(["fixed", "fill", "hug"]);
/** Bindings that are what a layer says, how it is turned or how large it is, not how it looks: a style leaves them alone. */
const CONTENT_BINDING_PROPS: readonly TokenBindingProperty[] = ["width", "height", "visible", "characters", "rotation"];

// ---------------------------------------------------------------------------
// Small cloning / id helpers
// ---------------------------------------------------------------------------

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (ArrayBuffer.isView(value) && typeof (value as { length?: unknown }).length === "number") {
    return Uint8Array.from(value as unknown as ArrayLike<number>) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = deepClone((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function idString(value: Id | string): string {
  return typeof value === "string" ? value : value.value;
}

function cloneId(value: Id | string): Id {
  return { value: idString(value) };
}

function idExistsInDocument(doc: Document, id: string): boolean {
  if (doc.manifest.document_id.value === id || doc.manifest.project_id.value === id) return true;
  for (const page of doc.manifest.pages) {
    if (page.id.value === id) return true;
    if (page.nodes.some((node) => node.id.value === id)) return true;
  }
  if ([...doc.tokens, ...(doc.token_collections ?? []), ...(doc.styles ?? []), ...(doc.component_sets ?? [])].some((item) => item.id.value === id)) return true;
  for (const component of doc.components) {
    if (component.id.value === id) return true;
    if (component.nodes.some((node) => node.id.value === id)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// ED01 — structural clipboard payload
// ---------------------------------------------------------------------------

export interface ClipboardFrameOrigin {
  x: number;
  y: number;
}

/** Boxes on the page, each with its turn there; `parent` is null for a layer of the page itself. */
export interface ClipboardPagePlace {
  box: Geometry;
  parent: Geometry | null;
}

export interface ClipboardSubtree {
  /** Root node clone. `parent_id` is null; subtree node ids are source ids. */
  root: Node;
  /** Pre-order list including root. Ids refer to nodes inside this subtree. */
  nodes: Node[];
  /** Absolute origin of the source frame used for paste-in-place, or null at page root. */
  frame_origin: ClipboardFrameOrigin | null;
  /** Where the root was drawn, when the copying app could tell: only the layout engine knows it. */
  page_place?: ClipboardPagePlace;
}

export interface ClipboardSource {
  format_version: FormatVersion;
  document_id: string;
  project_id: string;
  page_id: string;
  title: string;
}

export interface ClipboardPayload {
  kind: typeof CLIPBOARD_KIND;
  format_version: typeof CLIPBOARD_FORMAT_VERSION;
  source: ClipboardSource;
  /** Selected top-level subtrees in page sibling order. */
  subtrees: ClipboardSubtree[];
  /** Manifest entries only for assets referenced by the selected subtrees. */
  assets: Record<string, AssetEntry>;
  /** Referenced component definitions (snapshot). */
  components: Component[];
  /** The sets of the variants among them, whole; absent when there are none. */
  component_sets?: ComponentSet[];
  /** Names of sets that were too large to travel: only the variants in use did. */
  sets_left_out?: string[];
  /** Referenced tokens, including alias and mode-alias closure. */
  tokens: Token[];
  /** The collections of the tokens and of the modes the layers name, and the styles they have; absent when none. */
  token_collections?: TokenCollection[];
  styles?: SavedStyle[];
  /** Entries of the project fonts that the copy names; absent when it names none. Their files are in `assets`. */
  fonts?: ProjectFont[];
  /** The SHA-256 of the pictures that move among those the copy carries; absent when none of them moves. */
  animated_pictures?: string[];
}

function assetMapFrom(
  input: AssetManifest | Record<string, AssetEntry> | undefined,
): Record<string, AssetEntry> {
  if (!input) return {};
  if (isPlainObject(input) && isPlainObject(input.assets)) {
    return input.assets as Record<string, AssetEntry>;
  }
  return input as Record<string, AssetEntry>;
}

/** The tokens on the variants of an instance, under their ids in the target. */
function remapVariantTokens(node: Node, tokenIds: Readonly<Record<string, string>>): void {
  if (node.variant_tokens) node.variant_tokens = Object.fromEntries(Object.entries(node.variant_tokens).map(([axis, id]) => [axis, tokenIds[id] ?? id]));
}

function collectTokenDependencyIds(nodes: readonly Node[], out: Set<string>): void {
  for (const node of nodes) {
    for (const id of itemTokenIds(node.surface)) out.add(id);
    for (const id of Object.values(node.variant_tokens ?? {})) out.add(id);
    if (!node.token_bindings) continue;
    for (const prop of TOKEN_BINDING_PROPERTIES) {
      const ref = node.token_bindings[prop];
      if (ref) out.add(ref.value);
    }
  }
}

/** The variables the values of an instance take: of a binding it changed, or of a property. */
function collectOverrideTokenIds(node: Node, out: Set<string>): void {
  for (const id of instanceValueUses(node.overrides).tokens) out.add(id);
}

/** The new ids of the layers of each copied component, by the id the component had. */
type LayerIds = Record<string, Record<string, string>>;
/** The keys of the properties of each component that stands for a copied one, by the key the property had. */
type PropertyKeys = Record<string, Record<string, string>>;
type Sets = readonly ComponentSet[] | undefined;

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A value with the ids a paste gave: a token reference at any depth, and a saved style by its key. */
function remapValue(value: unknown, tokenIdMap: Record<string, string>, styleIdMap: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map((child) => remapValue(child, tokenIdMap, styleIdMap));
  if (!isRecordValue(value)) return value;
  const keys = Object.keys(value);
  if (keys.length === 1 && typeof value.token_id === "string") {
    return { token_id: tokenIdMap[value.token_id] ?? value.token_id };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      (key === "color_token" || key === "width_token") && typeof child === "string" ? tokenIdMap[child] ?? child : remapValue(child, tokenIdMap, styleIdMap),
    ]),
  );
}

/**
 * The values of an instance of `componentId` with the ids a paste gave: of the layers their keys name, and of the
 * components and variables they take. `originals` are the components as they were copied.
 */
function remapInstanceValues(
  componentId: string,
  values: Record<string, unknown>,
  originals: readonly Component[],
  layerIds: LayerIds,
  propertyKeys: PropertyKeys,
  componentIdMap: Record<string, string>,
  tokenIdMap: Record<string, string>,
  sets: Sets,
  styleIdMap?: Record<string, string>,
): Record<string, unknown> {
  const own = originals.find((c) => c.id.value === componentId);
  // A component that stayed as it is keeps its ids.
  if (!own) return deepClone(values);
  const siblings = siblingsOf(sets, componentId, originals);
  const swapsOf = new Map<string, Set<string>>();
  const moved = Object.entries(values).map(([key, value]) => {
    // A value that waits for another variant speaks of the layers of that one.
    const root = ownsKey(own, key) ? own : (siblings.find((sibling) => ownsKey(sibling, key)) ?? own);
    let swapped = swapsOf.get(root.id.value);
    if (!swapped) swapsOf.set(root.id.value, (swapped = new Set(swapValues(root.id.value, values, originals).map((swap) => swap.key))));
    const segments = key.split("/");
    const last = segments.pop()!;
    // A layer on the way, or the layer itself, has no match in the component that stands there.
    let lost = false;
    const way = segments.map((segment, index) => {
      const owner = componentAtPath(root, segments.slice(0, index), originals, values);
      const map = owner ? layerIds[owner.id.value] : undefined;
      lost ||= map !== undefined && map[segment] === undefined && owner!.nodes.some(({ id }) => id.value === segment);
      return map?.[segment] ?? segment;
    });
    const owner = componentAtPath(root, segments, originals, values);
    const map = owner ? layerIds[owner.id.value] : undefined;
    const property = owner ? findProperty(owner, last) : undefined;
    const keys = owner && property ? propertyKeys[owner.id.value] : undefined;
    lost ||= keys !== undefined && keys[last] === undefined;
    const named = owner && map && !property;
    const name = named ? rewriteComponentKeys([last], map)[0]! : (keys?.[last] ?? last);
    lost ||= !!named && owner.nodes.some(({ id }) => last.startsWith(`${id.value}.`) && map[id.value] === undefined);
    const lookProperty = overrideProperty(last);
    const next = (lookProperty === "style" || lookProperty === "effect_style") && typeof value === "string" && styleIdMap
      ? styleIdMap[value] ?? value
      : swapped.has(key) && typeof value === "string"
        ? componentIdMap[value] ?? value
        : remapValue(value, tokenIdMap, styleIdMap ?? {});
    return { key, there: lost ? key : [...way, name].join("/"), value: next };
  });
  // Keys that stay are placed first, so that a key that moves never writes over one of them.
  moved.sort((a, b) => Number(a.there !== a.key) - Number(b.there !== b.key));
  const out: Record<string, unknown> = {};
  for (const { key, there, value } of moved) out[there in out ? key : there] = value;
  return out;
}

/** A copied component with everything that names a layer or a component pointed to the copies. */
function remapComponentReferences(
  cloned: Component,
  original: Component,
  originals: readonly Component[],
  layerIds: LayerIds,
  propertyKeys: PropertyKeys,
  componentIdMap: Record<string, string>,
  tokenIdMap: Record<string, string>,
  sets: Sets,
  there: (componentId: string) => boolean,
  styleIdMap?: Record<string, string>,
): void {
  const own = layerIds[original.id.value] ?? {};
  const component = (id: string) => componentIdMap[id] ?? id;
  for (const node of cloned.nodes) {
    if (!node.component_ref) continue;
    const from = node.component_ref.value;
    node.overrides = remapInstanceValues(from, node.overrides, originals, layerIds, propertyKeys, componentIdMap, tokenIdMap, sets, styleIdMap);
    node.component_ref = { value: component(from) };
  }
  for (const property of cloned.properties ?? []) {
    if (property.target !== undefined) property.target = rewriteComponentKeys([property.target], own)[0]!;
    if (property.targets) property.targets = rewriteComponentKeys(property.targets, own);
    if (property.type === "instance") property.default = component(property.default as string);
    if (property.preferred) property.preferred = property.preferred.map(component);
  }
  for (const slot of cloned.slots ?? []) {
    if (slot.allowed_components) slot.allowed_components = slot.allowed_components.map((allowed) => ({ value: component(allowed.value) }));
    // A preferred component is only offered first, so it does not travel: one that is not there is let go.
    if (slot.preferred) {
      slot.preferred = slot.preferred.flatMap(({ value }) => (componentIdMap[value] !== undefined || there(value) ? [{ value: component(value) }] : []));
      if (slot.preferred.length === 0) delete slot.preferred;
    }
  }
  if (cloned.nested_properties) {
    cloned.nested_properties = cloned.nested_properties.map((path) => {
      const segments = path.split("/");
      return segments
        .map((segment, index) => {
          const owner = componentAtPath(original, segments.slice(0, index), originals, {});
          return (owner && layerIds[owner.id.value]?.[segment]) ?? segment;
        })
        .join("/");
    });
  }
}

function collectReferencedTokens(
  document: Document,
  seedIds: Set<string>,
): Token[] {
  const byId = new Map(document.tokens.map((token) => [token.id.value, token]));
  const pending = [...seedIds];
  const collected = new Map<string, Token>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (collected.has(id)) continue;
    const token = byId.get(id);
    if (!token) continue;
    collected.set(id, token);
    if (token.alias) pending.push(token.alias.value);
    pending.push(...modeAliases(token));
    if (token.modes) {
      for (const theme of ["light", "dark"] as const) {
        const entry = token.modes[theme];
        const parsed = parseModeAlias(entry);
        if (parsed && parsed.ok) pending.push(parsed.id.value);
      }
    }
  }
  return [...collected.values()].sort((a, b) => a.id.value.localeCompare(b.id.value));
}

/**
 * Serialize the selected subgraph(s) with order, geometry transform and format version.
 * Descendants of a selected node are included; nested selections are merged into the
 * top-level selected ancestor so the pasted tree is not duplicated.
 */
export function serializeClipboard(
  document: Document,
  pageId: string | Id,
  selectedIds: readonly (string | Id)[],
  options?: {
    assets?: AssetManifest | Record<string, AssetEntry>;
    pagePlaces?: ReadonlyMap<string, ClipboardPagePlace>;
  },
): ClipboardPayload {
  const pageTarget = idString(pageId);
  const page = document.manifest.pages.find((item) => item.id.value === pageTarget);
  if (!page) throw new Error(`Page ${pageTarget} not found`);

  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const parentOf = new Map<string, string | null>();
  const orderIndex = new Map<string, number>();
  const order: string[] = [];
  const walkOrder = (id: string, visited: Set<string>) => {
    if (visited.has(id)) return;
    const node = byId.get(id);
    if (!node) return;
    visited.add(id);
    orderIndex.set(id, order.length);
    order.push(id);
    for (const child of node.children) {
      parentOf.set(child.value, id);
      walkOrder(child.value, visited);
    }
  };
  for (const root of page.ordered_root_ids) {
    parentOf.set(root.value, null);
    walkOrder(root.value, new Set());
  }

  const selectedSet = new Set<string>();
  for (const raw of selectedIds) {
    const value = idString(raw);
    if (byId.has(value)) selectedSet.add(value);
  }
  if (selectedSet.size === 0) {
    throw new Error("No selected nodes to copy");
  }

  const isSelectedAncestor = (id: string): boolean => {
    let current = parentOf.get(id) ?? null;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      if (selectedSet.has(current)) return true;
      current = parentOf.get(current) ?? null;
    }
    return false;
  };

  const rootIds = [...selectedSet]
    .filter((id) => !isSelectedAncestor(id))
    .sort((a, b) => (orderIndex.get(a) ?? Number.MAX_SAFE_INTEGER) - (orderIndex.get(b) ?? Number.MAX_SAFE_INTEGER));

  const manifestAssets = assetMapFrom(options?.assets);
  const usedAssetHashes = new Set<string>();
  const usedComponentIds = new Set<string>();
  const usedTokenIds = new Set<string>();
  const subtrees: ClipboardSubtree[] = [];

  for (const rootId of rootIds) {
    const rootOriginal = byId.get(rootId);
    if (!rootOriginal) continue;
    const nodes: Node[] = [];
    const seen = new Set<string>();
    const collect = (id: string, isRoot: boolean) => {
      if (seen.has(id)) return;
      const original = byId.get(id);
      if (!original) return;
      seen.add(id);
      const cloned = deepClone(original);
      if (isRoot) cloned.parent_id = null;
      nodes.push(cloned);
      if (cloned.asset_ref) usedAssetHashes.add(cloned.asset_ref);
      if (cloned.component_ref) usedComponentIds.add(cloned.component_ref.value);
      if (cloned.token_bindings) {
        for (const prop of TOKEN_BINDING_PROPERTIES) {
          const ref = cloned.token_bindings[prop];
          if (ref) usedTokenIds.add(ref.value);
        }
      }
      for (const id of itemTokenIds(cloned.surface)) usedTokenIds.add(id);
      for (const id of Object.values(cloned.variant_tokens ?? {})) usedTokenIds.add(id);
      for (const child of original.children) collect(child.value, false);
    };
    collect(rootId, true);

    // Nearest frame origin: the root itself if it is a frame, else its nearest frame ancestor.
    let origin: ClipboardFrameOrigin | null = null;
    if (rootOriginal.kind === "frame") {
      origin = { x: rootOriginal.geometry.x, y: rootOriginal.geometry.y };
    } else {
      let current = parentOf.get(rootId) ?? null;
      const seenAncestors = new Set<string>();
      while (current && !seenAncestors.has(current)) {
        seenAncestors.add(current);
        const ancestor = byId.get(current);
        if (ancestor?.kind === "frame") {
          origin = { x: ancestor.geometry.x, y: ancestor.geometry.y };
          break;
        }
        current = parentOf.get(current) ?? null;
      }
    }
    const pagePlace = options?.pagePlaces?.get(rootId);
    subtrees.push({
      root: nodes[0]!,
      nodes,
      frame_origin: origin,
      ...(pagePlace ? { page_place: deepClone(pagePlace) } : {}),
    });
  }

  // Used assets only. A referenced asset without a manifest entry is an error:
  // pasting it would create a dangling asset_ref.
  const assets: Record<string, AssetEntry> = {};
  for (const hash of [...usedAssetHashes].sort()) {
    const entry = manifestAssets[hash];
    if (!entry) {
      throw new Error(`Missing asset manifest entry for ${hash}`);
    }
    assets[hash] = deepClone(entry);
  }

  // A set travels whole, as long as its layers fit beside those of the copy.
  const carriedSets = new Map<string, ComponentSet>();
  const leftOut = new Map<string, ComponentSet>();
  let layers = subtrees.reduce((total, subtree) => total + subtree.nodes.length, 0);
  /** The other variants to bring along with a component. */
  const variantsWith = (componentId: string): string[] => {
    const place = setOfComponent(document.component_sets, componentId);
    if (!place || carriedSets.has(place.set.id.value) || leftOut.has(place.set.id.value)) return [];
    const size = setComponents(place.set, document.components).reduce((total, member) => total + member.nodes.length, 0);
    if (layers + size > MAX_CLIPBOARD_NODES) {
      leftOut.set(place.set.id.value, place.set);
      return [];
    }
    layers += size;
    carriedSets.set(place.set.id.value, place.set);
    return place.set.members.map((member) => member.component_id.value);
  };

  // A value may name a component or a variable too, also one that waits for another variant.
  const namedByValues = (node: Node): string[] => {
    collectOverrideTokenIds(node, usedTokenIds);
    if (!node.component_ref) return [];
    const siblings = siblingsOf(document.component_sets, node.component_ref.value, document.components);
    return [node.component_ref.value, ...siblings.map((sibling) => sibling.id.value)].flatMap((id) =>
      swapValues(id, node.overrides, document.components).map((swap) => swap.componentId),
    );
  };
  for (const id of subtrees.flatMap((subtree) => subtree.nodes).flatMap(namedByValues)) usedComponentIds.add(id);

  const components: Component[] = [];
  const seenComponents = new Set<string>();
  const pendingComponents = [...usedComponentIds];
  while (pendingComponents.length > 0) {
    const id = pendingComponents.pop()!;
    if (seenComponents.has(id)) continue;
    const component = document.components.find((item) => item.id.value === id);
    if (!component) throw new Error(`Referenced component ${id} not found`);
    seenComponents.add(id);
    components.push(deepClone(component));
    pendingComponents.push(...variantsWith(id));
    collectTokenDependencyIds(component.nodes, usedTokenIds);
    for (const value of (component.variants ?? []).flatMap((variant) => Object.values(variant.properties ?? {}))) {
      const id = tokenValueId(value);
      if (id) usedTokenIds.add(id);
    }
    for (const node of component.nodes) {
      if (node.component_ref) pendingComponents.push(node.component_ref.value);
      pendingComponents.push(...namedByValues(node));
    }
    for (const property of component.properties ?? []) {
      if (property.type !== "instance") continue;
      const named = [property.default as string, ...(property.preferred ?? [])];
      pendingComponents.push(...named.filter((name) => document.components.some((item) => item.id.value === name)));
    }
    // What a slot allows has to be there for the slot to say so.
    for (const slot of component.slots ?? []) {
      pendingComponents.push(...(slot.allowed_components ?? []).map((allowed) => allowed.value));
    }
  }
  components.sort((a, b) => a.id.value.localeCompare(b.id.value));
  // Without its set a value for another variant would mean nothing, so it does not travel.
  const leftComponents = new Set([...leftOut.values()].flatMap((set) => set.members.map((member) => member.component_id.value)));
  for (const node of [...subtrees.flatMap((subtree) => subtree.nodes), ...components.flatMap((component) => component.nodes)]) {
    const own = node.component_ref && leftComponents.has(node.component_ref.value) ? components.find((item) => item.id.value === node.component_ref!.value) : undefined;
    if (!own) continue;
    const siblings = siblingsOf(document.component_sets, own.id.value, document.components);
    for (const [key, value] of Object.entries(node.overrides)) {
      if (restsFor(document, siblings, key, value, node.overrides) && !validateOverrideEntry(own, key, value, document.tokens, document.components, node.overrides).ok) delete node.overrides[key];
    }
    if (node.variant) node.variant = ownRuleChoices(own, siblings, node.variant);
  }

  const copiedNodes = [...subtrees.flatMap((subtree) => subtree.nodes), ...components.flatMap((component) => component.nodes)];
  const styles = namedStyles(document, copiedNodes);
  for (const id of styleTokenIds(styles)) usedTokenIds.add(id);
  // Pictures of fills and strokes, of layers, components and their styles. One that is not at hand does not stop the copy.
  const pictureHashes = new Set(pictureRefs([subtrees, components, styles]));
  for (const node of copiedNodes) {
    for (const hash of instanceValueUses(node.overrides).assets) pictureHashes.add(hash);
  }
  for (const hash of [...pictureHashes].sort()) {
    const entry = manifestAssets[hash];
    if (entry) assets[hash] ??= deepClone(entry);
  }

  const tokens = collectReferencedTokens(document, usedTokenIds);
  const collections = leanedOnCollections(document, tokens, copiedNodes);
  const named = new Set(namedFontFiles(document.fonts, [subtrees, components], tokens));
  const fonts = (document.fonts ?? []).filter((font) => named.has(font.sha256));
  // A file that is not at hand does not stop the copy: pasting says which font is missing.
  for (const { sha256 } of fonts) {
    const entry = manifestAssets[sha256];
    if (entry) assets[sha256] = deepClone(entry);
  }

  const animatedPictures = [...new Set((document.animated_pictures ?? []).filter((hash) => usedAssetHashes.has(hash) || pictureHashes.has(hash)))].sort();

  return {
    kind: CLIPBOARD_KIND,
    format_version: CLIPBOARD_FORMAT_VERSION,
    source: {
      format_version: document.manifest.format_version,
      document_id: document.manifest.document_id.value,
      project_id: document.manifest.project_id.value,
      page_id: page.id.value,
      title: document.manifest.title,
    },
    subtrees,
    assets,
    components,
    ...(carriedSets.size > 0 ? { component_sets: deepClone([...carriedSets.values()]) } : {}),
    ...(leftOut.size > 0 ? { sets_left_out: [...leftOut.values()].map((set) => set.name) } : {}),
    tokens,
    ...(collections.length > 0 ? { token_collections: deepClone(collections) } : {}),
    ...(styles.length > 0 ? { styles: deepClone(styles) } : {}),
    ...(fonts.length > 0 ? { fonts: deepClone(fonts) } : {}),
    ...(animatedPictures.length > 0 ? { animated_pictures: animatedPictures } : {}),
  };
}

export function serializeClipboardPayload(payload: ClipboardPayload): string {
  return JSON.stringify(withPlainIcons(payload));
}

function validateClipboardNodeShape(raw: unknown, context: string): string | null {
  if (!isPlainObject(raw)) return `Node at ${context} must be an object`;
  if (!isPlainObject(raw.id) || typeof raw.id.value !== "string" || !isValidId(raw.id.value)) {
    return `Invalid id at ${context}`;
  }
  if (typeof raw.kind !== "string" || !VALID_NODE_KINDS.has(raw.kind)) {
    return `Invalid kind at ${context}`;
  }
  if (typeof raw.name !== "string") return `Invalid name at ${context}`;
  if (raw.parent_id !== null) {
    if (!isPlainObject(raw.parent_id) || typeof raw.parent_id.value !== "string" || !isValidId(raw.parent_id.value)) {
      return `Invalid parent_id at ${context}`;
    }
  }
  if (!Array.isArray(raw.children)) return `Invalid children at ${context}`;
  for (const child of raw.children) {
    if (!isPlainObject(child) || typeof child.value !== "string" || !isValidId(child.value)) {
      return `Invalid child id at ${context}`;
    }
  }
  if (typeof raw.visible !== "boolean" || typeof raw.locked !== "boolean") {
    return `Invalid flags at ${context}`;
  }
  if (!isPlainObject(raw.geometry)) return `Invalid geometry at ${context}`;
  for (const field of ["x", "y", "width", "height", "rotation"]) {
    const value = raw.geometry[field];
    if (typeof value !== "number" || !Number.isFinite(value)) return `Invalid geometry.${field} at ${context}`;
    if (field === "width" || field === "height") {
      if (value < 0) return `Negative geometry.${field} at ${context}`;
    }
    if (Math.abs(value) > MAX_COORDINATE) return `geometry.${field} exceeds limit at ${context}`;
  }
  if (!isPlainObject(raw.layout) || typeof raw.layout.kind !== "string") {
    return `Invalid layout at ${context}`;
  }
  if (!Array.isArray(raw.size_mode) || raw.size_mode.length !== 2 || !raw.size_mode.every((m) => typeof m === "string" && VALID_SIZE_MODES.has(m))) {
    return `Invalid size_mode at ${context}`;
  }
  for (const field of ["min", "max"]) {
    const value = raw[field];
    if (
      !Array.isArray(value) ||
      value.length !== 2 ||
      typeof value[0] !== "number" ||
      typeof value[1] !== "number" ||
      !Number.isFinite(value[0]) ||
      !Number.isFinite(value[1])
    ) {
      return `Invalid ${field} at ${context}`;
    }
  }
  if (!isPlainObject(raw.paint) || typeof raw.paint.kind !== "string") {
    return `Invalid paint at ${context}`;
  }
  if (raw.asset_ref !== null && typeof raw.asset_ref !== "string") {
    return `Invalid asset_ref at ${context}`;
  }
  if (raw.component_ref !== null) {
    if (!isPlainObject(raw.component_ref) || typeof raw.component_ref.value !== "string" || !isValidId(raw.component_ref.value)) {
      return `Invalid component_ref at ${context}`;
    }
  }
  if (!isPlainObject(raw.overrides)) return `Invalid overrides at ${context}`;
  if (raw.semantic_role !== null && typeof raw.semantic_role !== "string") {
    return `Invalid semantic_role at ${context}`;
  }
  if (raw.text !== undefined && raw.text !== null) {
    const textErr = validateTextBody(raw.text, context);
    if (textErr) return textErr.message;
  }
  return ownSizeError(raw, context);
}

function isPageBox(value: unknown): value is Geometry {
  if (!isPlainObject(value)) return false;
  const { x, y, width, height, rotation } = value;
  return [x, y, width, height, rotation].every((part) => typeof part === "number" && Math.abs(part) <= MAX_COORDINATE);
}

export type ParseClipboardResult =
  | { ok: true; payload: ClipboardPayload }
  | { ok: false; reason: "not-structural" | "unsupported-version" | "invalid"; message: string };

/** Parse and validate the serialized structural clipboard JSON. */
// Half of a surrogate pair alone. A document with one cannot be read by the native engine.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, "\ufffd");

/** For `JSON.parse`: every string and every key in well formed text. */
function wellFormedJson(_key: string, value: unknown): unknown {
  if (typeof value === "string") return wellFormed(value);
  if (!isPlainObject(value) || Object.keys(value).every((key) => key === wellFormed(key))) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [wellFormed(key), item]));
}

export function parseClipboardPayload(text: string): ParseClipboardResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text, wellFormedJson);
  } catch {
    return { ok: false, reason: "not-structural", message: "Not JSON clipboard data" };
  }
  if (!isPlainObject(raw) || raw.kind !== CLIPBOARD_KIND) {
    return { ok: false, reason: "not-structural", message: "Not a LayoutHero clipboard payload" };
  }
  if (raw.format_version !== CLIPBOARD_FORMAT_VERSION) {
    return {
      ok: false,
      reason: "unsupported-version",
      message: `Unsupported clipboard format version: ${String(raw.format_version)}`,
    };
  }
  restoreIcons(raw);
  if (!isPlainObject(raw.source)) {
    return { ok: false, reason: "invalid", message: "Missing clipboard source metadata" };
  }
  for (const field of ["document_id", "project_id", "page_id", "title"]) {
    if (typeof raw.source[field] !== "string") {
      return { ok: false, reason: "invalid", message: `Invalid source.${field}` };
    }
  }
  if (!Array.isArray(raw.subtrees) || raw.subtrees.length === 0) {
    return { ok: false, reason: "invalid", message: "Clipboard has no subtrees" };
  }
  let nodeCount = 0;
  for (let i = 0; i < raw.subtrees.length; i += 1) {
    const subtree = raw.subtrees[i];
    const context = `subtrees[${i}]`;
    if (!isPlainObject(subtree) || !Array.isArray(subtree.nodes) || subtree.nodes.length === 0) {
      return { ok: false, reason: "invalid", message: `Invalid subtree at ${context}` };
    }
    if (subtree.frame_origin !== null) {
      if (
        !isPlainObject(subtree.frame_origin) ||
        typeof subtree.frame_origin.x !== "number" ||
        typeof subtree.frame_origin.y !== "number" ||
        !Number.isFinite(subtree.frame_origin.x) ||
        !Number.isFinite(subtree.frame_origin.y)
      ) {
        return { ok: false, reason: "invalid", message: `Invalid frame_origin at ${context}` };
      }
    }
    if (subtree.page_place !== undefined) {
      const place = subtree.page_place;
      if (!isPlainObject(place) || !isPageBox(place.box) || !(place.parent === null || isPageBox(place.parent))) {
        return { ok: false, reason: "invalid", message: `Invalid page_place at ${context}` };
      }
    }
    const ids = new Set<string>();
    for (let ni = 0; ni < subtree.nodes.length; ni += 1) {
      nodeCount += 1;
      if (nodeCount > MAX_CLIPBOARD_NODES) {
        return { ok: false, reason: "invalid", message: "Clipboard exceeds maximum node count" };
      }
      const node = subtree.nodes[ni];
      const nodeErr = validateClipboardNodeShape(node, `${context}.nodes[${ni}]`);
      if (nodeErr) return { ok: false, reason: "invalid", message: nodeErr };
      const id = (node as { id: { value: string } }).id.value;
      if (ids.has(id)) return { ok: false, reason: "invalid", message: `Duplicate node id ${id}` };
      ids.add(id);
    }
    const root = subtree.root;
    if (!isPlainObject(root) || !isPlainObject(root.id) || !ids.has(String(root.id.value))) {
      return { ok: false, reason: "invalid", message: `Invalid subtree root at ${context}` };
    }
    if (root.parent_id !== null) {
      return { ok: false, reason: "invalid", message: `Subtree root must have null parent_id at ${context}` };
    }
    // Validate tree connectivity, depth and acyclicity from the root.
    const nodesById = new Map(
      (subtree.nodes as Node[]).map((node) => [node.id.value, node]),
    );
    const visited = new Set<string>();
    const check = (id: string, depth: number): string | null => {
      if (depth > MAX_NODE_DEPTH) return "Clipboard subtree exceeds maximum depth";
      if (visited.has(id)) return "Clipboard subtree has a cycle or shared child";
      const node = nodesById.get(id);
      if (!node) return `Clipboard child ${id} is missing`;
      visited.add(id);
      for (const child of node.children) {
        const err = check(child.value, depth + 1);
        if (err) return err;
      }
      for (const nodeEntry of subtree.nodes as Node[]) {
        if (nodeEntry.parent_id) {
          if (nodeEntry.parent_id.value === nodeEntry.id.value) return "Clipboard node is its own parent";
        }
      }
      return null;
    };
    const rootId = String((root as { id: { value: unknown } }).id.value);
    const treeErr = check(rootId, 0);
    if (treeErr) return { ok: false, reason: "invalid", message: treeErr };
    if (visited.size !== nodesById.size) {
      return { ok: false, reason: "invalid", message: "Clipboard subtree has unreachable nodes" };
    }
    for (const node of subtree.nodes as Node[]) {
      if (node.id.value !== root.id.value) {
        if (!node.parent_id || !visited.has(node.parent_id.value)) {
          return { ok: false, reason: "invalid", message: `Clipboard node ${node.id.value} has dangling parent_id` };
        }
      }
    }
  }
  if (!isPlainObject(raw.assets)) {
    return { ok: false, reason: "invalid", message: "Clipboard assets must be an object" };
  }
  for (const [hash, entry] of Object.entries(raw.assets)) {
    if (!isPlainObject(entry) || entry.sha256 !== hash || typeof entry.mime_type !== "string" || !isPlainObject(entry.dimensions)) {
      return { ok: false, reason: "invalid", message: `Invalid asset entry ${hash}` };
    }
  }
  if (!Array.isArray(raw.components) || !Array.isArray(raw.tokens)) {
    return { ok: false, reason: "invalid", message: "Clipboard components/tokens must be arrays" };
  }
  const listed = (value: unknown, fits: (entry: Record<string, unknown>) => boolean): boolean =>
    value === undefined || (Array.isArray(value) && value.every((entry) => isPlainObject(entry) && isPlainObject(entry.id) && typeof entry.id.value === "string" && isValidId(entry.id.value) && fits(entry)));
  if (!listed(raw.token_collections, (entry) => typeof entry.name === "string" && (entry.modes === undefined || modeListShapeError(entry.modes) === null)) || !listed(raw.styles, (entry) => styleShapeError(entry) === null)) {
    return { ok: false, reason: "invalid", message: "Invalid clipboard collections or styles" };
  }
  if (projectFontsError(raw.fonts)) {
    return { ok: false, reason: "invalid", message: "Invalid clipboard fonts" };
  }
  if (componentSetsIssue(raw.component_sets, raw.components as Component[])) {
    return { ok: false, reason: "invalid", message: "Invalid clipboard sets" };
  }
  return { ok: true, payload: deepClone(raw as unknown as ClipboardPayload) };
}

export interface RemapClipboardResult {
  payload: ClipboardPayload;
  id_map: Record<string, string>;
}

/** Assign new node ids to every subtree node while preserving order and geometry. */
export function remapClipboardPayload(
  payload: ClipboardPayload,
  options?: { newId?: () => Id; reservedIds?: Iterable<string> },
): RemapClipboardResult {
  if (payload.kind !== CLIPBOARD_KIND || payload.format_version !== CLIPBOARD_FORMAT_VERSION) {
    throw new Error("Unsupported clipboard payload");
  }
  const reserved = new Set<string>(options?.reservedIds ?? []);
  const factory = options?.newId ?? createId;
  const allOldIds = new Set<string>();
  for (const subtree of payload.subtrees) {
    for (const node of subtree.nodes) allOldIds.add(node.id.value);
  }
  const nextId = (): Id => {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const candidate = factory();
      if (!reserved.has(candidate.value) && !allOldIds.has(candidate.value)) {
        reserved.add(candidate.value);
        return cloneId(candidate);
      }
    }
    const fallback = createId();
    reserved.add(fallback.value);
    return fallback;
  };

  const idMap: Record<string, string> = {};
  for (const subtree of payload.subtrees) {
    for (const node of subtree.nodes) {
      if (!idMap[node.id.value]) idMap[node.id.value] = nextId().value;
    }
  }

  const remapped: ClipboardPayload = deepClone(payload);
  for (const subtree of remapped.subtrees) {
    const mappedNodes = subtree.nodes.map((node) => {
      const cloned = deepClone(node);
      const oldId = node.id.value;
      const newIdValue = idMap[oldId]!;
      cloned.id = { value: newIdValue };
      if (node.id.value === subtree.root.id.value) {
        cloned.parent_id = null;
      } else if (node.parent_id) {
        cloned.parent_id = { value: idMap[node.parent_id.value] ?? node.parent_id.value };
      }
      cloned.children = node.children.map((child) => ({
        value: idMap[child.value] ?? child.value,
      }));
      return cloned;
    });
    const rootNewId = idMap[subtree.root.id.value]!;
    const newRoot = mappedNodes.find((node) => node.id.value === rootNewId) ?? mappedNodes[0]!;
    subtree.nodes = mappedNodes;
    subtree.root = newRoot;
  }
  return { payload: remapped, id_map: idMap };
}

// ---------------------------------------------------------------------------
// ED05 / ED02 — paste plan (target parent, locked target, component conflicts)
// ---------------------------------------------------------------------------

export type ComponentConflictChoice = "use-existing" | "keep-both";

export interface ComponentConflict {
  component_id: string;
  name: string;
  reason: "name-collision" | "id-collision";
  existing_id: string;
  existing_name: string;
}

export interface PasteParentChoice {
  id: Id | null;
  name: string;
}

export type PastePlanMode = "default" | "in-place";

export interface PasteLabels {
  /** Added to the name of a token or component that is kept beside one of the same name. */
  copy: string;
  text: string;
  image: string;
}

const DEFAULT_PASTE_LABELS: PasteLabels = { copy: "copy", text: "Text", image: "Image" };

export interface PastePlanOptions {
  document: Document;
  pageId: string | Id;
  payload: ClipboardPayload;
  /** Explicit target parent. `undefined` defaults to page root; `null` means page root. */
  parentId?: string | Id | null;
  mode?: PastePlanMode;
  idFactory?: () => Id;
  componentChoices?: Record<string, ComponentConflictChoice>;
  /** Asset hashes already stored in the target project; those are not reported as new. */
  targetAssetHashes?: readonly string[];
  /** Stored bytes of the font files the target lists, for the limit on their sum. */
  targetFontBytes?: number;
  /** Camera zoom is intentionally ignored: geometry is in document units. */
  zoom?: number;
  /** Optional translation for regular (not in-place) paste. Defaults to 0,0. */
  offset?: { x: number; y: number };
  /** Words for the names this writes into the document; English when left out. */
  labels?: Partial<PasteLabels>;
}

/** A variant that was pasted as a component of its own, because it does not fit the set that is there. */
export interface PastedVariantOutside {
  component_id: string;
  name: string;
  set_name: string;
}

export interface PastePlanSuccess {
  ok: true;
  operations: Operation[];
  id_map: Record<string, string>;
  root_ids: Id[];
  /** Assets that must be written to the target project before the nodes appear. */
  assets: Record<string, AssetEntry>;
  used_asset_hashes: string[];
  /** Fonts that could not come along, by family; where the copy does not say it, by the start of the file's hash. */
  missing_fonts: string[];
  /** New variants that could not join their set here; absent when there are none. */
  variants_outside_set?: PastedVariantOutside[];
  mode: PastePlanMode;
}

export interface PastePlanFailure {
  ok: false;
  code:
    | "INVALID_PAYLOAD"
    | "PAGE_NOT_FOUND"
    | "TARGET_NOT_FOUND"
    | "LOCKED_TARGET"
    | "COMPONENT_CONFLICT"
    | "MISSING_ASSET"
    | "MISSING_COMPONENT"
    | "MISSING_TOKEN";
  message: string;
  parent_choices?: PasteParentChoice[];
  conflicts?: ComponentConflict[];
}

export type PastePlanResult = PastePlanSuccess | PastePlanFailure;

function buildParentChoices(
  document: Document,
  pageId: string,
  pageNodes: Map<string, Node>,
  targetParentId: string | null,
): PasteParentChoice[] {
  const choices: PasteParentChoice[] = [];
  const lockedCache = new Map<string, boolean>();
  const isBlocked = (id: string | null): boolean => {
    if (id === null) return false;
    const cached = lockedCache.get(id);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    let current: string | null = id;
    let blocked = false;
    while (current && !seen.has(current)) {
      seen.add(current);
      const node = pageNodes.get(current);
      if (node?.locked) {
        blocked = true;
        break;
      }
      current = node?.parent_id?.value ?? null;
      if (current && !document.manifest.pages.some((p) => p.id.value === pageId && p.nodes.some((n) => n.id.value === current))) {
        break;
      }
    }
    lockedCache.set(id, blocked);
    return blocked;
  };
  // Page root is always a valid parent choice.
  if (targetParentId !== null) {
    const targetNode = pageNodes.get(targetParentId);
    let current = targetNode?.parent_id?.value ?? null;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      const ancestor = pageNodes.get(current);
      if (!ancestor) break;
      if (!isBlocked(ancestor.id.value)) {
        choices.push({ id: cloneId(ancestor.id), name: ancestor.name });
      }
      current = ancestor.parent_id?.value ?? null;
    }
  }
  choices.push({ id: null, name: "Page" });
  return choices;
}

function isNodeBlocked(pageNodes: Map<string, Node>, id: string): boolean {
  const seen = new Set<string>();
  let current: string | null = id;
  while (current && !seen.has(current)) {
    seen.add(current);
    const node = pageNodes.get(current);
    if (!node) return true;
    if (node.locked) return true;
    current = node.parent_id?.value ?? null;
  }
  return false;
}

function uniqueName(base: string, existing: Set<string>): string {
  if (!existing.has(base)) return base;
  let index = 2;
  while (existing.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

/** Rename the layer id at the start of each key (`layer.text.characters`): the rest of the key stays. */
export function rewriteComponentKeys(keys: readonly string[], nodeIdMap: Record<string, string>): string[] {
  return keys.map((key) => {
    const dot = key.indexOf(".");
    if (dot <= 0) return key;
    const prefix = key.slice(0, dot);
    const mapped = nodeIdMap[prefix];
    return mapped ? `${mapped}${key.slice(dot)}` : key;
  });
}

/**
 * Breakpoint ranges are not copied between documents: overrides keyed to a range the target does
 * not have are dropped, so the layer pastes with its base values there.
 */
function keepKnownRanges(node: Node, target: Document): void {
  if (!node.width_overrides) return;
  const known = new Set((target.manifest.breakpoints ?? []).map((range) => range.id.value));
  const kept = node.width_overrides
    .map((o) => ({ ...o, range_ids: o.range_ids.filter((id) => known.has(id.value)) }))
    .filter((o) => o.range_ids.length > 0);
  if (kept.length > 0) node.width_overrides = kept;
  else delete node.width_overrides;
}

function remapComponentDefinition(
  component: Component,
  componentId: Id,
  name: string,
  nextId: () => Id,
  tokenIdMap: Record<string, string>,
  place: (node: Node) => void,
  layerIds: LayerIds,
): Component {
  const nodeIdMap: Record<string, string> = {};
  layerIds[component.id.value] = nodeIdMap;
  for (const node of component.nodes) nodeIdMap[node.id.value] = nextId().value;
  const nodes = component.nodes.map((node) => {
    const cloned = deepClone(node);
    cloned.id = { value: nodeIdMap[node.id.value]! };
    cloned.parent_id = node.parent_id ? { value: nodeIdMap[node.parent_id.value] ?? node.parent_id.value } : null;
    cloned.children = node.children.map((child) => ({ value: nodeIdMap[child.value] ?? child.value }));
    if (cloned.token_bindings) {
      const remapped: TokenBindings = {};
      for (const prop of TOKEN_BINDING_PROPERTIES) {
        const ref = cloned.token_bindings[prop];
        if (ref) remapped[prop] = { value: tokenIdMap[ref.value] ?? ref.value };
      }
      cloned.token_bindings = remapped;
    }
    remapItemTokens(cloned.surface, (id) => tokenIdMap[id] ?? id);
    remapVariantTokens(cloned, tokenIdMap);
    place(cloned);
    pointToCopies(cloned, (id) => nodeIdMap[id]);
    return cloned;
  });
  const cloned: Component = {
    ...deepClone(component),
    id: cloneId(componentId),
    name,
    root_node_id: { value: nodeIdMap[component.root_node_id.value] ?? component.root_node_id.value },
    nodes,
    overrides_whitelist: rewriteComponentKeys(component.overrides_whitelist, nodeIdMap),
  };
  for (const slot of cloned.slots ?? []) slot.node_id = { value: nodeIdMap[slot.node_id.value] ?? slot.node_id.value };
  if (component.variants) {
    cloned.variants = component.variants.map((variant) => ({
      ...deepClone(variant),
      properties: Object.fromEntries(
        Object.entries(variant.properties ?? {}).map(([key, value]) => {
          const token = tokenValueId(value);
          const next = token ? { token_id: tokenIdMap[token] ?? token } : deepClone(value);
          const dot = key.indexOf(".");
          if (dot <= 0) return [key, next];
          const prefix = key.slice(0, dot);
          const mapped = nodeIdMap[prefix];
          return [mapped ? `${mapped}${key.slice(dot)}` : key, next];
        }),
      ),
    }));
  }
  return cloned;
}

/**
 * A copy of a component under another id and name, with new ids for its layers and everything in it pointed to them.
 * The components it uses inside stay the same ones. `layerIds` says which layer became which.
 */
export function copyComponent(
  document: Document,
  componentId: string,
  id: Id,
  name: string,
  nextId: () => Id,
): { component: Component; layerIds: Record<string, string> } | null {
  const original = document.components.find((component) => component.id.value === componentId);
  if (!original) return null;
  const layerIds: LayerIds = {};
  const component = remapComponentDefinition(original, id, name, nextId, {}, () => {}, layerIds);
  remapComponentReferences(component, original, document.components, layerIds, {}, {}, {}, document.component_sets, (id) => document.components.some((item) => item.id.value === id));
  return { component, layerIds: layerIds[componentId]! };
}

function sameTokenShape(a: Token, b: Token, sourceModes: ReadonlySet<string> | undefined): boolean {
  return (
    a.kind.kind === b.kind.kind &&
    // Values of modes are of one collection: a token that has them matches only one of the same list, which may
    // have been given more modes since.
    (!b.mode_values || (a.collection?.value === b.collection?.value &&
      [...(sourceModes ?? [])].every((mode) => canonicalJson(a.mode_values?.[mode] ?? null) === canonicalJson(b.mode_values?.[mode] ?? null)))) &&
    canonicalJson(a.value) === canonicalJson(b.value) &&
    (a.alias?.value ?? null) === (b.alias?.value ?? null) &&
    canonicalJson(a.modes ?? null) === canonicalJson(b.modes ?? null)
  );
}

/**
 * The set as it is here with one more variant, or null when the variant does not fit: the axes have other names,
 * its values are taken, a switch would get a third value, or a limit of sets would be passed.
 */
function setWithVariant(set: ComponentSet, from: ComponentSet, member: ComponentSetMember, components: readonly Component[]): ComponentSet | null {
  if (from.axes.length !== set.axes.length) return null;
  const values: string[] = [];
  for (const axis of set.axes) {
    const at = from.axes.findIndex((other) => other.name === axis.name);
    if (at < 0) return null;
    values.push(member.values[at]!);
  }
  const axes = set.axes.map((axis, at) => (axis.values.includes(values[at]!) ? axis : { ...axis, values: [...axis.values, values[at]!] }));
  const next = { ...set, axes, members: [...set.members, { component_id: member.component_id, values }] };
  return componentSetsIssue([next], components) ? null : next;
}

function planPastedSets(
  document: Document,
  sets: readonly ComponentSet[],
  copied: readonly Component[],
  componentIdMap: Record<string, string>,
  setId: (wanted: string) => Id,
  reserved: Set<string>,
): { operations: Operation[]; outside: PastedVariantOutside[] } {
  const components = [...document.components, ...copied];
  const names = new Map(copied.map((component) => [component.id.value, component.name]));
  const created: Operation[] = [];
  /** The sets that are here and get variants, by id. */
  const joined = new Map<string, ComponentSet>();
  const outside: PastedVariantOutside[] = [];
  for (const set of sets) {
    const members = set.members.map((member) => ({ component_id: { value: componentIdMap[member.component_id.value]! }, values: [...member.values] }));
    const added = members.filter((member) => names.has(member.component_id.value));
    const here = [...new Set(members.flatMap((member) => setOfComponent(document.component_sets, member.component_id.value)?.set ?? []))];
    let setName = set.name;
    if (here.length === 0) {
      const next = { ...deepClone(set), id: setId(set.id.value), members };
      // A component kept from here may not fit: then the copy stays without the set.
      if (!componentSetsIssue([next], components)) {
        reserved.add(next.id.value);
        created.push({ kind: "CreateComponentSet", set: next });
        continue;
      }
    }
    for (const member of added) {
      // Variants of one copied set that are here in two sets cannot tell which one a new variant belongs to.
      const target = here.length === 1 ? (joined.get(here[0]!.id.value) ?? here[0]!) : undefined;
      const next = target ? setWithVariant(target, set, member, components) : null;
      if (next) joined.set(next.id.value, next);
      else {
        if (here[0]) setName = here[0].name;
        outside.push({ component_id: member.component_id.value, name: names.get(member.component_id.value)!, set_name: setName });
      }
    }
  }
  const updates: Operation[] = [...joined.values()].map((set) => ({ kind: "UpdateComponentSet", id: set.id, patch: { axes: set.axes, members: set.members } }));
  return { operations: [...created, ...updates], outside };
}

/**
 * Build validated CreateNode/CreateToken/CreateComponent operations to paste a
 * structural clipboard payload. The caller applies them through DocumentStore.
 */
export function planClipboardPaste(options: PastePlanOptions): PastePlanResult {
  const payload = options.payload;
  if (
    !payload ||
    payload.kind !== CLIPBOARD_KIND ||
    payload.format_version !== CLIPBOARD_FORMAT_VERSION ||
    !Array.isArray(payload.subtrees) ||
    payload.subtrees.length === 0
  ) {
    return { ok: false, code: "INVALID_PAYLOAD", message: "The structured clipboard is not valid." };
  }
  const labels = { ...DEFAULT_PASTE_LABELS, ...options.labels };
  const document = options.document;
  const pageId = idString(options.pageId);
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) {
    return { ok: false, code: "PAGE_NOT_FOUND", message: `Page ${pageId} was not found.` };
  }
  const pageNodes = new Map(page.nodes.map((node) => [node.id.value, node]));
  const targetParentId =
    options.parentId === undefined || options.parentId === null ? null : idString(options.parentId);
  let targetParentNode: Node | null = null;
  if (targetParentId !== null) {
    targetParentNode = pageNodes.get(targetParentId) ?? null;
    if (!targetParentNode) {
      return {
        ok: false,
        code: "TARGET_NOT_FOUND",
        message: `Target frame ${targetParentId} was not found.`,
      };
    }
    if (isNodeBlocked(pageNodes, targetParentId)) {
      return {
        ok: false,
        code: "LOCKED_TARGET",
        message: "The target is locked. Choose another parent.",
        parent_choices: buildParentChoices(document, pageId, pageNodes, targetParentId),
      };
    }
  }

  const mode: PastePlanMode = options.mode ?? "default";
  const sameDocument = payload.source.document_id === document.manifest.document_id.value;
  const reserved = new Set<string>();
  for (const candidate of document.manifest.pages) {
    reserved.add(candidate.id.value);
    for (const node of candidate.nodes) reserved.add(node.id.value);
  }
  for (const token of document.tokens) reserved.add(token.id.value);
  for (const component of document.components) {
    reserved.add(component.id.value);
    for (const node of component.nodes) reserved.add(node.id.value);
  }
  reserved.add(document.manifest.document_id.value);
  reserved.add(document.manifest.project_id.value);

  const rawFactory = options.idFactory ?? createId;
  const nextFreshId = (): Id => {
    for (let attempt = 0; attempt < 2000; attempt += 1) {
      const candidate = rawFactory();
      if (!reserved.has(candidate.value)) {
        reserved.add(candidate.value);
        return cloneId(candidate);
      }
    }
    const fallback = createId();
    reserved.add(fallback.value);
    return fallback;
  };

  // --- Token closure resolution ------------------------------------------------
  const tokenIdMap: Record<string, string> = {};
  const tokenOps: Operation[] = [];
  const payloadTokens = Array.isArray(payload.tokens) ? payload.tokens : [];
  const tokenById = new Map(document.tokens.map((token) => [token.id.value, token]));
  const tokenByName = new Map<string, Token[]>();
  for (const token of document.tokens) {
    const list = tokenByName.get(token.name) ?? [];
    list.push(token);
    tokenByName.set(token.name, list);
  }
  const tokensToCreate: Array<{ source: Token; targetId: Id; name: string }> = [];
  const taken = (id: string) => reserved.has(id) || idExistsInDocument(document, id);
  const copyName = (name: string, used: ReadonlySet<string>) => uniqueName(`${name} (${labels.copy})`, new Set(used));
  const collections = fitCollections(document, payload.token_collections ?? [], sameDocument, taken, copyName);
  for (const copied of payloadTokens) {
    const token = collections.token(copied);
    const modes = collections.sourceModes(copied);
    const fits = (candidate: Token) => sameTokenShape(candidate, token, modes);
    /** A token of its name, or the copy that an earlier paste made of it. */
    const matching = () =>
      (tokenByName.get(token.name) ?? []).find(fits) ?? document.tokens.find((candidate) => sameOrCopy(candidate.name, token.name, copyName) && fits(candidate));
    const existingById = tokenById.get(token.id.value);
    if (existingById && (sameDocument || fits(existingById))) {
      tokenIdMap[token.id.value] = existingById.id.value;
      continue;
    }
    if (existingById) {
      // Same id with a different definition: reuse a matching token by name or copy.
      const match = matching();
      if (match) {
        tokenIdMap[token.id.value] = match.id.value;
        continue;
      }
      const targetId = nextFreshId();
      const name = uniqueName(`${token.name} (${labels.copy})`, new Set(document.tokens.map((t) => t.name)));
      tokenIdMap[token.id.value] = targetId.value;
      tokensToCreate.push({ source: token, targetId, name });
      continue;
    }
    const sameName = tokenByName.get(token.name) ?? [];
    const exact = matching();
    if (exact) {
      tokenIdMap[token.id.value] = exact.id.value;
      continue;
    }
    const targetId = reserved.has(token.id.value) || idExistsInDocument(document, token.id.value)
      ? nextFreshId()
      : cloneId(token.id.value);
    reserved.add(targetId.value);
    const name = sameName.length > 0
      ? uniqueName(`${token.name} (${labels.copy})`, new Set(document.tokens.map((t) => t.name)))
      : token.name;
    tokenIdMap[token.id.value] = targetId.value;
    tokensToCreate.push({ source: token, targetId, name });
  }
  for (const { source, targetId, name } of tokensToCreate) {
    const cloned = deepClone(source);
    pointModeValues(cloned, tokenIdMap);
    cloned.id = cloneId(targetId);
    cloned.name = name;
    if (cloned.alias) {
      cloned.alias = { value: tokenIdMap[cloned.alias.value] ?? cloned.alias.value };
    }
    if (cloned.modes) {
      const modes: Token["modes"] = { ...cloned.modes };
      for (const theme of ["light", "dark"] as const) {
        const entry = modes[theme];
        const parsed = parseModeAlias(entry);
        if (parsed && parsed.ok) {
          (modes as Record<string, unknown>)[theme] = { alias: tokenIdMap[parsed.id.value] ?? parsed.id.value };
        }
      }
      cloned.modes = modes;
    }
    tokenOps.push({ kind: "CreateToken", token: cloned });
  }
  for (const token of payloadTokens) {
    if (!tokenIdMap[token.id.value]) tokenIdMap[token.id.value] = token.id.value;
  }

  const styles = fitStyles(document, payload.styles ?? [], sameDocument, tokenIdMap, taken, copyName);
  const styleIdMap = Object.fromEntries(styles.ids);
  /** A layer's modes and styles as the target knows them. What it cannot know is left off. */
  const place = (node: Node): void => {
    const modes = collections.modes(node.modes);
    if (modes) node.modes = modes;
    else delete node.modes;
    for (const field of ["style", "effect_style"] as const) {
      const id = node[field] ? styles.ids.get(node[field]) : undefined;
      if (id) node[field] = id;
      else delete node[field];
    }
  };

  // --- Component resolution ----------------------------------------------------
  const payloadComponents = Array.isArray(payload.components) ? payload.components : [];
  const componentIdMap: Record<string, string> = {};
  const componentOps: Operation[] = [];
  const conflicts: ComponentConflict[] = [];
  const componentNames = new Set(document.components.map((c) => c.name));
  const layerIds: LayerIds = {};
  const propertyKeys: PropertyKeys = {};
  const copies: Array<{ cloned: Component; original: Component }> = [];
  // Components that are here already and are used as they are. Their slots may stand in another order.
  const adopted: Array<{ source: string; target: string; from: Component; to: Component }> = [];
  const followAdopted = (nodes: readonly Node[], by: "source" | "target") => {
    const byId = new Map(nodes.map((node) => [node.id.value, node]));
    for (const node of nodes) {
      const pair = node.component_ref && node.children.length > 0 ? adopted.find((item) => item[by] === node.component_ref!.value) : undefined;
      if (pair) applySlotKeys(followSlots(pair.from, pair.to, node.children.flatMap((child) => byId.get(child.value) ?? [])));
    }
  };
  for (const component of payloadComponents) {
    const existingById = document.components.find((c) => c.id.value === component.id.value);
    if (existingById && (sameDocument || canonicalJson(existingById) === canonicalJson(component))) {
      componentIdMap[component.id.value] = existingById.id.value;
      continue;
    }
    const existingByName = document.components.find((c) => c.name === component.name);
    const collision = existingById ?? existingByName;
    if (collision) {
      const reason = existingById ? "id-collision" : "name-collision";
      const choice = options.componentChoices?.[component.id.value];
      if (choice === "use-existing") {
        const taken = existingByName?.id.value ?? collision.id.value;
        componentIdMap[component.id.value] = taken;
        adopted.push({ source: component.id.value, target: taken, from: component, to: slotComponent(document, taken) ?? component });
        continue;
      }
      if (choice === "keep-both") {
        const targetComponentId = nextFreshId();
        const name = uniqueName(`${component.name} (${labels.copy})`, componentNames);
        componentNames.add(name);
        const cloned = remapComponentDefinition(component, targetComponentId, name, nextFreshId, tokenIdMap, place, layerIds);
        for (const node of cloned.nodes) keepKnownRanges(node, document);
        componentIdMap[component.id.value] = targetComponentId.value;
        copies.push({ cloned, original: component });
        continue;
      }
      conflicts.push({
        component_id: component.id.value,
        name: component.name,
        reason,
        existing_id: collision.id.value,
        existing_name: collision.name,
      });
      continue;
    }
    // No collision: copy the component definition into the target document.
    const targetComponentId = reserved.has(component.id.value) || idExistsInDocument(document, component.id.value)
      ? nextFreshId()
      : cloneId(component.id.value);
    reserved.add(targetComponentId.value);
    const name = uniqueName(component.name, componentNames);
    componentNames.add(name);
    const cloned = remapComponentDefinition(component, targetComponentId, name, nextFreshId, tokenIdMap, place, layerIds);
    for (const node of cloned.nodes) keepKnownRanges(node, document);
    componentIdMap[component.id.value] = targetComponentId.value;
    copies.push({ cloned, original: component });
  }
  // A component that is there stands for the copied one: its values go to the matching layers. A layer without a
  // match keeps its key, so the file keeps the value, and it is listed as one that does not apply.
  for (const component of payloadComponents) {
    const there = document.components.find((item) => item.id.value === componentIdMap[component.id.value]);
    if (!there) continue;
    layerIds[component.id.value] = Object.fromEntries(
      component.nodes.flatMap(({ id }) => {
        const match = there.nodes.some((node) => node.id.value === id.value) ? id.value : matchLayer(component, id.value, there);
        return match ? [[id.value, match]] : [];
      }),
    );
    propertyKeys[component.id.value] = Object.fromEntries(
      (component.properties ?? []).flatMap((property) => {
        const key = propertyKey(property);
        const match = findProperty(there, key) ?? there.properties?.find((item) => item.name === property.name && item.type === property.type);
        return match ? [[key, propertyKey(match)]] : [];
      }),
    );
  }

  // Pointed to each other only now: a component may name one that was copied after it.
  for (const { cloned, original } of copies) {
    remapComponentReferences(cloned, original, payloadComponents, layerIds, propertyKeys, componentIdMap, tokenIdMap, payload.component_sets, (id) => document.components.some((item) => item.id.value === id), styleIdMap);
    followAdopted(cloned.nodes, "target");
    componentOps.push({ kind: "CreateComponent", component: componentWithUsableOpacity(componentWithUsableText(cloned)) });
  }
  if (conflicts.length > 0) {
    return {
      ok: false,
      code: "COMPONENT_CONFLICT",
      message: "Component names collide. Choose what to paste without overwriting the other component.",
      conflicts,
    };
  }

  // A set comes along when none of its variants is here in a set already; else its new variants join that set.
  const { operations: setOps, outside } = planPastedSets(
    document,
    payload.component_sets ?? [],
    copies.map((copy) => copy.cloned),
    componentIdMap,
    (wanted) => (reserved.has(wanted) || idExistsInDocument(document, wanted) ? nextFreshId() : cloneId(wanted)),
    reserved,
  );

  // --- Node remap + geometry + operations --------------------------------------
  const remapped = remapClipboardPayload(payload, {
    newId: () => nextFreshId(),
    reservedIds: reserved,
  });
  for (const id of Object.values(remapped.id_map)) reserved.add(id);
  const usedAssetHashes = new Set<string>();
  const operations: Operation[] = [...tokenOps, ...styles.creations, ...componentOps, ...setOps];
  const rootIds: Id[] = [];
  const zoom = options.zoom;
  if (zoom !== undefined && (!Number.isFinite(zoom) || zoom <= 0)) {
    return { ok: false, code: "INVALID_PAYLOAD", message: "The zoom is not valid." };
  }
  const defaultOffset = options.offset ?? { x: 0, y: 0 };

  const target = targetParentId === null ? undefined : page.nodes.find((node) => node.id.value === targetParentId);
  const targetSlots = target?.kind === "instance" && target.component_ref ? slotComponent(document, target.component_ref.value)?.slots : undefined;
  const slotNames = new Set((targetSlots ?? []).flatMap((slot) => slot.id ?? []));
  for (const subtree of remapped.payload.subtrees) {
    // Before the layers are pointed to the components here: the content says its slot by the copied ones.
    followAdopted(subtree.nodes, "source");
    for (const node of subtree.nodes) {
      keepKnownRanges(node, document);
      pointToCopies(node, (id) => remapped.id_map[id], (id) => pageNodes.has(id));
      if (node.asset_ref) usedAssetHashes.add(node.asset_ref);
      for (const hash of instanceValueUses(node.overrides).assets) usedAssetHashes.add(hash);
      if (node.component_ref) {
        node.overrides = remapInstanceValues(node.component_ref.value, node.overrides, payloadComponents, layerIds, propertyKeys, componentIdMap, tokenIdMap, payload.component_sets, styleIdMap);
        const mappedId = componentIdMap[node.component_ref.value];
        if (!mappedId) {
          const exists = document.components.some((c) => c.id.value === node.component_ref!.value);
          if (!exists) {
            return {
              ok: false,
              code: "MISSING_COMPONENT",
              message: `Component ${node.component_ref.value} is missing from the target document.`,
            };
          }
        } else {
          node.component_ref = { value: mappedId };
        }
      }
      if (node.token_bindings) {
        const nextBindings: TokenBindings = {};
        for (const prop of TOKEN_BINDING_PROPERTIES) {
          const ref = node.token_bindings[prop];
          if (!ref) continue;
          const mapped = tokenIdMap[ref.value] ?? ref.value;
          const targetToken = document.tokens.find((token) => token.id.value === mapped);
          if (!targetToken && !tokensToCreate.some((entry) => entry.targetId.value === mapped)) {
            return {
              ok: false,
              code: "MISSING_TOKEN",
              message: `Token ${ref.value} is missing from the target document.`,
            };
          }
          nextBindings[prop] = { value: mapped };
        }
        node.token_bindings = nextBindings;
      }
      remapItemTokens(node.surface, (id) => tokenIdMap[id] ?? id);
      remapVariantTokens(node, tokenIdMap);
      place(node);
      const lost = itemTokenIds(node.surface).find((id) => !document.tokens.some((token) => token.id.value === id) && !tokensToCreate.some((entry) => entry.targetId.value === id));
      if (lost !== undefined) {
        return { ok: false, code: "MISSING_TOKEN", message: `Token ${lost} is missing from the target document.` };
      }
      const isRoot = node.id.value === subtree.root.id.value;
      // Coordinates are relative to the parent: in place keeps them as they are, and only the root takes an offset.
      if (isRoot && mode !== "in-place" && (defaultOffset.x !== 0 || defaultOffset.y !== 0)) {
        const geometry: Geometry = {
          ...node.geometry,
          x: node.geometry.x + defaultOffset.x,
          y: node.geometry.y + defaultOffset.y,
        };
        if (Math.abs(geometry.x) > MAX_COORDINATE || Math.abs(geometry.y) > MAX_COORDINATE) {
          return { ok: false, code: "INVALID_PAYLOAD", message: "The paste goes past the coordinate limit." };
        }
        node.geometry = geometry;
      }
      if (isRoot) {
        // A copied layer stays in its slot where the instance it goes into has that slot, else it goes to the first.
        if (node.slot !== undefined && !slotNames.has(node.slot)) delete node.slot;
        node.parent_id = targetParentId === null ? null : cloneId(targetParentId);
        rootIds.push(cloneId(node.id));
      }
      operations.push({
        kind: "CreateNode",
        node: withUsableOpacity(withUsableText(deepClone(node))),
        page_id: cloneId(page.id),
      });
    }
  }

  const existingHashes = new Set(options.targetAssetHashes ?? []);
  const assets: Record<string, AssetEntry> = {};
  const payloadAssets = isPlainObject(payload.assets) ? payload.assets : {};
  for (const hash of [...usedAssetHashes].sort()) {
    if (existingHashes.has(hash)) continue;
    const entry = payloadAssets[hash];
    if (!entry) {
      return {
        ok: false,
        code: "MISSING_ASSET",
        message: `The clipboard has no manifest for asset ${hash}.`,
      };
    }
    assets[hash] = deepClone(entry);
  }

  // The pictures of the fills, strokes and components that are written. The layers come in without one that is not there.
  for (const hash of [...pictureRefs(operations)].sort()) {
    const entry = payloadAssets[hash];
    if (entry && !existingHashes.has(hash)) assets[hash] ??= deepClone(entry);
  }

  // The fonts of what is written, not of what was copied: a component that is already here keeps its own.
  const fontOps: Operation[] = [];
  const missingFonts: string[] = [];
  const listed = [...(document.fonts ?? [])];
  const copiedFonts = payload.fonts ?? [];
  const writtenTokens = operations.flatMap((operation) => (operation.kind === "CreateToken" ? [operation.token] : []));
  let fontBytes = options.targetFontBytes ?? 0;
  for (const hash of namedFontFiles(copiedFonts, operations, writtenTokens, [...writtenTokens, ...document.tokens]).sort()) {
    if (listed.some((font) => font.sha256 === hash)) continue;
    const font = copiedFonts.find((entry) => entry.sha256 === hash);
    const entry = payloadAssets[hash];
    const stored = existingHashes.has(hash);
    fontBytes += entry?.byte_size ?? 0;
    if (!font || (!stored && !entry) || fontBytes > FONT_LIMITS.maxProjectBytes || projectFontsError([...listed, font])) {
      fontBytes -= entry?.byte_size ?? 0;
      missingFonts.push(font?.family ?? hash.slice(0, 8));
      continue;
    }
    listed.push(font);
    fontOps.push({ kind: "AddProjectFont", font: deepClone(font) });
    if (!stored) assets[hash] = deepClone(entry!);
  }

  const written = operations.flatMap((operation) => (operation.kind === "CreateNode" ? [operation.node] : operation.kind === "CreateComponent" ? operation.component.nodes : []));
  const pastedPictures = pictureRefs(operations);
  const carried = [...new Set((payload.animated_pictures ?? []).filter((hash) => usedAssetHashes.has(hash) || pastedPictures.has(hash)))].sort();
  const animatedOps = carried.length > 0 ? [{ kind: "SetAnimatedPictures" as const, add: carried }] : [];
  return {
    ok: true,
    // A collection stands before the tokens that are in it.
    operations: [...fontOps, ...collections.creations(writtenTokens, written), ...operations, ...animatedOps],
    id_map: remapped.id_map,
    root_ids: rootIds,
    assets,
    used_asset_hashes: [...usedAssetHashes].sort(),
    missing_fonts: missingFonts,
    ...(outside.length > 0 ? { variants_outside_set: outside } : {}),
    mode,
  };
}

// ---------------------------------------------------------------------------
// ED04 — copy style
// ---------------------------------------------------------------------------

export interface ClipboardTypography {
  font_size: number;
  font_id: string;
  /** The family of a font of the project, to name it where the other project does not have the file. */
  family?: string;
  extras: Record<string, unknown>;
}

export interface ClipboardStyleFields {
  paint?: Paint;
  layout?: Layout;
  size_mode?: [SizeMode, SizeMode];
  min?: [number, number];
  max?: [number, number];
  typography?: ClipboardTypography;
  token_bindings?: TokenBindings;
  /** The factor of the fill token (`tokens.types.2`). */
  fill_color_opacity?: number;
  /** Strokes, when one has chosen sides, fitted dashes or a paint, or they lie on letters. */
  strokes?: StrokeLayer[];
  /** Fills drawn on the letters of a text or over a picture (`paint.on-content.1`). */
  content_fills?: FillLayer[];
  /** All fills that are drawn on a frame, a shape or a text, without the pictures; empty where only the paint shows. */
  fills?: FillLayer[];
  /** Of a frame: whether it cuts what is outside it (`paint.clip.1`). */
  clip_content?: boolean;
  /** Shadows, blurs and the blend mode, when one of them is of 0.2.6. */
  effects?: Pick<NodeSurface, "shadows" | "blur" | "more_blur" | "blend">;
  /** The saved styles of the layer (`styles.saved.1`), in place of the values that they cover. */
  style?: ClipboardSavedStyle;
  effect_style?: ClipboardSavedStyle;
  /** The names of the variables used, by id, to name one that the other project does not have. */
  variables?: Record<string, string>;
  /** An older version does not know it and keeps what the target has. */
  seen?: ClipboardSeenValues;
}

const SEEN_TEXT_KEYS = ["font_size", "font_id", "line_height", "letter_spacing", "paragraph_spacing", "paragraph_indent"] as const;
type SeenTextKey = (typeof SEEN_TEXT_KEYS)[number];
/** What of a text each variable sets. */
const TEXT_KEYS_OF: Partial<Record<TokenBindingProperty, readonly SeenTextKey[]>> = {
  typography: ["font_size", "font_id", "line_height", "letter_spacing"],
  font_size: ["font_size"],
  line_height: ["line_height"],
  letter_spacing: ["letter_spacing"],
  paragraph_spacing: ["paragraph_spacing"],
  paragraph_indent: ["paragraph_indent"],
  font_weight: ["font_id"],
  font_family: ["font_id"],
};
const LAYOUT_BINDING_PROPS: readonly TokenBindingProperty[] = ["gap", "row_gap", "padding", "padding_top", "padding_right", "padding_bottom", "padding_left"];

/** What was seen of a layer: written where its saved style or a variable does not come along. */
export interface ClipboardSeenValues {
  /** Absent under a picture that stays behind: nobody saw that paint. */
  paint?: Paint;
  fills?: FillLayer[];
  /** A later version leaves out what its source could not hold. */
  strokes?: StrokeLayer[];
  shadows?: ShadowEffect[];
  blurs?: BlurEffect[];
  layout?: Layout;
  min?: [number, number];
  max?: [number, number];
  typography?: Partial<Pick<TextBody, SeenTextKey>>;
  /** The family of the seen font, where it is a font of the project. */
  family?: string;
}

/** A saved style by id and name: another project may have another style under the same id. */
export interface ClipboardSavedStyle {
  id: string;
  name: string;
}

export interface ClipboardStyle {
  kind: typeof STYLE_CLIPBOARD_KIND;
  format_version: typeof CLIPBOARD_FORMAT_VERSION;
  source_kind: NodeKind;
  fields: ClipboardStyleFields;
}

/**
 * The paint fields of a layer that a style takes along. Strokes and fills were never part of a style, so
 * they go only with a layer that uses one of the newer ones. A picture stays behind: the project that the
 * style is pasted into may not have it.
 */
function copiedPaintFields(node: Node): Pick<ClipboardStyleFields, "strokes" | "content_fills" | "clip_content" | "effects"> {
  const out: Pick<ClipboardStyleFields, "strokes" | "content_fills" | "clip_content" | "effects"> = {};
  if (node.kind === "frame") out.clip_content = node.clip_content !== false;
  const surface = node.surface;
  if (!surface) return out;
  const onContent = surface.on_content === true;
  // What an unmarked text or instance holds was never drawn.
  if ((node.kind === "text" || node.kind === "instance") && !onContent) return out;
  // Like strokes, these were never part of a style: they go only with a layer that uses a newer one.
  const raw = node as unknown as Record<string, unknown>;
  if (nodeUsesAddedEffects(raw) || nodeUsesTextEffects(raw) || (surface.blend != null && ADDED_BLEND_MODES.has(surface.blend.mode))) {
    const effects = {
      ...(surface.shadows?.length ? { shadows: surface.shadows } : {}),
      ...(surface.blur ? { blur: surface.blur } : {}),
      ...(surface.more_blur?.length ? { more_blur: surface.more_blur } : {}),
      ...(surface.blend ? { blend: surface.blend } : {}),
    };
    if (Object.keys(effects).length > 0) out.effects = deepClone(effects);
  }
  if (node.kind === "instance") return out;
  const strokes = surface.strokes ?? [];
  if (strokes.length > 0 && (onContent || strokes.some((stroke) => stroke.sides !== undefined || stroke.dash_fit !== undefined || stroke.paint !== undefined))) {
    out.strokes = deepClone(strokes).map((stroke) => {
      if (stroke.paint?.kind === "image") delete stroke.paint;
      return stroke;
    });
  }
  const fills = onContent ? (surface.fills ?? []).filter((fill) => fill.paint.kind !== "image") : [];
  if (fills.length > 0) out.content_fills = deepClone(fills);
  return out;
}

/** Layers that lie their fills over their paint. */
const FILLED_KINDS: ReadonlySet<NodeKind> = new Set(["frame", "rect", "ellipse", "text"]);

/** Puts the copied paint fields on `target`, each without what a layer of its kind cannot hold. */
function applyPaintFields(fields: ClipboardStyleFields, target: Node, patch: NodePatch, applied: string[], skipped: string[], tokens: readonly Token[]): void {
  // A style that says nothing about clipping is that of a layer which is not a frame.
  if (fields.clip_content !== undefined && target.kind === "frame" && fields.clip_content !== (target.clip_content !== false)) {
    patch.clip_content = fields.clip_content ? null : false;
    applied.push("clip_content");
  }
  const { strokes } = fields;
  // Over a picture go only the fills that lay on a picture or on letters, as before.
  const fills = target.kind === "image" ? fields.content_fills : (fields.fills ?? fields.content_fills);
  if (!strokes && !fills) return;
  const text = target.kind === "text";
  const takesStrokes = text || target.kind === "frame" || target.kind === "rect" || target.kind === "ellipse" || target.kind === "image";
  const takesFills = target.kind === "image" || FILLED_KINDS.has(target.kind);
  // A text that is not painted keeps entries that nothing draws; painting it starts without them.
  const dormant = text && target.surface?.on_content !== true;
  const { fills: oldFills, strokes: oldStrokes, shadows, blur, blend, ...rest } = target.surface ?? {};
  const surface: NodeSurface = dormant
    ? rest
    : { ...rest, ...(oldFills ? { fills: oldFills } : {}), ...(oldStrokes ? { strokes: oldStrokes } : {}), ...(shadows ? { shadows } : {}), ...(blur ? { blur } : {}), ...(blend ? { blend } : {}) };
  let changed = false;
  if (strokes && !takesStrokes) {
    if (strokes.length > 0) skipped.push("surface.strokes");
  } else if (strokes && strokes.length === 0) {
    if (surface.strokes?.length) {
      delete surface.strokes;
      applied.push("surface.strokes");
      changed = true;
    }
  } else if (strokes) {
    const path = surface.path_open === true || (surface.curves?.length ?? 0) > 0 || surface.network != null;
    const sided = !path && (target.kind === "frame" || target.kind === "rect" || target.kind === "image");
    surface.strokes = deepClone(strokes).map((stroke) => {
      if (!sided && (stroke.sides !== undefined || stroke.dash_fit !== undefined)) {
        delete stroke.sides;
        delete stroke.dash_fit;
        if (!skipped.includes("surface.strokes.sides")) skipped.push("surface.strokes.sides");
      }
      if (text && stroke.dash.length > 0) {
        stroke.dash = [];
        if (!skipped.includes("surface.strokes.dash")) skipped.push("surface.strokes.dash");
      }
      return stroke;
    });
    applied.push("surface.strokes");
    changed = true;
  }
  if (fills && !takesFills) {
    if (fills.length > 0) skipped.push("surface.fills");
  } else if (fills && fills.length === 0) {
    // Fills lie over the paint, so those of the target would hide the pasted one.
    if (surface.fills?.length) {
      delete surface.fills;
      applied.push("surface.fills");
      changed = true;
    }
  } else if (fills) {
    surface.fills = deepClone(fills);
    applied.push("surface.fills");
    changed = true;
  }
  if (!changed) return;
  // A token that this project does not have, or that is of another kind here, stays behind. So does one that
  // may not be used at that place, unless the layer has it there already: the command would refuse the whole paste.
  const held = new Set(itemTokenUses(target.surface).map((use) => `${use.scope} ${use.token_id}`));
  const gone = dropItemTokens(surface, (use) => {
    const token = tokens.find((entry) => entry.id.value === use.token_id);
    if (!token || !(use.property === "width" ? bindingAccepts("width", token.kind.kind) : token.kind.kind === "color")) return false;
    return held.has(`${use.scope} ${use.token_id}`) || scopeAllows(token, use.scope);
  });
  if (gone > 0) skipped.push("surface.tokens");
  if (text || (target.kind === "image" && fills)) surface.on_content = true;
  patch.surface = surface;
  if (text && !surface.fills?.length && !surface.strokes?.length && !surface.shadows?.length && !surface.blur && !surface.blend) {
    delete surface.on_content;
    patch.surface = normalizedSurface(surface) ?? null;
  }
}

/** Puts the copied shadows, blurs and blend mode on `target`, on top of what `applyPaintFields` made. */
function applyEffectFields(fields: ClipboardStyleFields, target: Node, patch: NodePatch, applied: string[], skipped: string[]): void {
  const effects = fields.effects;
  if (!effects) return;
  const text = target.kind === "text";
  const onContent = text || target.kind === "instance";
  const box = target.kind === "frame" || target.kind === "rect" || target.kind === "ellipse" || target.kind === "image";
  let before: NodeSurface = patch.surface ?? target.surface ?? {};
  // A text or an instance that is not marked holds entries that nothing draws; mixing or casting starts without them.
  if (onContent && before.on_content !== true) {
    const { fills: _fills, strokes: _strokes, shadows: _shadows, blur: _blur, more_blur: _more, blend: _blend, ...rest } = before;
    before = rest;
  }
  const surface: NodeSurface = { ...before };
  let changed = false;
  const skip = (name: string) => {
    if (!skipped.includes(name)) skipped.push(name);
  };
  if (effects.shadows?.length) {
    if (!box && !text) skip("surface.shadows");
    else {
      const path = surface.path_open === true || (surface.curves?.length ?? 0) > 0 || surface.network != null;
      surface.shadows = deepClone(effects.shadows).map((shadow) => {
        if (text && shadow.spread !== 0) {
          shadow.spread = 0;
          skip("surface.shadows.spread");
        }
        if (shadow.behind && (text || (path && target.kind !== "image"))) {
          delete shadow.behind;
          skip("surface.shadows.behind");
        }
        return shadow;
      });
      changed = true;
    }
  }
  const blurs = [...(effects.blur ? [effects.blur] : []), ...(effects.more_blur ?? [])];
  if (blurs.length > 0) {
    const taken = !box && !text ? [] : blurs.filter((blur) => !text || blur.kind !== "background");
    if (taken.length < blurs.length) skip(box || text ? "surface.blur.background" : "surface.blur");
    if (taken.length > 0) {
      surface.blur = deepClone(taken[0]!);
      if (taken.length > 1) surface.more_blur = deepClone(taken.slice(1));
      else delete surface.more_blur;
      changed = true;
    }
  }
  if (effects.blend) {
    const { mode } = effects.blend;
    // A layer that holds others mixes as one picture, as the editor writes it.
    const holds = target.kind === "group" || target.kind === "instance" || target.children.length > 0;
    const isolated = text || target.kind === "image" ? false : effects.blend.isolated || (holds && mode !== "normal");
    surface.blend = { mode, isolated };
    changed = true;
  }
  if (!changed) return;
  if (onContent) surface.on_content = true;
  patch.surface = surface;
  applied.push("surface.effects");
}

/** The layer that stands for an instance, as it is seen; null where its component is not there. */
function seenInstance(document: Document, instance: Node): Node | null {
  const resolved = resolveInstance(document, instance, effectiveArtworkTheme(document));
  const component = document.components.find((item) => item.id.value === resolved.component_id?.value);
  const root = component && resolved.resolved_nodes.find((item) => item.template_node_id.value === component.root_node_id.value);
  if (!root) return null;
  const layer: Node = {
    ...root.node,
    paint: root.effective_paint,
    layout: root.effective_layout,
    size_mode: instanceSizeMode(root.node, instance),
    min: instance.min,
    max: instance.max,
  };
  if (instance.surface?.on_content) layer.surface = instanceSurface(instance, layer) ?? null;
  // The opacity variable of an instance stays on the instance and does not go onto its root.
  const faded = instance.token_bindings?.opacity;
  if (faded) layer.token_bindings = { ...layer.token_bindings, opacity: faded };
  keepModes(root.node, layer);
  return layer;
}

/** `fields` with the value that was seen in every place where a variable of the source is not here. */
function withoutLostVariables(document: Document, fields: ClipboardStyleFields): ClipboardStyleFields {
  const seen = fields.seen;
  if (!seen) return fields;
  const tokenOf = (id: string) => document.tokens.find((token) => token.id.value === id);
  const lost = new Set(
    Object.entries(fields.token_bindings ?? {}).flatMap(([name, ref]) => {
      const token = ref && tokenOf(ref.value);
      return token && bindingAccepts(name as TokenBindingProperty, token.kind.kind) ? [] : [name as TokenBindingProperty];
    }),
  );
  const out: ClipboardStyleFields = { ...fields };
  if (lost.has("fill") && seen.paint && out.paint) out.paint = seen.paint;
  if (LAYOUT_BINDING_PROPS.some((property) => lost.has(property)) && seen.layout) out.layout = seen.layout;
  if ((lost.has("min_width") || lost.has("min_height")) && seen.min) out.min = seen.min;
  if ((lost.has("max_width") || lost.has("max_height")) && seen.max) out.max = seen.max;
  if (out.typography && seen.typography) {
    const keys = new Set([...lost].flatMap((property) => TEXT_KEYS_OF[property] ?? []));
    const typography = { ...out.typography, extras: { ...out.typography.extras } };
    for (const key of keys) {
      const value = seen.typography[key];
      if (value === undefined) continue;
      if (key === "font_size") typography.font_size = value as number;
      else if (key === "font_id") {
        typography.font_id = value as string;
        if (seen.family) typography.family = seen.family;
        else delete typography.family;
      }
      else typography.extras[key] = value;
    }
    out.typography = typography;
  }
  // Items keep the variables that are here; where one is not, the items come as they were seen.
  const gone = (surface: NodeSurface) =>
    itemTokenUses(surface).some((use) => {
      const token = tokenOf(use.token_id);
      return !token || !(use.property === "width" ? bindingAccepts("width", token.kind.kind) : token.kind.kind === "color");
    });
  if (out.strokes && gone({ strokes: out.strokes })) out.strokes = seen.strokes;
  if (out.content_fills && seen.fills && gone({ fills: out.content_fills })) out.content_fills = seen.fills;
  if (out.fills && seen.fills && gone({ fills: out.fills })) out.fills = seen.fills;
  if (lost.has("shadow") || (out.effects?.shadows && gone({ shadows: out.effects.shadows }))) {
    if (out.effects?.shadows || seen.shadows?.length) out.effects = { ...out.effects, shadows: seen.shadows ?? [] };
  }
  return out;
}

/** Takes off the target what casts or blurs where nothing did on the source. */
function dropUnseenCast(seen: ClipboardSeenValues, target: Node, patch: NodePatch, applied: string[]): void {
  const surface = patch.surface === undefined ? target.surface : patch.surface;
  const shadows = !seen.shadows?.length && surface?.shadows !== undefined;
  const blurs = !seen.blurs?.length && (surface?.blur !== undefined || surface?.more_blur !== undefined);
  if (!surface || (!shadows && !blurs)) return;
  const next: NodeSurface = { ...surface };
  if (shadows) delete next.shadows;
  if (blurs) {
    delete next.blur;
    delete next.more_blur;
  }
  patch.surface = normalizedSurface(next) ?? null;
  if (!applied.includes("surface.effects")) applied.push("surface.effects");
}

/** What a layer shows, in the modes it stands in. Pictures stay behind, as everywhere here. */
function seenLook(document: Partial<Document>, full: Document | null, node: Node): ClipboardSeenValues {
  const theme = full ? effectiveArtworkTheme(full) : "light";
  const shown = full ? boundNode(full, node, theme) : styledNode({ styles: document.styles ?? [] }, node);
  const surface = shown.surface ?? {};
  const unmarked = surface.on_content !== true;
  const dormant = unmarked && (shown.kind === "text" || shown.kind === "instance");
  const drawn = dormant || (unmarked && shown.kind === "image") ? [] : (surface.fills ?? []);
  const fills = drawn.filter((fill) => fill.paint.kind !== "image");
  // Under a picture that stays behind lies a paint that nobody saw.
  const covered = drawn.some((fill) => fill.visible) && !fills.some((fill) => fill.visible);
  // A text style from a variable lies over the stored values.
  const type = full && shown.kind === "text" ? resolveNodeTypography(full, shown, theme) : null;
  const face = type ? familyFace(type.font_family, type.font_weight, full!.fonts) : undefined;
  const text: Record<string, unknown> = {
    ...(shown.text ?? {}),
    ...(type ? { font_size: type.font_size, line_height: type.line_height, ...(type.letter_spacing === undefined ? {} : { letter_spacing: type.letter_spacing }) } : {}),
    ...(face ? { font_id: face.id } : {}),
  };
  const seenFace = parseProjectFace(text.font_id);
  const family = seenFace && document.fonts?.find((font) => font.sha256 === seenFace.sha256)?.family;
  return deepClone({
    ...(family ? { family } : {}),
    layout: full ? resolveNodeLayout(full, shown, theme) : shown.layout,
    min: shown.min,
    max: shown.max,
    ...(shown.kind === "text" ? { typography: Object.fromEntries(SEEN_TEXT_KEYS.flatMap((key) => (text[key] === undefined ? [] : [[key, text[key]]]))) } : {}),
    ...(covered ? {} : { paint: full ? resolveNodePaint(full, shown, theme) : shown.paint, fills }),
    strokes: (dormant ? [] : (surface.strokes ?? [])).map((stroke) => {
      if (stroke.paint?.kind !== "image") return stroke;
      const { paint: _picture, ...rest } = stroke;
      return rest;
    }),
    shadows: dormant ? [] : (surface.shadows ?? []),
    blurs: dormant ? [] : [...(surface.blur ? [surface.blur] : []), ...(surface.more_blur ?? [])],
  });
}

/**
 * Extract appearance only: no position, content, name, id or bindings to assets. `document` holds the saved
 * styles of the layer; where one is used, the style goes along and the layer's own hidden values stay behind.
 * An instance is a shell: with its components in `document`, what is copied is what it shows.
 */
export function copyNodeStyle(picked: Node, document?: Partial<Document>): ClipboardStyle {
  const full = document?.manifest && document.tokens && document.components ? (document as Document) : null;
  const node = (picked.kind === "instance" && full && seenInstance(full, picked)) || picked;
  const fields: ClipboardStyleFields = {
    paint: deepClone(node.paint),
    layout: deepClone(node.layout),
    size_mode: deepClone(node.size_mode),
    min: deepClone(node.min),
    max: deepClone(node.max),
  };
  if (node.token_bindings) {
    const bindings: TokenBindings = deepClone(node.token_bindings);
    for (const prop of CONTENT_BINDING_PROPS) delete bindings[prop];
    if (Object.keys(bindings).length > 0) fields.token_bindings = bindings;
    if (bindings.fill && node.fill_color_opacity !== undefined) fields.fill_color_opacity = node.fill_color_opacity;
  }
  if (node.kind === "text") {
    const body: Partial<TextBody> = usableTextBody(node.text) ?? {
      characters: "",
      font_size: 16,
      font_id: PINNED_FONT_ID,
    };
    const extras: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
      // Ranges and the language belong to the letters of their text, not to the look of a layer.
      if (key === "characters" || key === "font_size" || key === "font_id" || key === "runs" || key === "language") continue;
      extras[key] = deepClone(value);
    }
    const face = parseProjectFace(body.font_id);
    const family = face && document?.fonts?.find((font) => font.sha256 === face.sha256)?.family;
    fields.typography = {
      font_size: body.font_size ?? 16,
      font_id: body.font_id ?? PINNED_FONT_ID,
      ...(family ? { family } : {}),
      extras,
    };
  }
  Object.assign(fields, copiedPaintFields(node));
  if (FILLED_KINDS.has(node.kind)) {
    const drawn = node.kind === "text" && node.surface?.on_content !== true ? [] : (node.surface?.fills ?? []);
    const kept = drawn.filter((fill) => fill.paint.kind !== "image");
    // Under a picture that stays behind lies a paint that nobody saw, often none at all: it would empty the target.
    if (drawn.some((fill) => fill.visible) && !kept.some((fill) => fill.visible)) {
      delete fields.paint;
      delete fields.token_bindings?.fill;
      delete fields.fill_color_opacity;
    } else fields.fills = deepClone(kept);
  }
  const saved = (id: string | null | undefined, kind: StyleKind): ClipboardSavedStyle | undefined => {
    const found = document?.styles?.find((style) => style.id.value === id && style.kind === kind);
    return found && { id: found.id.value, name: found.name };
  };
  const appearance = saved(node.style, "appearance");
  const effects = saved(node.effect_style, "effects");
  if (appearance) {
    fields.style = appearance;
    delete fields.paint;
    delete fields.strokes;
    delete fields.content_fills;
    delete fields.fills;
    delete fields.token_bindings?.fill;
    delete fields.fill_color_opacity;
  }
  if (effects) fields.effect_style = effects;
  // The shadows and blurs that are seen come from a style; the blend mode is the layer's own.
  if ((appearance || effects) && fields.effects) {
    const { blend } = fields.effects;
    if (blend) fields.effects = { blend };
    else delete fields.effects;
  }
  if (appearance || effects) {
    delete fields.token_bindings?.shadow;
  }
  const bound = Object.keys(fields.token_bindings ?? {}).length > 0 || itemTokenIds(node.surface).length > 0;
  if (appearance || effects || (full && bound)) fields.seen = seenLook(document!, full, node);
  if (full && bound) {
    const uses = new Set([...Object.values(fields.token_bindings ?? {}).map((ref) => ref!.value), ...itemTokenIds(node.surface)]);
    fields.variables = Object.fromEntries(full.tokens.filter((token) => uses.has(token.id.value)).map((token) => [token.id.value, token.name]));
  }
  return {
    kind: STYLE_CLIPBOARD_KIND,
    format_version: CLIPBOARD_FORMAT_VERSION,
    source_kind: picked.kind,
    fields,
  };
}

export function serializeClipboardStyle(style: ClipboardStyle): string {
  return JSON.stringify(style);
}

export function parseClipboardStyle(text: string): ClipboardStyle | null {
  try {
    const raw = JSON.parse(text) as unknown;
    if (!isPlainObject(raw)) return null;
    if (raw.kind !== STYLE_CLIPBOARD_KIND || raw.format_version !== CLIPBOARD_FORMAT_VERSION) {
      return null;
    }
    if (typeof raw.source_kind !== "string" || !isPlainObject(raw.fields)) return null;
    return deepClone(raw as unknown as ClipboardStyle);
  } catch {
    return null;
  }
}

export interface StyleApplication {
  patch: NodePatch;
  applied: string[];
  skipped: string[];
  /** Names of the variables and saved styles that this project does not have. */
  missing: string[];
}

/**
 * Build an UpdateNode patch from a copied style. Position, content, name and id
 * are never included. Token bindings are kept only when the target document has
 * a token with the expected kind; incompatible fields are listed in `skipped`.
 */
export function applyNodeStyle(
  document: Document,
  style: ClipboardStyle,
  target: Node,
): StyleApplication {
  const patch: NodePatch = {};
  const applied: string[] = [];
  const skipped: string[] = [];
  let fields = withoutLostVariables(document, style.fields);

  const here = (saved: ClipboardSavedStyle | undefined, kind: StyleKind) =>
    saved && document.styles?.find((entry) => entry.id.value === saved.id && entry.name === saved.name && entry.kind === kind);
  let appearance = here(fields.style, "appearance");
  const effects = here(fields.effect_style, "effects");
  const noAppearance = fields.style !== undefined && !appearance;
  const noEffects = fields.effect_style !== undefined && !effects;
  if (noAppearance) skipped.push("style");
  if (noEffects) skipped.push("effect_style");
  const used = [
    ...Object.values(style.fields.token_bindings ?? {}).map((ref) => ref!.value),
    ...itemTokenIds({ strokes: style.fields.strokes, fills: style.fields.fills ?? style.fields.content_fills, shadows: style.fields.effects?.shadows } as NodeSurface),
  ];
  const missing = [
    ...(noAppearance ? [style.fields.style!.name] : []),
    ...(noEffects ? [style.fields.effect_style!.name] : []),
    ...used.filter((id) => !document.tokens.some((token) => token.id.value === id)).flatMap((id) => style.fields.variables?.[id] ?? []),
  ];

  // A saved style that is not here: what it gave is written as it was seen. An appearance would lie over those
  // shadows, so it stays behind together with a missing effect style.
  const seen = noAppearance || noEffects ? fields.seen : undefined;
  /** The shadows and blurs that were seen take the place of the target's, also where there were none. */
  const castSeen = seen && !effects ? seen : undefined;
  if (seen) {
    const { style: appearanceName, ...rest } = fields;
    appearance = undefined;
    fields = {
      ...rest,
      ...(appearanceName ? { ...(seen.paint ? { paint: seen.paint } : {}), ...(seen.fills ? { fills: seen.fills } : {}), strokes: seen.strokes ?? [] } : {}),
      ...(castSeen
        ? { effects: { ...rest.effects, shadows: seen.shadows ?? [], ...(seen.blurs?.[0] ? { blur: seen.blurs[0] } : {}), ...((seen.blurs?.length ?? 0) > 1 ? { more_blur: seen.blurs!.slice(1) } : {}) } }
        : {}),
    };
  }

  // A saved style of the target covers what is pasted as plain values, so it comes off first, and the layer keeps
  // what the paste does not bring.
  const lift = fields.token_bindings?.shadow;
  const lifted = document.tokens.some((token) => token.id.value === lift?.value && bindingAccepts("shadow", token.kind.kind));
  const covering: StyleField[] = [];
  const takesEffects = target.kind === "text" || target.kind === "frame" || target.kind === "rect" || target.kind === "ellipse" || target.kind === "image";
  const cast = takesEffects && Boolean(fields.effects?.shadows?.length || fields.effects?.blur);
  if (target.style && !fields.style && (fields.paint !== undefined || lifted || cast || castSeen)) covering.push("style");
  if (target.effect_style && (lifted || cast || castSeen)) covering.push("effect_style");
  const detached: NodePatch = covering.length > 0 ? detachedStylePatch(document, target, covering) : {};
  if (covering.includes("style") && fields.paint !== undefined && detached.surface) {
    // Fills lie over the paint, so those of the style would hide the pasted one.
    const { fills: _fills, ...rest } = detached.surface;
    if (!rest.strokes?.length && !rest.shadows?.length && !rest.blur) delete rest.on_content;
    detached.surface = normalizedSurface(rest) ?? null;
  }
  const bare = { ...target, ...detached } as Node;
  for (const [key, value] of Object.entries(detached)) if (value === null) delete (bare as unknown as Record<string, unknown>)[key];

  if (fields.paint !== undefined) {
    patch.paint = deepClone(fields.paint);
    applied.push("paint");
  }
  if (fields.layout !== undefined) {
    patch.layout = deepClone(fields.layout);
    applied.push("layout");
  }
  if (fields.size_mode !== undefined) {
    patch.size_mode = deepClone(fields.size_mode);
    applied.push("size_mode");
  }
  if (fields.min !== undefined) {
    patch.min = deepClone(fields.min);
    applied.push("min");
  }
  if (fields.max !== undefined) {
    patch.max = deepClone(fields.max);
    applied.push("max");
  }

  if (fields.typography !== undefined) {
    const typo = fields.typography;
    if (bare.kind !== "text") {
      skipped.push("text.font_size", "text.font_id");
      for (const key of Object.keys(typo.extras ?? {})) skipped.push(`text.${key}`);
    } else {
      const current: TextBody = bare.text ?? {
        characters: "",
        font_size: typo.font_size,
        font_id: PINNED_FONT_ID,
      };
      const next: TextBody = {
        ...deepClone(current),
        characters: current.characters,
        font_size: typo.font_size,
        font_id: typo.font_id,
      };
      // A source without paragraph values of its own gives the defaults.
      delete next.align;
      delete next.line_height;
      delete next.letter_spacing;
      for (const key of TEXT_LAYOUT_KEYS) delete next[key];
      for (const [key, value] of Object.entries(typo.extras ?? {})) {
        if (key === "characters" || key === "font_size" || key === "font_id" || key === "runs") continue;
        next[key] = deepClone(value);
      }
      // A font file that this project does not hold stays behind: the letters keep their own.
      const face = parseProjectFace(next.font_id);
      if (face && !document.fonts?.some((font) => font.sha256 === face.sha256)) {
        next.font_id = current.font_id;
        skipped.push("text.font_id");
        if (typo.family) missing.push(typo.family);
        applied.push("text.font_size");
      } else applied.push("text.font_size", "text.font_id");
      patch.text = usableTextBody(next);
      for (const key of Object.keys(typo.extras ?? {})) {
        if (key !== "characters" && key !== "font_size" && key !== "font_id") {
          applied.push(`text.${key}`);
        }
      }
    }
  }

  if (fields.token_bindings !== undefined) {
    const nextBindings: TokenBindings = {};
    for (const prop of CONTENT_BINDING_PROPS) {
      const own = bare.token_bindings?.[prop];
      if (own) nextBindings[prop] = cloneId(own);
    }
    for (const prop of TOKEN_BINDING_PROPERTIES) {
      const ref = fields.token_bindings[prop];
      if (!ref || CONTENT_BINDING_PROPS.includes(prop)) continue;
      const token = document.tokens.find((candidate) => candidate.id.value === ref.value);
      const fits = !TEXT_BINDING_PROPERTIES.includes(prop) || bare.kind === "text" || bare.kind === "instance";
      if (token && fits && bindingAccepts(prop, token.kind.kind)) {
        nextBindings[prop] = cloneId(ref);
        applied.push(`token_bindings.${prop}`);
      } else {
        skipped.push(`token_bindings.${prop}`);
      }
    }
    patch.token_bindings = Object.keys(nextBindings).length > 0 ? nextBindings : null;
  }
  // The factor goes with the fill token it stands beside.
  const factor = patch.token_bindings?.fill ? fields.fill_color_opacity : undefined;
  if (factor !== undefined || bare.fill_color_opacity !== undefined) patch.fill_color_opacity = factor ?? null;

  applyPaintFields(fields, bare, patch, applied, skipped, document.tokens);
  applyEffectFields(fields, bare, patch, applied, skipped);
  if (castSeen) dropUnseenCast(castSeen, bare, patch, applied);

  if (appearance) {
    patch.style = appearance.id.value;
    applied.push("style");
    // The source takes its shadows from its appearance, so no effect style of the target may stand over them.
    if (!fields.effect_style && target.effect_style) patch.effect_style = null;
  }
  if (effects) {
    patch.effect_style = effects.id.value;
    applied.push("effect_style");
  }

  return { patch: { ...detached, ...patch }, applied, skipped, missing: [...new Set(missing)] };
}

export interface CopyStylePlan {
  ok: true;
  style: ClipboardStyle;
  operations: Operation[];
  applications: Array<{ id: Id; patch: NodePatch; applied: string[]; skipped: string[]; missing: string[] }>;
}

export type CopyStylePlanResult = CopyStylePlan | { ok: false; message: string };

export interface ApplyStylePlan {
  ok: true;
  operations: Operation[];
  applications: Array<{ id: Id; patch: NodePatch; applied: string[]; skipped: string[]; missing: string[] }>;
}

export type ApplyStylePlanResult = ApplyStylePlan | { ok: false; message: string };

/** Build one atomic UpdateNode batch applying a copied style to target nodes. */
export function buildApplyStyleOperations(
  document: Document,
  style: ClipboardStyle,
  targetIds: readonly (string | Id)[],
): ApplyStylePlanResult {
  const findNode = (id: string): Node | undefined => {
    for (const page of document.manifest.pages) {
      const found = page.nodes.find((node) => node.id.value === id);
      if (found) return found;
    }
    for (const component of document.components) {
      const found = component.nodes.find((node) => node.id.value === id);
      if (found) return found;
    }
    return undefined;
  };
  if (targetIds.length === 0) return { ok: false, message: "Select a layer to paste the style onto." };
  const operations: Operation[] = [];
  const applications: ApplyStylePlan["applications"] = [];
  for (const rawTarget of targetIds) {
    const targetKey = idString(rawTarget);
    const target = findNode(targetKey);
    if (!target) return { ok: false, message: `Style target ${targetKey} was not found.` };
    const application = applyNodeStyle(document, style, target);
    applications.push({
      id: cloneId(target.id),
      patch: deepClone(application.patch),
      applied: application.applied,
      skipped: application.skipped,
      missing: application.missing,
    });
    if (Object.keys(application.patch).length > 0) {
      operations.push({
        kind: "UpdateNode",
        id: cloneId(target.id),
        patch: deepClone(application.patch),
      });
    }
  }
  return { ok: true, operations, applications };
}

/** Build one atomic UpdateNode batch applying a style to one or more target nodes. */
export function buildCopyStyleOperations(
  document: Document,
  sourceId: string | Id,
  targetIds: readonly (string | Id)[],
): CopyStylePlanResult {
  const findNode = (id: string): Node | undefined => {
    for (const page of document.manifest.pages) {
      const found = page.nodes.find((node) => node.id.value === id);
      if (found) return found;
    }
    for (const component of document.components) {
      const found = component.nodes.find((node) => node.id.value === id);
      if (found) return found;
    }
    return undefined;
  };
  const sourceKey = idString(sourceId);
  const source = findNode(sourceKey);
  if (!source) return { ok: false, message: `Style source ${sourceKey} was not found.` };
  const style = copyNodeStyle(source, document);
  const applied = buildApplyStyleOperations(document, style, targetIds);
  if (!applied.ok) return applied;
  return { ok: true, style, operations: applied.operations, applications: applied.applications };
}

// ---------------------------------------------------------------------------
// ED03 — system clipboard import (text, bitmap, SVG)
// ---------------------------------------------------------------------------

export type SystemClipboardRawItem =
  | { kind: "text"; mime: string; text: string }
  | { kind: "file"; mime: string; bytes: Uint8Array; name?: string };

export interface ImportedClipboardEntry {
  kind: "text" | "bitmap" | "svg";
  mime_type: string;
  name: string;
  text?: string;
  bytes?: Uint8Array;
  sha256?: string;
  width: number;
  height: number;
}

export interface RejectedClipboardEntry {
  kind: string;
  mime: string;
  reason: string;
}

export interface SystemClipboardImportResult {
  accepted: ImportedClipboardEntry[];
  rejected: RejectedClipboardEntry[];
}

const EXTERNAL_SVG_REF_RE =
  /(?:\b(?:href|xlink:href|src)\s*=\s*["']\s*(?:https?:)?\/\/|url\s*\(\s*["']?\s*(?:https?:)?\/\/)/i;

export type SvgClipboardValidation =
  | { ok: true; svg: string; width: number; height: number }
  | { ok: false; reason: string };

/** Validate an SVG from the system clipboard. Disallowed markup is rejected as a whole. */
export function validateClipboardSvg(input: string): SvgClipboardValidation {
  const trimmed = input.trim();
  if (trimmed.length === 0) return { ok: false, reason: "The SVG data is empty." };
  const sanitized = sanitizeSvg(trimmed);
  if (sanitized.diagnostics.some((diagnostic) => diagnostic.severity === "unsupported")) {
    return { ok: false, reason: "The SVG has no <svg> root." };
  }
  // A network reference gets its own, specific reason even though the sanitizer also reports it.
  if (EXTERNAL_SVG_REF_RE.test(trimmed)) {
    return { ok: false, reason: "The SVG refers to something on the network." };
  }
  // A document type goes away and takes nothing of the drawing with it, as when the file is added.
  const refused = sanitized.diagnostics.filter((diagnostic) => diagnostic.location !== "prolog");
  if (refused.length > 0) {
    return {
      ok: false,
      reason: `The SVG has elements that are not allowed: ${refused
        .map((diagnostic) => diagnostic.message)
        .join("; ")}`,
    };
  }
  if (!sanitized.svg) return { ok: false, reason: "The SVG could not be made safe." };
  if (EXTERNAL_SVG_REF_RE.test(sanitized.svg)) {
    return { ok: false, reason: "The SVG refers to something on the network." };
  }
  if (!validateSvgXml(sanitized.svg)) {
    return { ok: false, reason: "The SVG did not pass the XML check." };
  }
  const { width, height } = svgSize(sanitized.svg);
  return { ok: true, svg: sanitized.svg, width, height };
}

function textDimensions(text: string): { width: number; height: number } {
  const lines = text.split(/\r?\n/);
  const longest = Math.max(1, ...lines.map((line) => line.length));
  return {
    width: Math.max(120, Math.min(1440, longest * 8)),
    height: Math.max(24, lines.length * 24),
  };
}

/**
 * Classify external clipboard items in their original order into text, bitmap or SVG.
 * Validation reuses `validateImage`, `sanitizeSvg`, `validateSvgXml` and `sha256Hex`.
 */
export async function importSystemClipboard(
  items: readonly SystemClipboardRawItem[],
  options: { labels?: Partial<PasteLabels> } = {},
): Promise<SystemClipboardImportResult> {
  const labels = { ...DEFAULT_PASTE_LABELS, ...options.labels };
  const accepted: ImportedClipboardEntry[] = [];
  const rejected: RejectedClipboardEntry[] = [];
  for (const given of items) {
    const item = given.kind === "text" ? { ...given, text: wellFormed(given.text) } : { ...given, ...(given.name !== undefined ? { name: wellFormed(given.name) } : {}) };
    if (item.kind === "text") {
      const mime = item.mime.toLowerCase();
      const trimmed = item.text.trim();
      if (trimmed.length === 0) {
        rejected.push({ kind: "text", mime: item.mime, reason: "The text data is empty." });
        continue;
      }
      if (mime === "image/svg+xml" || isSvgText(trimmed)) {
        const validation = validateClipboardSvg(item.text);
        if (!validation.ok) {
          rejected.push({ kind: "svg", mime: "image/svg+xml", reason: validation.reason });
          continue;
        }
        const bytes = new TextEncoder().encode(validation.svg);
        if (bytes.byteLength > MAX_ASSET_BYTES) {
          rejected.push({ kind: "svg", mime: "image/svg+xml", reason: "The SVG is over the asset size limit." });
          continue;
        }
        const sha256 = await sha256Hex(bytes);
        accepted.push({
          kind: "svg",
          mime_type: "image/svg+xml",
          name: "SVG",
          text: validation.svg,
          bytes,
          sha256,
          width: validation.width,
          height: validation.height,
        });
        continue;
      }
      const dims = textDimensions(item.text);
      accepted.push({
        kind: "text",
        mime_type: "text/plain",
        name: labels.text,
        text: item.text,
        width: dims.width,
        height: dims.height,
      });
      continue;
    }

    const mime = item.mime.toLowerCase();
    if (mime === "image/svg+xml") {
      const text = new TextDecoder().decode(item.bytes);
      const validation = validateClipboardSvg(text);
      if (!validation.ok) {
        rejected.push({ kind: "svg", mime: "image/svg+xml", reason: validation.reason });
        continue;
      }
      const bytes = new TextEncoder().encode(validation.svg);
      if (bytes.byteLength > MAX_ASSET_BYTES) {
        rejected.push({ kind: "svg", mime: "image/svg+xml", reason: "The SVG is over the asset size limit." });
        continue;
      }
      const sha256 = await sha256Hex(bytes);
      accepted.push({
        kind: "svg",
        mime_type: "image/svg+xml",
        name: item.name?.trim() || "SVG",
        text: validation.svg,
        bytes,
        sha256,
        width: validation.width,
        height: validation.height,
      });
      continue;
    }
    if (mime === "image/png" || mime === "image/jpeg" || mime === "image/jpg" || mime === "image/gif") {
      if (item.bytes.byteLength > MAX_ASSET_BYTES) {
        rejected.push({ kind: "bitmap", mime, reason: "The image is over the asset size limit." });
        continue;
      }
      const checked = validateImage(item.bytes);
      if (!checked.ok || !checked.info) {
        rejected.push({ kind: "bitmap", mime, reason: checked.errors.join(" ") || "The image is not valid." });
        continue;
      }
      if (mime !== "image/jpg" && checked.info.mime_type !== mime) {
        rejected.push({ kind: "bitmap", mime, reason: "The declared image type does not match its content." });
        continue;
      }
      const sha256 = await sha256Hex(item.bytes);
      accepted.push({
        kind: "bitmap",
        mime_type: checked.info.mime_type,
        name: item.name?.trim() || labels.image,
        bytes: deepClone(item.bytes),
        sha256,
        width: checked.info.width,
        height: checked.info.height,
      });
      continue;
    }
    rejected.push({
      kind: "unsupported",
      mime: item.mime,
      reason: `Unsupported clipboard type: ${item.mime || "(none)"}.`,
    });
  }
  return { accepted, rejected };
}

export interface SystemClipboardPasteOptions {
  document: Document;
  pageId: string | Id;
  entries: readonly ImportedClipboardEntry[];
  parentId?: string | Id | null;
  position?: { x: number; y: number };
  idFactory?: () => Id;
  targetAssetHashes?: readonly string[];
  /** Words for the names this writes into the document; English when left out. */
  labels?: Partial<PasteLabels>;
}

export interface SystemClipboardPasteSuccess {
  ok: true;
  operations: Operation[];
  root_ids: Id[];
  assets: Record<string, AssetEntry>;
  asset_bytes: Record<string, Uint8Array>;
  order: Array<"text" | "bitmap" | "svg">;
}

export interface SystemClipboardPasteFailure {
  ok: false;
  code: "PAGE_NOT_FOUND" | "TARGET_NOT_FOUND" | "LOCKED_TARGET" | "INVALID_ENTRY";
  message: string;
  parent_choices?: PasteParentChoice[];
}

export type SystemClipboardPasteResult =
  | SystemClipboardPasteSuccess
  | SystemClipboardPasteFailure;

/** Build CreateNode operations for external text/bitmap/SVG entries in their order. */
export function planSystemClipboardPaste(
  options: SystemClipboardPasteOptions,
): SystemClipboardPasteResult {
  const labels = { ...DEFAULT_PASTE_LABELS, ...options.labels };
  const document = options.document;
  const pageId = idString(options.pageId);
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return { ok: false, code: "PAGE_NOT_FOUND", message: `Page ${pageId} was not found.` };
  const pageNodes = new Map(page.nodes.map((node) => [node.id.value, node]));
  const targetParentId =
    options.parentId === undefined || options.parentId === null ? null : idString(options.parentId);
  let targetParentNode: Node | null = null;
  if (targetParentId !== null) {
    targetParentNode = pageNodes.get(targetParentId) ?? null;
    if (!targetParentNode) {
      return { ok: false, code: "TARGET_NOT_FOUND", message: `Parent ${targetParentId} was not found.` };
    }
    if (isNodeBlocked(pageNodes, targetParentId)) {
      return {
        ok: false,
        code: "LOCKED_TARGET",
        message: "The target is locked. Choose another parent.",
        parent_choices: buildParentChoices(document, pageId, pageNodes, targetParentId),
      };
    }
  }
  if (options.entries.length === 0) {
    return { ok: false, code: "INVALID_ENTRY", message: "There is nothing to paste." };
  }
  const reserved = new Set<string>();
  for (const p of document.manifest.pages) {
    reserved.add(p.id.value);
    for (const node of p.nodes) reserved.add(node.id.value);
  }
  for (const token of document.tokens) reserved.add(token.id.value);
  for (const component of document.components) {
    reserved.add(component.id.value);
    for (const node of component.nodes) reserved.add(node.id.value);
  }
  const rawFactory = options.idFactory ?? createId;
  const nextId = (): Id => {
    for (let attempt = 0; attempt < 2000; attempt += 1) {
      const candidate = rawFactory();
      if (!reserved.has(candidate.value)) {
        reserved.add(candidate.value);
        return cloneId(candidate);
      }
    }
    const fallback = createId();
    reserved.add(fallback.value);
    return fallback;
  };
  const base = options.position ?? { x: 24, y: 24 };
  const existingHashes = new Set(options.targetAssetHashes ?? []);
  const assets: Record<string, AssetEntry> = {};
  const assetBytes: Record<string, Uint8Array> = {};
  const operations: Operation[] = [];
  const rootIds: Id[] = [];
  const order: Array<"text" | "bitmap" | "svg"> = [];
  let textCount = 0;
  let imageCount = 0;

  for (let index = 0; index < options.entries.length; index += 1) {
    const entry = options.entries[index]!;
    if (!Number.isFinite(entry.width) || !Number.isFinite(entry.height) || entry.width < 0 || entry.height < 0) {
      return { ok: false, code: "INVALID_ENTRY", message: "The size of a clipboard entry is not valid." };
    }
    const id = nextId();
    const offset = index * 16;
    if (entry.kind === "text") {
      if (typeof entry.text !== "string" || entry.text.length === 0) {
        return { ok: false, code: "INVALID_ENTRY", message: "The text in the clipboard is empty." };
      }
      textCount += 1;
      const textBody: TextBody = {
        characters: entry.text,
        font_size: 16,
        font_id: PINNED_FONT_ID,
      };
      const textErr = validateTextBody(textBody);
      if (textErr) return { ok: false, code: "INVALID_ENTRY", message: textErr.message };
      const node: Node = {
        id,
        kind: "text",
        name: entry.name || `${labels.text} ${textCount}`,
        parent_id: targetParentId === null ? null : cloneId(targetParentId),
        children: [],
        visible: true,
        locked: false,
        geometry: {
          x: base.x + offset,
          y: base.y + offset,
          width: entry.width,
          height: entry.height,
          rotation: 0,
        },
        layout: { kind: "none" },
        size_mode: ["fixed", "fixed"],
        min: [0, 0],
        max: [10000, 10000],
        paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
        asset_ref: null,
        component_ref: null,
        overrides: {},
        semantic_role: null,
        text: textBody,
      };
      operations.push({ kind: "CreateNode", node, page_id: cloneId(page.id) });
      rootIds.push(cloneId(id));
      order.push("text");
      continue;
    }
    if (!entry.sha256 || !entry.bytes) {
      return { ok: false, code: "INVALID_ENTRY", message: "The content of the asset is missing." };
    }
    imageCount += 1;
    const node: Node = {
      id,
      kind: "image",
      name: entry.name || (entry.kind === "svg" ? `SVG ${imageCount}` : `${labels.image} ${imageCount}`),
      parent_id: targetParentId === null ? null : cloneId(targetParentId),
      children: [],
      visible: true,
      locked: false,
      geometry: {
        x: base.x + offset,
        y: base.y + offset,
        width: entry.width,
        height: entry.height,
        rotation: 0,
      },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [10000, 10000],
      paint: { kind: "none" },
      asset_ref: entry.sha256,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    };
    operations.push({ kind: "CreateNode", node, page_id: cloneId(page.id) });
    rootIds.push(cloneId(id));
    order.push(entry.kind);
    if (!existingHashes.has(entry.sha256) && !assets[entry.sha256]) {
      assets[entry.sha256] = {
        sha256: entry.sha256,
        mime_type: entry.mime_type,
        byte_size: entry.bytes.byteLength,
        dimensions: { width: entry.width, height: entry.height },
      };
      assetBytes[entry.sha256] = deepClone(entry.bytes);
    }
  }

  const moving = [...new Set(options.entries.flatMap((entry) =>
    entry.mime_type === "image/gif" && entry.bytes && gifInfo(entry.bytes)?.frames && gifInfo(entry.bytes)!.frames >= 2 ? [entry.sha256] : [],
  ))].filter((hash) => hash !== undefined);
  if (moving.length > 0) operations.push({ kind: "SetAnimatedPictures", add: moving });
  return {
    ok: true,
    operations,
    root_ids: rootIds,
    assets,
    asset_bytes: assetBytes,
    order,
  };
}

/** Re-export for callers that build a manifest alongside clipboard assets. */
export function buildClipboardAssetManifest(
  assets: Record<string, AssetEntry>,
): AssetManifest {
  return { assets: deepClone(assets) };
}
