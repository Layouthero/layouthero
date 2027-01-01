// Where a site link (`links.site.1`) goes in Play. Pure: no DOM, no React.
// An address is left to the browser; a `page:` opens the page's start frame; a `node:` opens the
// top-level frame that holds the layer and names the layer, so the view can scroll to it.
import { parseLinkTarget, type Document, type Node, type Page } from "@layouthero/core";

export type LinkDestination =
  | { kind: "address"; url: string }
  | { kind: "frame"; frameId: string; targetNodeId?: string; targetName: string }
  | { kind: "none"; reason: string };

function visibleChain(page: Page, node: Node): boolean {
  const byId = new Map(page.nodes.map((entry) => [entry.id.value, entry]));
  let cursor: Node | undefined = node;
  for (let depth = 0; cursor && depth < 1000; depth += 1) {
    if (!cursor.visible) return false;
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }
  return true;
}

/** The top-level frame holding `node`: the nearest frame ancestor with no frame above it. */
function topFrame(page: Page, node: Node): Node | null {
  const byId = new Map(page.nodes.map((entry) => [entry.id.value, entry]));
  let cursor: Node | undefined = node;
  let found: Node | null = null;
  for (let depth = 0; cursor && depth < 1000; depth += 1) {
    if (cursor.kind === "frame") found = cursor;
    cursor = cursor.parent_id ? byId.get(cursor.parent_id.value) : undefined;
  }
  return found;
}

/** Top-level frames of a page, in reading order: `ordered_root_ids` first, then document order. */
function topFrames(page: Page): Node[] {
  const byId = new Map(page.nodes.map((entry) => [entry.id.value, entry]));
  const seen = new Set<string>();
  const ordered = [...(page.ordered_root_ids ?? []).flatMap((id) => (byId.get(id.value)?.kind === "frame" ? [byId.get(id.value)!] : []))];
  for (const node of page.nodes) if (node.kind === "frame" && !node.parent_id && !seen.has(node.id.value)) ordered.push(node);
  return ordered.filter((node) => !seen.has(node.id.value) && seen.add(node.id.value));
}

export function linkDestination(document: Document, target: string): LinkDestination {
  const parsed = parseLinkTarget(target);
  if (!parsed.ok) return { kind: "none", reason: parsed.error };
  if (parsed.kind === "address") return { kind: "address", url: parsed.value };
  if (parsed.kind === "page") {
    const page = document.manifest.pages.find((entry) => entry.id.value === parsed.id);
    if (!page) return { kind: "none", reason: "page-gone" };
    const startId = page.prototype?.start_frame_id?.value;
    // A hidden start frame shows nothing: the first visible frame stands in for it.
    const start = startId ? page.nodes.find((node) => node.id.value === startId && node.kind === "frame" && visibleChain(page, node)) : undefined;
    if (start) return { kind: "frame", frameId: start.id.value, targetNodeId: undefined, targetName: page.name };
    const first = topFrames(page).find((node) => node.visible);
    return first
      ? { kind: "frame", frameId: first.id.value, targetNodeId: undefined, targetName: page.name }
      : { kind: "none", reason: "no-frames" };
  }
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((entry) => entry.id.value === parsed.id);
    if (!node) continue;
    if (!visibleChain(page, node)) return { kind: "none", reason: "hidden" };
    const frame = topFrame(page, node);
    return frame
      ? { kind: "frame", frameId: frame.id.value, targetNodeId: node.id.value, targetName: node.name }
      : { kind: "none", reason: "no-frame" };
  }
  return { kind: "none", reason: "layer-gone" };
}
