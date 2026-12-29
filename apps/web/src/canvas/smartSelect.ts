// V5-F11: which layers "smart selection" chooses. Nothing here changes a document.
//
// "Same" is what the inspector shows: the document given here has the values of its tokens written in
// (`shownDocument`), so a color from a token and the same plain color are one color. An instance is one layer:
// what is inside it is not searched, and it has no paint or font of its own.

import {
  boundTokenId,
  drawnFace,
  effectiveArtworkTheme,
  familyFace,
  itemTokenUses,
  parseModeAlias,
  resolveNodePaint,
  resolveNodeTypography,
  runsOf,
  type Document,
  type FillLayer,
  type Node,
  type Page,
  type Rgba,
  type Token,
  type TokenBindingProperty,
} from "@layouthero/core";
import { listedFromFront } from "./hierarchyCommand.ts";
import { selectionBlockIn } from "./selection.ts";
import { shownSurface } from "./surfaceEdit.ts";

/** Saved styles become one more kind here. */
export type SameKind = "color" | "fill" | "stroke" | "font" | "component" | "token";

export interface SelectBy {
  kind: SameKind;
  /** The value, written so that equal values give equal text. A color: `r,g,b`. A token or component: its id. */
  key: string;
}

export interface SameValue extends SelectBy {
  /** What a list of values calls it: a hex color or the name of a token. */
  label?: string;
}

export interface Found {
  ids: string[];
  /** Matching layers that are locked or hidden, and so not chosen. */
  leftOut: number;
  /** A color stands in the chosen layers with more than one opacity. */
  opacitiesDiffer: boolean;
}

const PAINTED_WITHOUT_FILLS: ReadonlySet<string> = new Set(["frame", "rect", "ellipse", "text"]);
/** The values of one layer, by kind. A color maps each `r,g,b` to the opacities it stands in. */
type Colors = Map<string, Set<number>>;

/** Sorted keys, without ids and token references: what two paints look like. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const item = (value as Record<string, unknown>)[key];
    if (key === "id" || key === "visible" || key === "color_token" || key === "color_opacity" || key === "width_token" || item === undefined || item === null) continue;
    out[key] = plain(item);
  }
  return out;
}

/** Reads the values of layers of one document; each token and font is looked up once. */
function reader(document: Document) {
  const theme = effectiveArtworkTheme(document);
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const closures = new Map<string, ReadonlySet<string>>();
  const faces = new Map<string, string>();

  /** The token and every token it takes its value from. */
  const closure = (id: string): ReadonlySet<string> => {
    let found = closures.get(id);
    if (found) return found;
    const all = new Set([id]);
    for (const each of all) {
      const token: Token | undefined = tokens.get(each);
      if (!token) continue;
      if (token.alias) all.add(token.alias.value);
      for (const mode of [token.modes?.light, token.modes?.dark]) {
        const alias = parseModeAlias(mode);
        if (alias?.ok) all.add(alias.id.value);
      }
    }
    closures.set(id, all);
    return all;
  };

  /** The fills that are drawn; a layer without a list of them shows its paint. */
  const fillsOf = (node: Node): FillLayer[] => {
    if (node.kind === "instance") return [];
    const list = shownSurface(node).fills ?? [];
    if (list.length > 0) return list.filter((fill) => fill.visible && fill.opacity > 0);
    if (!PAINTED_WITHOUT_FILLS.has(node.kind)) return [];
    const paint = resolveNodePaint(document, node, theme);
    if (paint.kind !== "solid" || paint.a === 0) return [];
    return [{ id: "paint", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: paint.r, g: paint.g, b: paint.b, a: paint.a } } }];
  };
  const strokesOf = (node: Node) => (node.kind === "instance" ? [] : (shownSurface(node).strokes ?? []).filter((stroke) => stroke.visible));

  const colors = (node: Node): Colors => {
    const found: Colors = new Map();
    const add = (color: Rgba, opacity = 1) => {
      const alpha = Math.round(color.a * opacity);
      if (alpha === 0) return;
      const key = `${color.r},${color.g},${color.b}`;
      const alphas = found.get(key);
      if (alphas) alphas.add(alpha);
      else found.set(key, new Set([alpha]));
    };
    if (node.kind === "instance") return found;
    const runs = node.kind === "text" ? runsOf(node.text) : [];
    const length = node.kind === "text" ? [...(node.text?.characters ?? "")].length : 0;
    // Letters that all have a color of their own do not show the one of the layer.
    const covered = length > 0 && runs.reduce((sum, run) => sum + (run.color ? run.end - run.start : 0), 0) >= length;
    if (!covered) {
      for (const fill of fillsOf(node)) {
        if (fill.paint.kind === "solid") add(fill.paint.color, fill.opacity);
        else if (fill.paint.kind === "gradient") for (const stop of fill.paint.gradient.stops) add(stop.color, fill.opacity);
      }
    }
    for (const run of runs) {
      if (run.color) add(run.color);
      if (run.underline && run.underline_color) add(run.underline_color);
    }
    for (const stroke of strokesOf(node)) {
      // A stroke with a picture as its paint shows no color of its own.
      if (stroke.paint?.kind === "gradient") for (const stop of stroke.paint.gradient.stops) add(stop.color);
      else if (!stroke.paint) add(stroke.color);
    }
    for (const shadow of shownSurface(node).shadows ?? []) if (shadow.visible) add(shadow.color);
    return found;
  };

  const fill = (node: Node): string | null => {
    const list = fillsOf(node).map((item) =>
      // The opacity of a plain color and of its fill are seen as one.
      item.paint.kind === "solid"
        ? { blend: item.blend, paint: { kind: "solid", color: { ...item.paint.color, a: Math.round(item.paint.color.a * item.opacity) } } }
        : item,
    );
    return list.length > 0 ? JSON.stringify(plain(list)) : null;
  };

  const stroke = (node: Node): string | null => {
    const list = strokesOf(node);
    return list.length > 0 ? JSON.stringify(plain(list)) : null;
  };

  /** Typeface, weight, slant and size of every part of a text, each once. */
  const font = (node: Node): string | null => {
    if (node.kind !== "text" || !node.text) return null;
    const text = node.text;
    const style = resolveNodeTypography(document, node, theme);
    const asked = `${text.font_id} ${style?.font_family ?? ""} ${style?.font_weight ?? ""}`;
    let face = faces.get(asked);
    if (face === undefined) {
      const drawn = drawnFace(text, style, document.fonts);
      face = JSON.stringify(drawn ? [drawn.family, drawn.weight, /italic/i.test(drawn.id)] : [text.font_id, 400, false]);
      faces.set(asked, face);
    }
    const [family, weight, italic] = JSON.parse(face) as [string, number, boolean];
    const size = style?.font_size ?? text.font_size;
    const runs = runsOf(text);
    if (runs.length === 0) return JSON.stringify([[family, weight, italic, size]]);
    const parts = new Set<string>();
    let reached = 0;
    for (const run of runs) {
      if (run.start > reached) parts.add(JSON.stringify([family, weight, italic, size]));
      const name = run.font_family ?? family;
      const heavy = run.font_weight ?? weight;
      const drawn = run.font_family || run.font_weight ? familyFace(name, heavy, document.fonts) : undefined;
      parts.add(JSON.stringify([drawn?.family ?? name, drawn?.weight ?? heavy, run.italic ?? italic, run.font_size ?? size]));
      reached = run.end;
    }
    if (reached < [...text.characters].length) parts.add(JSON.stringify([family, weight, italic, size]));
    return `[${[...parts].sort().join(",")}]`;
  };

  const component = (node: Node): string | null => (node.kind === "instance" ? (node.component_ref?.value ?? null) : null);

  /** The tokens the layer and its items name. */
  const namedTokens = (node: Node): string[] => {
    const named: string[] = [];
    for (const [property, id] of Object.entries(node.token_bindings ?? {})) {
      if (id) named.push((boundTokenId(node, property as TokenBindingProperty) ?? id).value);
    }
    for (const [key, value] of Object.entries(node.overrides)) {
      const id = key.includes("token_bindings.") ? (value as { token_id?: unknown } | null)?.token_id : undefined;
      if (typeof id === "string") named.push(id);
    }
    // The variables that choose the variant of an instance.
    named.push(...Object.values(node.variant_tokens ?? {}));
    for (const use of itemTokenUses(node.surface)) named.push(use.token_id);
    if (node.baseline_grid?.typography_token_id) named.push(node.baseline_grid.typography_token_id.value);
    return named;
  };
  const usesToken = (node: Node, id: string): boolean => namedTokens(node).some((named) => closure(named).has(id));

  const single = { fill, stroke, font, component };
  const has = (node: Node, by: SelectBy): boolean =>
    by.kind === "color" ? colors(node).has(by.key) : by.kind === "token" ? usesToken(node, by.key) : single[by.kind](node) === by.key;

  return { tokens, colors, has, single, namedTokens, usesToken };
}

/** The layers of a page that a search looks at: all but those inside an instance. */
function searched(page: Page, byId: ReadonlyMap<string, Node>): Node[] {
  if (!page.nodes.some((node) => node.kind === "instance" && node.children.length > 0)) return page.nodes;
  return page.nodes.filter((node) => {
    const seen = new Set<string>();
    for (let parent = node.parent_id; parent && !seen.has(parent.value); parent = byId.get(parent.value)?.parent_id ?? null) {
      seen.add(parent.value);
      if (byId.get(parent.value)?.kind === "instance") return false;
    }
    return true;
  });
}

const nodesById = (page: Page) => new Map(page.nodes.map((node) => [node.id.value, node]));
const hexLabel = (key: string): string => `#${key.split(",").map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`.toUpperCase();

export const hasInstances = (page: Page): boolean => page.nodes.some((node) => node.kind === "instance");

export function findSame(document: Document, page: Page, by: SelectBy): Found {
  const read = reader(document);
  const byId = nodesById(page);
  const ids: string[] = [];
  const alphas = new Set<number>();
  let leftOut = 0;
  for (const node of searched(page, byId)) {
    if (!read.has(node, by)) continue;
    if (!selectionBlockIn(byId, node.id.value).ok) {
      leftOut += 1;
      continue;
    }
    ids.push(node.id.value);
    if (by.kind === "color") for (const alpha of read.colors(node).get(by.key)!) alphas.add(alpha);
  }
  return { ids, leftOut, opacitiesDiffer: alphas.size > 1 };
}

/** How many layers of other pages match, locked and hidden ones included. */
export function countSame(document: Document, pages: readonly Page[], by: SelectBy): number {
  const read = reader(document);
  let count = 0;
  for (const page of pages) for (const node of searched(page, nodesById(page))) if (read.has(node, by)) count += 1;
  return count;
}

/** What every chosen layer shows: the choices of "same". */
export function sameValues(document: Document, page: Page, chosen: readonly string[]): SameValue[] {
  const read = reader(document);
  const byId = nodesById(page);
  const nodes = chosen.flatMap((id) => byId.get(id) ?? []);
  const [first, ...rest] = nodes;
  if (!first) return [];
  const values: SameValue[] = [];
  for (const kind of ["fill", "stroke", "font", "component"] as const) {
    const key = read.single[kind](first);
    if (key !== null && rest.every((node) => read.single[kind](node) === key)) values.push({ kind, key });
  }
  let colors = [...read.colors(first).keys()];
  for (const node of rest) {
    if (colors.length === 0) break;
    const own = read.colors(node);
    colors = colors.filter((key) => own.has(key));
  }
  values.push(...colors.map((key): SameValue => ({ kind: "color", key, label: hexLabel(key) })));
  let tokens = [...new Set(read.namedTokens(first))].filter((id) => read.tokens.has(id));
  for (const node of rest) {
    if (tokens.length === 0) break;
    tokens = tokens.filter((id) => read.usesToken(node, id));
  }
  values.push(...tokens.map((key): SameValue => ({ kind: "token", key, label: read.tokens.get(key)!.name })));
  return values;
}

/** The colors of a page, the most used first: what "same color" offers with nothing chosen. */
export function pageColors(document: Document, page: Page, limit = 8): SameValue[] {
  const read = reader(document);
  const byId = nodesById(page);
  const counts = new Map<string, number>();
  for (const node of searched(page, byId)) for (const key of read.colors(node).keys()) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key]): SameValue => ({ kind: "color", key, label: hexLabel(key) }));
}

export type SelectionMove = "parent" | "children" | "siblings" | "next" | "previous" | "invert";

export interface Moved {
  /** Empty: there is no other layer to choose, and the selection stays. */
  ids: string[];
  leftOut: number;
}

const NONE: ReadonlySet<string> = new Set();

/** The layers beside the chosen ones (the top layers with nothing chosen), in the order of the document. */
function beside(page: Page, byId: ReadonlyMap<string, Node>, chosen: readonly string[]): string[] {
  const parents = new Set(chosen.flatMap((id) => (byId.has(id) ? [byId.get(id)!.parent_id?.value ?? null] : [])));
  if (parents.size === 0) parents.add(null);
  return [...parents].flatMap((id) => (id === null ? page.ordered_root_ids : (byId.get(id)?.children ?? []))).map(({ value }) => value);
}

export function moveSelection(page: Page, chosen: readonly string[], move: SelectionMove, hidden: ReadonlySet<string> = NONE): Moved {
  const byId = nodesById(page);
  let leftOut = 0;
  // A layer that "Show only selection" does not show is passed by without a word.
  const changeable = (ids: Iterable<string>): string[] =>
    [...ids].filter((id) => !hidden.has(id)).filter((id) => {
      const ok = selectionBlockIn(byId, id).ok;
      if (!ok) leftOut += 1;
      return ok;
    });
  const answer = (ids: string[]): Moved => ({ ids, leftOut });

  if (move === "parent") {
    return answer([...new Set(chosen.flatMap((id) => byId.get(id)?.parent_id?.value ?? []))]);
  }
  if (move === "children") {
    return answer(changeable(chosen.flatMap((id) => {
      const node = byId.get(id);
      return node && node.kind !== "instance" ? node.children.map((child) => child.value) : [];
    })));
  }
  if (move === "siblings") return answer(chosen.length === 0 ? [] : changeable(beside(page, byId, chosen)));
  if (move === "invert") {
    const held = new Set(chosen);
    return answer(changeable(beside(page, byId, chosen).filter((id) => !held.has(id))));
  }
  const from = byId.get(chosen[chosen.length - 1] ?? "");
  if (!from) return answer([]);
  const parent = from.parent_id ? byId.get(from.parent_id.value) : undefined;
  const stored = (parent ? parent.children : page.ordered_root_ids).map((child) => child.value);
  // The order of the layer list, which shows what lies in front first, except in a frame that lays its layers out.
  const rows = !parent || listedFromFront(parent) ? [...stored].reverse() : stored;
  const at = rows.indexOf(from.id.value);
  const step = move === "next" ? 1 : -1;
  for (let distance = 1; distance < rows.length; distance += 1) {
    const id = rows[(((at + step * distance) % rows.length) + rows.length) % rows.length]!;
    if (!hidden.has(id) && selectionBlockIn(byId, id).ok) return answer([id]);
  }
  return answer([]);
}
