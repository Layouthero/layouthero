// What the two site dialogs share: how they apply, and what a draft of the social picture is.
import { assignPagePaths, fixHomePagePath, withheldLayerIds, type ApplyResult, type CommandResult, type Document, type Operation, type Page, type PageWeb } from "@layouthero/core";
import { exportPages } from "@layouthero/export/src/pages";
import type { CanvasBatch } from "../canvas/types.ts";
import type { DesignAssetPersistence } from "../routes/Design.tsx";

export type SiteApply = (batch: CanvasBatch) => CommandResult<ApplyResult>;
export type SiteAssets = Pick<DesignAssetPersistence, "load" | "save">;

/** One command for one save: one step of undo. */
export const siteBatch = (document: Document, operations: Operation[]): CanvasBatch => ({ expected_revision: document.manifest.revision, operations });

/** The title the export writes when the page has none of its own. */
export function titleToday(document: Document, pageId: string): string {
  return exportPages(document)[document.manifest.pages.findIndex((page) => page.id.value === pageId)]?.title ?? "";
}

/** The file name of each page without `.html`, in page order: the stored one, else the one the export makes. */
export function pageFileNames(pages: readonly Page[]): string[] {
  return assignPagePaths(pages.map((page) => ({ id: page.id.value, name: page.name, web: page.web })));
}

/** The layers that are private or confidential, or lie inside one: no picture is made of them. */
export const privateLayers = (document: Document): ReadonlySet<string> => new Set(withheldLayerIds(document, { includeHidden: true }));

/** The frames of a page that may be its social picture: those on the page first, then those inside others. */
export function pictureFrames(page: Page, withheld: ReadonlySet<string>): { id: string; name: string }[] {
  const frames = page.nodes.filter((node) => node.kind === "frame" && !withheld.has(node.id.value));
  return [...frames.filter((node) => !node.parent_id), ...frames.filter((node) => node.parent_id)].map((node) => ({ id: node.id.value, name: node.name }));
}

/** A file chosen in the window and not yet stored. */
export interface ChosenFile {
  name: string;
  mimeType: "image/png" | "image/jpeg";
  bytes: Uint8Array;
}

export type PictureDraft = { kind: "none" } | { kind: "frame"; id: string } | { kind: "asset"; ref: string } | { kind: "file"; file: ChosenFile };

export function pictureDraftOf(image: PageWeb["image"]): PictureDraft {
  if (!image) return { kind: "none" };
  return "asset_ref" in image ? { kind: "asset", ref: image.asset_ref } : { kind: "frame", id: image.node_id.value };
}

/** Whether the file names of this site are ones somebody may already link to. */
export const hasPublishedNames = (document: Document): boolean => document.manifest.site?.url !== undefined || document.manifest.pages.some((page) => page.web?.path !== undefined);

export interface FileMove {
  from: string;
  to: string;
}

/** The files that get another name when the pages stand as in `after` (reordered, or with some gone), new home first. */
export function homeMoves(document: Document, after: readonly Page[]): FileMove[] {
  const { pages } = document.manifest;
  if (!hasPublishedNames(document) || !after[0] || after[0] === pages[0]) return [];
  const before = new Map(pageFileNames(pages).map((name, index) => [pages[index]!.id.value, name]));
  const next = after.map((page) => ({ id: page.id, name: page.name, nodes: page.nodes, ordered_root_ids: page.ordered_root_ids, ...(page.web ? { web: { ...page.web } } : {}) }));
  fixHomePagePath(next, pages[0]!.id.value);
  return pageFileNames(next).flatMap((name, index) => {
    const old = before.get(next[index]!.id.value)!;
    return old === name ? [] : [{ from: `${old}.html`, to: `${name}.html` }];
  });
}
