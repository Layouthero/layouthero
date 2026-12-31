// What uses a file of a project font: the layers and text styles that are drawn with it, also through a
// variable or a range of a text. Mirrors `font_uses` in benchmarks/native/core/src/project_fonts.rs.

import type { Component, Document, Node, Token } from "./index";
import { parseProjectFace, projectFace, type ProjectFace, type ProjectFont } from "./projectFonts";
import type { DeepReadonly } from "./snapshot";
import { baseFace, runFace, runsOf, type BaseFace, type StyledRange } from "./textRuns";
import { boundNode, type ResolvedValues } from "./variables";
import type { ModeChoice } from "./modes";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export interface FontUses {
  /** Layers that name the file: on a page, in a component or in a published release of one. */
  layers: { id: string; name: string }[];
  /** Text styles that are drawn with the file. */
  styles: { id: string; name: string }[];
}

/** Whether anything in `value` is a face id of the file `sha256`. */
function holdsFace(value: unknown, sha256: string): boolean {
  if (typeof value === "string") return parseProjectFace(value)?.sha256 === sha256;
  if (Array.isArray(value)) return value.some((entry) => holdsFace(entry, sha256));
  return isRecord(value) && Object.values(value).some((entry) => holdsFace(entry, sha256));
}

type StyleFace = { font_family: string; font_weight: number };

const styleFaceOf = (value: unknown): StyleFace | null =>
  isRecord(value) && typeof value.font_family === "string" && typeof value.font_weight === "number"
    ? { font_family: value.font_family, font_weight: value.font_weight }
    : null;

/** The token `id` and every token it refers to, by itself, in a theme or in a mode of its collection. */
function reachable(id: string, tokens: DeepReadonly<Token[]>): DeepReadonly<Token>[] {
  const found = new Map<string, DeepReadonly<Token>>();
  const next = [id];
  const follow = (entry: unknown): void => {
    if (isRecord(entry) && typeof entry.alias === "string") next.push(entry.alias);
  };
  while (next.length > 0) {
    const at = next.pop()!;
    const token = found.has(at) ? undefined : tokens.find((entry) => entry.id.value === at);
    if (!token) continue;
    found.set(at, token);
    if (token.alias) next.push(token.alias.value);
    Object.values(token.modes ?? {}).forEach(follow);
    for (const entry of Object.values(token.mode_values ?? {})) {
      follow(entry);
      Object.values(entry.modes ?? {}).forEach(follow);
    }
  }
  return [...found.values()];
}

/** What a token holds of its own: in either theme, and in every mode of its collection. */
function valuesOf(token: DeepReadonly<Token>): unknown[] {
  const own = [...(token.alias ? [] : [token.value]), ...Object.values(token.modes ?? {})];
  const inModes = Object.values(token.mode_values ?? {}).flatMap((entry) => [...(entry.alias ? [] : [entry.value]), ...Object.values(entry.modes ?? {})]);
  return [...own, ...inModes];
}

/** The family and weight the text style of a layer gives, in every mode; `[null]` when it has none. */
function layerStyles(node: Record<string, unknown>, tokens: DeepReadonly<Token[]>): (StyleFace | null)[] {
  const overrides = isRecord(node.overrides) ? node.overrides : {};
  const local = styleFaceOf(overrides.typography);
  if (local) return [local];
  const bound = overrides["token_bindings.typography"];
  const binding = isRecord(node.token_bindings) ? node.token_bindings.typography : null;
  let id = isRecord(bound) && typeof bound.token_id === "string" ? bound.token_id : isRecord(binding) ? binding.value : undefined;
  const styles = typeof id === "string" ? reachable(id, tokens).flatMap(valuesOf).flatMap((value) => styleFaceOf(value) ?? []) : [];
  return styles.length > 0 ? styles : [null];
}

/**
 * The files the ranges in `values` are drawn with. A range names a family, a weight or an italic, so it is read
 * against the text of its layer. A range that an override or a property writes lies in no layer of its own and is
 * read against every layer seen.
 */
function rangeFiles(fonts: readonly ProjectFont[] | undefined, values: unknown, tokens: DeepReadonly<Token[]>): Set<string> {
  const found = new Set<string>();
  const bases: BaseFace[] = [baseFace({}, null, fonts)];
  const loose: StyledRange[] = [];
  const read = (runs: StyledRange[], base: BaseFace): void => {
    for (const run of runs) {
      const face = parseProjectFace(runFace(run, base, fonts).face?.id);
      if (face) found.add(face.sha256);
    }
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isRecord(value)) return;
    if (isRecord(value.overrides) && isRecord(value.text)) {
      for (const style of layerStyles(value, tokens)) {
        const base = baseFace(value.text as { font_id?: string }, style, fonts);
        bases.push(base);
        read(runsOf(value.text), base);
      }
      for (const [key, entry] of Object.entries(value)) if (key !== "text") walk(entry);
      return;
    }
    if (typeof value.characters === "string") loose.push(...runsOf(value));
    Object.values(value).forEach(walk);
  };
  walk(values);
  for (const base of bases) read(loose, base);
  return found;
}

/** `token_bindings.font_family`, also behind the path of a layer of a component. */
const FACE_BINDING = /^(?:(.*)[./])?token_bindings\.(font_family|font_weight)$/;

/**
 * The files that a family or a weight from a variable draws, in either theme: of the layers in `values`, and of
 * what an instance or a variant there sets on a layer. Such a setting lies in no layer of its own and is read
 * against every layer of `values` and of `under`, and against a text that states no face.
 */
function boundFiles(
  fonts: readonly ProjectFont[] | undefined,
  values: unknown,
  tokens: DeepReadonly<Token[]>,
  under: DeepReadonly<Node[]> = [],
): Set<string> {
  const layers: Node[] = [];
  const set: Record<string, { value: string }>[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!isRecord(value)) return;
    if (isRecord(value.text) && isRecord(value.overrides)) layers.push(value as unknown as Node);
    const groups = new Map<string, Record<string, { value: string }>>();
    for (const [key, entry] of Object.entries(value)) {
      const [, path = "", property] = FACE_BINDING.exec(key) ?? [];
      if (property && isRecord(entry) && typeof entry.token_id === "string") {
        groups.set(path, { ...groups.get(path), [property]: { value: entry.token_id } });
      }
    }
    set.push(...groups.values());
    Object.values(value).forEach(walk);
  };
  walk(values);

  const bound = layers.filter((layer) => layer.token_bindings?.font_family || layer.token_bindings?.font_weight);
  const bare = { kind: "text", overrides: {}, text: { characters: "", font_size: 14, font_id: "" } } as unknown as Node;
  const candidates = [
    ...bound,
    ...set.flatMap((bindings) => [bare, ...layers, ...(under as Node[]).filter((layer) => layer.text)].map(
      (layer): Node => ({ ...layer, overrides: {}, token_bindings: { ...layer.token_bindings, ...bindings } }),
    )),
  ];
  const found = new Set<string>();
  if (candidates.length === 0) return found;
  const document = { tokens, fonts } as unknown as Document;
  for (const theme of ["light", "dark"] as const) {
    const caches = new Map<string, ResolvedValues>();
    for (const candidate of candidates) {
      // The family and the weight may follow different collections: every mode of one with every mode of the other.
      for (const choice of modeChoices(candidate, tokens)) {
        const key = JSON.stringify(choice);
        const cache: ResolvedValues = caches.get(key) ?? new Map();
        caches.set(key, cache);
        const face = parseProjectFace(boundNode(document, candidate, theme, cache, choice).text?.font_id);
        if (face) found.add(face.sha256);
      }
    }
  }
  return found;
}

/** Every mode the variables of the face of `layer` have a value in, one for each of their collections. */
function modeChoices(layer: Node, tokens: DeepReadonly<Token[]>): ModeChoice[] {
  const modes = new Map<string, Set<string>>();
  for (const bound of [layer.token_bindings?.font_family, layer.token_bindings?.font_weight]) {
    for (const token of bound ? reachable(bound.value, tokens) : []) {
      if (!token.collection) continue;
      const of = modes.get(token.collection.value) ?? new Set<string>();
      Object.keys(token.mode_values ?? {}).forEach((mode) => of.add(mode));
      modes.set(token.collection.value, of);
    }
  }
  return [...modes].reduce<ModeChoice[]>(
    (choices, [collection, of]) => choices.flatMap((choice) => [choice, ...[...of].map((mode) => ({ ...choice, [collection]: mode }))]),
    [{}],
  );
}

/**
 * The files something in `values` names, by a face id or by a range of a text, and those the text styles among
 * `tokens` are drawn with. `known` are the text styles a layer of `values` may be bound to.
 */
export function namedFontFiles(
  fonts: readonly ProjectFont[] | undefined,
  values: unknown,
  tokens: DeepReadonly<Token[]>,
  known: DeepReadonly<Token[]> = tokens,
): string[] {
  const found = new Set([...rangeFiles(fonts, values, known), ...boundFiles(fonts, values, known)]);
  const walk = (value: unknown): void => {
    const face = typeof value === "string" ? parseProjectFace(value) : undefined;
    if (face) found.add(face.sha256);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (isRecord(value)) Object.values(value).forEach(walk);
  };
  walk(values);
  for (const token of tokens) {
    for (const face of styleFaces(fonts, token)) found.add(parseProjectFace(face.id)!.sha256);
  }
  return [...found];
}

/** The project faces a text style is drawn with, in its default mode and in the others. */
function styleFaces(fonts: readonly ProjectFont[] | undefined, token: DeepReadonly<Token>): ProjectFace[] {
  if (token.kind.kind !== "typography") return [];
  const inModes = Object.values(token.mode_values ?? {}).flatMap((entry) => [...(entry.alias ? [] : [entry.value]), ...Object.values(entry.modes ?? {})]);
  return [token.value, ...Object.values(token.modes ?? {}), ...inModes].flatMap((value) => {
    if (!isRecord(value) || typeof value.font_family !== "string" || typeof value.font_weight !== "number") return [];
    return projectFace(fonts, value.font_family, value.font_weight) ?? [];
  });
}

/** What would stop being drawn as it is if the file were removed. */
export function fontUses(document: DeepReadonly<Document>, sha256: string): FontUses {
  const layers = new Map<string, string>();
  const styles = new Map<string, string>();
  const fonts = document.fonts as ProjectFont[] | undefined;
  /** The layers of the component a layer is an instance of, in the version it is drawn from. */
  const under = (node: DeepReadonly<Node>): DeepReadonly<Node[]> =>
    [...document.components, ...(document.library?.releases ?? []).flatMap((release) => release.components)]
      .filter((component) => component.id.value === node.component_ref?.value)
      .flatMap((component) => component.nodes);
  const nodes = (list: DeepReadonly<Node[]>): void => {
    for (const node of list) {
      if (holdsFace(node.text?.font_id, sha256) || holdsFace(node.overrides, sha256) || holdsFace(node.width_overrides, sha256) || rangeFiles(fonts, node, document.tokens).has(sha256) || boundFiles(fonts, node, document.tokens, under(node)).has(sha256)) {
        layers.set(node.id.value, node.name);
      }
    }
  };
  const components = (list: DeepReadonly<Component[]>): void => {
    for (const component of list) {
      nodes(component.nodes);
      // A variant or a property default names a face for the whole component, its ranges against its layers.
      const layersUnderneath = component.nodes.map((node) => ({ ...node, text: node.text ? { ...node.text, runs: undefined } : node.text }));
      const written = [layersUnderneath, component.variants, component.properties];
      if (holdsFace(component.variants, sha256) || holdsFace(component.properties, sha256) || rangeFiles(fonts, written, document.tokens).has(sha256) || boundFiles(fonts, [component.variants, component.properties], document.tokens, component.nodes).has(sha256)) {
        layers.set(component.id.value, component.name);
      }
    }
  };
  for (const page of document.manifest.pages) nodes(page.nodes);
  components(document.components);
  for (const release of document.library?.releases ?? []) components(release.components);
  for (const token of document.tokens) {
    if (styleFaces(document.fonts as ProjectFont[] | undefined, token).some((face) => parseProjectFace(face.id)!.sha256 === sha256)) {
      styles.set(token.id.value, token.name);
    }
  }
  const entries = (map: Map<string, string>) => [...map].map(([id, name]) => ({ id, name }));
  return { layers: entries(layers), styles: entries(styles) };
}
