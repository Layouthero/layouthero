// V5-F05: which fields of the chosen layers take a variable, the batch that binds or detaches one, and
// the names of variables in groups.

import {
  bindingKinds,
  boundTokenId,
  nodeTokenRefs,
  TEXT_BINDING_PROPERTIES,
  tokenAliasTargets,
  type Document,
  type Node,
  type Operation,
  type Token,
  type TokenBindingProperty,
  scopeAllows,
  scopeOfBinding,
} from "@layouthero/core";
import { storedDocumentOf } from "./boundValues.ts";
import { bindNodeTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { layerWord, pageWord } from "../i18n/shownName.ts";

/** Shown at once. Fill, typography and corner radius have places of their own in the inspector. */
export const COMMON_VARIABLE_FIELDS: readonly TokenBindingProperty[] = ["characters", "visible", "width", "height", "font_size", "gap", "padding"];

/** Folded away until one of them is bound or asked for. */
export const MORE_VARIABLE_FIELDS: readonly TokenBindingProperty[] = [
  "min_width",
  "max_width",
  "min_height",
  "max_height",
  "row_gap",
  "padding_top",
  "padding_right",
  "padding_bottom",
  "padding_left",
  "line_height",
  "letter_spacing",
  "paragraph_spacing",
  "paragraph_indent",
  "font_family",
  "font_weight",
  "text_case",
  "opacity",
  "rotation",
  "shadow",
];

/** What an instance stores itself; its other values come from the component. */
/** The property of a key such as `token_bindings.width` when it is one of the fields this release added; else null. */
export function variableKeyProperty(key: string): TokenBindingProperty | null {
  const found = /(?:^|\.)token_bindings\.([a-z_]+)$/.exec(key)?.[1];
  return [...COMMON_VARIABLE_FIELDS, ...MORE_VARIABLE_FIELDS].find((property) => property === found && !OWN_CONTROL.includes(property)) ?? null;
}

/** These had a key and a name of their own before this release. */
const OWN_CONTROL: readonly TokenBindingProperty[] = ["fill", "typography", "gap", "padding", "radius"];

const INSTANCE_FIELDS: readonly TokenBindingProperty[] = ["visible", "width", "height", "min_width", "max_width", "min_height", "max_height"];

export function takesField(node: Node, property: TokenBindingProperty): boolean {
  if (node.kind === "instance") return INSTANCE_FIELDS.includes(property);
  if (TEXT_BINDING_PROPERTIES.includes(property)) return node.kind === "text" && Boolean(node.text);
  if (property === "row_gap") return node.layout.kind === "wrap" || node.layout.kind === "grid";
  if (property === "gap" || property.startsWith("padding")) return node.layout.kind !== "none";
  return true;
}

/** The variables a field offers: of a fitting kind, and allowed there; `held` ones are in use already and stay. */
export function tokensForField(tokens: readonly Token[], property: TokenBindingProperty, held: readonly (string | null | undefined)[] = []): Token[] {
  const kinds = bindingKinds(property);
  const scope = scopeOfBinding(property);
  return tokens.filter((token) => kinds.includes(token.kind.kind) && (held.includes(token.id.value) || scopeAllows(token, scope)));
}

export interface VariableField {
  property: TokenBindingProperty;
  /** The token every layer has here; null when none has one. */
  tokenId: string | null;
  /** The layers have different tokens here, or only some have one. */
  mixed: boolean;
  choices: Token[];
}

/** The fields of `list` that all of `nodes` take and that have a variable or one to choose. */
export function variableFields(document: Document, nodes: readonly Node[], list: readonly TokenBindingProperty[]): VariableField[] {
  if (nodes.length === 0) return [];
  return list.flatMap((property) => {
    if (!nodes.every((node) => takesField(node, property))) return [];
    const bound = nodes.map((node) => boundTokenId(node, property)?.value ?? null);
    const mixed = bound.some((id) => id !== bound[0]);
    const choices = tokensForField(document.tokens, property, bound);
    if (choices.length === 0 && !bound.some(Boolean)) return [];
    return [{ property, tokenId: mixed ? null : (bound[0] ?? null), mixed, choices }];
  });
}

/** One undo step that binds `property` of every layer to the token, or detaches it (`tokenId` null). */
export function bindFieldCommand(input: {
  document: Document;
  pageId: string;
  nodeIds: readonly string[];
  property: TokenBindingProperty;
  tokenId: string | null;
}): TokenCommandResult {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  const operations: Operation[] = [];
  const axis = input.property === "width" ? 0 : input.property === "height" ? 1 : null;
  for (const nodeId of input.nodeIds) {
    const node = page?.nodes.find((item) => item.id.value === nodeId);
    if (node && input.tokenId === null && !boundTokenId(node, input.property)) continue;
    const built = bindNodeTokenCommand({ ...input, nodeId });
    if (!built.ok) return built;
    // A variable counts on a fixed side.
    if (node && input.tokenId && axis !== null && node.size_mode[axis] !== "fixed") {
      const size_mode: Node["size_mode"] = axis === 0 ? ["fixed", node.size_mode[1]] : [node.size_mode[0], "fixed"];
      operations.push({ kind: "UpdateNode", id: node.id, patch: { size_mode } });
    }
    operations.push(...built.batch.operations);
  }
  return { ok: true, batch: { expected_revision: input.document.manifest.revision, operations } };
}

/** `card.title` and `card/title` stand in the group `card`; other names in no group (""). */
export function groupOfName(name: string): string {
  const cut = name.search(/[./]/);
  return cut > 0 ? name.slice(0, cut) : "";
}

export function searchTokens(tokens: readonly Token[], query: string): Token[] {
  const wanted = query.trim().toLocaleLowerCase();
  // The release is announced as "Variables": the word finds them all.
  if (wanted.length >= 5 && ["variables", "zmienne", "zmienna"].some((word) => word.startsWith(wanted))) return [...tokens];
  return tokens.filter((token) => token.name.toLocaleLowerCase().includes(wanted));
}

/** Names without a group first, then the groups by name; within a group the order of the list. */
export function groupTokens(tokens: readonly Token[]): Array<{ group: string; tokens: Token[] }> {
  const groups = new Map<string, Token[]>();
  for (const token of tokens) {
    const group = groupOfName(token.name);
    const list = groups.get(group);
    if (list) list.push(token);
    else groups.set(group, [token]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([group, list]) => ({ group, tokens: list }));
}

export interface LayerUse {
  nodeId: string;
  /** Null for a layer of a component. */
  pageId: string | null;
  /** The page or the component it stands in. */
  holder: string;
  layer: string;
}

/** The layer in words, with what it stands in. */
export const useWords = (use: LayerUse): string => `${pageWord(use.holder)} / ${layerWord(use.layer)}`;

interface LayerIndex {
  /** The layers that name each token, by their ids. */
  named: Map<string, LayerUse[]>;
  /** The tokens that take their value from each token. */
  aliases: Map<string, string[]>;
}

/** One walk of the document for all tokens: the library asks for every one on every key. */
const INDEXES = new WeakMap<Document, LayerIndex>();

function layerIndex(document: Document): LayerIndex {
  const known = INDEXES.get(document);
  if (known) return known;
  const index: LayerIndex = { named: new Map(), aliases: new Map() };
  const at = <T,>(map: Map<string, T[]>, key: string) => map.get(key) ?? (map.set(key, []).get(key) as T[]);
  for (const token of document.tokens) {
    for (const target of tokenAliasTargets(token)) at(index.aliases, target).push(token.id.value);
  }
  const walk = (owner: { name: string; nodes: readonly Node[] }, pageId: string | null) => {
    for (const node of owner.nodes) {
      const use: LayerUse = { nodeId: node.id.value, pageId, holder: owner.name, layer: node.name };
      for (const tokenId of new Set(nodeTokenRefs(node).map((ref) => ref.tokenId))) at(index.named, tokenId).push(use);
    }
  };
  for (const page of document.manifest.pages) walk(page, page.id.value);
  for (const component of document.components) walk(component, null);
  INDEXES.set(document, index);
  return index;
}

/** The layers that show the token, directly or through a token that takes its value from it. Each once. */
export function layersUsing(document: Document, tokenId: string): LayerUse[] {
  // As stored: a saved style hides the token of a layer it covers from the document that is shown.
  const { named, aliases } = layerIndex(storedDocumentOf(document));
  const chain = new Set([tokenId]);
  const uses = new Map<string, LayerUse>();
  for (const id of chain) {
    for (const alias of aliases.get(id) ?? []) chain.add(alias);
    for (const use of named.get(id) ?? []) if (!uses.has(use.nodeId)) uses.set(use.nodeId, use);
  }
  return [...uses.values()];
}
