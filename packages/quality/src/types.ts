// Deterministic quality rules — M4-01.
// Overflow, token validity, contrast, widths — with rule IDs, severity, evidence (revision + snapshot hash).
// Pure functions: never mutate the document.
import { canonicalJson, sha256HexSync } from "@layouthero/core";
import type { ArtworkTheme, Document, Id } from "@layouthero/core";

export type QualityRuleId =
  | "OVERFLOW_HORIZONTAL"
  | "OVERFLOW_VERTICAL"
  | "OVERFLOW_BOTH"
  | "FILL_IN_HUG_PARENT"
  | "PERCENT_OF_HUG"
  | "INVALID_CONSTRAINT"
  | "CHILD_MIN_EXCEEDS_CONTAINER"
  | "PADDING_EXCEEDS_SIZE"
  | "GRID_ORDER_DIFFERS"
  | "CONTRAST_LOW"
  | "CONTRAST_MANUAL_REVIEW"
  | "TOKEN_ALIAS_CYCLE"
  | "TOKEN_UNKNOWN_ALIAS"
  | "TOKEN_UNRESOLVED"
  | "MISSING_ASSET"
  | "MISSING_FONT"
  | "TEXT_OVERLAP"
  | "TEXT_CLIPPED"
  | "TEXT_TOO_LONG"
  | "TARGET_TOO_SMALL"
  | "COMPONENT_MISSING_STATES"
  | "CONTROL_NO_FOCUS_STATE"
  | "KEYBOARD_PATH_MISSING"
  | "WIDTH_INVALID"
  | "COORDINATE_OUT_OF_BOUNDS"
  | "PROTOTYPE_LINK_DANGLING_TARGET"
  | "SITE_SEARCH_IMAGE_MISSING"
  | "SITE_SEARCH_IMAGE_PRIVATE"
  | "VALUE_NOT_LINKED";

export interface SafeFixPreview {
  description: string;
  safe: boolean;
  kind: "manual" | "patch";
}

/** Why contrast cannot be decided from the model: the pixels under the text are not exactly known. */
export type ManualReviewReason = "image_background" | "gradient_background" | "layer_opacity" | "painted_text";

/**
 * "Manual review required" state (M4-01.03): neither pass nor fail. The finding stays in the report
 * until a person marks it reviewed. `fingerprint` hashes everything the judgement depends on, so a
 * mark survives unrelated edits but not a change to the text colour or to the layers under it.
 */
export interface ManualReviewState {
  reason: ManualReviewReason;
  fingerprint: string;
}

export type QualitySeverity = "error" | "warning" | "info";

export interface IssueOverlap {
  node_ids: [Id, Id];
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a CONTRAST_LOW finding measured. Colours are #rrggbb as composited on screen. */
export interface ContrastEvidence {
  foreground: string;
  background: string;
  ratio: number;
  threshold: number;
}

export interface QualityIssue {
  ruleId: QualityRuleId;
  severity: QualitySeverity;
  nodeId?: Id;
  nodeIds?: Id[];
  tokenId?: Id;
  message: string;
  fix?: SafeFixPreview;
  /** Present only on CONTRAST_LOW findings. */
  contrast?: ContrastEvidence;
  /** Present only on CONTRAST_MANUAL_REVIEW findings. */
  manualReview?: ManualReviewState;
  /** Edges of the parent a TEXT_CLIPPED node crosses, and by how many px (the worst preview width). */
  clippedEdges?: Array<{ edge: "left" | "top" | "right" | "bottom"; by: number }>;
  /** Intersection geometry for TEXT_OVERLAP issues. */
  overlap?: IssueOverlap;
  /** Present only on VALUE_NOT_LINKED findings: the hand-written value, its places and whether a person accepted it. */
  design?: DesignFinding;
  evidence: {
    revision: number;
    snapshotHash: string;
  };
}

export interface QualityReport {
  documentId: Id;
  revision: number;
  ruleVersion: string;
  generatedAt: string;
  issues: QualityIssue[];
  passed: boolean;
}

export interface RuleScopeFilter {
  /** When present, node rules only evaluate these node IDs. */
  nodeIds?: ReadonlySet<string>;
  /** When present, token rules only evaluate these token IDs. */
  tokenIds?: ReadonlySet<string>;
  /** When present, component rules only evaluate these component IDs. */
  componentIds?: ReadonlySet<string>;
  /** Findings that name every layer sharing one cause (missing font, token without a theme value) cover the whole document. */
  wholeDocumentFindings?: boolean;
}

/**
 * Engine-computed boxes of every node at one preview width (Rust layout is the authority).
 * Auto-layout children never store their computed rectangle in the document, so rules that
 * judge clipping/overlap must read these instead of authored geometry.
 */
export interface LayoutProjection {
  width: number;
  /** Upright boxes; the picture shows each turned by `rotation` degrees about its centre. */
  boxes: ReadonlyArray<{
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
    /**
     * For a text that its box can hide: the width of the text on one line and the height it needs at the
     * width of the box. Absent when nobody measured it.
     */
    text?: { width: number; height: number };
  }>;
}

export type DesignFindingKind = "color" | "text_style" | "spacing" | "radius";

export interface DesignFindingPlace {
  where: "layer" | "component";
  holderId: string;
  holderName: string;
  nodeId: string;
  nodeName: string;
  property: string;
  left?: string;
}

export interface DesignFindingMatch {
  id: string;
  name: string;
  differsIn?: ArtworkTheme;
}

/** What a VALUE_NOT_LINKED finding carries: one hand-written value, its places and the mark that accepts it. */
export interface DesignFinding {
  key: string;
  kind: DesignFindingKind;
  label: string;
  places: DesignFindingPlace[];
  matches: DesignFindingMatch[];
  accepted: boolean;
  /** The `SetQualityReview` fields that accept this finding; absent when no page layer can hold the mark, or the key is too long for the rule. */
  review?: { rule: `VALUE_NOT_LINKED ${string}`; node_id: Id; fingerprint: string };
}

export interface QualityOptions {
  /**
   * Layers neither read nor named by the design-system check; their places are counted, not listed. The contrast of
   * what lies over one of them is not judged.
   */
  excluded?: ReadonlySet<string>;
  contrastMinRatio?: number; // WCAG AA default 4.5
  maxContrastFailures?: number;
  includeContrast?: boolean;
  includeTokens?: boolean;
  includeLayout?: boolean;
  includeDimensions?: boolean;
  includeAssets?: boolean;
  includeTextChecks?: boolean;
  includeStates?: boolean;
  includeKeyboard?: boolean;
  includePrototype?: boolean;
  /** Known asset hashes available in the project storage. Undefined skips MISSING_ASSET. */
  assetHashes?: string[];
  /** Computed layout per preview width. When present, overflow/clip/overlap rules use it. */
  layoutProjections?: readonly LayoutProjection[];
}

export const QUALITY_RULE_VERSION = "1.1.0";

export function defaultOptions(): Required<Omit<QualityOptions, "assetHashes" | "layoutProjections" | "excluded">> & {
  assetHashes?: string[];
  layoutProjections?: readonly LayoutProjection[];
  excluded?: ReadonlySet<string>;
} {
  return {
    contrastMinRatio: 4.5,
    maxContrastFailures: 0,
    includeContrast: true,
    includeTokens: true,
    includeLayout: true,
    includeDimensions: true,
    includeAssets: true,
    includeTextChecks: true,
    includeStates: true,
    includeKeyboard: true,
    includePrototype: true,
    assetHashes: undefined,
  };
}

export interface EvidenceInput {
  revision: number;
  document: Document;
}

export const SNAPSHOT_HASH_PREFIX = "sha256:";
const LEGACY_SNAPSHOT_HASH_PREFIX = "sha1:";

export function makeEvidence(input: EvidenceInput): { revision: number; snapshotHash: string } {
  const hash = sha256HexSync(canonicalJson(input.document));
  return { revision: input.revision, snapshotHash: `${SNAPSHOT_HASH_PREFIX}${hash}` };
}

/** Pre-D44 values labelled "sha1:" were a 32-bit rolling hash, not SHA-1. */
export function isLegacySnapshotHash(value: string): boolean {
  return value.startsWith(LEGACY_SNAPSHOT_HASH_PREFIX);
}

/**
 * Stale-compare: true only when both are real SHA-256 snapshot hashes and equal.
 * A legacy "sha1:" value is accepted on read but never matches (always stale).
 */
export function snapshotHashesMatch(a: string, b: string): boolean {
  if (isLegacySnapshotHash(a) || isLegacySnapshotHash(b)) return false;
  return a === b;
}

export function contrastFailSeverity(ratio: number, min: number): QualitySeverity {
  if (ratio < 3.0) return "error";
  if (ratio < min) return "warning";
  return "info";
}
