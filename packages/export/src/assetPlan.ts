// V5-F14: what "Assets" hands over to a developer or an agent: the files of the export rows, the icons and the pictures
// the design shows. The editor, the command line and the MCP tool take this one list, so their files are the same.
// Private and confidential layers are kept from agents, not from the person who owns the file: the list of a person
// holds them, marked, as their picture export draws them. The command line and an agent get neither, and a hidden
// layer is in nobody's list. Nothing is stored in the document.
import {
  defaultVariantMap,
  documentInUse,
  exportNames,
  HIDDEN_LAYER_REASON,
  planExportAll,
  rowRequest,
  withoutWithheld,
  type Document,
  type ExportEntry,
  type ExportRow,
  type Node,
  type PictureRequest,
} from "@layouthero/core";
import { expandInstances } from "./expandInstances";
import { imageExtension } from "./assetNames";

export type AssetKind = "export" | "icon" | "picture";

/** Who the list is for. Where it is not said, it is for someone who must not get private or confidential layers. */
export type Audience = "person" | "others";
/** What a file of the list shows that is kept from agents. */
export type AssetMark = "private" | "confidential";

/** The largest side of what is taken for an icon by its size and content. */
export const ICON_SIDE = 64;

export interface AssetItem {
  /** Stays the same while the layer or picture does: what is ticked and changed is kept by it. */
  key: string;
  kind: AssetKind;
  /** The layer or area; for a picture the first layer that shows it. */
  id: string;
  name: string;
  page_id: string;
  page_name: string;
  /** The size in the design, px; for a picture the box of the first layer that shows it. */
  width: number;
  height: number;
  /** A private or confidential layer: in a person's list alone. */
  private?: true;
  /** An icon guessed from its size and content. */
  found?: true;
  /** How many layers show this one file. */
  uses: number;
  /** The rows kept on the layer or area. */
  rows?: ExportRow[];
  asset_ref?: string;
  /** In the list of a person only: the file shows a layer that the command line and agents do not get. */
  mark?: AssetMark;
}

/** One file of the hand-over. */
export interface HandOverFile {
  key: string;
  kind: AssetKind;
  name: string;
  page_id: string;
  page_name: string;
  path: string;
  /** What is drawn; absent for a picture that goes as it is stored. */
  request?: PictureRequest;
  /** The stored picture this file is, or is drawn from. */
  asset_ref?: string;
  /** Set for a picture that goes as it is stored: its asset. */
  original?: string;
}

export interface ListChoice {
  /** For a person's own list. Absent for an agent and the command line, which get nothing of a private layer. */
  withPrivate?: boolean;
}

export interface HandOverChoice extends ListChoice {
  /** Who the list is for; `withPrivate` says the same in the other form. Where it is not said, it is for others. */
  audience?: Audience;
  /** Only these items; absent: all. */
  only?: ReadonlySet<string>;
  /** The format and size chosen for an item, in place of what it would get. */
  rows?: ReadonlyMap<string, readonly ExportRow[]>;
  /** The ending of the bytes of a stored picture; "png" where not said. */
  extensionOf?: (assetRef: string) => string;
}

/** An icon with no choice of its own is an SVG. */
export const ICON_ROWS: readonly ExportRow[] = [{ format: "svg" }];

interface Tree {
  byId: ReadonlyMap<string, Node>;
  shown: (node: Node) => boolean;
}

/** The pictures one layer draws itself. */
function picturesOf(node: Node): string[] {
  const paints = [
    ...(node.surface?.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0).map((fill) => fill.paint),
    ...(node.surface?.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0).flatMap((stroke) => stroke.paint ?? []),
  ];
  const fills = paints.flatMap((paint) => (paint.kind === "image" && paint.status !== "broken" && paint.asset_ref ? [paint.asset_ref] : []));
  return node.kind === "image" && node.asset_ref ? [node.asset_ref, ...fills] : fills;
}

/** The layer and what is shown in it, the layer first. */
function within(node: Node, tree: Tree): Node[] {
  if (!tree.shown(node)) return [];
  return [node, ...node.children.flatMap((child) => within(tree.byId.get(child.value)!, tree))];
}

const draws = (node: Node): boolean =>
  (node.kind === "rect" || node.kind === "ellipse") &&
  (node.paint.kind !== "none" || Boolean(node.surface?.fills?.length || node.surface?.strokes?.length || node.surface?.curves?.length || node.surface?.network));

/**
 * A small frame, group or component that holds shapes and drawn paths and nothing else. `component`: the layer is an
 * instance, whose component can be one shape on its own.
 */
function iconNodes(root: Node, tree: Tree, component: boolean): Node[] | null {
  const { width, height } = root.geometry;
  if (!(width > 0 && width <= ICON_SIDE && height > 0 && height <= ICON_SIDE)) return null;
  if (!component && root.kind !== "frame" && root.kind !== "group") return null;
  const nodes = within(root, tree);
  const shapesOnly = nodes.every((node) => (node.kind === "rect" || node.kind === "ellipse" || node.kind === "frame" || node.kind === "group") && picturesOf(node).length === 0);
  return shapesOnly && nodes.some(draws) ? nodes : null;
}

/**
 * What two icons must share to be one file: everything that is drawn. Ids are told apart by their order; where the
 * layer stands on the page, and what only its place reads, do not count.
 */
function lookOf(nodes: readonly Node[]): string {
  const [root, ...rest] = nodes;
  const bare = ({ id: _id, name: _name, parent_id: _parent, locked: _locked, semantic_role: _role, export_settings: _rows, component_ref: _component, variant: _variant, overrides: _overrides, ...drawn }: Node) => drawn;
  const { placement: _placement, grid_span: _span, width_overrides: _widths, size_mode: _mode, geometry, ...top } = bare(root!);
  let look = JSON.stringify([{ ...top, width: geometry.width, height: geometry.height, rotation: geometry.rotation }, ...rest.map(bare)]);
  nodes.forEach((node, at) => (look = look.split(`"${node.id.value}"`).join(`"#${at}"`)));
  return look;
}

/** The name of the file of a component: its own, with the variant where that is not the usual one. */
function componentName(document: Document, node: Node): string | null {
  const component = document.components.find((item) => item.id.value === node.component_ref?.value);
  if (!component) return null;
  const usual = defaultVariantMap(component);
  const other = Object.entries(node.variant ?? {}).filter(([axis, value]) => usual[axis] !== value);
  return [component.name, ...other.map(([, value]) => value)].join("_");
}

const stronger = (a: AssetMark | undefined, b: AssetMark | undefined): AssetMark | undefined => (a === "confidential" || b === "confidential" ? "confidential" : (a ?? b));
const markOf = (node: Node): AssetMark | undefined => (node.semantic_role === "private" || node.semantic_role === "confidential" ? node.semantic_role : undefined);

/**
 * The mark of each layer of a page: what it, what holds it, or what it holds is. `kept`: the layers that are kept from
 * agents for other reasons, as a layer shaped by a private one.
 */
function marksOf(roots: readonly string[], byId: ReadonlyMap<string, Node>, kept: ReadonlySet<string>): { own: Map<string, AssetMark>; holds: Map<string, AssetMark> } {
  const own = new Map<string, AssetMark>();
  const holds = new Map<string, AssetMark>();
  const walk = (id: string, above: AssetMark | undefined): AssetMark | undefined => {
    const node = byId.get(id)!;
    if (!node.visible || node.opacity === 0) return undefined;
    const mine = stronger(above, markOf(node) ?? (kept.has(id) ? "private" : undefined));
    if (mine) own.set(id, mine);
    let all = mine;
    for (const child of node.children) all = stronger(all, walk(child.value, mine));
    if (all) holds.set(id, all);
    return all;
  };
  for (const id of roots) walk(id, undefined);
  return { own, holds };
}

const overlaps = (a: Node["geometry"], b: { x: number; y: number; width: number; height: number }): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The design that is handed over from, the files of its rows and the list of its assets, for one audience. */
function survey(source: Document, audience: Audience | ListChoice): { document: Document; entries: ExportEntry[]; items: AssetItem[] } {
  const person = audience === "person" || (typeof audience === "object" && audience.withPrivate === true);
  const kept = withoutWithheld(source);
  // What is listed is found in the design without what is withheld; what is drawn is the whole design, where an
  // agent's drawing turns those layers into grey boxes (`withhold`).
  const drawn = documentInUse(source);
  const document = person ? drawn : kept.document;
  const withheld: ReadonlySet<string> = person ? new Set() : kept.withheld;
  // The rows are the files of Export all: of a person, or of an agent.
  const entries = planExportAll(document, { without: withheld }).filter((entry) => entry.missing !== HIDDEN_LAYER_REASON);
  const expanded = expandInstances(document).document;
  const exports: AssetItem[] = [];
  const icons = new Map<string, AssetItem>();
  const pictures = new Map<string, AssetItem>();

  for (const [at, page] of document.manifest.pages.entries()) {
    const nodes = expanded.manifest.pages[at]!.nodes;
    const tree: Tree = {
      byId: new Map(nodes.map((node) => [node.id.value, node])),
      shown: (node) => node.visible && node.opacity !== 0 && !withheld.has(node.id.value),
    };
    const stored = new Map(page.nodes.map((node) => [node.id.value, node]));
    const marks = person ? marksOf(page.ordered_root_ids.map((root) => root.value), tree.byId, kept.withheld) : { own: new Map<string, AssetMark>(), holds: new Map<string, AssetMark>() };
    const areaMark = (rect: { x: number; y: number; width: number; height: number }): AssetMark | undefined =>
      page.ordered_root_ids.reduce<AssetMark | undefined>((mark, root) => (overlaps(tree.byId.get(root.value)!.geometry, rect) ? stronger(mark, marks.holds.get(root.value)) : mark), undefined);
    const rows = new Map<string, ExportRow[]>();
    for (const entry of entries) {
      if (entry.page_id !== page.id.value) continue;
      const key = `${entry.kind}:${entry.id}`;
      const layer = stored.get(entry.id);
      const area = page.export_areas?.find((item) => item.id.value === entry.id);
      const box = layer?.geometry ?? area!.rect;
      const { page_id: _page, source: _source, ...settings } = entry.request;
      if (!rows.has(key)) {
        rows.set(key, []);
        const mark = layer ? stronger(marks.own.get(entry.id), marks.holds.get(entry.id)) : areaMark(area!.rect);
        exports.push({ key, kind: "export", id: entry.id, name: entry.name, page_id: entry.page_id, page_name: entry.page_name, width: box.width, height: box.height, uses: 1, rows: rows.get(key)!, ...(mark ? { mark, private: true as const } : {}) });
      }
      rows.get(key)!.push(layer ? (layer.export_settings?.[entry.row] ?? (settings as ExportRow)) : area!.export_settings![entry.row]!);
    }

    const walk = (id: string, owner: Node): void => {
      const node = tree.byId.get(id)!;
      if (!tree.shown(node)) return;
      const layer = stored.get(id);
      const own = layer ?? owner;
      const mark = stronger(marks.own.get(id), marks.holds.get(id));
      const item = (kind: AssetKind, key: string, name: string, marked: AssetMark | undefined): AssetItem => ({
        key, kind, id: own.id.value, name, page_id: page.id.value, page_name: page.name, width: node.geometry.width, height: node.geometry.height, uses: 1,
        ...(marked ? { mark: marked, private: true as const } : {}),
      });
      /** One file shown by several layers goes by the first that everyone gets, so that it is named for all alike. */
      const shownAgain = (found: Map<string, AssetItem>, key: string, next: AssetItem): void => {
        const known = found.get(key);
        if (!known) found.set(key, next);
        else found.set(key, { ...(known.mark && !next.mark ? next : known), uses: known.uses + 1 });
      };
      // A layer with rows is handed over with them; an icon inside another is part of it.
      const shapes = layer && !rows.has(`layer:${id}`) ? iconNodes(node, tree, layer.kind === "instance") : null;
      if (shapes) {
        const component = layer!.kind === "instance" ? componentName(document, layer!) : null;
        const look = `${component ?? layer!.name}\n${lookOf(shapes)}`;
        shownAgain(icons, look, { ...item("icon", `icon:${id}`, component ?? layer!.name, mark), found: true });
        return;
      }
      for (const asset of new Set(picturesOf(node))) {
        // A picture is the stored file: only the layer that shows it says whether it is kept from agents.
        shownAgain(pictures, asset, { ...item("picture", `picture:${asset}`, own.name, marks.own.get(id)), asset_ref: asset });
      }
      for (const child of node.children) walk(child.value, own);
    };
    for (const root of page.ordered_root_ids) walk(root.value, tree.byId.get(root.value)!);
  }
  return { document: drawn, entries, items: [...exports, ...icons.values(), ...pictures.values()] };
}

export const listAssets = (document: Document, audience: Audience | ListChoice = "others"): AssetItem[] => survey(document, audience).items;

/** `extensionOf` for the stored pictures of a project: the ending their bytes call for. */
export const assetExtensions =
  (assets: Record<string, Uint8Array>) =>
  (ref: string): string => (assets[ref] && imageExtension(assets[ref])) ?? "png";

/** The files of the chosen items and the design they are drawn from. */
export function planHandOver(source: Document, choice: HandOverChoice = {}): { document: Document; items: AssetItem[]; files: HandOverFile[] } {
  const { document, entries, items } = survey(source, choice.audience ?? (choice.withPrivate ? "person" : "others"));
  // The files of the rows are named as Export all names them; the others stand in folders of their own.
  const name = exportNames(entries.map((entry) => entry.path));
  const made = new Map<AssetItem, HandOverFile[]>();
  // What everyone gets is named first, so that a marked file of a person never takes its name.
  for (const item of [...items.filter((one) => !one.mark), ...items.filter((one) => one.mark)]) {
    const base = { key: item.key, kind: item.kind, name: item.name, page_id: item.page_id, page_name: item.page_name, ...(item.asset_ref ? { asset_ref: item.asset_ref } : {}) };
    const chosen = choice.rows?.get(item.key);
    const drawn = (rows: readonly ExportRow[], folder: string): HandOverFile[] =>
      rows.map((row) => {
        const picture = item.kind === "picture" ? { kind: "layers" as const, layer_ids: ["picture"] } : null;
        const area = item.key.startsWith("area:") ? { kind: "area" as const, area_id: item.id } : null;
        const { request, prefix, suffix } = rowRequest(item.page_id, picture ?? area ?? { kind: "layers", layer_ids: [item.id] }, row);
        return { ...base, request, path: name({ name: `${folder}${item.name}`, prefix, suffix, extension: request.format, folders: true, fallback: item.kind }) };
      });

    let own: HandOverFile[];
    if (item.kind === "export") {
      // Without a choice of their own the rows are the files of Export all, names included.
      own = chosen ? drawn(chosen, "") : entries.filter((entry) => `${entry.kind}:${entry.id}` === item.key).map((entry) => ({ ...base, request: entry.request, path: entry.path }));
    } else if (item.kind === "icon") {
      own = drawn(chosen ?? ICON_ROWS, "icons/");
    } else {
      own = chosen
        ? drawn(chosen, "pictures/")
        : [{ ...base, original: item.asset_ref!, path: name({ name: `pictures/${item.name}`, extension: choice.extensionOf?.(item.asset_ref!) ?? "png", folders: true, fallback: "picture" }) }];
    }
    if (!choice.only || choice.only.has(item.key)) made.set(item, own);
  }
  return { document, items, files: items.flatMap((item) => made.get(item) ?? []) };
}
