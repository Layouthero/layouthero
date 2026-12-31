// V5-F05 (0.3.1): the one list of all tokens: what stands in it under which heading, who uses a token,
// and the changes of many tokens at once, each of them one undo step.

import {
  DocumentStore,
  createId,
  itemTokenUses,
  scopeAllows,
  scopeOfBinding,
  tokenValueId,
  scopesOfKind,
  type Document,
  type Id,
  type Node,
  type Operation,
  type Token,
  type TokenBindingProperty,
  type TokenCollection,
  type TokenScope,
} from "@layouthero/core";
import { storedDocumentOf } from "./boundValues.ts";
import { deleteTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { searchTokens } from "./variableEdits.ts";

export interface TokenUse {
  /** Layers that name the token, in pages and components. */
  layers: Set<string>;
  /** Other tokens that take their value from it. */
  aliases: number;
  /** Of the layers, those that use it outside its scope. */
  outside: Set<string>;
}

/** Who uses each token, in one walk over the document: the list shows it for every row. */
export function tokenUses(shown: Document): Map<string, TokenUse> {
  // A saved style hides the token of a layer it covers from the document that is shown.
  const document = storedDocumentOf(shown);
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const uses = new Map<string, TokenUse>(document.tokens.map((token) => [token.id.value, { layers: new Set(), aliases: 0, outside: new Set() }]));
  const add = (tokenId: unknown, nodeId: string, scope: TokenScope | null): void => {
    const token = typeof tokenId === "string" ? tokens.get(tokenId) : undefined;
    if (!token) return;
    const use = uses.get(token.id.value)!;
    use.layers.add(nodeId);
    if (!scopeAllows(token, scope)) use.outside.add(nodeId);
  };
  const addKey = (key: string, value: unknown, nodeId: string): void => {
    const property = /(?:^|\.)token_bindings\.([a-z_]+)$/.exec(key)?.[1] as TokenBindingProperty | undefined;
    if (property) add((value as { token_id?: unknown } | null)?.token_id, nodeId, scopeOfBinding(property));
  };
  const visit = (node: Node): void => {
    for (const [property, id] of Object.entries(node.token_bindings ?? {})) {
      if (id) add((id as Id).value, node.id.value, scopeOfBinding(property as TokenBindingProperty));
    }
    for (const [key, value] of Object.entries(node.overrides)) {
      addKey(key, value, node.id.value);
      // A value of a property names no slot: a yes/no token shows a layer, any other gives its words.
      const given = key.includes("token_bindings.") ? null : tokenValueId(value);
      if (given !== null) add(given, node.id.value, tokens.get(given)?.kind.kind === "boolean" ? null : "content");
    }
    for (const use of itemTokenUses(node.surface)) add(use.token_id, node.id.value, use.scope);
    if (node.baseline_grid?.typography_token_id) add(node.baseline_grid.typography_token_id.value, node.id.value, null);
  };
  for (const page of document.manifest.pages) page.nodes.forEach(visit);
  for (const component of document.components) {
    component.nodes.forEach(visit);
    for (const variant of component.variants ?? []) {
      for (const [key, value] of Object.entries(variant.properties)) addKey(key, value, component.root_node_id.value);
    }
  }
  for (const token of document.tokens) {
    const targets = new Set([token.alias?.value]);
    for (const mode of Object.values(token.modes ?? {})) {
      const target = (mode as { alias?: unknown } | null)?.alias;
      if (typeof target === "string") targets.add(target);
    }
    for (const target of targets) {
      const use = target ? uses.get(target) : undefined;
      if (use) use.aliases += 1;
    }
  }
  return uses;
}

export type TokenKindName = Token["kind"]["kind"];

export interface TokenFilter {
  query: string;
  kind: TokenKindName | "";
  only: "" | "unused" | "outside";
  /** One collection, or the tokens in none. */
  collection: "" | "none" | `in:${string}`;
}

export const NO_FILTER: TokenFilter = { query: "", kind: "", only: "", collection: "" };

/** A heading with the rows under it and the headings inside it. */
export interface TokenGroup {
  /** The names from the collection down to here, for a key and a title. */
  path: string;
  label: string;
  tokens: Token[];
  groups: TokenGroup[];
}

export interface TokenSection {
  /** Null: the tokens in no collection. */
  collection: TokenCollection | null;
  count: number;
  root: TokenGroup;
}

/** Levels of headings that are drawn; what is deeper stands in one heading as a path. */
const MAX_LEVELS = 3;

/** The parts of a name: a dot or a slash starts a group. */
export function nameParts(name: string): string[] {
  const parts = name.split(/[./]/);
  return parts.some((part) => part === "") ? [name] : parts;
}

/**
 * The list: the collections in their order, then what is in none; inside each the groups in the order their
 * first token stands in. An empty collection is shown while nothing is searched or filtered.
 */
export function tokenSections(document: Document, filter: TokenFilter, uses: ReadonlyMap<string, TokenUse>, valueOf: (token: Token) => string): TokenSection[] {
  const wanted = filter.query.trim().toLocaleLowerCase();
  // By name as everywhere else, the word of the release included; here by value and description too.
  const named = new Set(searchTokens(document.tokens, wanted).map((token) => token.id.value));
  const matches = (token: Token): boolean => {
    if (filter.kind && token.kind.kind !== filter.kind) return false;
    const use = uses.get(token.id.value);
    if (filter.only === "unused" && use && (use.layers.size > 0 || use.aliases > 0)) return false;
    if (filter.only === "outside" && !(use && use.outside.size > 0)) return false;
    return named.has(token.id.value) || [valueOf(token), token.description ?? ""].some((text) => text.toLocaleLowerCase().includes(wanted));
  };
  const shelves: Array<TokenCollection | null> = [...(document.token_collections ?? []), null];
  // A collection that was deleted while it was chosen no longer narrows.
  const one = shelves.filter((shelf) => filter.collection === (shelf ? `in:${shelf.id.value}` : "none"));
  const collections = one.length > 0 ? one : shelves;
  const narrowed = wanted !== "" || filter.kind !== "" || filter.only !== "" || one.length > 0;
  return collections.flatMap((collection) => {
    const own = document.tokens.filter((token) => (token.collection?.value ?? null) === (collection?.id.value ?? null) && matches(token));
    if (own.length === 0 && (narrowed || !collection)) return [];
    const root: TokenGroup = { path: collection?.id.value ?? "", label: "", tokens: [], groups: [] };
    for (const token of own) {
      const parts = nameParts(token.name).slice(0, -1);
      if (parts.length > MAX_LEVELS) parts.splice(MAX_LEVELS - 1, parts.length, parts.slice(MAX_LEVELS - 1).join(" / "));
      let at = root;
      for (const part of parts) {
        const path = `${at.path}/${part}`;
        let next = at.groups.find((group) => group.path === path);
        if (!next) {
          next = { path, label: part, tokens: [], groups: [] };
          at.groups.push(next);
        }
        at = next;
      }
      at.tokens.push(token);
    }
    return [{ collection, count: own.length, root }];
  });
}

/** The part of a name its row shows: the headings over it say the rest. */
export const leafName = (name: string): string => nameParts(name).at(-1)!;

const commandOf = (document: Document, operations: Operation[]): TokenCommandResult => ({
  ok: true,
  batch: { expected_revision: document.manifest.revision, operations },
});

const chosen = (document: Document, ids: ReadonlySet<string>): Token[] => document.tokens.filter((token) => ids.has(token.id.value));

/** Moves the chosen tokens into a collection, or out of any (`null`). */
export function moveToCollection(document: Document, ids: ReadonlySet<string>, collectionId: string | null): TokenCommandResult {
  return commandOf(
    document,
    chosen(document, ids)
      .filter((token) => (token.collection?.value ?? null) !== collectionId)
      .map((token) => ({ kind: "UpdateToken", id: token.id, patch: { collection: collectionId === null ? null : { value: collectionId } } })),
  );
}

/** Where a token stands for the eye: in its collection and its group. */
const shelf = (token: Token): string => JSON.stringify([token.collection?.value ?? null, nameParts(token.name).slice(0, -1)]);

/**
 * One row up or down, within the group. The neighbour is moved across the chosen ones, so that they stay as
 * they are to each other. Empty when the chosen ones are at the end already.
 */
export function moveByOne(document: Document, ids: ReadonlySet<string>, direction: -1 | 1): TokenCommandResult {
  const operations: Operation[] = [];
  const shelves = new Map<string, Token[]>();
  for (const token of document.tokens) shelves.set(shelf(token), [...(shelves.get(shelf(token)) ?? []), token]);
  for (const row of shelves.values()) {
    const picked = row.map((token, index) => (ids.has(token.id.value) ? index : -1)).filter((index) => index >= 0);
    if (picked.length === 0) continue;
    const first = picked[0]!;
    const last = picked.at(-1)!;
    if (direction < 0) {
      const above = row.slice(0, first).at(-1);
      if (!above) continue;
      const after = document.tokens[document.tokens.indexOf(row[last]!) + 1];
      operations.push({ kind: "MoveTokens", ids: [above.id], before: after?.id ?? null });
    } else {
      const below = row.slice(last + 1).find((token) => !ids.has(token.id.value));
      if (!below) continue;
      operations.push({ kind: "MoveTokens", ids: [below.id], before: row[first]!.id });
    }
  }
  return commandOf(document, operations);
}

/** A copy of each chosen token right after it, with a name of its own. */
export function duplicateTokens(document: Document, ids: ReadonlySet<string>, suffix: string): TokenCommandResult {
  const names = new Set(document.tokens.map((token) => token.name));
  const order = [...document.tokens];
  const operations: Operation[] = [];
  for (const token of chosen(document, ids)) {
    let name = `${token.name} ${suffix}`;
    for (let n = 2; names.has(name); n += 1) name = `${token.name} ${suffix} ${n}`;
    names.add(name);
    const copy: Token = { ...structuredClone(token), id: createId(), name };
    const next = order[order.indexOf(token) + 1];
    operations.push({ kind: "CreateToken", token: copy });
    if (next) operations.push({ kind: "MoveTokens", ids: [copy.id], before: next.id });
    order.splice(order.indexOf(token) + 1, 0, copy);
  }
  return commandOf(document, operations);
}

/** The scopes every one of the chosen tokens can name; empty when their kinds share none. */
export function sharedScopes(document: Document, ids: ReadonlySet<string>): TokenScope[] {
  const lists = chosen(document, ids).map((token) => scopesOfKind(token.kind.kind));
  return lists.length === 0 ? [] : [...lists[0]!].filter((scope) => lists.every((list) => list.includes(scope)));
}

/** `null` takes the scopes away: the token fits everywhere its kind does. */
export function setScopes(document: Document, ids: ReadonlySet<string>, scopes: TokenScope[] | null): TokenCommandResult {
  return commandOf(
    document,
    chosen(document, ids).map((token) => ({ kind: "UpdateToken", id: token.id, patch: { scopes } })),
  );
}

/**
 * Deletes the chosen tokens in one step. With `detach` the layers keep the look they have; without it the
 * first one that is in use refuses. Each delete is built on the document the ones before it leave.
 *
 * A command is applied only for a token that something uses: each apply checks the whole document, which takes
 * too long to do for every one of hundreds of tokens in a large project.
 */
export function deleteTokens(document: Document, ids: ReadonlySet<string>, detach: boolean): TokenCommandResult {
  let left = storedDocumentOf(document);
  /** Holds `left` while nothing was taken out of it by hand. */
  let store: DocumentStore | null = null;
  const operations: Operation[] = [];
  for (const token of chosen(document, ids)) {
    const built = deleteTokenCommand({ document: left, id: token.id.value, detach });
    if (!built.ok) return built;
    operations.push(...built.batch.operations);
    // Deleting is all there is to do: the token leaves and nothing else changes.
    if (built.batch.operations.length === 1) {
      left = { ...left, tokens: left.tokens.filter((entry) => entry.id.value !== token.id.value) };
      store = null;
      continue;
    }
    store ??= new DocumentStore({ document: left });
    const applied = store.applyBatch({ ...built.batch, expected_revision: store.getRevision() });
    if (!applied.ok) return { ok: false, message: applied.error.message };
    left = store.getDocument();
  }
  return commandOf(document, operations);
}
