// Export types — M4-02.
// HTML/CSS and React export from LayoutHero Document model.
import type { BundledFace, ProjectFont, Document, Id, FontVerticalMetrics, ModeMap, CjkFont } from "@layouthero/core";
import type { ModeAxes } from "./modeCss";
import type { SiteLinks } from "./siteLinks";

export type ExportFormat = "html" | "react" | "tailwind";

export type ExportTarget = "web" | "react-native";

/**
 * A PNG the caller rendered for one fill (key `${nodeId}:${fillId}`, see `angularRasterTargets`).
 * `path` is where the bundle stores it, relative to the exported page; `width`/`height` are its pixels.
 */
export interface RasterFillRef {
  path: string;
  width: number;
  height: number;
}

/** Where the engine cut a text with a line limit. */
export interface CutPlace {
  /** Px from the top of the first line to the bottom of the last one that is drawn. */
  height: number;
  /** The last line that is drawn ends a paragraph: nothing of its own paragraph is left out. */
  ends: boolean;
}

/** A binary file the website writes beside its pages: the site icon and social pictures. */
export interface ExportBinaryFile {
  path: string;
  bytes: Uint8Array;
  mimeType: string;
}

/** Site and sharing files prepared for one export. */
export interface PreparedSite {
  files: ExportBinaryFile[];
  diagnostics: ExportDiagnostic[];
  iconPath?: string;
  /** The written social picture path of each page, by page id. */
  imagePaths: Record<string, string>;
}

/** The head tags of one exported page that come from site and page web fields. */
export interface PageHeadMeta {
  description?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogType?: "website";
  ogUrl?: string;
  ogImage?: string;
  canonical?: string;
  icon?: string;
  robotsNoindex?: true;
}

export interface ExportOptions {
  format: ExportFormat;
  target?: ExportTarget;
  width?: number; // viewport width for responsive export
  includeTokens?: boolean;
  includeComponents?: boolean;
  prettyPrint?: boolean;
  /** Rasterised angular-gradient fills the exporters reference instead of a lossy conic-gradient. */
  rasterFills?: Record<string, RasterFillRef>;
  /** Faces whose files the caller puts in `fonts/` beside the page (see `exportFaces`); without them a page only names its fonts. */
  fonts?: readonly BundledFace[];
  /** The same for the fonts of the project (see `exportProjectFonts`). */
  projectFonts?: readonly ProjectFont[];
  /** The caller puts the emoji font of the build, cut to the texts, at `fonts/` + `EMOJI_FONT_FILE` (V5-E03). */
  emojiFont?: boolean;
  /** The caller puts these Chinese, Japanese and Korean files, cut to the texts, at `fonts/` + `cjkFontFile` (V5-E03). */
  cjkFonts?: readonly CjkFont[];
  /** Metrics of project font files by their SHA-256 (`fontVerticalMetrics`); a trimmed text of one needs them. */
  fontMetrics?: Readonly<Record<string, FontVerticalMetrics>>;
  /**
   * Whether the engine cut each limited text at the size it has, by the id the exporter uses for it
   * (inside components and instances, the expanded id). A text the engine did not cut, whose width
   * cannot change, is written without a clamp, so no browser writes a sign for nothing. Without it
   * the exporters write the clamp for every limited text, as before.
   */
  cutTexts?: Readonly<Record<string, boolean>>;
  /**
   * The same in windows of other widths, narrowest first, for the texts of a frame that follows the window:
   * a window width, whether the text is cut there, and how (`cutTextOptions`).
   */
  cutWindows?: Readonly<Record<string, ReadonlyArray<readonly [window: number, cut: boolean, place?: CutPlace]>>>;
  /** Where the engine cut the texts `cutTexts` says are cut, at the size of the design. WebKit needs to be told. */
  cutPlaces?: Readonly<Record<string, CutPlace>>;
  /** The asset references, as they stand in the document, of the moving pictures that play: a GIF with two or more frames in `animated_pictures`. A layer or a fill with one swaps in its still under reduced motion. */
  animatedPictures?: ReadonlySet<string>;
  /** Site icon, social pictures and their notes, prepared by this package's `prepareSite`; without it the export says what it could not write. */
  site?: PreparedSite;
}

export interface ExportDiagnostic {
  ruleId: string;
  severity: "error" | "warning" | "info";
  nodeId?: Id;
  message: string;
  suggestion?: string;
}

export interface ExportProvenance {
  assetRef: string;
  nodeIds: string[];
  source: "document.asset_ref";
}

export interface ExportResult {
  format: ExportFormat;
  revision: number;
  documentId: Id;
  files: Array<{ path: string; content: string }>;
  /** Binary site files: the site icon and social pictures. */
  siteFiles?: ExportBinaryFile[];
  diagnostics: ExportDiagnostic[];
  provenance: ExportProvenance[];
  supported: boolean;
  generatedAt: string;
}

export interface ExportContext {
  /** The page is as wide as the window, also in one wider than the design. */
  fitsWindow?: boolean;
  document: Document;
  options: ExportOptions;
  tokenMap: Map<Id, string>; // tokenId -> css variable name
  componentMap: Map<Id, string>; // componentId -> class name
  diagnostics: ExportDiagnostic[];
  /** The frames that are cut at their own edge; see `cutAtItsEdge`. */
  cutAtEdge?: ReadonlySet<string>;
  /** Modes of the pages being written: what the tokens depend on, the tokens layers use, and what elements say. */
  modes?: { axes: ModeAxes; used: ReadonlySet<string>; said: ModeMap[] };
  /** Layers whose name is private; see `ExpandedDocument`. */
  privateLayers?: ReadonlySet<string>;
  /** The language of the page being written. */
  language?: string;
  /** The looks of the controls of the page; absent where nothing draws one. */
  looks?: import("./looks").Looks<unknown>;
  /** What the layer being written stands in: an element that holds no blocks, a link, a button. */
  within?: { phrasing?: boolean; link?: boolean; button?: boolean };
  /** Whether a layer has rules of its own for a width range. */
  ranged?: (id: string) => boolean;
  /** The pages and anchors of the export; every exporter reads links here. */
  siteLinks?: SiteLinks;
  /** The page whose file is being written. */
  pageId?: string;
  /** Page instance of a layer that comes from a component, to name the instance in a finding. */
  templateLayers?: ReadonlyMap<string, Id>;
  /** Site-link findings already written, so one link is reported once. */
  reportedSiteLinks?: Set<string>;
  /** Whether a page wrote a link reset, which its stylesheet then carries. */
  usedSiteLinkReset?: boolean;
}

export const SUPPORTED_NODE_KINDS = new Set(["frame", "group", "rect", "ellipse", "text", "image", "instance"]);
export const SUPPORTED_LAYOUT_KINDS = new Set(["none", "row", "column", "wrap", "grid"]);

export function isSupportedKind(kind: string): boolean {
  return SUPPORTED_NODE_KINDS.has(kind);
}

export function isSupportedLayout(kind: string): boolean {
  return SUPPORTED_LAYOUT_KINDS.has(kind);
}
