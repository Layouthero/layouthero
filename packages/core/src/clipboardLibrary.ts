// V5-F05 (0.3.2): what a copy of layers takes along of the token collections, their modes and the saved styles,
// and how a paste fits them into the target.

import type { Operation } from "./commands";
import { canonicalJson, createId, type Document, type Id, type Node, type Token } from "./index";
import { defaultModeId, type ModeMap } from "./modes";
import type { SavedStyle } from "./styles";
import { itemTokenIds, remapItemTokens } from "./surfaceTokens";
import { instanceValueUses } from "./instanceValues";
import type { TokenCollection } from "./tokenLibrary";

/** The styles the layers name, and the `values` that variants inside a component hold. */
export function namedStyles(document: Pick<Document, "styles">, nodes: readonly Node[], values: readonly Record<string, unknown>[] = []): SavedStyle[] {
  const named = new Set<string>(values.flatMap((entry) => instanceValueUses(entry).styles));
  for (const node of nodes) {
    if (node.style) named.add(node.style);
    if (node.effect_style) named.add(node.effect_style);
    for (const id of instanceValueUses(node.overrides).styles) named.add(id);
  }
  return (document.styles ?? []).filter((style) => named.has(style.id.value));
}

export const styleTokenIds = (styles: readonly SavedStyle[]): string[] =>
  styles.flatMap((style) => itemTokenIds({ fills: style.fills, strokes: style.strokes, shadows: style.shadows }));

/** The collections that the tokens stand in or that the layers name a mode of. */
export function leanedOnCollections(document: Pick<Document, "token_collections">, tokens: readonly Token[], nodes: readonly Node[]): TokenCollection[] {
  const used = new Set([...tokens.map((token) => token.collection?.value), ...nodes.flatMap((node) => Object.keys(node.modes ?? {}))]);
  return (document.token_collections ?? []).filter((collection) => used.has(collection.id.value));
}

/** Other tokens that the values of the modes refer to. */
export function modeAliases(token: Token): string[] {
  return Object.values(token.mode_values ?? {}).flatMap((entry) =>
    [entry.alias, ...(["light", "dark"] as const).map((theme) => (entry.modes?.[theme] as { alias?: unknown } | undefined)?.alias)].filter(
      (id): id is string => typeof id === "string",
    ),
  );
}

/** `name`, or a name a paste gives a copy of what is called so: a copy made earlier is found again under it. */
export function sameOrCopy(name: string, of: string, copyName: (name: string, used: ReadonlySet<string>) => string): boolean {
  const first = copyName(of, new Set());
  return name === of || name === first || (name.startsWith(`${first} `) && /^\d+$/.test(name.slice(first.length + 1)));
}

export interface FittedCollections {
  /** The target's ids of the modes a copied token's collection had; undefined when it is in none. */
  sourceModes(token: Token): ReadonlySet<string> | undefined;
  /** A copied token as it goes into the target: its collection and the ids of its modes are the target's. */
  token(token: Token): Token;
  /** The modes a pasted layer names, with the target's ids. */
  modes(map: ModeMap | null | undefined): ModeMap | undefined;
  /** The collections that have to be made, of those the pasted tokens and layers use. */
  creations(tokens: readonly Token[], nodes: readonly Node[]): Operation[];
}

const modeNames = (collection: TokenCollection) => canonicalJson((collection.modes ?? []).map((mode) => mode.name).sort());
const defaultName = (collection: TokenCollection) => collection.modes?.find((mode) => mode.id === defaultModeId(collection))?.name ?? null;
/** The same list for a person: its name, the names of its modes and which of them is the default. */
const alike = (a: TokenCollection, b: TokenCollection) => a.name === b.name && modeNames(a) === modeNames(b) && defaultName(a) === defaultName(b);
/** Everything the source's layers can lean on is there: each of its modes, and the same one as the default. */
const holds = (target: TokenCollection, source: TokenCollection) =>
  !source.modes || (source.modes.every((mode) => target.modes?.some((item) => item.name === mode.name)) && defaultName(target) === defaultName(source));

export function fitCollections(
  document: Pick<Document, "token_collections">,
  copied: readonly TokenCollection[],
  sameDocument: boolean,
  taken: (id: string) => boolean,
  copyName: (name: string, used: ReadonlySet<string>) => string,
): FittedCollections {
  const here = document.token_collections ?? [];
  const names = new Set(here.map((collection) => collection.name));
  const ids = new Map<string, Id>();
  const modeIds = new Map<string, Map<string, string>>();
  const made = new Map<string, TokenCollection>();
  for (const source of copied) {
    const sameId = here.find((item) => item.id.value === source.id.value);
    const found = sameId && (sameDocument || holds(sameId, source))
      ? sameId
      : (here.find((item) => alike(item, source)) ?? here.find((item) => sameOrCopy(item.name, source.name, copyName) && holds(item, source)));
    let target = found;
    if (!target) {
      const id = taken(source.id.value) ? createId() : { value: source.id.value };
      target = { ...structuredClone(source), id, name: names.has(source.name) ? copyName(source.name, names) : source.name };
      names.add(target.name);
      made.set(target.id.value, target);
    }
    ids.set(source.id.value, target.id);
    const byName = new Map((target.modes ?? []).map((mode) => [mode.name, mode.id]));
    modeIds.set(
      source.id.value,
      new Map((source.modes ?? []).flatMap((mode): [string, string][] => {
        const id = target.modes?.some((item) => item.id === mode.id) && sameDocument ? mode.id : byName.get(mode.name);
        return id ? [[mode.id, id]] : [];
      })),
    );
  }
  const modes = (map: ModeMap | null | undefined): ModeMap | undefined => {
    const out: ModeMap = {};
    for (const [collection, mode] of Object.entries(map ?? {})) {
      const target = ids.get(collection);
      const id = modeIds.get(collection)?.get(mode);
      if (target && id) out[target.value] = id;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  return {
    modes,
    sourceModes: (token) => {
      const mapped = token.collection ? modeIds.get(token.collection.value) : undefined;
      return mapped && new Set(mapped.values());
    },
    token(token) {
      const collection = token.collection ? ids.get(token.collection.value) : undefined;
      const out: Token = { ...token };
      delete out.collection;
      delete out.mode_values;
      if (!collection) return out;
      out.collection = { value: collection.value };
      const values = Object.fromEntries(
        Object.entries(token.mode_values ?? {}).flatMap(([mode, entry]) => {
          const id = modeIds.get(token.collection!.value)?.get(mode);
          return id ? [[id, entry]] : [];
        }),
      );
      if (Object.keys(values).length > 0) out.mode_values = values;
      return out;
    },
    creations(tokens, nodes) {
      const used = new Set([...tokens.map((token) => token.collection?.value), ...nodes.flatMap((node) => Object.keys(node.modes ?? {}))]);
      return [...made.values()].filter((collection) => used.has(collection.id.value)).map((collection) => ({ kind: "CreateTokenCollection", collection }));
    },
  };
}

/** A token's mode values with the references of the pasted tokens. */
export function pointModeValues(token: Token, tokenIds: Readonly<Record<string, string>>): void {
  if (!token.mode_values) return;
  const to = (id: string) => tokenIds[id] ?? id;
  token.mode_values = Object.fromEntries(
    Object.entries(token.mode_values).map(([mode, entry]) => {
      const out = structuredClone(entry);
      if (out.alias !== undefined) out.alias = to(out.alias);
      for (const theme of ["light", "dark"] as const) {
        const themed = out.modes?.[theme] as { alias?: unknown } | undefined;
        if (typeof themed?.alias === "string") themed.alias = to(themed.alias);
      }
      return [mode, out];
    }),
  );
}

const content = (style: SavedStyle) => canonicalJson({ kind: style.kind, fills: style.fills ?? [], strokes: style.strokes ?? [], shadows: style.shadows ?? [], blur: style.blur ?? null, more_blur: style.more_blur ?? null, corners: style.corners ?? null });

/** The id of the target's style for each copied one, and the styles that have to be made. */
export function fitStyles(
  document: Pick<Document, "styles">,
  copied: readonly SavedStyle[],
  sameDocument: boolean,
  tokenIds: Readonly<Record<string, string>>,
  taken: (id: string) => boolean,
  copyName: (name: string, used: ReadonlySet<string>) => string,
): { ids: Map<string, string>; creations: Operation[] } {
  const here = document.styles ?? [];
  const names = new Set(here.map((style) => style.name));
  const ids = new Map<string, string>();
  const creations: Operation[] = [];
  for (const source of copied) {
    const incoming = structuredClone(source);
    remapItemTokens(incoming as never, (id) => tokenIds[id] ?? id);
    const sameId = here.find((style) => style.id.value === source.id.value && style.kind === source.kind);
    const same = (style: SavedStyle) => content(style) === content(incoming);
    const found = sameId && (sameDocument || same(sameId))
      ? sameId
      : (here.find((style) => style.name === source.name && same(style)) ?? here.find((style) => sameOrCopy(style.name, source.name, copyName) && same(style)));
    if (found) {
      ids.set(source.id.value, found.id.value);
      continue;
    }
    const id = taken(source.id.value) ? createId() : { value: source.id.value };
    const name = names.has(source.name) ? copyName(source.name, names) : source.name;
    names.add(name);
    ids.set(source.id.value, id.value);
    creations.push({ kind: "CreateStyle", style: { ...incoming, id, name } });
  }
  return { ids, creations };
}
