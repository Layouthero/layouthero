/** V5-F11: a page is duplicated, several pages are deleted, and layers move to another page. Each is one batch. */
import { carryRanges } from "./rangeMove.ts";
import { canvasEdits } from "./drawnRange.ts";
import { percentsLeftBehind, releasePercent } from "./percentByHand.ts";
import { isLaidOut } from "./shownGeometry.ts";
import { brokenPrototypeLinks, componentsBySource, componentSource, createId, defaultModeId, linksTo, pickForPageMove, splitLinks, withheldLayerIds, type Document, type Id, type Node, type Page, type PrototypeLink, withFollowingComponents, type Operation } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { withFittedGroups } from "./groupFit.ts";
import { MAX_PAGE_NAME_LENGTH } from "./pageCommand.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

type Refused = { ok: false; message: string };
const refused = (message: string): Refused => ({ ok: false, message });

const pageWith = (document: Document, pageId: string) => document.manifest.pages.find((page) => page.id.value === pageId);
const missing = (pageId: string) => refused(translateNow("cmd.page.pageIsNotInThis", { pageId }));

/** A link as a person knows it: by the names of its two ends. */
function linkName(page: Page, link: PrototypeLink): string {
  const name = (id: Id) => page.nodes.find((node) => node.id.value === id.value)?.name;
  return translateNow("movepage.linkName", {
    source: name(link.source_node_id) ?? translateNow("proto.deletedLayer"),
    target: name(link.target_frame_id) ?? translateNow("play.hotspot.gone"),
  });
}

/** "Name copy", then "Name copy 2" and so on; a long name is cut so that what tells the copies apart stays. */
function copyName(document: Document, original: string): string {
  const used = new Set(document.manifest.pages.map((page) => page.name));
  for (let number = 1; ; number += 1) {
    const rest = `${translateNow("page.copyName", { name: "\u0000" })}${number > 1 ? ` ${number}` : ""}`;
    const room = MAX_PAGE_NAME_LENGTH - (rest.length - 1);
    // Cut before a character that takes two places, not through it: the Rust reader refuses half of one.
    const cut = original.slice(0, room).replace(/[\uD800-\uDBFF]$/, "").trim();
    // A function, so that "$" in a page name stays a "$".
    const name = rest.replace("\u0000", () => cut);
    if (!used.has(name)) return name;
  }
}

export function duplicatePageCommand(input: { document: Document; pageId: string }): { ok: true; pageId: string; name: string; broken: string[]; batch: CanvasBatch } | Refused {
  const page = pageWith(input.document, input.pageId);
  if (!page) return missing(input.pageId);
  const id = createId();
  const name = copyName(input.document, page.name);
  return {
    ok: true,
    pageId: id.value,
    name,
    broken: brokenPrototypeLinks(page).map((link) => linkName(page, link)),
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `duplicate-page:${page.id.value}:${id.value}`,
      operations: [{ kind: "DuplicatePage", id: page.id, new_id: id, name }],
    },
  };
}

export interface PageAtStake {
  id: string;
  name: string;
  layers: number;
  links: number;
  /** Components whose source lies on the page: they stay, without a source. */
  components: string[];
}

/** How many links lead to the pages `ids` or to layers on them from what stays when those pages go. */
export function linksLeadingIn(document: Document, ids: readonly string[]): number {
  const gone = document.manifest.pages.filter((page) => ids.includes(page.id.value));
  const layers = gone.flatMap((page) => page.nodes.map((node) => node.id.value));
  const leaving = new Set(layers);
  return linksTo(document, [...gone.map((page) => page.id.value), ...layers]).filter((place) => place.component_id !== undefined || !leaving.has(place.node_id!)).length;
}

export function pagesAtStake(document: Document): PageAtStake[] {
  const sources = new Map<string, string[]>();
  for (const component of document.components) {
    const source = componentSource(document, component);
    if (source) sources.set(source.page.id.value, [...(sources.get(source.page.id.value) ?? []), component.name]);
  }
  return document.manifest.pages.map((page) => ({
    id: page.id.value,
    name: page.name,
    layers: page.nodes.length,
    links: (page.prototype?.links.length ?? 0) + linksTo(document, [page.id.value, ...page.nodes.map((node) => node.id.value)]).length,
    components: sources.get(page.id.value) ?? [],
  }));
}

export function deletePagesCommand(input: { document: Document; pageIds: readonly string[]; activePageId: string }): { ok: true; nextActivePageId: string; emptied: boolean; count: number; batch: CanvasBatch } | Refused {
  const pages = input.document.manifest.pages;
  const chosen = pages.filter((page) => input.pageIds.includes(page.id.value));
  if (chosen.length === 0) return refused(translateNow("pages.delete.noneChosen"));
  const gone = new Set(chosen.map((page) => page.id.value));
  const emptied = chosen.length === pages.length;
  // The last page of a file stays: an empty one takes the place of the last that goes.
  const replacement = emptied ? { id: createId(), name: translateNow("page.defaultName", { n: 1 }) } : null;
  const at = Math.max(0, pages.findIndex((page) => page.id.value === input.activePageId));
  const next = [...pages.slice(at), ...pages.slice(0, at).reverse()].find((page) => !gone.has(page.id.value));
  return {
    ok: true,
    nextActivePageId: replacement?.id.value ?? next!.id.value,
    emptied,
    count: chosen.length,
    batch: {
      expected_revision: input.document.manifest.revision,
      idempotency_key: `delete-pages:${input.document.manifest.revision}:${createId().value}`,
      operations: chosen.map((page, index) => ({
        kind: "DeletePage",
        id: page.id,
        ...(replacement && index === chosen.length - 1 ? { replacement_page: replacement } : {}),
      })),
    },
  };
}

export interface PageMovePlan {
  ok: true;
  /** How many layers move by themselves; what is inside them comes along. */
  count: number;
  /** Links that stop with this move, by the names of their ends. */
  removedLinks: string[];
  /** Sections the moved frames are no longer part of. */
  leftSections: string[];
  /** Layers that stop being part of a component's source. */
  leftSources: { layer: string; component: string }[];
  /** The same, where the component does not follow this move: its next update from the source drops them. */
  leftWaiting: { layer: string; component: string }[];
  /** Collections the two pages are seen in differently, as "Brand: Night → Day". */
  modes: string[];
  /** Layers that are hidden or private only through what they leave: on the new page nothing withholds them. */
  uncovered: string[];
  /** What becomes of the start screen, when it is among the layers. */
  startScreen: "follows" | "dropped" | null;
  batch: CanvasBatch;
}

/** The first locked layer over, among or under `ids`, or the first of `ids` that an instance holds. */
function inTheWay(page: Page, ids: readonly string[]): string | null {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const parentOf = (node: Node) => (node.parent_id ? byId.get(node.parent_id.value) : undefined);
  for (const id of ids) {
    const own = byId.get(id);
    if (!own) continue;
    const seen = new Set<Node>();
    for (let parent = parentOf(own); parent && !seen.has(parent); parent = parentOf(parent)) {
      seen.add(parent);
      if (parent.kind === "instance") return translateNow("movepage.insideInstance", { name: own.name });
      if (parent.locked) return translateNow("movepage.locked", { name: parent.name });
    }
    const stack = [own];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (node.locked) return translateNow("movepage.locked", { name: node.name });
      stack.push(...node.children.flatMap(({ value }) => byId.get(value) ?? []));
    }
  }
  return null;
}

/** The components whose sources `layers` are taken out of. */
function sourcesLeft(document: Document, byId: ReadonlyMap<string, Node>, layers: readonly Node[]): { layer: string; component: string; id: string }[] {
  const sources = componentsBySource(document);
  return layers.flatMap((layer) => {
    const left: { layer: string; component: string; id: string }[] = [];
    const seen = new Set<string>();
    for (let at = layer.parent_id?.value; at && !seen.has(at); at = byId.get(at)?.parent_id?.value) {
      seen.add(at);
      for (const component of sources.get(at) ?? []) left.push({ layer: layer.name, component: component.name, id: component.id.value });
    }
    return left;
  });
}

/** The collections whose mode changes for a layer that goes from one page to the other. */
function otherModes(document: Document, from: Page, to: Page): string[] {
  return (document.token_collections ?? []).flatMap((collection) => {
    const modeOn = (page: Page) => page.modes?.[collection.id.value] ?? defaultModeId(collection);
    const [was, now] = [modeOn(from), modeOn(to)];
    const name = (mode: string | null) => collection.modes?.find((entry) => entry.id === mode)?.name ?? "";
    return was === now ? [] : [`${collection.name}: ${name(was)} → ${name(now)}`];
  });
}

/** The names of `layers` that exports and agents do not get now, and will get when nothing holds them. */
function uncovering(document: Document, layers: readonly Node[]): string[] {
  const withheld = new Set(withheldLayerIds(document));
  // Private or confidential through a holder counts for a layer that is hidden by itself, too.
  const secret = new Set(withheldLayerIds(document, { includeHidden: true }));
  return layers
    .filter(({ id, parent_id, semantic_role, visible }) =>
      parent_id !== null && semantic_role !== "private" && semantic_role !== "confidential"
      && (secret.has(id.value) || (visible && withheld.has(id.value))))
    .map(({ name }) => name);
}

export function planMoveToPage(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  targetPageId: string;
  sceneNodes: readonly SceneBox[] | null;
}): PageMovePlan | Refused {
  const page = pageWith(input.document, input.pageId);
  if (!page) return missing(input.pageId);
  const blocked = inTheWay(page, input.ids);
  if (blocked) return refused(blocked);
  const ids = input.ids.map((value) => ({ value }));
  const picked = pickForPageMove(input.document, ids, { value: input.targetPageId });
  if (!picked.ok) return refused(picked.message);
  // A mask and what it masks are layers of one page.
  for (const node of picked.source.nodes) {
    const mask = node.surface?.mask?.mask_id;
    const holder = mask === undefined ? undefined : picked.byId.get(mask);
    if (holder && picked.moved.has(node.id.value) !== picked.moved.has(holder.id.value)) return refused(translateNow("movepage.masked", { name: node.name, mask: holder.name }));
  }
  const links = splitLinks(picked.source, picked.moved);
  const boxes = new Map((input.sceneNodes ?? []).map((box) => [box.id, box]));
  const drawn = picked.tops.flatMap(({ id }) => {
    const box = boxes.get(id.value);
    return box ? [{ id, x: box.x, y: box.y, width: box.width, height: box.height }] : [];
  });
  const [first, ...rest] = picked.tops.map(({ id }) => id);
  // What the width ranges say goes along, and a side that the shown range filled or sized by a percent keeps the
  // drawn length. Before the move, while the layer still has its parent.
  const edits = canvasEdits(input.document, page, input.sceneNodes);
  const carried = picked.tops.flatMap((top): Operation[] => {
    const node = picked.byId.get(top.id.value)!;
    const box = boxes.get(top.id.value);
    if (!node.parent_id || !node.width_overrides?.length || !box) return [];
    const { operations, baseSize } = carryRanges(node, edits.drawnOf(node.id.value), { parent: null, room: box, box, keepPins: false, wasLaidOut: isLaidOut(edits.page, edits.page.nodes.find((item) => item.id.value === node.id.value)!) });
    const released = percentsLeftBehind(node, null);
    const release = releasePercent(node, released);
    if (release) operations.push(release);
    const size = Object.fromEntries((["width", "height"] as const).filter((side, axis) => released.includes(side) || node.size_mode[axis] === "fill").map((side) => [side, baseSize[side]]));
    if (Object.keys(size).length > 0) {
      const modes = node.size_mode.map((mode) => (mode === "fill" ? "fixed" : mode)) as Node["size_mode"];
      operations.push({ kind: "UpdateNode", id: top.id, patch: { geometry: { ...node.geometry, ...size }, size_mode: modes } });
    }
    return operations;
  });
  const batch: CanvasBatch = {
    expected_revision: input.document.manifest.revision,
    idempotency_key: `move-to-page:${input.document.manifest.revision}:${createId().value}`,
    operations: [...carried, {
      kind: "MoveNodeToPage",
      id: first!,
      page_id: { value: input.targetPageId },
      ...(rest.length > 0 ? { with: rest } : {}),
      ...(drawn.length > 0 ? { drawn } : {}),
      ...(links.cut.length > 0 ? { remove_links: true as const } : {}),
    }],
  };
  // A group that is left empty goes with the move, and a link from it would lead nowhere: it is removed too.
  const emptied = new Set(withFittedGroups(input.document, batch, input.sceneNodes).operations.flatMap((operation) => (operation.kind === "DeleteNode" ? [operation.id.value] : [])));
  const orphaned = links.stay.filter((link) => emptied.has(link.source_node_id.value));
  batch.operations = [...orphaned.map((link) => ({ kind: "DeletePrototypeLink" as const, page_id: picked.source.id, id: link.id })), ...batch.operations];
  const cut = [...links.cut, ...orphaned];
  const left = sourcesLeft(input.document, picked.byId, picked.tops);
  // The editor's store updates a component with its source in the same step, except where it has to wait.
  const waits = new Set(left.length > 0 ? withFollowingComponents(input.document, batch.operations).waiting.map(({ component }) => component.value) : []);
  const named = (waiting: boolean) => left.filter(({ id }) => waits.has(id) === waiting).map(({ layer, component }) => ({ layer, component }));
  const startLeaves = picked.source.prototype?.start_frame_id !== undefined && picked.moved.has(picked.source.prototype.start_frame_id.value);
  return {
    ok: true,
    count: picked.tops.length,
    removedLinks: cut.map((link) => linkName(picked.source, link)),
    leftSections: (picked.source.sections ?? []).filter((section) => section.frame_ids.some((id) => picked.moved.has(id.value))).map((section) => section.name),
    leftSources: named(false),
    leftWaiting: named(true),
    modes: otherModes(input.document, picked.source, picked.target),
    uncovered: uncovering(input.document, picked.tops),
    startScreen: startLeaves ? (picked.target.prototype ? "dropped" : "follows") : null,
    batch,
  };
}
