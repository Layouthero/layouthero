// Replace missing fonts: every family or face the document names that is neither bundled nor in the project,
// where it is used, and the operations that write another family in its place, as one batch. Published library
// releases stay as they are.

import { DocumentStore, createOwnerActor, type Operation, type TokenPatch } from "./commands";
import { findComponentProperty, parsePropertyPath, resolveInstance, resolveNestedOverridePath } from "./components";
import type { Component, Document, Id, ModeValue, Node, TextBody, Token } from "./index";
import { lettersMissing, type FontLetters } from "./fontFile";
import { parseProjectFace, projectFace, projectFaceOfId, type ProjectFont } from "./projectFonts";
import { baseFace, charLength, italicFamily, normalizeRuns, runFace, runsOf, type StyledRange } from "./textRuns";
import { BUNDLED_FACES, allFamilies, bundledFace, drawnFace, isInter, styleFamilyValue } from "./textWeight";
import { resolveNodeTypography, type ArtworkTheme, type TypographyValue } from "./tokens";
import { familyFace } from "./variableRanges";
import { boundNode } from "./variables";
import { canonicalJson } from "./index";

/** Where a missing name stands: what a person would open to see it. */
export type FontUseKind =
  /** The font of a layer on a page. */
  | "layer"
  /** A part of the text of a layer on a page. */
  | "range"
  /** A change an instance makes. */
  | "override"
  /** A layer of a component. */
  | "component"
  | "variant"
  /** The default of a component property. */
  | "default"
  | "style"
  /** A variable that holds a typeface. */
  | "variable";

export interface FontUse {
  kind: FontUseKind;
  /** The layer, component or token. */
  id: string;
  name: string;
}

export interface MissingFont {
  /** A family as the document writes it, or `font:<sha256>` for a font file that is not in the project. */
  name: string;
  uses: FontUse[];
}

export interface FontChoice {
  /** A name from `missingFonts`, in any spelling of its letters. */
  from: string;
  /** A bundled family or one of the project. */
  family: string;
}

/** A place a replacement cannot write, and why. */
export interface KeptUse extends FontUse {
  /** The name that stays. */
  from: string;
  reason: "locked" | "property_default";
}

export interface FontPlan {
  /** One batch. */
  operations: Operation[];
  kept: KeptUse[];
  /** Layers of the pages that are drawn with another face than before, in the light or the dark theme. */
  changedLayers: number;
  /** Parts of texts that ask for an italic (or an upright) the new family does not have. */
  uprightRanges: number;
  /** The text each new face gets to draw, for `lettersLacking`. */
  drawn: { family: string; face: string; characters: string }[];
}

export type FontPlanResult = { ok: true; plan: FontPlan } | { ok: false; error: string };

export interface LackingLetters {
  family: string;
  /** Letters the text uses that the font does not have. */
  missing: string[];
  /** Those of them that no bundled font has either: they are drawn as empty boxes. */
  boxes: string[];
  /** The file could not be read here, so nothing is known about its letters. */
  unchecked: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const BUNDLED_NAMES = new Set<string>(BUNDLED_FACES.map((face) => face.family.toLowerCase()));

/** A face id that names nothing the engine can draw. */
function faceMissing(id: string, fonts: readonly ProjectFont[] | undefined): boolean {
  return id !== "" && !bundledFace(id) && !projectFaceOfId(fonts, id);
}

/** A family name that is neither bundled nor in the project. */
function familyMissing(name: string, fonts: readonly ProjectFont[] | undefined): boolean {
  const family = name.trim();
  if (family === "" || isInter(family) || BUNDLED_NAMES.has(family.toLowerCase()) || bundledFace(family)) return false;
  return !projectFace(fonts, family, 400) && !projectFaceOfId(fonts, family);
}

/** What makes two spellings one name. */
function nameKey(name: string): string {
  const face = parseProjectFace(name);
  return face ? `font:${face.sha256}` : name.trim().toLowerCase();
}

interface Place extends FontUse {
  /** Set: no operation can write here. */
  fixed?: KeptUse["reason"];
  /** The locked layer of a component, to name it among what stays. */
  layer?: string;
  /** The layers the place is about: it is left alone when the caller may not see one of them. */
  about?: readonly string[];
}

/** Whether a layer is one the caller is told nothing of. */
export type UnseenLayer = (layerId: string) => boolean;

/** The layers a key of an override or a variant names, one for each step of its path. */
const layersOfKey = (key: string): string[] => key.split("/").map((step) => step.split(".")[0]!);

/** Says what stands in the place of a missing name; null: it stays. */
type Swap = (found: string, what: "face" | "family", place: Place) => string | null;

/** How each kind of place writes a family. */
interface Written {
  face(found: string): string;
  style(): string;
  family(): string;
}

function written(family: string, found: string, fonts: readonly ProjectFont[] | undefined): Written {
  const weight = parseProjectFace(found)?.weight ?? 400;
  return {
    face: () => familyFace(family, weight, fonts)!.id,
    style: () => styleFamilyValue(family, fonts),
    family: () => family,
  };
}

interface Walk {
  fonts: readonly ProjectFont[] | undefined;
  components: readonly Component[];
  swap: Swap;
  /** Rewritten parts that ask for an italic (or an upright) their new family does not have. */
  upright: number;
}

/** The text with its own font and the families of its parts swapped; null: nothing changed. */
function swapText(walk: Walk, text: TextBody, own: Place, part: Place): TextBody | null {
  let next: TextBody = text;
  if (typeof text.font_id === "string" && faceMissing(text.font_id, walk.fonts)) {
    const to = walk.swap(text.font_id, "face", own);
    if (to !== null) next = { ...next, font_id: to };
  }
  let changed = false;
  const runs = runsOf(text).map((run): StyledRange => {
    if (run.font_family === undefined || !familyMissing(run.font_family, walk.fonts)) return run;
    const to = walk.swap(run.font_family, "family", part);
    if (to === null) return run;
    changed = true;
    if (run.italic !== undefined && italicFamily(to, run.italic, walk.fonts) === undefined) walk.upright += 1;
    return { ...run, font_family: to };
  });
  if (changed) next = { ...next, runs: normalizeRuns(runs) };
  return next === text ? null : next;
}

function swapStyle(walk: Walk, value: unknown, place: Place): unknown {
  if (!isRecord(value) || typeof value.font_family !== "string" || !familyMissing(value.font_family, walk.fonts)) return null;
  const to = walk.swap(value.font_family, "family", place);
  return to === null ? null : { ...value, font_family: to };
}

/**
 * What a key of an override or of a variant writes: the part after its layer, or the target of its property.
 * A key with "/" writes into a component nested in `component`.
 */
function writtenBy(key: string, component: Component | undefined, components: readonly Component[]): "face" | "style" | "text" | null {
  if (key.includes("token_bindings.")) return null;
  let owner = component;
  let last = key;
  if (key.includes("/")) {
    const nested = component ? resolveNestedOverridePath(component, key, components) : undefined;
    // A path that leads nowhere is not drawn.
    if (!nested?.ok) return null;
    owner = nested.targetComponent;
    last = nested.finalKey;
  }
  const path = (owner ? findComponentProperty(owner, last)?.target : undefined) ?? last;
  if (path === "text.font_id" || path.endsWith(".text.font_id")) return "face";
  if (path === "typography" || path.endsWith(".typography")) return "style";
  return path === "text" || path.endsWith(".text") ? "text" : null;
}

/** The layer of `component` that a key of a variant writes into. */
function layerOfKey(key: string, component: Component): string | undefined {
  if (key.includes("/")) return key.slice(0, key.indexOf("/"));
  const parsed = parsePropertyPath(component, findComponentProperty(component, key)?.target ?? key);
  return parsed.ok ? parsed.targetNodeId.value : undefined;
}

/**
 * The overrides an instance of `component` still draws. One that the component no longer lets an instance change
 * stays stored, is not drawn, and would be refused if it were written again.
 */
function drawnOverrides(overrides: Record<string, unknown>, component: Component | undefined): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(overrides).filter(([key]) => key.includes("/") || (component !== undefined && (findComponentProperty(component, key) !== undefined || component.overrides_whitelist.includes(key)))),
  );
}

/** The values of overrides or of a variant of `component` with the missing names swapped; only the changed keys. */
function swapValues(walk: Walk, values: Record<string, unknown>, component: Component | undefined, placeOf: (key: string) => Place): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    const writes = writtenBy(key, component, walk.components);
    const place = placeOf(key);
    if (writes === "face" && typeof value === "string" && faceMissing(value, walk.fonts)) {
      const to = walk.swap(value, "face", place);
      if (to !== null) out[key] = to;
    } else if (writes === "style") {
      const next = swapStyle(walk, value, place);
      if (next !== null) out[key] = next;
    } else if (writes === "text" && isRecord(value)) {
      const next = swapText(walk, value as unknown as TextBody, place, place);
      if (next !== null) out[key] = next;
    }
  }
  return out;
}

/** The tokens a layer is bound to for its typeface, and those they stand for. */
function typefaceTokens(document: Document): Set<string> {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isRecord(value)) return;
    for (const [key, entry] of Object.entries(value)) {
      if (key === "token_bindings" && isRecord(entry) && isRecord(entry.font_family)) found.add(String(entry.font_family.value));
      else if (key.endsWith("token_bindings.font_family") && isRecord(entry)) found.add(String(entry.token_id ?? entry.value));
      else walk(entry);
    }
  };
  walk(document.manifest.pages);
  walk(document.components);
  // A set also walks what is added to it while it is walked: the tokens referred to, also from a mode.
  for (const id of found) {
    const token = document.tokens.find((entry) => entry.id.value === id);
    if (token?.alias) found.add(token.alias.value);
    for (const entry of Object.values(token?.mode_values ?? {})) if (entry.alias) found.add(entry.alias);
  }
  return found;
}

/** The value of a token, of its themes and of its modes with the missing names swapped; null: nothing changed. */
function swapToken(walk: Walk, token: Token, bound: () => Set<string>): Pick<TokenPatch, "value" | "modes" | "mode_values"> | null {
  const style = token.kind.kind === "typography";
  if (!style && token.kind.kind !== "font_family") {
    // A text variable holds a typeface only where a layer is bound to it for one. That is a walk over every layer, so
    // it is asked for only when the variable names a font that is not there.
    const inModes = Object.values(token.mode_values ?? {}).flatMap((entry) => [entry.value, ...Object.values(entry.modes ?? {})]);
    const names = [token.value, ...Object.values(token.modes ?? {}), ...inModes].some((value) => typeof value === "string" && familyMissing(value, walk.fonts));
    if (token.kind.kind !== "text" || !names || !bound().has(token.id.value)) return null;
  }
  const place: Place = { kind: style ? "style" : "variable", id: token.id.value, name: token.name };
  const one = (value: unknown): unknown => {
    if (style) return swapStyle(walk, value, place);
    if (typeof value !== "string" || !familyMissing(value, walk.fonts)) return null;
    return walk.swap(value, "family", place);
  };
  /** The values of the two themes with the names swapped; null: nothing changed. */
  const themes = (held: object | null | undefined): Record<string, unknown> | null => {
    const out: Record<string, unknown> = { ...held };
    let changed = false;
    for (const [theme, entry] of Object.entries(out)) {
      const next = one(entry);
      if (next === null) continue;
      out[theme] = next;
      changed = true;
    }
    return changed ? out : null;
  };
  const patch: Pick<TokenPatch, "value" | "modes" | "mode_values"> = {};
  // An alias shows the value of the token it names. What it holds in a mode of its own is its own.
  if (!token.alias) {
    const value = one(token.value);
    if (value !== null) patch.value = value;
    const modes = themes(token.modes);
    if (modes) patch.modes = modes;
  }
  const inModes: Record<string, ModeValue> = { ...token.mode_values };
  for (const [mode, entry] of Object.entries(inModes)) {
    const value = entry.alias ? null : one(entry.value);
    const modes = themes(entry.modes);
    if (value === null && !modes) continue;
    inModes[mode] = { ...entry, ...(value !== null ? { value } : {}), ...(modes ? { modes } : {}) };
    patch.mode_values = inModes;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The ids of the layers that are locked, or lie in a locked one. */
function locked(nodes: readonly Node[]): Set<string> {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const out = new Set<string>();
  for (const node of nodes) {
    const seen = new Set<string>();
    for (let at: Node | undefined = node; at && !seen.has(at.id.value); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
      seen.add(at.id.value);
      if (at.locked) {
        out.add(node.id.value);
        break;
      }
    }
  }
  return out;
}

/** Made at the first call, then kept. */
function lazy<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

/** A layer of a page as a place; whether it is locked is asked only where a missing name stands. */
class LayerPlace implements Place {
  readonly kind: FontUseKind;
  readonly id: string;
  readonly name: string;
  private readonly held: () => Set<string>;
  readonly about: readonly string[];
  constructor(kind: FontUseKind, node: Node, held: () => Set<string>, more: readonly string[] = []) {
    this.about = [node.id.value, ...more];
    this.kind = kind;
    this.id = node.id.value;
    this.name = node.name;
    this.held = held;
  }
  get fixed(): KeptUse["reason"] | undefined {
    return this.held().has(this.id) ? "locked" : undefined;
  }
}

/** Goes over every place of the document that names a font, and collects the operations of what `swap` changes. */
function walkDocument(document: Document, swap: Swap, unseen?: UnseenLayer): { operations: Operation[]; upright: number } {
  const seen: Swap = unseen ? (found, what, place) => (place.about?.some(unseen) ? null : swap(found, what, place)) : swap;
  const walk: Walk = { fonts: document.fonts, components: document.components, swap: seen, upright: 0 };
  const operations: Operation[] = [];
  const overridesOf = (node: Node): Record<string, unknown> => (node.kind === "instance" ? drawnOverrides(node.overrides, sourceOf(node)) : node.overrides);
  const sourceOf = (node: Node): Component | undefined => (node.component_ref ? document.components.find((entry) => entry.id.value === node.component_ref!.value) : undefined);

  for (const page of document.manifest.pages) {
    const held = lazy(() => locked(page.nodes));
    for (const node of page.nodes) {
      const place = (kind: FontUseKind): Place => new LayerPlace(kind, node, held);
      const text = node.text ? swapText(walk, node.text, place("layer"), place("range")) : null;
      const source = sourceOf(node);
      const changes = swapValues(walk, overridesOf(node), source, (key) => {
        const written = source ? layerOfKey(key, source) : undefined;
        return new LayerPlace("override", node, held, [...(written ? [written] : []), ...layersOfKey(key)]);
      });
      const keys = Object.keys(changes);
      if (node.kind === "instance") {
        for (const key of keys) operations.push({ kind: "SetOverride", instance_id: node.id, key, value: changes[key] });
        if (text) operations.push({ kind: "UpdateNode", id: node.id, patch: { text } });
      } else if (text || keys.length > 0) {
        operations.push({ kind: "UpdateNode", id: node.id, patch: { ...(text ? { text } : {}), ...(keys.length > 0 ? { overrides: { ...node.overrides, ...changes } } : {}) } });
      }
    }
  }

  for (const component of document.components) {
    const held = lazy(() => locked(component.nodes));
    // A locked layer of a component stays like one of a page, with what a variant writes into it.
    const place = (kind: FontUseKind, layer?: string): Place => {
      const stays = layer !== undefined && held().has(layer) ? component.nodes.find((node) => node.id.value === layer) : undefined;
      const about = [component.root_node_id.value, ...(layer === undefined ? [] : [layer])];
      return { kind, id: component.id.value, name: component.name, about, ...(stays ? { fixed: "locked" as const, layer: stays.name } : {}) };
    };
    const nodePatches: { id: Id; patch: { text?: TextBody; overrides?: Record<string, unknown> } }[] = [];
    for (const node of component.nodes) {
      const own = place("component", node.id.value);
      const text = node.text ? swapText(walk, node.text, own, own) : null;
      const changes = swapValues(walk, overridesOf(node), sourceOf(node), (key) => ({ ...own, about: [...own.about!, ...layersOfKey(key)] }));
      const overrides = Object.keys(changes).length > 0 ? { ...node.overrides, ...changes } : null;
      if (text || overrides) nodePatches.push({ id: node.id, patch: { ...(text ? { text } : {}), ...(overrides ? { overrides } : {}) } });
    }
    let variantsChanged = false;
    const variants = (component.variants ?? []).map((variant) => {
      const changes = swapValues(walk, variant.properties, component, (key) => {
        const at = place("variant", layerOfKey(key, component));
        return { ...at, about: [...at.about!, ...layersOfKey(key)] };
      });
      if (Object.keys(changes).length === 0) return variant;
      variantsChanged = true;
      return { ...variant, properties: { ...variant.properties, ...changes } };
    });
    // No operation writes a property, so its default is only reported.
    for (const property of component.properties ?? []) {
      const found = property.default;
      const target = property.target === undefined ? null : parsePropertyPath(component, property.target);
      if (typeof found === "string" && target?.ok && target.propName === "text.font_id" && faceMissing(found, walk.fonts) && findComponentProperty(component, property.name)) {
        walk.swap(found, "face", { ...place("default"), about: [component.root_node_id.value, target.targetNodeId.value], fixed: "property_default" });
      }
    }
    if (nodePatches.length > 0 || variantsChanged) {
      operations.push({ kind: "UpdateComponent", id: component.id, patch: { ...(nodePatches.length > 0 ? { node_patches: nodePatches } : {}), ...(variantsChanged ? { variants } : {}) } });
    }
  }

  const bound = lazy(() => typefaceTokens(document));
  for (const token of document.tokens) {
    const patch = swapToken(walk, token, bound);
    if (patch) operations.push({ kind: "UpdateToken", id: token.id, patch });
  }
  return { operations, upright: walk.upright };
}

/** Every family or face that is neither bundled nor in the project, each once, with the places that name it. */
export function missingFonts(document: Document, unseen?: UnseenLayer): MissingFont[] {
  const found = new Map<string, MissingFont>();
  const counted = new Set<string>();
  walkDocument(document, (name, _what, place) => {
    const key = nameKey(name);
    const entry = found.get(key) ?? { name: parseProjectFace(name) ? key : name.trim(), uses: [] };
    found.set(key, entry);
    const use = `${key}\n${place.kind}\n${place.id}`;
    if (!counted.has(use)) entry.uses.push({ kind: place.kind, id: place.id, name: place.name });
    counted.add(use);
    return null;
  }, unseen);
  return [...found.values()];
}

// ── What is drawn ────────────────────────────────────────────────────────────

const THEMES: readonly ArtworkTheme[] = ["light", "dark"];

interface Drawn {
  /** The characters of a layer. */
  characters: string[];
  /** The face of each; "": nothing draws it. */
  faces: string[];
}

function drawnText(document: Document, text: TextBody, typography: TypographyValue | null): Drawn {
  const characters = [...text.characters];
  const own = drawnFace(text, typography, document.fonts);
  const faces = characters.map(() => own?.id ?? "");
  // A layer whose own face is not there is not drawn at all.
  if (!own) return { characters, faces };
  const base = baseFace(text, typography, document.fonts);
  for (const run of runsOf(text)) {
    const face = runFace(run, base, document.fonts).face?.id;
    if (face) for (let at = run.start; at < Math.min(run.end, charLength(text.characters)); at += 1) faces[at] = face;
  }
  return { characters, faces };
}

/** What each text is drawn with: the layers of the pages, then the layers of the components. */
function drawnLayers(document: Document, theme: ArtworkTheme): { pages: Map<string, Drawn[]>; components: Map<string, Drawn[]> } {
  const pages = new Map<string, Drawn[]>();
  const components = new Map<string, Drawn[]>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind === "instance") {
        pages.set(
          node.id.value,
          resolveInstance(document, node, theme).resolved_nodes.flatMap((item) => (item.node.text ? drawnText(document, item.node.text, item.effective_typography) : [])),
        );
      } else if (node.text) {
        const seen = boundNode(document, node, theme);
        pages.set(node.id.value, [drawnText(document, seen.text!, resolveNodeTypography(document, node, theme))]);
      }
    }
  }
  for (const component of document.components) {
    for (const node of component.nodes) {
      if (node.text) components.set(`${component.id.value}/${node.id.value}`, [drawnText(document, node.text, resolveNodeTypography(document, node, theme))]);
    }
  }
  return { pages, components };
}

const facesOfDrawn = (list: readonly Drawn[]): string => list.map((drawn) => drawn.faces.join(",")).join(";");

/** How many layers of the pages change, and the letters that each of the new families gets to draw. */
function compare(before: Document, after: Document, families: ReadonlySet<string>, unseen?: UnseenLayer): Pick<FontPlan, "changedLayers" | "drawn"> {
  const changed = new Set<string>();
  const drawn = new Map<string, { family: string; face: string; letters: Set<string> }>();
  for (const theme of THEMES) {
    const was = drawnLayers(before, theme);
    const is = drawnLayers(after, theme);
    for (const [key, list] of is.pages) {
      if (!unseen?.(key) && facesOfDrawn(list) !== facesOfDrawn(was.pages.get(key) ?? [])) changed.add(key);
    }
    for (const [group, earlier] of [[is.pages, was.pages], [is.components, was.components]] as const) {
      for (const [key, list] of group) {
        // Nothing is said of the letters of a layer the caller does not see.
        if (unseen?.(key)) continue;
        list.forEach((now, index) => {
          now.faces.forEach((face, at) => {
            if (!face || face === earlier.get(key)?.[index]?.faces[at]) return;
            const family = bundledFace(face)?.family ?? projectFaceOfId(after.fonts, face)?.family;
            if (!family || !families.has(family)) return;
            const entry = drawn.get(face) ?? { family, face, letters: new Set<string>() };
            entry.letters.add(now.characters[at]!);
            drawn.set(face, entry);
          });
        });
      }
    }
  }
  return { changedLayers: changed.size, drawn: [...drawn.values()].map(({ family, face, letters }) => ({ family, face, characters: [...letters].join("") })) };
}

/** The document after the batch, or why it is refused. The document that was given stays. */
function applied(document: Document, operations: Operation[]): Document | string {
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
  return result.ok ? (store.getDocument() as Document) : result.error.message;
}

/** The batch that writes the chosen families in the place of the missing names, and what it changes. */
export function planFontReplacement(
  document: Document,
  choices: readonly FontChoice[],
  unseen?: UnseenLayer,
  read?: (document: Document) => Document,
): FontPlanResult {
  const reading = read?.(document) ?? document;
  const families = allFamilies(reading.fonts);
  const missing = new Set(missingFonts(reading, unseen).map((font) => nameKey(font.name)));
  const to = new Map<string, string>();
  for (const choice of choices) {
    const family = families.find((name) => name.toLowerCase() === choice.family.trim().toLowerCase());
    if (!family) return { ok: false, error: `there is no typeface named "${choice.family}" in the project` };
    if (!missing.has(nameKey(choice.from))) return { ok: false, error: `"${choice.from}" is not a missing font of this document` };
    to.set(nameKey(choice.from), family);
  }
  const kept: KeptUse[] = [];
  const replace = (trackKept: boolean): Swap => (found, what, place) => {
    const family = to.get(nameKey(found));
    if (family === undefined) return null;
    if (place.fixed) {
      const name = place.layer === undefined ? place.name : `${place.name} / ${place.layer}`;
      if (trackKept && !kept.some((use) => use.kind === place.kind && use.id === place.id && use.name === name)) {
        kept.push({ kind: place.kind, id: place.id, name, from: found, reason: place.fixed });
      }
      return null;
    }
    const as = written(family, found, document.fonts);
    if (what === "face") return as.face(found);
    return place.kind === "style" ? as.style() : as.family();
  };
  const { operations, upright } = walkDocument(reading, replace(true), unseen);
  if (read && operations.length > 0) {
    // The full design validates the batch. A patch assembled from the reading
    // must not overwrite fields it omitted, or carry them back in its payload.
    const whole = new Set(walkDocument(document, replace(false), unseen).operations.map(canonicalJson));
    if (operations.some((operation) => !whole.has(canonicalJson(operation)))) {
      return { ok: false, error: "This font change would rewrite values on a withheld layer." };
    }
  }
  const after = operations.length > 0 ? applied(document, operations) : document;
  if (typeof after === "string") return { ok: false, error: after };
  const shownAfter = after === document ? reading : read?.(after) ?? after;
  return { ok: true, plan: { operations, kept, uprightRanges: upright, ...compare(reading, shownAfter, new Set(to.values()), unseen) } };
}

const BUNDLED_REGULAR = BUNDLED_FACES.filter((face) => face.weight === 400).map((face) => face.id);

/** The faces whose letters `lettersLacking` asks about for this plan. */
export function facesToRead(plan: Pick<FontPlan, "drawn">): string[] {
  return plan.drawn.length === 0 ? [] : [...new Set([...plan.drawn.map((entry) => entry.face), ...BUNDLED_REGULAR])];
}

/**
 * The letters the text uses that a new font does not have. `lettersOf` gives the character map of a face;
 * undefined: its file is not at hand.
 */
export function lettersLacking(plan: Pick<FontPlan, "drawn">, lettersOf: (face: string) => FontLetters | undefined): LackingLetters[] {
  const bundled = BUNDLED_REGULAR.map(lettersOf);
  const families = new Map<string, LackingLetters>();
  for (const { family, face, characters } of plan.drawn) {
    const entry = families.get(family) ?? { family, missing: [], boxes: [], unchecked: false };
    families.set(family, entry);
    const letters = lettersOf(face);
    if (!letters) {
      entry.unchecked = true;
      continue;
    }
    for (const letter of lettersMissing(letters, characters)) {
      if (entry.missing.includes(letter)) continue;
      entry.missing.push(letter);
      // Only with every bundled font read is it known that none has the letter.
      if (bundled.every((other) => other && !other(letter.codePointAt(0)!))) entry.boxes.push(letter);
    }
  }
  return [...families.values()].filter((entry) => entry.missing.length > 0 || entry.unchecked);
}
