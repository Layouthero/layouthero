// V5-F05 (0.3.2): modes of a collection, the values a token has in them, and the mode a layer or a page names
// (`tokens.modes.2`). Mirrors `modes.rs`.

import { isValidId, ValidationError, type Document, type Id, type Node, type Page, type Token } from "./index";
import { effectiveModeAlias, parseModeAlias, parseTypedTokenValue, tierAliasError, type ArtworkTheme, type TokenModes } from "./tokens";

export const MAX_MODES_PER_COLLECTION = 128;

export interface TokenMode {
  id: string;
  name: string;
}

/** What a token holds in a mode that is not the default one: the same three things the token holds for the default. */
export interface ModeValue {
  value?: unknown;
  alias?: string;
  modes?: TokenModes;
}

/** Collection id to mode id. */
export type ModeMap = Record<string, string>;
/** The modes in force at one place: only those that are not the default. */
export type ModeChoice = Readonly<ModeMap>;

type Collections = NonNullable<Document["token_collections"]>;

export const defaultModeId = (collection: Collections[number]): string | null => collection.default_mode ?? collection.modes?.[0]?.id ?? null;

/** What holds at a place: the maps from the outermost (the page) to the layer itself, the nearest one winning. */
export function modeChoice(collections: Collections, ...maps: ReadonlyArray<ModeMap | null | undefined>): ModeChoice {
  const named = Object.assign({}, ...maps.map((map) => map ?? {})) as ModeMap;
  const choice: ModeMap = {};
  for (const collection of collections) {
    const mode = named[collection.id.value];
    if (mode !== undefined && mode !== defaultModeId(collection) && collection.modes?.some((entry) => entry.id === mode)) choice[collection.id.value] = mode;
  }
  return choice;
}

/**
 * For a copy of a layer that stands in no page, such as a layer of a resolved instance: every map that holds at it,
 * merged. Kept beside the copy, so that it is never saved and never follows the layer into the document.
 */
const inForce = new WeakMap<Node, ModeMap>();

/** A copy of `from` stands where `from` does. */
export function keepModes(from: Node, to: Node): void {
  const carried = inForce.get(from);
  if (carried && from !== to) inForce.set(to, carried);
}

/** A copy of a layer of a component as if it stood in this layer or on this page: the modes in force there hold for it. */
export function standingIn(document: Pick<Document, "manifest" | "components" | "token_collections">, node: Node, place: Node | Page): Node {
  if (!document.token_collections?.some((collection) => collection.modes)) return node;
  const outside = "nodes" in place ? [place.modes] : modeMapsAt(document, place);
  const copy = { ...node };
  inForce.set(copy, Object.assign({}, ...outside.map((map) => map ?? {}), node.modes ?? {}) as ModeMap);
  return copy;
}

/** The maps that hold at a layer, from the page to the layer itself. */
export function modeMapsAt(document: Pick<Document, "manifest" | "components">, node: Node): Array<ModeMap | null | undefined> {
  const carried = inForce.get(node);
  if (carried) return [carried];
  const holders: ReadonlyArray<{ nodes: readonly Node[]; modes?: ModeMap | null }> = [...document.manifest.pages, ...(document.components ?? [])];
  for (const holder of holders) {
    if (!layerById(holder.nodes, node.id.value)) continue;
    const maps = [node.modes];
    // The layer may be a copy with values of its own, so the walk starts at the one given.
    let parent = node.parent_id;
    for (let steps = 0; parent && steps < holder.nodes.length; steps++) {
      const at = layerById(holder.nodes, parent.value);
      if (!at) break;
      maps.push(at.modes);
      parent = at.parent_id;
    }
    return [holder.modes, ...maps.reverse()];
  }
  return [node.modes];
}

const indexes = new WeakMap<readonly Node[], Map<string, Node>>();

/** One index for each list of layers, made again when the list has grown or shrunk. */
function layerById(nodes: readonly Node[], id: string): Node | undefined {
  let index = indexes.get(nodes);
  if (!index || index.size !== nodes.length) {
    index = new Map(nodes.map((node) => [node.id.value, node]));
    indexes.set(nodes, index);
  }
  return index.get(id);
}

const NO_CHOICE: ModeChoice = {};

/** The modes in force at a layer. Costs nothing for a document without modes. */
export function modesAt(document: Pick<Document, "manifest" | "components" | "token_collections">, node: Node): ModeChoice {
  const collections = document.token_collections;
  if (!collections?.some((collection) => collection.modes)) return NO_CHOICE;
  return modeChoice(collections, ...modeMapsAt(document, node));
}

/**
 * For the copies an instance is made of: the modes in force at each, the instance's place being outside them. The
 * second function marks what is made from a copy.
 */
export function instanceModes(
  document: Pick<Document, "manifest" | "components" | "token_collections">,
  instance: Node,
  clones: readonly Node[],
): (clone: Node) => { choice: ModeChoice; keep: (made: Node) => void } {
  const collections = document.token_collections;
  if (!collections?.some((collection) => collection.modes)) return () => ({ choice: NO_CHOICE, keep: () => {} });
  const outside = modeMapsAt(document, instance);
  return (clone) => {
    const inside = [clone.modes];
    let parent = clone.parent_id;
    for (let steps = 0; parent && steps < clones.length; steps++) {
      const at = layerById(clones, parent.value);
      if (!at) break;
      inside.push(at.modes);
      parent = at.parent_id;
    }
    const merged = Object.assign({}, ...[...outside, ...inside.reverse()].map((map) => map ?? {})) as ModeMap;
    return { choice: modeChoice(collections, merged), keep: (made) => void inForce.set(made, merged) };
  };
}

/**
 * The collections whose mode can change what a token gives, through its own values or through the tokens it refers
 * to in any mode or theme. In the order of the collections.
 */
export function tokenCollections(document: Pick<Document, "tokens" | "token_collections">, tokenId: string): string[] {
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const found = new Set<string>();
  const seen = new Set<string>();
  const next = [tokenId];
  while (next.length > 0) {
    const id = next.pop()!;
    const token = tokens.get(id);
    if (!token || seen.has(id)) continue;
    seen.add(id);
    const inModes = Object.values(token.mode_values ?? {});
    if (token.collection && inModes.length > 0) found.add(token.collection.value);
    const themed = [token.modes, ...inModes.map((entry) => entry.modes)].flatMap((modes) => [modes?.light, modes?.dark]);
    for (const value of themed) {
      const alias = parseModeAlias(value);
      if (alias?.ok) next.push(alias.id.value);
    }
    if (token.alias) next.push(token.alias.value);
    for (const entry of inModes) if (entry.alias !== undefined) next.push(entry.alias);
  }
  return (document.token_collections ?? []).map((collection) => collection.id.value).filter((id) => found.has(id));
}

/** A short text that two equal choices share; empty for the default modes. */
export const modeKey = (choice: ModeChoice): string => Object.keys(choice).sort().map((id) => `${id}=${choice[id]}`).join(",");

/**
 * The token as it is in the chosen modes, for one theme: the mode's theme entry, else its value or reference, else
 * what the default mode gives. The token itself where the mode says nothing.
 */
export function tokenInMode(token: Token, choice: ModeChoice, theme: ArtworkTheme): Token {
  const mode = token.collection ? choice[token.collection.value] : undefined;
  const entry = mode === undefined ? undefined : token.mode_values?.[mode];
  if (!entry) return token;
  const themed = entry.modes?.[theme];
  if (themed !== undefined && themed !== null) return { ...token, modes: { [theme]: themed } };
  if (entry.alias !== undefined) return { ...token, alias: { value: entry.alias }, modes: null };
  if (entry.value !== undefined && entry.value !== null) return { ...token, value: entry.value, alias: null, modes: null };
  return token;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isName = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** The shape of a map of collections to modes, as it stands in a file. */
export const modeMapShapeError = (raw: unknown): string | null =>
  isRecord(raw) && Object.values(raw).every((mode) => typeof mode === "string") ? null : "must give a mode id for each collection id";

export function modeListShapeError(raw: unknown): string | null {
  if (!Array.isArray(raw) || !raw.every((mode) => isRecord(mode) && typeof mode.id === "string" && typeof mode.name === "string")) return "must be a list of modes with an id and a name";
  return null;
}

export function modeValuesShapeError(raw: unknown): string | null {
  const fits = (entry: unknown): boolean =>
    isRecord(entry) && (entry.alias === undefined || typeof entry.alias === "string") && (entry.modes === undefined || isRecord(entry.modes));
  return isRecord(raw) && Object.values(raw).every(fits) ? null : "must give a value, a reference or theme values for each mode id";
}

const invalid = (message: string, id: string) => new ValidationError("INVALID_FORMAT", message, { id });

/** What the modes of a document must satisfy. */
export function validateModes(document: Pick<Document, "tokens" | "token_collections" | "manifest" | "components">): ValidationError | null {
  const collections = new Map((document.token_collections ?? []).map((collection) => [collection.id.value, collection]));
  for (const [id, collection] of collections) {
    const modes = collection.modes ?? [];
    if (collection.modes !== undefined && modes.length === 0) return invalid(`Token collection '${collection.name}': a list of modes names at least one`, id);
    if (modes.length > MAX_MODES_PER_COLLECTION) return invalid(`Token collection '${collection.name}' has more than ${MAX_MODES_PER_COLLECTION} modes`, id);
    if (!modes.every((mode) => isValidId(mode.id) && isName(mode.name))) return invalid(`Token collection '${collection.name}': every mode needs an id and a name`, id);
    if (new Set(modes.map((mode) => mode.id)).size !== modes.length || new Set(modes.map((mode) => mode.name)).size !== modes.length) {
      return invalid(`Token collection '${collection.name}' has two modes with one id or one name`, id);
    }
    if (collection.default_mode !== undefined && !modes.some((mode) => mode.id === collection.default_mode)) {
      return invalid(`Token collection '${collection.name}': its default mode '${collection.default_mode}' is not one of its modes`, id);
    }
  }

  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  for (const token of document.tokens) {
    const values = Object.entries(token.mode_values ?? {});
    if (values.length === 0) continue;
    const id = token.id.value;
    const collection = token.collection ? collections.get(token.collection.value) : undefined;
    for (const [mode, entry] of values) {
      const path = `token '${token.name}', mode '${mode}'`;
      if (!collection?.modes?.some((item) => item.id === mode)) return invalid(`Token '${token.name}': its collection has no mode '${mode}'`, id);
      if (mode === defaultModeId(collection)) return invalid(`Token '${token.name}': the values of the default mode are the token's own, not under '${mode}'`, id);
      const wrong = modeValueError(token, entry, tokens, path);
      if (wrong) return wrong;
    }
  }

  const placed: ReadonlyArray<{ id: Id; name: string; modes?: ModeMap | null }> = [
    ...document.manifest.pages,
    ...document.manifest.pages.flatMap((page): Node[] => page.nodes),
    ...document.components.flatMap((component) => component.nodes),
  ];
  for (const place of placed) {
    for (const [collectionId, mode] of Object.entries(place.modes ?? {})) {
      const collection = collections.get(collectionId);
      if (!collection?.modes?.length) return invalid(`'${place.name}' names a mode of the collection '${collectionId}', which has no modes`, place.id.value);
      if (!collection.modes.some((item) => item.id === mode)) return invalid(`'${place.name}': the collection '${collection.name}' has no mode '${mode}'`, place.id.value);
    }
  }
  return modeCycle(document.tokens, tokens);
}

/** The reference and the values of one mode, by the rules of the token's own. */
function modeValueError(token: Token, entry: ModeValue, tokens: ReadonlyMap<string, Token>, path: string): ValidationError | null {
  const id = token.id.value;
  const reference = (target: string, at: string): ValidationError | null => {
    const found = tokens.get(target);
    if (!found) return new ValidationError("UNKNOWN_ALIAS", `Unknown token alias ${target}`, { id: target });
    if (found.kind.kind !== token.kind.kind) {
      return new ValidationError("ALIAS_TYPE_MISMATCH", `Token alias ${id} (${token.kind.kind}) mismatches ${target} (${found.kind.kind})`, { id, targetId: target });
    }
    return tierAliasError(token, found, at);
  };
  const value = (raw: unknown, at: string): ValidationError | null => {
    const parsed = parseTypedTokenValue(token.kind.kind, raw, at);
    return parsed.ok ? null : new ValidationError("INVALID_FORMAT", `Token '${token.name}' ${parsed.error}`, { id, path: at });
  };
  if (entry.alias !== undefined) {
    const wrong = reference(entry.alias, path);
    if (wrong) return wrong;
  }
  if (entry.value !== undefined && entry.value !== null) {
    const wrong = value(entry.value, `${path}.value`);
    if (wrong) return wrong;
  }
  for (const theme of ["light", "dark"] as const) {
    const themed = entry.modes?.[theme];
    if (themed === undefined || themed === null) continue;
    const alias = parseModeAlias(themed);
    if (alias && !alias.ok) return invalid(`Token '${token.name}' (${path}.${theme}): ${alias.error}`, id);
    const wrong = alias ? reference(alias.id.value, `${path}.${theme}`) : value(themed, `${path}.${theme}`);
    if (wrong) return wrong;
  }
  return null;
}

/**
 * A circle of references in one theme, through the references of every mode together: simple to say, and it also
 * refuses a pair of modes that could never be in force at once.
 */
function modeCycle(list: readonly Token[], tokens: ReadonlyMap<string, Token>): ValidationError | null {
  if (!list.some((token) => token.mode_values)) return null;
  for (const theme of ["light", "dark"] as const) {
    const next = (token: Token): string[] => {
      const inModes = Object.keys(token.mode_values ?? {}).map((mode) => effectiveModeAlias(tokenInMode(token, { [token.collection!.value]: mode }, theme), theme));
      return [effectiveModeAlias(token, theme), ...inModes].flatMap((target) => (target ? [target.value] : []));
    };
    const done = new Set<string>();
    const path: string[] = [];
    const visit = (id: string): string | null => {
      if (done.has(id)) return null;
      if (path.includes(id)) return id;
      path.push(id);
      const token = tokens.get(id);
      for (const target of token ? next(token) : []) {
        const again = visit(target);
        if (again !== null) return again;
      }
      path.pop();
      done.add(id);
      return null;
    };
    for (const token of list) {
      const again = visit(token.id.value);
      if (again !== null) {
        const names = [...path.slice(path.indexOf(again)), again].map((id) => tokens.get(id)?.name ?? id);
        return new ValidationError("ALIAS_CYCLE", `Token alias cycle involving ${again}: ${names.join(" → ")}`, { id: again, path: names });
      }
    }
  }
  return null;
}

/** Whether a raw page or layer names a mode. An empty map says nothing. */
export const nodeNamesModes = (place: Record<string, unknown>): boolean => isRecord(place.modes) && Object.keys(place.modes).length > 0;

/** Whether a raw document holds modes: on a collection, as values of a token, or named by a page or a layer. */
export function documentUsesModes(document: Record<string, unknown>): boolean {
  const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
  if (list(document.token_collections).some((collection) => collection.modes !== undefined || collection.default_mode !== undefined)) return true;
  if (list(document.tokens).some((token) => isRecord(token.mode_values) && Object.keys(token.mode_values).length > 0)) return true;
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  const pages = list(manifest.pages);
  const layers = [...pages, ...list(document.components)].flatMap((holder) => list(holder.nodes));
  return [...pages, ...layers].some(nodeNamesModes);
}

/** Every page and layer of the document that can name a mode. */
function places(document: Pick<Document, "manifest" | "components">): Array<{ id: Id; name: string; modes?: ModeMap | null }> {
  return [
    ...document.manifest.pages,
    ...document.manifest.pages.flatMap((page): Node[] => page.nodes),
    ...document.components.flatMap((component) => component.nodes),
  ];
}

/** Removing modes that pages or layers still name. */
export interface ModesInUse {
  modes: string[];
  names: string[];
  ids: string[];
  /** The published release whose layers name one. Releases are never patched, so nothing detaches them. */
  release?: string;
}

/** The first published release with a layer that `uses` says yes to, and those layers. */
export function releaseUsing(document: Pick<Document, "library">, uses: (node: Node) => boolean): { version: string; nodes: Node[] } | null {
  for (const release of document.library?.releases ?? []) {
    const nodes = release.components.flatMap((component) => component.nodes).filter(uses);
    if (nodes.length > 0) return { version: release.version, nodes };
  }
  return null;
}

/**
 * Takes the names of these modes of a collection off every page and layer. Without `detach` nothing is changed and
 * those that name one are returned.
 */
export function releaseModes(document: Pick<Document, "manifest" | "components" | "library">, collection: Collections[number], gone: ReadonlySet<string>, detach: boolean): ModesInUse | null {
  const id = collection.id.value;
  const inUse = (layers: ReadonlyArray<{ id: Id; name: string; modes?: ModeMap | null }>): ModesInUse => {
    const used = new Set(layers.map((layer) => layer.modes![id]!));
    return { modes: (collection.modes ?? []).filter((mode) => used.has(mode.id)).map((mode) => mode.name), names: layers.map((layer) => layer.name), ids: layers.map((layer) => layer.id.value) };
  };
  const published = releaseUsing(document, (node) => gone.has(node.modes?.[id] ?? ""));
  if (published) return { ...inUse(published.nodes), release: published.version };
  const naming = places(document).filter((place) => gone.has(place.modes?.[id] ?? ""));
  if (naming.length === 0) return null;
  if (!detach) return inUse(naming);
  for (const place of naming) {
    const rest = { ...place.modes };
    delete rest[id];
    if (Object.keys(rest).length > 0) place.modes = rest;
    else delete place.modes;
  }
  return null;
}

const ownValues = (token: Token): ModeValue => ({
  ...(token.value !== undefined && token.value !== null ? { value: token.value } : {}),
  ...(token.alias ? { alias: token.alias.value } : {}),
  ...(token.modes ? { modes: token.modes } : {}),
});

/** What a mode shows, written so that it no longer leans on the default for anything. */
function complete(entry: ModeValue, own: ModeValue): ModeValue {
  if (entry.alias !== undefined || (entry.value !== undefined && entry.value !== null)) return entry;
  const modes = { ...own.modes, ...entry.modes };
  return { ...own, ...(Object.keys(modes).length > 0 ? { modes } : {}) };
}

/**
 * Makes the values of `next` the token's own, and keeps what every other of `modes` shows: a mode without values of
 * its own has shown the old default's, which from now on it has to hold itself.
 */
function changeTokenDefault(token: Token, previous: string, next: string, modes: readonly string[]): void {
  const entry = token.mode_values?.[next];
  // Nothing of its own in the new default: the two look the same, and so does what follows the default.
  if (!entry) return;
  const own = ownValues(token);
  const values: Record<string, ModeValue> = {};
  for (const mode of modes) {
    if (mode === next) continue;
    const held = token.mode_values?.[mode];
    values[mode] = mode === previous || !held ? own : complete(held, own);
  }
  const whole = complete(entry, own);
  token.value = whole.value ?? token.value;
  token.alias = whole.alias !== undefined ? { value: whole.alias } : null;
  if (whole.modes && Object.keys(whole.modes).length > 0) token.modes = whole.modes;
  else delete token.modes;
  token.mode_values = values;
}

/**
 * A new list of modes, or another default, for a collection of `document` (changed in place). Every mode that stays
 * shows what it showed. The default stays the same mode unless it is changed or removed.
 */
export function changeModes(
  document: Pick<Document, "manifest" | "components" | "tokens" | "library">,
  collection: Collections[number],
  patch: { modes?: TokenMode[] | null; default_mode?: string | null },
  detach: boolean,
): ModesInUse | null {
  const before = collection.modes ?? [];
  const previous = defaultModeId(collection);
  const modes = patch.modes === undefined ? before : (patch.modes ?? []);
  const kept = new Set(modes.map((mode) => mode.id));
  const next = patch.default_mode ?? (previous !== null && kept.has(previous) ? previous : (modes[0]?.id ?? null));
  const gone = new Set(before.map((mode) => mode.id).filter((id) => !kept.has(id)));
  const used = releaseModes(document, collection, gone, detach);
  if (used) return used;

  const tokens = document.tokens.filter((token) => token.collection?.value === collection.id.value);
  // A default that is not among the modes is refused by the check of the document, so it moves no values.
  if (previous !== null && next !== null && previous !== next && kept.has(next)) {
    for (const token of tokens) changeTokenDefault(token, previous, next, [...new Set([...before.map((mode) => mode.id), ...kept])]);
  }
  for (const token of tokens) {
    if (!token.mode_values) continue;
    const rest = Object.fromEntries(Object.entries(token.mode_values).filter(([mode]) => !gone.has(mode)));
    if (Object.keys(rest).length > 0) token.mode_values = rest;
    else delete token.mode_values;
  }

  if (modes.length === 0) {
    delete collection.modes;
    delete collection.default_mode;
    return null;
  }
  collection.modes = modes.map(({ id, name }) => ({ id, name }));
  if (next === null || next === modes[0]!.id) delete collection.default_mode;
  else collection.default_mode = next;
  return null;
}

/**
 * The values of the modes for a token that goes to another collection: each under the mode of the same name. The
 * names of the modes that have no such place there are returned instead.
 */
export function modeValuesIn(
  token: Token,
  from: Collections[number] | undefined,
  to: Collections[number] | undefined,
): { values: Record<string, ModeValue> } | { missing: string[] } {
  const values: Record<string, ModeValue> = {};
  const missing: string[] = [];
  for (const [mode, entry] of Object.entries(token.mode_values ?? {})) {
    const name = from?.modes?.find((item) => item.id === mode)?.name ?? mode;
    const found = to?.modes?.find((item) => item.name === name);
    if (found && found.id !== defaultModeId(to!)) values[found.id] = entry;
    else missing.push(name);
  }
  return missing.length > 0 ? { missing } : { values };
}
