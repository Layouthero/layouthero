import {
  createId,
  effectiveArtworkTheme,
  resolveNodePaint,
  resolveToken,
  styledNode,
  type ColorValue,
  type Document,
  type Node,
  type Operation,
  type Token,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

export interface UnlinkedLayer {
  id: string;
  name: string;
  pageId: string;
  pageName: string;
  /** False for a locked layer, an instance and a layer with its own colour over a component: a token would not reach them. */
  linkable: boolean;
}

/** One colour drawn by layers without a token, and the token that has exactly this colour already. */
export interface UnlinkedColor {
  hex: string;
  color: ColorValue;
  token: Token | null;
  layers: UnlinkedLayer[];
}

const byte = (value: number) => value.toString(16).padStart(2, "0");
const hexOf = ({ r, g, b, a }: ColorValue) => `#${byte(r)}${byte(g)}${byte(b)}${a === 255 ? "" : byte(a)}`.toUpperCase();

function lockedIn(nodes: ReadonlyMap<string, Node>, node: Node): boolean {
  for (let current: Node | undefined = node; current; current = current.parent_id ? nodes.get(current.parent_id.value) : undefined) {
    if (current.locked) return true;
  }
  return false;
}

/** Colours without a token on all pages, the most used first. An invisible colour (alpha 0) is no style. */
export function unlinkedColors(document: Document): UnlinkedColor[] {
  const theme = effectiveArtworkTheme(document);
  const tokens = new Map<string, Token>();
  for (const token of document.tokens) {
    if (token.kind.kind !== "color") continue;
    const resolved = resolveToken(document.tokens, token.id, theme);
    if (!resolved.ok || resolved.value.typed.kind !== "color") continue;
    const hex = hexOf(resolved.value.typed.value);
    if (!tokens.has(hex)) tokens.set(hex, token);
  }
  const colors = new Map<string, UnlinkedColor>();
  for (const page of document.manifest.pages) {
    const nodes = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const node of page.nodes) {
      const own = Boolean(node.overrides.paint);
      if (!own && (node.token_bindings?.fill || node.overrides["token_bindings.fill"])) continue;
      // A saved style that gives the fills covers the layer's own color: nobody sees that one, and a token would take the style off.
      const paint = resolveNodePaint(document, styledNode(document, node), theme);
      if (paint.kind !== "solid" || paint.a === 0) continue;
      const color = { r: paint.r, g: paint.g, b: paint.b, a: paint.a };
      const hex = hexOf(color);
      let entry = colors.get(hex);
      if (!entry) colors.set(hex, (entry = { hex, color, token: tokens.get(hex) ?? null, layers: [] }));
      entry.layers.push({
        id: node.id.value,
        name: node.name,
        pageId: page.id.value,
        pageName: page.name,
        linkable: !own && node.kind !== "instance" && !lockedIn(nodes, node),
      });
    }
  }
  return [...colors.values()].sort((a, b) => b.layers.length - a.layers.length || a.hex.localeCompare(b.hex));
}

/** Links every layer of the colour in one step: to the token with this colour, or to a new one. */
export function linkColorCommand(document: Document, entry: UnlinkedColor): { batch: CanvasBatch; tokenName: string; count: number } | null {
  const layers = entry.layers.filter((layer) => layer.linkable);
  if (layers.length === 0) return null;
  const operations: Operation[] = [];
  let token = entry.token ? { id: entry.token.id, name: entry.token.name } : null;
  if (!token) {
    const names = new Set(document.tokens.map((item) => item.name));
    const base = `color.${entry.hex.slice(1).toLowerCase()}`;
    let name = base;
    for (let n = 2; names.has(name); n += 1) name = `${base}-${n}`;
    token = { id: createId(), name };
    operations.push({ kind: "CreateToken", token: { id: token.id, name, kind: { kind: "color" }, value: entry.color, alias: null } });
  }
  for (const layer of layers) operations.push({ kind: "BindToken", node_id: { value: layer.id }, property: "fill", token_id: token.id });
  return { batch: { expected_revision: document.manifest.revision, operations }, tokenName: token.name, count: layers.length };
}
