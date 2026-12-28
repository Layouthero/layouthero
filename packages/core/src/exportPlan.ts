// V5-F14: what "Export all" makes: one file for every row of every layer and export area that has rows, in the order
// of the pages, with its name. Drawing them is the export package's work; here nothing is drawn and nothing changes.
import { exportNames } from "./exportName";
import { exportRowsOf, rowSettings, type ExportRow } from "./exportSettings";
import { resolveInstance } from "./components";
import { documentInUse } from "./library";
import type { PictureRequest, PictureSource } from "./pictureExport";
import type { Document, ExportArea, Node, Page } from "./index";

/** The most one ZIP holds. It is built in memory, and a phone has less of it. */
export const EXPORT_ZIP_LIMITS = {
  desktop: { files: 500, bytes: 512 * 1024 * 1024 },
  touch: { files: 200, bytes: 128 * 1024 * 1024 },
} as const;

export interface ExportEntry {
  kind: "layer" | "area";
  /** The layer or area. */
  id: string;
  name: string;
  page_id: string;
  page_name: string;
  /** Which row, from 0. */
  row: number;
  request: PictureRequest;
  /** Where the file stands in the ZIP or the chosen folder. */
  path: string;
  /** Why this file cannot be made, when that is known without drawing. */
  missing?: string;
}

export interface ExportChoice {
  /** Only these layers and areas; absent: all that have rows. */
  ids?: ReadonlySet<string>;
  /**
   * Layers that are not listed at all: the ones `withoutWithheld` names. Taking their rows from the copy is not
   * enough, because an instance without rows of its own has those of its component.
   */
  without?: ReadonlySet<string>;
}

/** The request one row makes of one layer or area, and the name of its file. */
export function rowRequest(pageId: string, source: PictureSource, row: ExportRow): { request: PictureRequest; prefix: string; suffix: string } {
  const { prefix, suffix, ...settings } = rowSettings(row);
  return { request: { page_id: pageId, source, ...settings }, prefix, suffix };
}

/** An instance that shows nothing because its component, a variant or an override hides the root. */
function hiddenWithin(document: Document, node: Node): boolean {
  if (node.kind !== "instance") return false;
  // The root of the component comes first.
  return resolveInstance(document, node).resolved_nodes[0]?.node.visible === false;
}

/** The layers of a page with rows of their own or of their component, in the order of the layer tree. */
function layersWithRows(document: Document, page: Page): { node: Node; rows: readonly ExportRow[]; shown: boolean }[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const found: { node: Node; rows: readonly ExportRow[]; shown: boolean }[] = [];
  const seen = new Set<string>();
  const walk = (id: string, shown: boolean): void => {
    const node = byId.get(id);
    if (!node || seen.has(id)) return;
    seen.add(id);
    const visible = shown && node.visible;
    const rows = exportRowsOf(document, node);
    if (rows.length > 0) found.push({ node, rows, shown: visible && !hiddenWithin(document, node) });
    for (const child of node.children) walk(child.value, visible);
  };
  for (const root of page.ordered_root_ids) walk(root.value, true);
  return found;
}

export const HIDDEN_LAYER_REASON = "The layer is hidden.";

export function planExportAll(document: Document, choice: ExportChoice = {}): ExportEntry[] {
  const nameFile = exportNames();
  const entries: ExportEntry[] = [];
  const add = (page: Page, kind: ExportEntry["kind"], id: string, name: string, rows: readonly ExportRow[], missing?: string): void => {
    if (choice.without?.has(id) || (choice.ids && !choice.ids.has(id))) return;
    const source: PictureSource = kind === "area" ? { kind: "area", area_id: id } : { kind: "layers", layer_ids: [id] };
    rows.forEach((row, index) => {
      const { request, prefix, suffix } = rowRequest(page.id.value, source, row);
      const path = nameFile({ name, prefix, suffix, extension: request.format, folders: true, fallback: kind === "area" ? "area" : "picture" });
      entries.push({ kind, id, name, page_id: page.id.value, page_name: page.name, row: index, request, path, ...(missing ? { missing } : {}) });
    });
  };
  for (const page of document.manifest.pages) {
    for (const { node, rows, shown } of layersWithRows(document, page)) add(page, "layer", node.id.value, node.name, rows, shown ? undefined : HIDDEN_LAYER_REASON);
    for (const area of (page.export_areas ?? []) as ExportArea[]) if (area.export_settings?.length) add(page, "area", area.id.value, area.name, area.export_settings);
  }
  return entries;
}

const isWithheld = (node: Node): boolean => node.semantic_role === "private" || node.semantic_role === "confidential";

/**
 * Without what would show a withheld layer of a component again: an opacity given to it by an override or a variant.
 * A key is `layer.opacity`, or a path `outer/layer.opacity`.
 */
function withoutReveals<T extends Record<string, unknown>>(values: T, withheld: ReadonlySet<string>): T {
  const reveals = (key: string): boolean => key.endsWith(".opacity") && key.slice(0, -".opacity".length).split("/").some((id) => withheld.has(id));
  const keys = Object.keys(values);
  return keys.some(reveals) ? (Object.fromEntries(keys.filter((key) => !reveals(key)).map((key) => [key, values[key]])) as T) : values;
}

/**
 * The document an agent may have pictures of: private and confidential layers, and all they contain, are not drawn
 * and have no rows. They keep their places, so that the rest is laid out as on the page. A layer that is shaped by
 * such a layer (a mask or a boolean shape) is not drawn either: its outline would show theirs.
 */
export function withoutWithheld(source: Document): { document: Document; withheld: ReadonlySet<string> } {
  const document = documentInUse(source);
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const all = [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
  const byId = new Map(all.map((node) => [node.id.value, node]));

  /** Components of which the root is withheld, directly or through a nested instance. */
  const rootWithheld = (componentId: string, seen: Set<string>): boolean => {
    const component = components.get(componentId);
    if (!component || seen.has(componentId)) return false;
    seen.add(componentId);
    const root = byId.get(component.root_node_id.value);
    return !!root && (isWithheld(root) || (!!root.component_ref && rootWithheld(root.component_ref.value, seen)));
  };

  const withheld = new Set<string>();
  const take = (id: string): void => {
    if (withheld.has(id)) return;
    withheld.add(id);
    for (const child of byId.get(id)?.children ?? []) take(child.value);
  };
  for (const node of all) if (isWithheld(node) || (node.component_ref && rootWithheld(node.component_ref.value, new Set()))) take(node.id.value);
  for (let grew = withheld.size > 0; grew; ) {
    const before = withheld.size;
    for (const node of all) {
      const mask = node.surface?.mask?.mask_id;
      if ((mask && withheld.has(mask)) || node.surface?.boolean?.argument_ids.some((id) => withheld.has(id))) take(node.id.value);
    }
    grew = withheld.size > before;
  }
  if (withheld.size === 0) return { document, withheld };

  const clean = (found: Node): Node => {
    const overrides = withoutReveals(found.overrides, withheld);
    const node = overrides === found.overrides ? found : { ...found, overrides };
    if (!withheld.has(node.id.value)) return node;
    const { export_settings: _rows, surface, ...rest } = node;
    const { mask: _mask, boolean: _boolean, ...painted } = surface ?? {};
    return { ...rest, opacity: 0, ...(surface ? { surface: painted } : {}) };
  };
  return {
    withheld,
    document: {
      ...document,
      manifest: { ...document.manifest, pages: document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map(clean) })) },
      components: document.components.map((component) => ({
        ...component,
        nodes: component.nodes.map(clean),
        ...(component.variants ? { variants: component.variants.map((variant) => ({ ...variant, properties: withoutReveals(variant.properties, withheld) })) } : {}),
      })),
    },
  };
}
