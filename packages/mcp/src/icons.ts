// V5-F09: search, insert and swap of icons for agents and the command line. The host brings the sets; this
// package ships no icon data. Insert and swap only build operations: an agent gets them as a proposal.
import {
  DEFAULT_ICON_COLOR,
  MAX_ICON_LABEL,
  DEFAULT_ICON_SIZE,
  createId,
  iconDrawingOf,
  iconLayer,
  listableSets,
  parseId,
  searchIcons,
  type Document,
  type IconDrawing,
  type IconSet,
  type Operation,
  type Page,
  type Rgba,
} from "@layouthero/core";
import type { McpSession, McpTool } from "./types";

export const MAX_ICON_HITS = 50;

export interface IconResult {
  /** What insert and swap take as `icon`. */
  icon: string;
  set: string;
  name: string;
  license: string;
  version: string;
  weights?: string[];
}

export function iconResults(sets: readonly IconSet[], query: string, set?: string, limit = 20): { total: number; results: IconResult[] } {
  const hits = searchIcons(sets, query, set ? { set } : {});
  const results = hits.slice(0, Math.max(1, Math.min(limit, MAX_ICON_HITS))).map((hit) => {
    const own = sets.find((item) => item.id === hit.set)!;
    return {
      icon: `${hit.set}:${hit.name}`,
      set: hit.set,
      name: hit.name,
      license: own.licenseOf(hit.name),
      version: own.version,
      ...(own.weights ? { weights: [...own.weights] } : {}),
    };
  });
  return { total: hits.length, results };
}

/** The drawing of "set:name". Throws what is wrong with it. A label given here is the drawing's own: the swap takes it. */
export function namedDrawing(sets: readonly IconSet[], icon: string, weight?: string, label?: string): IconDrawing {
  const [setId, name, ...rest] = icon.split(":");
  const set = listableSets(sets).find((item) => item.id === setId);
  if (!set || !name || rest.length > 0) {
    throw new Error(`name an icon as set:name, with one of the sets ${listableSets(sets).map((item) => item.id).join(", ")}; got "${icon}"`);
  }
  const drawing = iconDrawingOf(set, name, weight);
  if (typeof drawing === "string") throw new Error(drawing);
  if (label !== undefined) {
    const text = label.trim();
    if (text.length === 0 || text.length > MAX_ICON_LABEL) throw new Error(`a label is a text of 1 to ${MAX_ICON_LABEL} characters`);
    return { ...drawing, icon: { ...drawing.icon, label: text } };
  }
  return drawing;
}

/** `#rgb`, `#rrggbb` or `#rrggbbaa`. */
export function parseIconColor(value: string): Rgba {
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(value)?.[1];
  if (!hex) throw new Error(`a color is written as #rrggbb; got "${value}"`);
  const full = hex.length === 3 ? [...hex].map((part) => part + part).join("") : hex;
  const [r, g, b, a = 255] = full.match(/../g)!.map((part) => parseInt(part, 16));
  return { r: r!, g: g!, b: b!, a };
}

export interface IconPlace {
  x?: number;
  y?: number;
  size?: number;
  color?: Rgba;
  /** Page to put it on; the first one without it, or the page of `parent_id`. */
  page_id?: string;
  parent_id?: string;
}

/** The page a new layer goes to: the one named, that of its parent, or the first. */
export function pageForNew(document: Document, place: { page_id?: string; parent_id?: string }): Page {
  const { pages } = document.manifest;
  const parent = place.parent_id;
  const page = place.page_id
    ? pages.find((item) => item.id.value === place.page_id)
    : parent
      ? pages.find((item) => item.nodes.some((node) => node.id.value === parent))
      : pages[0];
  if (!page) throw new Error(place.page_id ? `there is no page ${place.page_id}` : `there is no layer ${parent}`);
  return page;
}

export function insertIconOperations(document: Document, drawing: IconDrawing, place: IconPlace = {}): { id: string; operations: Operation[] } {
  const parent = place.parent_id;
  const page = pageForNew(document, place);
  const size = place.size ?? DEFAULT_ICON_SIZE;
  if (!(Number.isFinite(size) && size > 0)) throw new Error("size must be above 0");
  const id = createId();
  const node = iconLayer({
    drawing, id, size, x: place.x ?? 0, y: place.y ?? 0, color: place.color ?? DEFAULT_ICON_COLOR,
    parent_id: parent ? parseId(parent) : null,
  });
  return { id: id.value, operations: [{ kind: "CreateNode", node, page_id: page.id }] };
}

export function swapIconOperations(drawing: IconDrawing, layerIds: readonly string[]): Operation[] {
  if (layerIds.length === 0) throw new Error("name at least one layer to swap");
  return layerIds.map((id) => ({ kind: "SwapIcon", id: parseId(id), drawing }));
}

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const count = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/**
 * The `icons` tool. `propose` is the server's own propose tool, so an insert or a swap passes the same
 * checks and waits for the same approval as any other change.
 */
export function buildIconTool(document: () => Document, loadSets: () => Promise<readonly IconSet[]>, propose: McpTool): McpTool {
  return {
    name: "icons",
    version: "1.0.0",
    description:
      'Built-in open icon sets. action "search" (query in English, optional set and limit) lists icons as set:name. ' +
      'action "insert" (icon, optional weight, size, x, y, color "#rrggbb", page_id, parent_id) and action "swap" (icon, layer_ids, optional weight). ' +
      'Both take an optional label, the name a screen reader hears for the icon. ' +
      "return a proposal: nothing changes until it is applied. To give icons that are in the document another color, " +
      'call "propose" with {"kind":"SetIconStyle","id":<layer id>,"style":{"color":{"r":0,"g":0,"b":0,"a":255}}} for each',
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["search", "insert", "swap"] },
        query: { type: "string" },
        set: { type: "string" },
        limit: { type: "number" },
        icon: { type: "string" },
        weight: { type: "string" },
        size: { type: "number" },
        x: { type: "number" },
        y: { type: "number" },
        color: { type: "string" },
        page_id: { type: "string" },
        parent_id: { type: "string" },
        label: { type: "string" },
        layer_ids: { type: "array" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args: Record<string, unknown>, session: McpSession) => {
      const sets = await loadSets();
      if (args.action === "search") return iconResults(sets, text(args.query) ?? "", text(args.set), count(args.limit));
      const icon = text(args.icon);
      if (!icon) throw new Error('name the icon as "set:name"');
      const drawing = namedDrawing(sets, icon, text(args.weight), text(args.label));
      if (args.action === "swap") {
        const ids = Array.isArray(args.layer_ids) ? args.layer_ids.filter((id): id is string => typeof id === "string") : [];
        return propose.handler({ operations: swapIconOperations(drawing, ids), brief: `Swap ${ids.length} icon(s) for ${icon}` }, session);
      }
      if (args.action !== "insert") throw new Error('action is "search", "insert" or "swap"');
      const color = text(args.color);
      const { id, operations } = insertIconOperations(document(), drawing, {
        x: count(args.x), y: count(args.y), size: count(args.size),
        ...(color !== undefined ? { color: parseIconColor(color) } : {}),
        page_id: text(args.page_id), parent_id: text(args.parent_id),
      });
      const proposal = await propose.handler({ operations, brief: `Insert ${icon}` }, session);
      return { ...(proposal as Record<string, unknown>), layer_id: id };
    },
  };
}
