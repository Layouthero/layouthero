// The picture of a change: the frames it touched, without the ones around them that stayed as they were.
import { canonicalJson, type Document } from "@layouthero/core";

/** The top layer over each of the ids, on one page. */
function rootsOver(document: Document, pageId: string, ids: ReadonlySet<string>): string[] {
  const nodes = document.manifest.pages.find((page) => page.id.value === pageId)?.nodes ?? [];
  const parents = new Map(nodes.map((node) => [node.id.value, node.parent_id?.value]));
  const root = (id: string): string => {
    const parent = parents.get(id);
    return parent && parents.has(parent) ? root(parent) : id;
  };
  return nodes.filter((node) => ids.has(node.id.value)).map((node) => root(node.id.value));
}

/** From this width a frame is a computer, up to the other one a phone. */
const COMPUTER = 1000;
const PHONE = 500;

/** The ids with, for each computer or phone frame among them, the nearest frame of the other kind on the page. */
export function withCounterparts(document: Document, pageId: string, ids: ReadonlySet<string>): ReadonlySet<string> {
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  const kind = (width: number) => (width >= COMPUTER ? "computer" : width <= PHONE ? "phone" : null);
  const frames = (page?.nodes ?? []).filter((node) => !node.parent_id && node.kind === "frame" && node.visible !== false && kind(node.geometry.width));
  const roots = new Set(rootsOver(document, pageId, ids));
  const all = new Set(ids);
  for (const own of frames.filter((node) => roots.has(node.id.value))) {
    const away = (node: (typeof frames)[number]) => Math.hypot(node.geometry.x - own.geometry.x, node.geometry.y - own.geometry.y);
    const [nearest] = frames.filter((node) => kind(node.geometry.width) !== kind(own.geometry.width)).sort((a, b) => away(a) - away(b));
    if (nearest) all.add(nearest.id.value);
  }
  return all;
}

/** The page with only the given top layers; the document itself when that leaves nothing out. */
function onlyRoots(document: Document, pageId: string, roots: ReadonlySet<string>): Document {
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!page || page.ordered_root_ids.every((id) => roots.has(id.value))) return document;
  const kept = new Set(roots);
  // Parents precede children only by convention, so grow until nothing new is found.
  for (let size = -1; size !== kept.size; ) {
    size = kept.size;
    for (const node of page.nodes) if (node.parent_id && kept.has(node.parent_id.value)) kept.add(node.id.value);
  }
  const reduced = { ...page, nodes: page.nodes.filter((node) => kept.has(node.id.value)), ordered_root_ids: page.ordered_root_ids.filter((id) => roots.has(id.value)) };
  return { ...document, manifest: { ...document.manifest, pages: document.manifest.pages.map((entry) => (entry === page ? reduced : entry)) } };
}

/** The top left corner of the given top layers, over both documents, so that the two pictures stay comparable. */
function cornerOf(documents: readonly Document[], pageId: string, roots: ReadonlySet<string>): { x: number; y: number } {
  const boxes = documents.flatMap((document) =>
    (document.manifest.pages.find((page) => page.id.value === pageId)?.nodes ?? []).filter((node) => roots.has(node.id.value)).map((node) => node.geometry),
  );
  return boxes.length === 0 ? { x: 0, y: 0 } : { x: Math.min(...boxes.map((box) => box.x)), y: Math.min(...boxes.map((box) => box.y)) };
}

/** A picture begins at the corner of the page. A frame that lies far from it would stand in a field of empty grey. */
function movedRoots(document: Document, pageId: string, { x, y }: { x: number; y: number }): Document {
  if (x <= 0 && y <= 0) return document;
  const pages = document.manifest.pages.map((page) =>
    page.id.value !== pageId
      ? page
      : {
          ...page,
          nodes: page.nodes.map((node) =>
            node.parent_id ? node : { ...node, geometry: { ...node.geometry, x: node.geometry.x - Math.max(0, x), y: node.geometry.y - Math.max(0, y) } },
          ),
        },
  );
  return { ...document, manifest: { ...document.manifest, pages } };
}

/**
 * One page in several versions, with only the top layers that the change touched, moved together to the corner so
 * that the pictures stay comparable. The documents themselves where that cannot be said: a version has none of them
 * (a frame that is new or gone), or a token or a component changed, which can show in any frame.
 */
export function onlyChangedFrames(documents: readonly Document[], pageId: string, changed: ReadonlySet<string>): readonly Document[] {
  const shared = documents.map((document) => canonicalJson([document.tokens, document.components]));
  const roots = documents.map((document) => rootsOver(document, pageId, changed));
  if (shared.some((entry) => entry !== shared[0]) || roots.some((own) => own.length === 0)) return documents;
  const all = new Set(roots.flat());
  const corner = cornerOf(documents, pageId, all);
  return documents.map((document) => movedRoots(onlyRoots(document, pageId, all), pageId, corner));
}

/**
 * For pictures only: frames that stand side by side are set on one middle line and begin at the left edge, so that a
 * phone does not hang at the top of a computer and no version has wider grey around it than another. The documents
 * are untouched where the frames are placed any other way.
 */
export function sideBySide(documents: readonly Document[], pageId: string): readonly Document[] {
  const framesOf = (document: Document) => (document.manifest.pages.find((page) => page.id.value === pageId)?.nodes ?? []).filter((node) => !node.parent_id && node.visible !== false);
  const all = documents.map(framesOf);
  const apart = all.every((frames) => [...frames].sort((a, b) => a.geometry.x - b.geometry.x).every((node, i, sorted) => i === 0 || node.geometry.x >= sorted[i - 1]!.geometry.x + sorted[i - 1]!.geometry.width));
  if (!apart || all.some((frames) => frames.length === 0)) return documents;
  const tallest = Math.max(...all.flat().map((node) => node.geometry.height));
  const left = Math.min(...all.flat().map((node) => node.geometry.x));
  return documents.map((document) => ({
    ...document,
    manifest: {
      ...document.manifest,
      pages: document.manifest.pages.map((page) =>
        page.id.value !== pageId
          ? page
          : {
              ...page,
              nodes: page.nodes.map((node) =>
                node.parent_id ? node : { ...node, geometry: { ...node.geometry, x: node.geometry.x - left, y: Math.round((tallest - node.geometry.height) / 2) } },
              ),
            },
      ),
    },
  }));
}
