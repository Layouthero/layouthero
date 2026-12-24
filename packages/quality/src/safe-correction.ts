// Safe correction for collisions — AI14.
// Builds on AI13 TEXT_OVERLAP issues (with computed overlap geometry). For a
// collision it proposes a shift or flow correction without reducing text size
// in the dark. The shift proposal moves the lower colliding node below the
// upper node plus the configured gap using the maximum required position over
// the checked widths. Locked layers produce a manual step and no operations.
// Applying uses the validated DocumentStore batch API so one undo reverts it.

import type { Document, DocumentStore, Id, Node, Operation } from "@layouthero/core";
import { createOwnerActor, turnedBounds, turnedOverlap } from "@layouthero/core";
import type { QualityIssue, QualityRuleId } from "./types";

export interface CollisionBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Turn on the page in degrees, about the box's centre. */
  rotation?: number;
}

/** Project visible text boxes for a given viewport width (for example WASM layout). */
export type LayoutProjector = (document: Document, width: number) => CollisionBox[];

export interface CollisionOverlap {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CollisionPair {
  node_ids: [string, string];
  overlap: CollisionOverlap;
}

export interface WidthCollisionCheck {
  width: number;
  checked: boolean;
  projection: "projected" | "authored-geometry";
  collisions: CollisionPair[];
  new_collisions: CollisionPair[];
  target_resolved: boolean;
  passed: boolean;
}

export interface ManualStep {
  code: "LOCKED_LAYER";
  node_ids: string[];
  locked_ids: string[];
  target_y?: number;
  instructions: string;
}

export interface SafeCorrectionProposal {
  schema: "layouthero.safe-correction.v1";
  strategy: "shift" | "flow";
  issue_rule_id: QualityRuleId;
  collision: {
    node_ids: [string, string];
    overlap: CollisionOverlap;
  };
  base_revision: number;
  gap: number;
  operations: Operation[];
  change_summary: {
    moved_node_id: string;
    from_y: number;
    to_y: number;
    other_nodes_changed: string[];
    text_changes: number;
    font_size_before: number | null;
    font_size_after: number | null;
    font_size_unchanged: boolean;
  };
  no_text_shrink: true;
  widths_checked: number[];
  checks: WidthCollisionCheck[];
  no_new_collisions: boolean;
  requires_approval: true;
}

export interface SafeCorrectionFailure {
  ok: false;
  code: "NO_COLLISION" | "LOCKED_LAYER" | "CANNOT_RESOLVE";
  message: string;
  manual_step?: ManualStep;
  locked_ids?: string[];
  operations: [];
}

export type SafeCorrectionResult =
  | { ok: true; proposal: SafeCorrectionProposal }
  | SafeCorrectionFailure;

export interface SafeCorrectionOptions {
  /** Gap between the upper bottom and lower top; default 12 px (Forma gap). */
  gap?: number;
  /** Widths checked after the correction; default [320, 390, 768, 1440]. */
  widths?: number[];
  /** Optional layout projection callback (for example WASM text layout). */
  project?: LayoutProjector;
  /** Correction strategy; "shift" is implemented and verified. */
  strategy?: "shift";
}

export interface ApplySafeCorrectionSuccess {
  ok: true;
  revision: number;
  undo_ref: number | null;
  changed_ids: Id[];
}

export interface ApplySafeCorrectionFailure {
  ok: false;
  code: string;
  message: string;
}

export type ApplySafeCorrectionResult = ApplySafeCorrectionSuccess | ApplySafeCorrectionFailure;

const DEFAULT_GAP = 12;
const DEFAULT_WIDTHS = [320, 390, 768, 1440];

function collectCollisions(boxes: CollisionBox[]): CollisionPair[] {
  const out: CollisionPair[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const overlap = turnedOverlap(a, b);
      if (!overlap) continue;
      out.push({ node_ids: [a.id, b.id], overlap });
    }
  }
  return out;
}

function pairKey(pair: CollisionPair): string {
  return [...pair.node_ids].sort().join("|");
}

function authoredTextBoxes(document: Document): CollisionBox[] {
  const boxes: CollisionBox[] = [];
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!node.text || !node.visible) continue;
      boxes.push({
        id: node.id.value,
        x: node.geometry.x,
        y: node.geometry.y,
        width: node.geometry.width,
        height: node.geometry.height,
        rotation: node.geometry.rotation,
      });
    }
  }
  return boxes;
}

function findPageNode(document: Document, id: string): Node | undefined {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((entry) => entry.id.value === id);
    if (node) return node;
  }
  return undefined;
}

function findParentPageNode(document: Document, node: Node): Node | undefined {
  if (!node.parent_id) return undefined;
  return findPageNode(document, node.parent_id.value);
}

function lockedChain(document: Document, node: Node): string[] {
  const locked: string[] = [];
  let current: Node | undefined = node;
  const seen = new Set<string>();
  while (current && !seen.has(current.id.value)) {
    seen.add(current.id.value);
    if (current.locked) locked.push(current.id.value);
    current = findParentPageNode(document, current);
  }
  return locked;
}

function fontSizes(document: Document, ids: string[]): { before: number | null; after: number | null } {
  const sizes = ids
    .map((id) => findPageNode(document, id)?.text?.font_size)
    .filter((size): size is number => typeof size === "number");
  return {
    before: sizes.length > 0 ? Math.max(...sizes) : null,
    after: sizes.length > 0 ? Math.max(...sizes) : null,
  };
}

/**
 * Propose a safe correction for a TEXT_OVERLAP collision issue. Never reduces
 * text size. Locked layers produce a manual step and no operations.
 */
export function proposeSafeCorrection(
  document: Document,
  issue: QualityIssue,
  options: SafeCorrectionOptions = {},
): SafeCorrectionResult {
  if (issue.ruleId !== "TEXT_OVERLAP" || !issue.nodeIds || issue.nodeIds.length !== 2) {
    return {
      ok: false,
      code: "NO_COLLISION",
      message: "Safe correction requires a TEXT_OVERLAP issue with two node IDs.",
      operations: [],
    };
  }
  const gap = options.gap ?? DEFAULT_GAP;
  const widths = options.widths && options.widths.length > 0 ? [...options.widths] : [...DEFAULT_WIDTHS];
  const ids: [string, string] = [issue.nodeIds[0]!.value, issue.nodeIds[1]!.value];
  const nodeA = findPageNode(document, ids[0]);
  const nodeB = findPageNode(document, ids[1]);
  if (!nodeA || !nodeB) {
    return {
      ok: false,
      code: "CANNOT_RESOLVE",
      message: `Cannot resolve collision: node "${!nodeA ? ids[0] : ids[1]}" was not found.`,
      operations: [],
    };
  }

  // Upper node is the one with the smaller top; the lower node is shifted.
  const upper = nodeA.geometry.y <= nodeB.geometry.y ? nodeA : nodeB;
  const lower = upper === nodeA ? nodeB : nodeA;

  // Required lower top across all checked widths (use projection when supplied).
  const upperBounds = turnedBounds(upper.geometry);
  let targetY = lower.geometry.y + (upperBounds.y + upperBounds.height + gap - turnedBounds(lower.geometry).y);
  let projectionKind: WidthCollisionCheck["projection"] = options.project
    ? "projected"
    : "authored-geometry";
  if (options.project) {
    for (const width of widths) {
      const boxes = options.project(document, width);
      const upperBox = boxes.find((box) => box.id === upper.id.value);
      if (!upperBox) {
        return {
          ok: false,
          code: "CANNOT_RESOLVE",
          message: `Projection for width ${width} did not include upper node "${upper.id.value}".`,
          operations: [],
        };
      }
      // Boxes are in page coordinates, `geometry.y` is relative to the parent: move by the difference.
      const lowerBox = boxes.find((box) => box.id === lower.id.value);
      const shown = turnedBounds(upperBox);
      const required = shown.y + shown.height + gap;
      targetY = Math.max(targetY, lowerBox ? lower.geometry.y + (required - turnedBounds(lowerBox).y) : required);
    }
  } else {
    projectionKind = "authored-geometry";
  }

  const lockedIds = Array.from(new Set([...lockedChain(document, upper), ...lockedChain(document, lower)]));
  if (lockedIds.length > 0) {
    const lockedNodes = lockedIds.join(", ");
    return {
      ok: false,
      code: "LOCKED_LAYER",
      message: `Collision involves locked layer(s): ${lockedNodes}. No layer was changed.`,
      locked_ids: lockedIds,
      operations: [],
      manual_step: {
        code: "LOCKED_LAYER",
        node_ids: [upper.id.value, lower.id.value],
        locked_ids: lockedIds,
        target_y: targetY,
        instructions: `Unlock layer ${lockedNodes} (or the parent lock) and move "${lower.id.value}" to y = ${targetY} so its top is at least "${upper.id.value}" bottom + ${gap} px. No other layer was changed.`,
      },
    };
  }

  if (!(targetY > lower.geometry.y) || !Number.isFinite(targetY)) {
    return {
      ok: false,
      code: "CANNOT_RESOLVE",
      message: `Cannot resolve collision: lower node "${lower.id.value}" is already at y = ${lower.geometry.y} (required >= ${targetY}).`,
      operations: [],
    };
  }

  const operation: Operation = {
    kind: "UpdateNode",
    id: lower.id,
    patch: {
      geometry: { ...lower.geometry, y: targetY },
    },
  };
  const candidate = structuredClone(document) as Document;
  const candidateLower = findPageNode(candidate, lower.id.value)!;
  candidateLower.geometry.y = targetY;

  const targetPairKey = [upper.id.value, lower.id.value].sort().join("|");
  const checks: WidthCollisionCheck[] = widths.map((width) => {
    const baselineBoxes = options.project
      ? options.project(document, width)
      : authoredTextBoxes(document);
    const candidateBoxes = options.project
      ? options.project(candidate, width)
      : authoredTextBoxes(candidate);
    const baselineKeys = new Set(collectCollisions(baselineBoxes).map(pairKey));
    const candidateCollisions = collectCollisions(candidateBoxes);
    const candidateKeys = new Set(candidateCollisions.map(pairKey));
    const newCollisions = candidateCollisions.filter(
      (pair) => !baselineKeys.has(pairKey(pair)),
    );
    const targetResolved = !candidateKeys.has(targetPairKey);
    return {
      width,
      checked: true,
      projection: projectionKind,
      collisions: candidateCollisions,
      new_collisions: newCollisions,
      target_resolved: targetResolved,
      passed: targetResolved && newCollisions.length === 0,
    };
  });
  const noNewCollisions = checks.every((check) => check.passed);
  if (!noNewCollisions) {
    const failing = checks.filter((check) => !check.passed).map((check) => check.width);
    return {
      ok: false,
      code: "CANNOT_RESOLVE",
      message: `Proposed shift did not resolve collisions without new collisions at widths: ${failing.join(", ")}.`,
      operations: [],
    };
  }

  const sizesBefore = fontSizes(document, [upper.id.value, lower.id.value]);
  const sizesAfter = fontSizes(candidate, [upper.id.value, lower.id.value]);
  const overlap: CollisionOverlap = issue.overlap
    ? {
        x: issue.overlap.x,
        y: issue.overlap.y,
        width: issue.overlap.width,
        height: issue.overlap.height,
      }
    : {
        x: upper.geometry.x,
        y: Math.max(upper.geometry.y, lower.geometry.y),
        width: Math.min(upper.geometry.x + upper.geometry.width, lower.geometry.x + lower.geometry.width) -
          Math.max(upper.geometry.x, lower.geometry.x),
        height:
          Math.min(upper.geometry.y + upper.geometry.height, lower.geometry.y + lower.geometry.height) -
          Math.max(upper.geometry.y, lower.geometry.y),
      };

  return {
    ok: true,
    proposal: {
      schema: "layouthero.safe-correction.v1",
      strategy: "shift",
      issue_rule_id: issue.ruleId,
      collision: {
        node_ids: [issue.nodeIds[0]!.value, issue.nodeIds[1]!.value],
        overlap,
      },
      base_revision: document.manifest.revision,
      gap,
      operations: [operation],
      change_summary: {
        moved_node_id: lower.id.value,
        from_y: lower.geometry.y,
        to_y: targetY,
        other_nodes_changed: [],
        text_changes: 0,
        font_size_before: sizesBefore.before,
        font_size_after: sizesAfter.after,
        font_size_unchanged: sizesBefore.before === sizesAfter.after,
      },
      no_text_shrink: true,
      widths_checked: widths,
      checks,
      no_new_collisions: noNewCollisions,
      requires_approval: true,
    },
  };
}

/** Apply an accepted correction as one validated batch (one undo reverts it). */
export function applySafeCorrection(
  store: DocumentStore,
  proposal: SafeCorrectionProposal,
  actorId = "local-owner",
): ApplySafeCorrectionResult {
  if (proposal.operations.length === 0) {
    return { ok: false, code: "NO_OPERATIONS", message: "Correction has no operations to apply." };
  }
  const result = store.applyBatch({
    expected_revision: proposal.base_revision,
    operations: [...proposal.operations],
    actor: createOwnerActor(actorId),
  });
  if (!result.ok) {
    return { ok: false, code: result.error.code, message: result.error.message };
  }
  return {
    ok: true,
    revision: result.value.revision,
    undo_ref: result.value.undo_ref,
    changed_ids: result.value.changed_ids,
  };
}
