// V5-F09: what the panel and the inspector do with icons, as command batches.
import {
  effectiveArtworkTheme,
  fitDrawing,
  iconDrawingOf,
  iconOf,
  drawingBoxOf,
  resolveNodePaint,
  type CubicCurve,
  type Document,
  type IconDrawing,
  type IconHit,
  type IconSet,
  type IconStyle,
  type Node,
  type Operation,
} from "@layouthero/core";
import type { MessageKey } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";

export const ICON_WEIGHT_NAMES: Readonly<Record<string, MessageKey>> = {
  thin: "icons.weight.thin",
  light: "icons.weight.light",
  regular: "icons.weight.regular",
  bold: "icons.weight.bold",
  fill: "icons.weight.fill",
};

/** What people look for most, in the names of both sets. Without a query these stand first, the rest by name. */
export const COMMON_ICONS = [
  "house", "search", "magnifying-glass", "user", "settings", "gear", "arrow-right", "arrow-left", "arrow-up", "arrow-down",
  "check", "x", "menu", "list", "plus", "minus", "chevron-down", "caret-down", "chevron-right", "caret-right",
  "heart", "star", "bell", "mail", "envelope", "phone", "calendar", "clock", "shopping-cart", "trash", "pencil", "copy",
  "download", "upload", "share", "link", "eye", "lock", "info", "triangle-exclamation-point", "warning", "map-pin", "globe",
  "image", "camera", "file", "folder", "log-out", "sign-out",
];
const PLACE = new Map(COMMON_ICONS.map((name, index) => [name, index]));

/** The order of the first view: common icons, one set after the other for each name, then every other one by name. */
export function firstIcons(hits: readonly IconHit[], query: string): readonly IconHit[] {
  if (query.trim()) return hits;
  const common = hits.filter((hit) => PLACE.has(hit.name)).sort((a, b) => PLACE.get(a.name)! - PLACE.get(b.name)!);
  return [...common, ...hits.filter((hit) => !PLACE.has(hit.name))];
}

const batch = (document: Document, operations: Operation[]): CanvasBatch => ({ expected_revision: document.manifest.revision, operations });

export const styleBatch = (document: Document, nodes: readonly Node[], style: IconStyle): CanvasBatch =>
  batch(document, nodes.map((node) => ({ kind: "SetIconStyle" as const, id: node.id, style })));

/** Every icon keeps its own name and takes the drawing of another weight. A string says which one has none. */
export function weightBatch(document: Document, nodes: readonly Node[], set: IconSet, weight: string): CanvasBatch | string {
  const operations: Operation[] = [];
  for (const node of nodes) {
    const drawing = iconDrawingOf(set, iconOf(node)!.name, weight);
    if (typeof drawing === "string") return drawing;
    operations.push({ kind: "SwapIcon", id: node.id, drawing });
  }
  return batch(document, operations);
}

/**
 * The icons as ordinary paths that can be edited point by point: curves in px, a stroke or a fill in the icon's
 * color. The record stays and is marked detached by the change of the curves.
 */
export function pathsBatch(document: Document, nodes: readonly Node[]): CanvasBatch {
  return batch(
    document,
    nodes.flatMap((node): Operation[] => {
      const paint = resolveNodePaint(document, node, effectiveArtworkTheme(document));
      const fitted = fitDrawing(node.surface, paint, node.geometry.width, node.geometry.height);
      if (!fitted) return [];
      // A line keeps its color in the stroke, which no token can be bound to.
      const operations: Operation[] = [{ kind: "UpdateNode", id: node.id, patch: { surface: fitted.surface, paint: fitted.paint } }];
      if (fitted.paint.kind === "none" && node.token_bindings?.fill) operations.unshift({ kind: "BindToken", node_id: node.id, property: "fill", token_id: null });
      return operations;
    }),
  );
}

const number = (value: number): string => String(Number(value.toFixed(3)));

/** The curves of a drawing as path data, for a preview in the panel. */
export function curvesPath(curves: readonly CubicCurve[]): string {
  let d = "";
  let end: { x: number; y: number } | null = null;
  for (const { p0, c1, c2, p1 } of curves) {
    if (!end || end.x !== p0.x || end.y !== p0.y) d += `M${number(p0.x)} ${number(p0.y)}`;
    d += `C${number(c1.x)} ${number(c1.y)} ${number(c2.x)} ${number(c2.y)} ${number(p1.x)} ${number(p1.y)}`;
    end = p1;
  }
  return d;
}

/** The icons a project uses, once each, as drawings that can be inserted again without the sets. */
export function projectIcons(document: Document): IconDrawing[] {
  const found = new Map<string, IconDrawing>();
  const layers = [
    ...document.manifest.pages.flatMap((page) => page.nodes),
    ...document.components.flatMap((component) => component.nodes),
  ];
  for (const node of layers) {
    const record = iconOf(node);
    const box = drawingBoxOf(node.surface);
    const curves = node.surface?.curves;
    if (!record || record.detached || !box || !curves?.length) continue;
    const key = `${record.set}:${record.name}:${record.weight ?? ""}`;
    if (found.has(key)) continue;
    const { label: _label, ...plain } = record;
    // A width in px belongs to one layer; the drawing itself is stated in its grid.
    const { line_fixed, line_width, ...grid } = box;
    const width = line_width === undefined ? {} : { line_width: line_fixed ? (record.set === "lucide" ? 2 : line_width) : line_width };
    found.set(key, { icon: plain, drawing_box: { ...grid, ...width }, ...(node.surface!.fill_rule ? { fill_rule: "nonzero" as const } : {}), curves });
  }
  return [...found.values()].sort((a, b) => a.icon.name.localeCompare(b.icon.name));
}
