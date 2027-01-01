/**
 * V5-F11: a page is duplicated (`DuplicatePage`) and layers move to another page (`MoveNodeToPage`). Neither adds a
 * field to the file. The native core does the same (`lh_commands::page_edits`); both read the cases in
 * `__fixtures__/page-move-cases.json` and `page-copy-cases.json`.
 *
 * A copy is the whole page object with its ids rewritten, so a field a later release adds comes along without a
 * change here. A move keeps every id, so a component source stays the source.
 */
import type { Document, Id, Node, Page, PrototypeLink } from "./index";
import { resolveAxisAnchor } from "./placement";
import { pointToCopies } from "./surface";
import { placedInParent, type TurnedBox } from "./turnedBox";

/** Where a layer is drawn on its page. The stored place of a layer in auto layout says nothing. */
export interface DrawnBox {
  id: Id;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OperationDuplicatePage {
  kind: "DuplicatePage";
  /** The page that is copied. */
  id: Id;
  /** The copy; the ids inside it are this one followed by `-1`, `-2`, and so on. */
  new_id: Id;
  name: string;
}

export interface OperationMoveNodeToPage {
  kind: "MoveNodeToPage";
  id: Id;
  page_id: Id;
  /** More layers of the same page that move along and keep their places to each other. */
  with?: Id[];
  drawn?: DrawnBox[];
  /** A link with one end on each page cannot stay. Without this the move is refused and the links are named. */
  remove_links?: true;
}

/** Px between what a page holds and layers that would otherwise cover it. */
export const PAGE_MOVE_GAP = 40;

const MAX_ID = 128;

export type PageEditResult =
  | { ok: true; changed: Id[] }
  | { ok: false; code: "VALIDATION" | "NODE_NOT_FOUND" | "LOCKED"; message: string };

type Refusal = Extract<PageEditResult, { ok: false }>;
const refuse = (code: Refusal["code"], message: string): Refusal => ({ ok: false, code, message });

/** A turn leaves tails in the last places of a number. */
const thousandth = (value: number) => Math.round(value * 1000) / 1000 + 0;

const copyOf = <T>(value: T): T => structuredClone(value);

/** The ids a link depends on. */
const linkEnds = (link: PrototypeLink): string[] => [
  link.source_node_id.value,
  link.target_frame_id.value,
  ...(link.variant_change ? [link.variant_change.instance_node_id.value] : []),
];

const leadsSomewhere = (link: PrototypeLink, here: { has(id: string): boolean }): boolean => linkEnds(link).every((id) => here.has(id));

/** Links of the page with an end that is not on it. A copy of the page does not take them. */
export function brokenPrototypeLinks(page: Page): PrototypeLink[] {
  const here = new Set(page.nodes.map((node) => node.id.value));
  return (page.prototype?.links ?? []).filter((link) => !leadsSomewhere(link, here));
}

export interface PageLinkSplit {
  /** Links whose ends all move: they go with the layers. */
  follow: PrototypeLink[];
  /** Links with an end on each side: they cannot stay. */
  cut: PrototypeLink[];
  stay: PrototypeLink[];
}

/** What happens to the links of `page` when the layers `moved` leave it. An end that is not on the page counts for neither side. */
export function splitLinks(page: Page, moved: ReadonlySet<string>): PageLinkSplit {
  const here = new Set(page.nodes.map((node) => node.id.value));
  const split: PageLinkSplit = { follow: [], cut: [], stay: [] };
  for (const link of page.prototype?.links ?? []) {
    const ends = linkEnds(link).filter((id) => here.has(id));
    const leaving = ends.filter((id) => moved.has(id)).length;
    (leaving === 0 ? split.stay : leaving === ends.length ? split.follow : split.cut).push(link);
  }
  return split;
}

/** Layers in the order they are painted. */
function paintOrder(page: Page, byId: ReadonlyMap<string, Node>): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const stack = page.ordered_root_ids.map((id) => id.value).reverse();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    const children = byId.get(id)?.children ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]!.value);
  }
  return order;
}

interface Picked {
  source: Page;
  target: Page;
  byId: Map<string, Node>;
  /** The named layers that move by themselves, in paint order; one inside another moves with it. */
  tops: Node[];
  /** `tops` and everything inside them. */
  moved: Set<string>;
}

/** The checks of a move that need no place: which layers go, or why none does. */
export function pickForPageMove(document: Document, ids: readonly Id[], pageId: Id): ({ ok: true } & Picked) | Refusal {
  const target = document.manifest.pages.find((page) => page.id.value === pageId.value);
  if (!target) return refuse("NODE_NOT_FOUND", `Page ${pageId.value} not found`);
  const wanted = new Set(ids.map((id) => id.value));
  const pageOf = new Map<string, Page>();
  for (const page of document.manifest.pages) for (const node of page.nodes) if (wanted.has(node.id.value)) pageOf.set(node.id.value, page);
  for (const id of wanted) {
    if (pageOf.has(id)) continue;
    return document.components.some((component) => component.nodes.some((node) => node.id.value === id))
      ? refuse("VALIDATION", `Layer ${id} is part of a component and is on no page`)
      : refuse("NODE_NOT_FOUND", `Node ${id} not found`);
  }
  const sources = new Set(pageOf.values());
  if (sources.size > 1) return refuse("VALIDATION", "Only layers of one page move together");
  const source = [...sources][0]!;
  if (source === target) return refuse("VALIDATION", `Layer ${ids[0]!.value} is already on that page`);

  const byId = new Map(source.nodes.map((node) => [node.id.value, node]));
  const ancestorsOf = (node: Node): Node[] => {
    const chain: Node[] = [];
    const seen = new Set([node.id.value]);
    for (let parent = node.parent_id && byId.get(node.parent_id.value); parent && !seen.has(parent.id.value); parent = parent.parent_id && byId.get(parent.parent_id.value)) {
      seen.add(parent.id.value);
      chain.push(parent);
    }
    return chain;
  };
  const named = [...wanted].map((id) => byId.get(id)!).filter((node) => !ancestorsOf(node).some((parent) => wanted.has(parent.id.value)));
  for (const node of named) {
    for (const parent of ancestorsOf(node)) {
      if (parent.kind === "instance") return refuse("VALIDATION", `Layer ${node.id.value} is inside an instance and stays with it`);
      if (parent.locked) return refuse("LOCKED", `Node ${parent.id.value} is locked`);
    }
  }
  const moved = new Set<string>();
  const stack = named.map((node) => node.id.value);
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = byId.get(id);
    if (!node || moved.has(id)) continue;
    if (node.locked) return refuse("LOCKED", `Node ${id} is locked`);
    moved.add(id);
    for (const child of node.children) stack.push(child.value);
  }
  const order = new Map(paintOrder(source, byId).map((id, index) => [id, index]));
  const tops = named.sort((a, b) => (order.get(a.id.value) ?? 0) - (order.get(b.id.value) ?? 0));
  return { ok: true, source, target, byId, tops, moved };
}

/** The geometry of `node` in a holder of this size, where a pin of the layer has the say. */
function geometryIn(node: Node, holder: { width: number; height: number }, size: { width: number; height: number }): Node["geometry"] {
  const own = { ...node.geometry, width: size.width, height: size.height };
  if (!node.placement) return own;
  const across = resolveAxisAnchor(node.placement.x, holder.width, own.width, node.min[0], node.max[0]);
  const down = resolveAxisAnchor(node.placement.y, holder.height, own.height, node.min[1], node.max[1]);
  return { ...own, x: across.offset, width: across.size, y: down.offset, height: down.size };
}

export function moveToPage(document: Document, op: OperationMoveNodeToPage): PageEditResult {
  const picked = pickForPageMove(document, [op.id, ...(op.with ?? [])], op.page_id);
  if (!picked.ok) return picked;
  const { source, target, byId, tops, moved } = picked;

  const drawn = new Map<string, DrawnBox>();
  for (const box of op.drawn ?? []) {
    if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width < 0 || box.height < 0) {
      return refuse("VALIDATION", `The drawn box of ${box.id.value} needs finite numbers and no negative size`);
    }
    drawn.set(box.id.value, box);
  }

  // A mask and what it masks are layers of one page.
  for (const node of source.nodes) {
    const mask = node.surface?.mask?.mask_id;
    if (mask !== undefined && byId.has(mask) && moved.has(node.id.value) !== moved.has(mask)) {
      return refuse("VALIDATION", `Layer ${node.id.value} is masked by ${mask}: move them together`);
    }
  }

  const links = splitLinks(source, moved);
  if (links.cut.length > 0 && !op.remove_links) {
    const name = (id: Id) => JSON.stringify(byId.get(id.value)?.name ?? id.value);
    const listed = links.cut.map((link) => `${link.id.value} (${name(link.source_node_id)} to ${name(link.target_frame_id)})`);
    return refuse("VALIDATION", `Links cannot cross pages: ${listed.join(", ")}. Say remove_links to remove them`);
  }

  // Where each layer is drawn now, on the canvas. A top layer keeps its stored place to the pixel. A layer that
  // was held by turned layers keeps their turn, because nothing turns it on the new page.
  const boxes = tops.map((node) => {
    const seen = drawn.get(node.id.value);
    const size = seen ?? node.geometry;
    const at = (x: number, y: number, width: number, height: number, rotation: number) => ({ x, y, width, height, rotation });
    if (!node.parent_id) return at(node.geometry.x, node.geometry.y, size.width, size.height, node.geometry.rotation);
    const chain: Node[] = [node];
    for (let parent = byId.get(node.parent_id.value); parent && !chain.includes(parent); parent = parent.parent_id ? byId.get(parent.parent_id.value) : undefined) {
      chain.unshift(parent);
    }
    // From the outside in: a pinned layer is where its anchors put it, not at its stored place, and a turned
    // one turns what it holds.
    let own: Node["geometry"] = chain[0]!.geometry;
    let held: TurnedBox = own;
    for (const next of chain.slice(1)) {
      own = geometryIn(next, own, next === node ? size : next.geometry);
      held = placedInParent(own, held);
    }
    const rotation = held.rotation ?? 0;
    return seen
      ? at(seen.x, seen.y, seen.width, seen.height, rotation)
      : at(thousandth(held.x), thousandth(held.y), own.width, own.height, rotation);
  });
  const roots = new Set(target.ordered_root_ids.map((id) => id.value));
  const there = target.nodes.filter((node) => roots.has(node.id.value)).map((node) => node.geometry);
  const covers = boxes.some((a) => there.some((b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height));
  const shift = covers
    ? there.reduce((right, b) => Math.max(right, b.x + b.width), -Infinity) + PAGE_MOVE_GAP - boxes.reduce((left, a) => Math.min(left, a.x), Infinity)
    : 0;

  tops.forEach((node, index) => {
    const box = boxes[index]!;
    node.geometry = { ...node.geometry, x: box.x + shift, y: box.y, rotation: box.rotation };
    // What filled a frame or was pinned to it has no frame any more: it keeps the size it had there.
    if (node.parent_id) {
      if (node.size_mode[0] === "fill") node.geometry.width = box.width;
      if (node.size_mode[1] === "fill") node.geometry.height = box.height;
      node.size_mode = [node.size_mode[0] === "fill" ? "fixed" : node.size_mode[0], node.size_mode[1] === "fill" ? "fixed" : node.size_mode[1]];
    }
    if (node.parent_id) {
      const parent = byId.get(node.parent_id.value);
      if (parent) parent.children = parent.children.filter((child) => child.value !== node.id.value);
      node.parent_id = null;
      // A pin needs a parent, and a fill a layout, at every width. What else a range says stays with it.
      delete node.placement;
      const kept = (node.width_overrides ?? []).flatMap(({ range_ids, set }) => {
        const { placement: _placement, ...rest } = set;
        if (rest.size_mode) rest.size_mode = [rest.size_mode[0] === "fill" ? "fixed" : rest.size_mode[0], rest.size_mode[1] === "fill" ? "fixed" : rest.size_mode[1]];
        return Object.keys(rest).length > 0 ? [{ range_ids, set: rest }] : [];
      });
      if (kept.length > 0) node.width_overrides = kept;
      else delete node.width_overrides;
    }
  });

  const changed: Id[] = tops.map((node) => copyOf(node.id));
  const start = source.prototype?.start_frame_id;
  const startLeaves = start !== undefined && moved.has(start.value);
  if (links.follow.length > 0 || links.cut.length > 0 || startLeaves) {
    // The start screen is named on the other page only when that page has no prototype of its own.
    const startFollows = startLeaves && !target.prototype;
    if (links.follow.length > 0 || startFollows) {
      target.prototype ??= { links: [] };
      if (startFollows) target.prototype.start_frame_id = start;
      target.prototype.links.push(...links.follow);
    }
    const prototype = source.prototype!;
    prototype.links = links.stay;
    if (startLeaves) delete prototype.start_frame_id;
    if (prototype.links.length === 0 && !prototype.start_frame_id) delete source.prototype;
    changed.push(...links.cut.map((link) => copyOf(link.id)));
  }
  for (const section of source.sections ?? []) section.frame_ids = section.frame_ids.filter((id) => !moved.has(id.value));

  const topIds = new Set(tops.map((node) => node.id.value));
  source.ordered_root_ids = source.ordered_root_ids.filter((id) => !topIds.has(id.value));
  target.nodes.push(...source.nodes.filter((node) => moved.has(node.id.value)));
  source.nodes = source.nodes.filter((node) => !moved.has(node.id.value));
  target.ordered_root_ids.push(...tops.map((node) => copyOf(node.id)));
  return { ok: true, changed };
}

/** Every id a new one must differ from. */
function takenIds(document: Document): Set<string> {
  const taken = new Set([document.manifest.document_id.value, document.manifest.project_id.value]);
  const add = (items: readonly { id: Id }[] | undefined) => {
    for (const item of items ?? []) taken.add(item.id.value);
  };
  add(document.manifest.pages);
  for (const page of document.manifest.pages) {
    add(page.nodes);
    add(page.sections);
    add(page.export_areas);
    add(page.prototype?.links);
  }
  add(document.tokens);
  add(document.manifest.breakpoints);
  add(document.components);
  for (const component of document.components) add(component.nodes);
  return taken;
}

export function duplicatePage(document: Document, op: OperationDuplicatePage, deleted: ReadonlySet<string>): PageEditResult {
  const at = document.manifest.pages.findIndex((page) => page.id.value === op.id.value);
  if (at < 0) return refuse("NODE_NOT_FOUND", `Page ${op.id.value} not found`);
  const taken = takenIds(document);
  const free = (id: string) => !taken.has(id) && !deleted.has(id);
  if (!free(op.new_id.value)) return refuse("VALIDATION", `Duplicate or deleted page id ${op.new_id.value}`);

  const original = document.manifest.pages[at]!;
  const copy = copyOf(original);
  copy.id = copyOf(op.new_id);
  copy.name = op.name.trim();

  let count = 0;
  let clash: string | null = null;
  const next = (): Id => {
    const value = `${op.new_id.value}-${(count += 1)}`;
    if (value.length > MAX_ID || !free(value)) clash ??= value;
    return { value };
  };
  const layers = new Map(copy.nodes.map((node) => [node.id.value, next()]));
  // A copy keeps the words and the hiding, not the file name: a second page may not claim it.
  // A social picture that is a frame of this page points at the frame's copy.
  if (copy.web) {
    const web = { ...copy.web };
    delete web.path;
    if (web.image && "node_id" in web.image && layers.has(web.image.node_id.value)) {
      web.image = { node_id: copyOf(layers.get(web.image.node_id.value)!) };
    }
    copy.web = web;
  }
  const layer = (id: Id): Id => copyOf(layers.get(id.value) ?? id);
  for (const node of copy.nodes) {
    node.id = layer(node.id);
    if (node.parent_id) node.parent_id = layer(node.parent_id);
    node.children = node.children.map(layer);
    // A link to the page itself is one to the copy.
    pointToCopies(node, (id) => layers.get(id)?.value, undefined, (id) => (id === op.id.value ? op.new_id.value : undefined));
  }
  copy.ordered_root_ids = copy.ordered_root_ids.map(layer);
  for (const section of copy.sections ?? []) {
    section.id = next();
    section.frame_ids = section.frame_ids.filter((id) => layers.has(id.value)).map(layer);
  }
  for (const area of copy.export_areas ?? []) area.id = next();
  if (copy.prototype) {
    const { prototype } = copy;
    const had = prototype.links.length > 0 || prototype.start_frame_id !== undefined;
    // A link that already leads nowhere is not copied.
    prototype.links = prototype.links.filter((link) => leadsSomewhere(link, layers));
    for (const link of prototype.links) {
      link.id = next();
      link.source_node_id = layer(link.source_node_id);
      link.target_frame_id = layer(link.target_frame_id);
      if (link.variant_change) link.variant_change.instance_node_id = layer(link.variant_change.instance_node_id);
    }
    if (prototype.start_frame_id && layers.has(prototype.start_frame_id.value)) prototype.start_frame_id = layer(prototype.start_frame_id);
    else delete prototype.start_frame_id;
    if (had && prototype.links.length === 0 && !prototype.start_frame_id) delete copy.prototype;
  }
  for (const guide of copy.guides ?? []) guide.id = next();
  for (const node of copy.nodes) for (const guide of node.guides ?? []) guide.id = next();
  if (clash !== null) return refuse("VALIDATION", `The id ${clash} of the copy is taken or too long: give another new_id`);

  document.manifest.pages.splice(at + 1, 0, copy);
  return { ok: true, changed: [copyOf(copy.id), ...copy.nodes.map((node) => copyOf(node.id))] };
}
