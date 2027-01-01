// Where the links of the texts of a frame are (`text.runs.1`), from the boxes the engine reports with its scene.
import { linkError, runsOf, type Page } from "@layouthero/core";
import type { ProjectedNode } from "@layouthero/renderer";
import { isInsideFrame, type HotspotRect } from "./hotspots.ts";
import { cuttingFrames, shownPart } from "./shownPart.ts";

/** One stretch of a link on one line, in CSS px from the corner of the frame. */
export interface PlayTextLink extends HotspotRect {
  nodeId: string;
  url: string;
  /** Degrees about the centre of the box. */
  rotation?: number;
}

/** Whether a page can show a link at all: a text with one, or an instance, whose component may hold one. */
export function pageHasTextLinks(page: Page): boolean {
  return page.nodes.some((node) => node.kind === "instance" || runsOf(node.text).some((run) => run.link !== undefined));
}

/** The links a person sees in the frame, each once: one over two lines is one, one outside the frame is none. */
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
  page: Page,
  sceneNodes: Iterable<ProjectedNode>,
  frameId: string,
  frameRect: { x: number; y: number },
): PlayTextLink[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const boxes = new Map([...sceneNodes].map((box) => [box.id, box]));
  const found: PlayTextLink[] = [];
  for (const box of boxes.values()) {
    const node = byId.get(box.id);
    if (!box.links || !node || !isInsideFrame(page, node, frameId)) continue;
    const limits = cuttingFrames(byId, boxes, node);
    for (const { url, ...at } of box.links) {
      // The engine loads no document with another address; nothing else is ever made a link.
      if (linkError(url) !== null) continue;
      const seen = shownPart(at, limits);
      if (!seen) continue;
      const { x, y, width, height, rotation } = seen;
      found.push({ nodeId: box.id, url, x: x - frameRect.x, y: y - frameRect.y, width, height, ...(rotation ? { rotation } : {}) });
    }
  }
  return found;
}
