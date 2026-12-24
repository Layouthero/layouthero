// Parser resource limits — SE09 (M5-03).
// Explicit caps for .lhproj archives and SVG: decompressed size, entry/file
// count, nesting depth, name length and parse time. Limits are injectable so
// boundary tests run at small scale; defaults are the production contract
// (constants live in ./types alongside the M2-02 caps). Parsing stops BEFORE
// any write/commit when a limit is exceeded.

import {
  MAX_ARCHIVE_BYTES,
  MAX_ARCHIVE_DEPTH,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_NAME_BYTES,
  MAX_SVG_BYTES,
  MAX_SVG_DEPTH,
  MAX_SVG_ELEMENTS,
} from "./types";

export interface ArchiveLimits {
  /** Maximum total decompressed payload bytes. */
  maxTotalBytes: number;
  /** Maximum number of entries (files). */
  maxEntries: number;
  /** Maximum path nesting depth (segments). */
  maxDepth: number;
  /** Maximum entry name length in bytes. */
  maxNameBytes: number;
}

export const ARCHIVE_LIMITS: ArchiveLimits = {
  maxTotalBytes: MAX_ARCHIVE_BYTES,
  maxEntries: MAX_ARCHIVE_ENTRIES,
  maxDepth: MAX_ARCHIVE_DEPTH,
  maxNameBytes: MAX_ARCHIVE_NAME_BYTES,
};

export interface SvgLimits {
  /** Maximum SVG source size in bytes. */
  maxBytes: number;
  /** Maximum element nesting depth. */
  maxDepth: number;
  /** Maximum number of elements. */
  maxElements: number;
}

export const SVG_LIMITS: SvgLimits = {
  maxBytes: MAX_SVG_BYTES,
  maxDepth: MAX_SVG_DEPTH,
  maxElements: MAX_SVG_ELEMENTS,
};

export interface ParserBudget {
  /** Wall-clock budget in milliseconds; default 5000 (archive) / 2000 (SVG). */
  budgetMs?: number;
  /** Injectable clock (ms) for deterministic tests. */
  now?: () => number;
}

export const ARCHIVE_PARSE_BUDGET_MS = 5000;
export const SVG_PARSE_BUDGET_MS = 2000;

export function budgetExceeded(budget: ParserBudget | undefined, defaultMs: number, startedAt: number): boolean {
  const now = budget?.now ?? (() => performance.now());
  const limit = budget?.budgetMs ?? defaultMs;
  return now() - startedAt > limit;
}

/** Normalize entry names to NFC so equivalent spellings cannot collide. */
export function normalizeEntryName(name: string): string {
  return name.normalize("NFC");
}
