// PF23: an export job is posted to its worker in parts. One message with the whole document and every
// stored file blocked the page for as long as copying them took (60 ms and more for a large page), so
// the layers go in slices and the files one by one, with a pause whenever a few ms were spent.
import type { Document, Node } from "@layouthero/core";
import type { ExportAssetInput } from "./exportAreas.ts";
import type { PdfPageInput } from "./pdf.ts";

/** Layers in one message: about 2-5 ms of copying. */
export const NODES_PER_PART = 1000;
/** After this much copying the page gets its turn. */
const SLICE_MS = 8;

export interface ExportPart {
  nodes?: Node[];
  /** The page `nodes` belong to, where a job takes several pages. */
  pageId?: string;
  asset?: ExportAssetInput;
  pdfPage?: PdfPageInput;
}

/** A part, made when its turn comes so that only one file at a time is held twice. */
export type PartMaker = () => { part: ExportPart; transfer: Transferable[] };

/** The document with the exported page only, and that page without its layers: they follow in parts. */
export function documentShell(document: Document, pageId: string): Document {
  const pages = document.manifest.pages.filter((page) => page.id.value === pageId).map((page) => ({ ...page, nodes: [] }));
  return { ...document, manifest: { ...document.manifest, pages } };
}

/** Every page without its layers: they follow in parts that name their page. */
export function pagesShell(document: Document): Document {
  return { ...document, manifest: { ...document.manifest, pages: document.manifest.pages.map((page) => ({ ...page, nodes: [] })) } };
}

/** Undo {@link pagesShell} in the worker. */
export function withPageNodes(shell: Document, nodes: ReadonlyMap<string, Node[]>): Document {
  return { ...shell, manifest: { ...shell.manifest, pages: shell.manifest.pages.map((page) => ({ ...page, nodes: nodes.get(page.id.value) ?? [] })) } };
}

/** Undo {@link documentShell} in the worker. */
export function withNodes(shell: Document, nodes: Node[]): Document {
  return { ...shell, manifest: { ...shell.manifest, pages: shell.manifest.pages.map((page) => ({ ...page, nodes })) } };
}

export function nodeParts(document: Document, pageId: string): PartMaker[] {
  const nodes = document.manifest.pages.find((page) => page.id.value === pageId)?.nodes ?? [];
  const parts: PartMaker[] = [];
  for (let at = 0; at < nodes.length; at += NODES_PER_PART) {
    parts.push(() => ({ part: { pageId, nodes: nodes.slice(at, at + NODES_PER_PART) }, transfer: [] }));
  }
  return parts;
}

/** The caller keeps its bytes: a copy of them is handed over, not copied a second time. */
export function assetPart(asset: ExportAssetInput): PartMaker {
  return () => {
    const bytes = asset.bytes.slice();
    return { part: { asset: { ...asset, bytes } }, transfer: [bytes.buffer] };
  };
}

export function pdfPart(page: PdfPageInput): PartMaker {
  return () => {
    const png = page.png.slice();
    return { part: { pdfPage: { ...page, png } }, transfer: [png.buffer] };
  };
}

/**
 * Post the parts in order, giving the page its turn in between. Resolves with false when `alive`
 * turned false on the way (cancelled, or the worker failed): the rest is then not posted.
 */
export async function postParts(
  parts: readonly PartMaker[],
  post: (part: ExportPart, transfer: Transferable[]) => void,
  alive: () => boolean,
  now: () => number = () => performance.now(),
): Promise<boolean> {
  let since = now();
  for (const make of parts) {
    if (now() - since >= SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      since = now();
    }
    if (!alive()) return false;
    const { part, transfer } = make();
    post(part, transfer);
  }
  return alive();
}
