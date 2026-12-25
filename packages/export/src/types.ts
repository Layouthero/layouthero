// Export types — M4-02.
// HTML/CSS and React export from LayoutHero Document model.
import type { BundledFace, ProjectFont, Document, Id, FontVerticalMetrics } from "@layouthero/core";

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
  /** Metrics of project font files by their SHA-256 (`fontVerticalMetrics`); a trimmed text of one needs them. */
  fontMetrics?: Readonly<Record<string, FontVerticalMetrics>>;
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
  diagnostics: ExportDiagnostic[];
  provenance: ExportProvenance[];
  supported: boolean;
  generatedAt: string;
}

export interface ExportContext {
  document: Document;
  options: ExportOptions;
  tokenMap: Map<Id, string>; // tokenId -> css variable name
  componentMap: Map<Id, string>; // componentId -> class name
  diagnostics: ExportDiagnostic[];
}

export const SUPPORTED_NODE_KINDS = new Set(["frame", "group", "rect", "ellipse", "text", "image", "instance"]);
export const SUPPORTED_LAYOUT_KINDS = new Set(["none", "row", "column", "wrap", "grid"]);

export function isSupportedKind(kind: string): boolean {
  return SUPPORTED_NODE_KINDS.has(kind);
}

export function isSupportedLayout(kind: string): boolean {
  return SUPPORTED_LAYOUT_KINDS.has(kind);
}
