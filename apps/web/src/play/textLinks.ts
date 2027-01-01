// Where the links of the texts of a frame are (`text.runs.1`), and where the links of its layers are
// (`links.site.1`), from the boxes the engine reports with its scene.
import {
  linkError,
  normalizedLayerLink,
  parseLinkTarget,
  resolveInstance,
  runsOf,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import type { ProjectedNode } from "@layouthero/renderer";
import { byId } from "../canvas/byId.ts";
import { isInsideFrame, type HotspotRect } from "./hotspots.ts";
import { linkDestination, type LinkDestination } from "./linkDestination.ts";
import { cuttingFrames, shownPart } from "./shownPart.ts";

/** One stretch of a link on one line, in CSS px from the corner of the frame. */
export interface PlayTextLink extends HotspotRect {
  nodeId: string;
  /** The raw target: an address, `page:<id>` or `node:<id>`. */
  url: string;
  /** The words of the run, or the layer's name. */
  name?: string;
  /** An address run that opens in a new tab (`link_new_tab`). */
  newTab?: boolean;
  /** Degrees about the centre of the box. */
  rotation?: number;
  destination?: LinkDestination;
}

/** Whether a page can show a link at all: a text with one, or an instance, whose component may hold one. */
export function pageHasTextLinks(page: Page): boolean {
  return page.nodes.some((node) => node.kind === "instance" || runsOf(node.text).some((run) => run.link !== undefined));
}

/** Whether a page can show a layer link at all: a layer with one, or an instance, whose component may hold one. */
export function pageHasLayerLinks(_document: Document, page: Page): boolean {
  return page.nodes.some((node) => node.kind === "instance" || normalizedLayerLink(node.link) !== undefined);
}

/** One stretch of a link on one line, in CSS px from the corner of the frame. */
export interface PlayLayerLink extends HotspotRect {
  /** The page layer shown: the layer itself, or the instance showing a layer of its component. */
  nodeId: string;
  /** The linked layer's own id: the template layer's id when shown through an instance. */
  layerId: string;
  /** Words of the layer: its text, or its name. */
  name: string;
  /** The raw target: an address, `page:<id>` or `node:<id>`. */
  url: string;
  /** Degrees about the centre of the box. */
  rotation?: number;
  destination: LinkDestination;
}

function visibleChain(page: Page, node: Node): boolean {
  const byId = new Map(page.nodes.map((entry) => [entry.id.value, entry]));
  let cursor: Node | undefined = node;
  for (let depth = 0; cursor && depth < 1000; depth += 1) {
    if (!cursor.visible) return false;
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }
  return true;
}

function layerName(node: Node): string {
  const text = typeof node.text?.characters === "string" ? node.text.characters.trim() : "";
  return text || node.name;
}

/**
 * The part of a box of `node` that the frames around it show, or `null` when they show none of it. A turned box that
 * reaches past a frame becomes the upright box of what is left.
 */
function cutToFrames<T extends HotspotRect & { rotation?: number }>(page: Page, boxes: ReadonlyMap<string, ProjectedNode>, node: Node, at: T): T | null {
  return shownPart(at, cuttingFrames(byId(page.nodes), boxes, node));
}

/**
 * The links of the layers shown by `frameId`, from the boxes of the render scene. A link of a layer
 * inside a component is shown through its instance: the instance's own `<layer>.link` wins, and
 * `null` takes the link away. A layer with a prototype link keeps that link only.
 */
export function layerLinksInFrame(
  document: Document,
  page: Page,
  sceneNodes: Iterable<ProjectedNode>,
  frameId: string,
  frameRect: { x: number; y: number },
): PlayLayerLink[] {
  const boxes = new Map([...sceneNodes].map((box) => [box.id, box]));
  const sources = new Set((page.prototype?.links ?? []).map((link) => link.source_node_id.value));
  const found: PlayLayerLink[] = [];
  const push = (entry: PlayLayerLink) => {
    if (entry.width > 0 && entry.height > 0) found.push(entry);
  };
  const placed = (at: { x: number; y: number; width: number; height: number; rotation?: number }) => ({
    x: at.x - frameRect.x,
    y: at.y - frameRect.y,
    width: at.width,
    height: at.height,
    ...(at.rotation ? { rotation: at.rotation } : {}),
  });
  for (const node of page.nodes) {
    if (!isInsideFrame(page, node, frameId) || !visibleChain(page, node) || sources.has(node.id.value)) continue;
    const box = boxes.get(node.id.value);
    if (!box) continue;
    const link = normalizedLayerLink(node.link);
    const shown = link && cutToFrames(page, boxes, node, box);
    if (link && shown) {
      push({
        nodeId: node.id.value,
        layerId: node.id.value,
        name: layerName(node),
        url: link.to,
        ...placed(shown),
        destination: linkDestination(document, link.to),
      });
    }
    if (node.kind !== "instance" || !node.component_ref) continue;
    // The instance is the component's root. Without a link of its own, or a removal of one, it takes the root's.
    if (node.link === undefined) {
      const component = document.components.find((entry) => entry.id.value === node.component_ref!.value);
      const root = component && resolveInstance(document, node).resolved_nodes.find((item) => item.template_node_id.value === component.root_node_id.value);
      const rootLink = root && root.node.visible ? normalizedLayerLink(root.node.link) : undefined;
      const shownRoot = rootLink && cutToFrames(page, boxes, node, box);
      if (root && rootLink && shownRoot) {
        push({
          nodeId: node.id.value,
          layerId: root.template_node_id.value,
          name: layerName(root.node),
          url: rootLink.to,
          ...placed(shownRoot),
          destination: linkDestination(document, rootLink.to),
        });
      }
    }
    // The layers inside stand where the engine drew them: auto layout, nesting, stretch, turn and clipping included.
    for (const inner of box.innerLinks ?? []) {
      if (!parseLinkTarget(inner.url).ok) continue;
      push({ nodeId: node.id.value, layerId: inner.layer, name: inner.name, url: inner.url, ...placed(inner), destination: linkDestination(document, inner.url) });
    }
  }
  return found.sort(byReadingOrder);
}

/** The links a person sees in the frame, each once: one over two lines is one, one outside the frame is none. */
/** The rect, enlarged to at least `min` px in each direction, centred on the original, inside the frame. */
export function touchRect(rect: HotspotRect, frameWidth: number, frameHeight: number, min = 44): HotspotRect {
  const width = Math.min(frameWidth, Math.max(rect.width, min));
  const height = Math.min(frameHeight, Math.max(rect.height, min));
  const x = Math.max(0, Math.min(rect.x + (rect.width - width) / 2, frameWidth - width));
  const y = Math.max(0, Math.min(rect.y + (rect.height - height) / 2, frameHeight - height));
  return { x, y, width, height };
}

/** Reading order: top to bottom, then left to right. */
const byReadingOrder = <T extends HotspotRect>(a: T, b: T): number => a.y - b.y || a.x - b.x;

export function distinctTextLinks(links: readonly PlayTextLink[], frameWidth: number, frameHeight: number): PlayTextLink[] {
  const seen = new Set<string>();
  return links.filter((link) => {
    const address = `${link.nodeId} ${link.url}`;
    const inside = link.x < frameWidth && link.y < frameHeight && link.x + link.width > 0 && link.y + link.height > 0;
    if (!inside || seen.has(address)) return false;
    seen.add(address);
    return true;
  });
}

export function textLinksInFrame(
  document: Document,
  page: Page,
  sceneNodes: Iterable<ProjectedNode>,
  frameId: string,
  frameRect: { x: number; y: number },
): PlayTextLink[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sources = new Set((page.prototype?.links ?? []).map((link) => link.source_node_id.value));
  const found: PlayTextLink[] = [];
  const all = [...sceneNodes];
  const boxes = new Map(all.map((box) => [box.id, box]));
  for (const box of all) {
    const node = byId.get(box.id);
    if (!box.links || !node || !isInsideFrame(page, node, frameId) || sources.has(node.id.value)) continue;
    const runs = runsOf(node.text);
    for (const link of box.links) {
      const { url } = link;
      // The engine loads no document with another address; nothing else is ever made a link.
      if (linkError(url) !== null) continue;
      const shown = node.kind === "instance" ? link : cutToFrames(page, boxes, node, link);
      if (!shown) continue;
      const { x, y, width, height, rotation } = shown;
      const run = runs.find((entry) => entry.link === url);
      // Run offsets count characters, not the UTF-16 units of a string.
      const characters = typeof node.text?.characters === "string" ? [...node.text.characters] : [];
      found.push({
        nodeId: box.id,
        url,
        ...(run ? { name: characters.slice(run.start, run.end).join("") || node.name, ...(run.link_new_tab ? { newTab: true } : {}) } : { name: node.name }),
        x: x - frameRect.x,
        y: y - frameRect.y,
        width,
        height,
        ...(rotation ? { rotation } : {}),
        destination: linkDestination(document, url),
      });
    }
  }
  return found.sort(byReadingOrder);
}
