// V5-F05 (0.3.2): saved styles in the editor. What "Save as style" takes from a layer, and the changes that
// give a layer a style or take it away.

import {
  STYLE_FIELD,
  boundTokenId,
  createId,
  detachedStylePatch,
  type Document,
  type Node,
  type Operation,
  type SavedStyle,
  type StyleKind,
} from "@layouthero/core";

/** The layer as it is stored, for a layer the editor shows. */
function storedNode(document: Document, id: string): Node | undefined {
  for (const holder of [...document.manifest.pages, ...document.components]) {
    const found = holder.nodes.find((node) => node.id.value === id);
    if (found) return found;
  }
  return undefined;
}

/** Whether the layer shows round corners, whatever gives them. */
export function hasRoundedCorners(node: Node): boolean {
  return node.surface?.corners?.radii.some((radius) => radius > 0) === true;
}

/** Whether saving this kind from this layer may include its corners: appearance only, round corners only,
 * never for a text or an ellipse, which draw no corners of their own. */
export function canIncludeCorners(node: Node, kind: StyleKind): boolean {
  return kind === "appearance" && hasRoundedCorners(node) && node.kind !== "text" && node.kind !== "ellipse";
}

/**
 * A style of what `seen`, a layer as the editor shows it, looks like; null when it has nothing a style of this
 * kind holds. A color from a variable stays with its variable.
 */
export function styleFrom(seen: Node, kind: StyleKind, name: string, options?: { includeCorners?: boolean }): SavedStyle | null {
  const { fills, strokes, shadows, blur, more_blur } = structuredClone(seen.surface ?? {});
  const effects = { ...(shadows?.length ? { shadows } : {}), ...(blur ? { blur } : {}), ...(more_blur?.length ? { more_blur } : {}) };
  if (kind === "effects") return Object.keys(effects).length > 0 ? { id: createId(), name, kind, ...effects } : null;

  let painted = fills ?? [];
  // A layer with one plain color has no list of fills; its color becomes the first one.
  if (painted.length === 0 && seen.paint.kind === "solid" && seen.kind !== "image") {
    const { r, g, b, a } = seen.paint;
    const token = boundTokenId(seen, "fill")?.value;
    painted = [
      {
        id: createId().value,
        visible: true,
        opacity: 1,
        blend: "normal",
        paint: {
          kind: "solid",
          color: { r, g, b, a },
          ...(token ? { color_token: token } : {}),
          ...(token && seen.fill_color_opacity !== undefined ? { color_opacity: seen.fill_color_opacity } : {}),
        },
      },
    ];
  }
  const { corners } = structuredClone(seen.surface ?? {});
  // A text and an ellipse draw no corners of their own; the numbers are kept as seen.
  const rounded = options?.includeCorners === false || seen.kind === "text" || seen.kind === "ellipse" ? {} : corners && corners.radii.some((radius) => radius > 0) ? { corners } : {};
  const look = { ...(painted.length ? { fills: painted } : {}), ...(strokes?.length ? { strokes } : {}), ...effects, ...rounded };
  return Object.keys(look).length > 0 ? { id: createId(), name, kind, ...look } : null;
}

/**
 * Whether the layer has a look of its own that a style of this kind would cover. With the style to hand, its
 * corners count only when the style has corners of its own: a style without them covers no corners.
 */
export function hasOwnLook(node: Node, kind: StyleKind, style?: SavedStyle): boolean {
  const surface = node.surface ?? {};
  if (kind === "effects") return Boolean(surface.shadows?.length || surface.blur);
  const cornersCount = canIncludeCorners(node, kind) && (style === undefined || style.corners !== undefined);
  return Boolean(surface.fills?.length || surface.strokes?.length || (node.paint.kind === "solid" && node.kind !== "image") || cornersCount);
}

/** Gives the layers a style (`id`), or takes their style of this kind away (`null`) and keeps what they show. */
export function chooseStyle(document: Document, nodeIds: readonly string[], kind: StyleKind, id: string | null): { operations: Operation[]; covered: number } {
  const field = STYLE_FIELD[kind];
  const operations: Operation[] = [];
  let covered = 0;
  for (const nodeId of nodeIds) {
    const node = storedNode(document, nodeId);
    if (!node || (node[field] ?? null) === id) continue;
    if (id === null) operations.push({ kind: "UpdateNode", id: node.id, patch: detachedStylePatch(document, node, [field]) });
    else {
      if (!node[field] && hasOwnLook(node, kind, document.styles?.find((item) => item.id.value === id))) covered += 1;
      operations.push({ kind: "UpdateNode", id: node.id, patch: { [field]: id } });
    }
  }
  return { operations, covered };
}
