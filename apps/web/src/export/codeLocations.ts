// D40: where a layer lives in the generated export files.
//
// packages/export has no exported node → file/selector map, but its output follows a fixed naming
// convention: HTML/CSS use the class `lh-<id>` (and `lh-id-<id>`), React uses the component `LH<id>`
// (ids are made safe with the same escape as `escapeCssIdent` in packages/export/src/html.ts).
// This module derives those names; `codeLocations.test.ts` proves, against real export output, that
// every node of a document is found, so a change of the convention fails there instead of silently here.
import type { ExportFileEntry } from "./exportBundle.ts";

export interface NodeCodeMatch {
  path: string;
  /** 1-based line numbers that mention the layer, in file order. */
  lines: number[];
}

function escapeIdent(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The identifiers the exporters emit for a node, exactly as the export package builds them. */
export function nodeCodeTokens(nodeId: string): { css: string[]; react: string[] } {
  const safe = escapeIdent(nodeId);
  return {
    css: [`lh-${safe}`, `lh-id-${safe}`],
    react: [`LH${safe.replaceAll("-", "_")}`],
  };
}

function tokenPattern(tokens: string[], flags = ""): RegExp {
  // Whole identifier only: `lh-node-1` must not match inside `lh-node-10`.
  return new RegExp(`(?<![A-Za-z0-9_-])(?:${tokens.map(escapeRegExp).join("|")})(?![A-Za-z0-9_-])`, flags);
}

export interface CodeSegment {
  text: string;
  hit: boolean;
}

/**
 * Splits one line into plain and matching parts. The generated HTML puts a whole subtree on one line,
 * so the line alone does not show which part belongs to the layer; the identifier itself is marked.
 */
export function segmentLine(line: string, kind: ExportFileEntry["kind"], nodeId: string): CodeSegment[] {
  const tokens = nodeCodeTokens(nodeId);
  const pattern = tokenPattern(kind === "tsx" ? tokens.react : tokens.css, "g");
  const segments: CodeSegment[] = [];
  let last = 0;
  for (const found of line.matchAll(pattern)) {
    const start = found.index ?? 0;
    if (start > last) segments.push({ text: line.slice(last, start), hit: false });
    segments.push({ text: found[0], hit: true });
    last = start + found[0].length;
  }
  if (last < line.length || segments.length === 0) segments.push({ text: line.slice(last), hit: false });
  return segments;
}

export function isCodeFile(file: ExportFileEntry): boolean {
  return (file.kind === "html" || file.kind === "css" || file.kind === "tsx") && typeof file.text === "string";
}

/** Files (in bundle order) and lines of the generated code that belong to a layer. */
export function locateNodeInFiles(files: readonly ExportFileEntry[], nodeId: string): NodeCodeMatch[] {
  const tokens = nodeCodeTokens(nodeId);
  const matches: NodeCodeMatch[] = [];
  for (const file of files) {
    if (!isCodeFile(file)) continue;
    const pattern = tokenPattern(file.kind === "tsx" ? tokens.react : tokens.css);
    const lines: number[] = [];
    (file.text as string).split("\n").forEach((line, index) => {
      if (pattern.test(line)) lines.push(index + 1);
    });
    if (lines.length > 0) matches.push({ path: file.path, lines });
  }
  return matches;
}
