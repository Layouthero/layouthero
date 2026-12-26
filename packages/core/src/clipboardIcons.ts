// V5-F09: what a version without icons makes of a copied one. The clipboard text names no feature, and 0.2.6 takes a
// drawing on a grid for curves in px and drops the grid and the record. So the text holds ordinary paths in px, and
// beside each, under a key 0.2.6 drops, what this version puts back.
import { drawingBoxOf, fitDrawing } from "./icons";
import { resolveNodePaint } from "./tokens";
import type { CubicCurve } from "./surface";
import type { Document, Node, Token, Vec2 } from "./index";

const KEPT = "icon_layer";
const FIELDS = ["surface", "paint", "token_bindings", "overrides"] as const;

const straight = (id: string, p0: Vec2, p1: Vec2): CubicCurve => ({ id, p0, c1: p0, c2: p1, p1 });
const same = (a: Vec2, b: Vec2): boolean => a.x === b.x && a.y === b.y;

/**
 * A filled drawing as one outline. 0.2.6 fills every outline by itself, so inner ones would be no holes. Each is
 * joined to the first point and back along the same line, which covers nothing.
 */
function asOneOutline(curves: readonly CubicCurve[]): CubicCurve[] {
  const outlines: CubicCurve[][] = [];
  for (const curve of curves) {
    const before = outlines.at(-1)?.at(-1);
    if (before && same(before.p1, curve.p0)) outlines.at(-1)!.push(curve);
    else outlines.push([curve]);
  }
  if (outlines.length < 2) return [...curves];
  const hub = outlines[0]![0]!.p0;
  return outlines.flatMap((outline, index) => {
    const [first, last] = [outline[0]!, outline.at(-1)!];
    const closed = same(last.p1, first.p0) ? outline : [...outline, straight(`${last.id}-close`, last.p1, first.p0)];
    return index === 0 ? closed : [straight(`${first.id}-to`, hub, first.p0), ...closed, straight(`${first.id}-back`, first.p0, hub)];
  });
}

function asPlainPath(node: Node, tokens: readonly Token[]): Node {
  const box = drawingBoxOf(node.surface);
  if (!box) return node;
  const color = resolveNodePaint({ tokens } as unknown as Document, node, "light");
  const fitted = fitDrawing(node.surface, color, node.geometry.width, node.geometry.height)!;
  const kept = Object.fromEntries(FIELDS.map((field) => [field, node[field]]));
  const surface = { ...fitted.surface };
  if (box.line_width === undefined) {
    if (surface.fill_rule && !surface.strokes?.some((stroke) => stroke.visible)) surface.curves = asOneOutline(surface.curves ?? []);
    delete surface.fill_rule;
    return { ...node, surface, [KEPT]: kept } as Node;
  }
  // The line holds the color. A color on the fill would fill what the line surrounds.
  const { fill: _fill, ...bindings } = node.token_bindings ?? {};
  const { paint: _paint, ...overrides } = node.overrides;
  return { ...node, surface, paint: fitted.paint, token_bindings: bindings, overrides, [KEPT]: kept } as Node;
}

interface Nodes { subtrees: readonly { root: Node; nodes: readonly Node[] }[]; components: readonly { nodes: readonly Node[] }[]; tokens: readonly Token[] }

/** The payload as it is written to the clipboard; unchanged when it holds no drawing on a grid. */
export function withPlainIcons<T extends Nodes>(payload: T): T {
  const plain = (node: Node) => asPlainPath(node, payload.tokens);
  return {
    ...payload,
    subtrees: payload.subtrees.map((subtree) => ({ ...subtree, root: plain(subtree.root), nodes: subtree.nodes.map(plain) })),
    components: payload.components.map((component) => ({ ...component, nodes: component.nodes.map(plain) })),
  };
}

/** Undo `withPlainIcons` on a parsed text, in place and before the layers are checked. */
export function restoreIcons(raw: Record<string, unknown>): void {
  const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const nodes = [
    ...list(raw.subtrees).flatMap((subtree) => (object(subtree) ? [subtree.root, ...list(subtree.nodes)] : [])),
    ...list(raw.components).flatMap((component) => (object(component) ? list(component.nodes) : [])),
  ];
  for (const node of nodes) {
    if (!object(node) || !object(node[KEPT])) continue;
    const kept = node[KEPT] as Record<string, unknown>;
    delete node[KEPT];
    for (const field of FIELDS) {
      if (kept[field] === undefined) delete node[field];
      else node[field] = kept[field];
    }
  }
}
