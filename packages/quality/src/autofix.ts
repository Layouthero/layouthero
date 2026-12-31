// Auto-fix for review findings (X.05 / M4-01).
// A finding is offered a fix only when the fix is deterministic and safe:
//   CONTRAST_LOW (text)          -> nearest colour token that passes, else the nearest shade that passes
//   KEYBOARD_PATH_MISSING        -> accessible name taken from the control's own text
//   TEXT_OVERLAP                 -> the existing safe shift (AI14), never shrinking text
// Everything else (overflow, clipping, missing assets, tokens, states, controls) returns null: no fix.
// Pure functions: they build operations and a before/after diff, they never touch the document.
// Applying goes through the proposal engine / command store as ONE batch (one undo).
import { withHiddenCopies,
  colorValueToHex,
  contrastRatio,
  resolveToken,
  type ColorValue,
  type Document,
  type Id,
  type Node,
  type Operation,
} from "@layouthero/core";
import { evaluateTextContrast } from "./rules";
import { proposeSafeCorrection, type LayoutProjector } from "./safe-correction";
import { defaultOptions, type QualityIssue, type QualityReport, type QualityRuleId } from "./types";

export type AutoFixKind = "contrast" | "accessible-name" | "text-overlap";

export type AutoFixProperty = "text_color" | "accessible_name" | "position_y";

/** One before/after value on one layer: what the diff preview shows. */
export interface AutoFixChange {
  nodeId: string;
  nodeName: string;
  property: AutoFixProperty;
  before: string;
  after: string;
  /** Name of the colour token when the fix binds one. */
  tokenName?: string;
}

export interface AutoFixProposal {
  /** Stable per finding (`issueKey`), so a choice survives a re-run of the audit. */
  id: string;
  kind: AutoFixKind;
  ruleId: QualityRuleId;
  nodeIds: string[];
  changes: AutoFixChange[];
  operations: Operation[];
  /** Revision the fix was computed on; applying needs the same revision. */
  baseRevision: number;
}

export interface AutoFixOptions {
  contrastMinRatio?: number;
  /** Layout for overlap fixes; without it authored geometry is used. */
  project?: LayoutProjector;
}

/** Identity of a finding independent of its message text (a ratio or a width list may change). */
export function issueKey(issue: QualityIssue): string {
  if (issue.design) return `${issue.ruleId}:${issue.design.key}`;
  const ids =
    issue.nodeIds && issue.nodeIds.length > 0
      ? issue.nodeIds.map((id) => id.value).sort()
      : issue.nodeId
        ? [issue.nodeId.value]
        : issue.tokenId
          ? [issue.tokenId.value]
          : ["document"];
  return `${issue.ruleId}:${ids.join(",")}`;
}

function findNode(document: Document, id: string): Node | undefined {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((n) => n.id.value === id);
    if (node) return node;
  }
  return undefined;
}

function lockedChain(document: Document, node: Node): boolean {
  let current: Node | undefined = node;
  const seen = new Set<string>();
  while (current && !seen.has(current.id.value)) {
    seen.add(current.id.value);
    if (current.locked) return true;
    current = current.parent_id ? findNode(document, current.parent_id.value) : undefined;
  }
  return false;
}

const BLACK: ColorValue = { r: 0, g: 0, b: 0, a: 255 };
const WHITE: ColorValue = { r: 255, g: 255, b: 255, a: 255 };

function distance(a: ColorValue, b: ColorValue): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function mixToward(from: ColorValue, to: ColorValue, t: number): ColorValue {
  const lerp = (x: number, y: number) => Math.round(x + (y - x) * t);
  return { r: lerp(from.r, to.r), g: lerp(from.g, to.g), b: lerp(from.b, to.b), a: 255 };
}

function passesAll(color: ColorValue, backgrounds: ColorValue[], min: number): boolean {
  return backgrounds.every((bg) => contrastRatio(color, bg) >= min);
}

/** Smallest step from `from` toward `target` (1/100th steps) that passes; null when even `target` fails. */
function nearestShade(from: ColorValue, target: ColorValue, backgrounds: ColorValue[], min: number): ColorValue | null {
  for (let step = 0; step <= 100; step += 1) {
    const candidate = mixToward(from, target, step / 100);
    if (passesAll(candidate, backgrounds, min)) return candidate;
  }
  return null;
}

interface TokenColor {
  id: Id;
  name: string;
  color: ColorValue;
}

function colourTokens(document: Document): TokenColor[] {
  const out: TokenColor[] = [];
  for (const token of document.tokens) {
    if (token.kind.kind !== "color") continue;
    const resolved = resolveToken(document.tokens, token.id, "light");
    if (!resolved.ok || resolved.value.typed.kind !== "color") continue;
    const v = resolved.value.typed.value;
    out.push({ id: token.id, name: token.name, color: { r: v.r, g: v.g, b: v.b, a: 255 } });
  }
  return out;
}

function withoutKeys<T extends Record<string, unknown>>(record: T, keys: string[]): T {
  const next = { ...record };
  for (const key of keys) delete next[key];
  return next;
}

function describeColour(color: ColorValue): string {
  return colorValueToHex(color);
}

function currentTextColour(document: Document, node: Node): { color: ColorValue; label: string } | null {
  // Same source order as the audit (override, token binding, node paint).
  const verdict = evaluateTextContrast(document, node.id.value);
  if (!verdict) return null;
  return { color: verdict.foreground, label: describeColour(verdict.foreground) };
}

function contrastFix(document: Document, issue: QualityIssue, options: AutoFixOptions): AutoFixProposal | null {
  const nodeId = issue.nodeId?.value;
  if (!nodeId) return null;
  const node = findNode(document, nodeId);
  // Only text; a button fill and anything that comes from a component are judged by a person.
  if (!node || node.kind !== "text" || node.component_ref || lockedChain(document, node)) return null;
  // The fills of a painted text decide its colors; a new text color under them would change nothing.
  if (node.surface?.on_content === true) return null;
  const min = options.contrastMinRatio ?? defaultOptions().contrastMinRatio;
  const verdict = evaluateTextContrast(document, nodeId, min);
  if (!verdict || verdict.status !== "fail") return null; // already passes, or undecidable
  const current = currentTextColour(document, node);
  if (!current) return null;
  const backgrounds = verdict.backgrounds;
  const opaque: ColorValue = { ...verdict.foreground, a: 255 };

  const tokens = colourTokens(document)
    .filter((t) => passesAll(t.color, backgrounds, verdict.min))
    .sort((a, b) => distance(a.color, opaque) - distance(b.color, opaque) || a.name.localeCompare(b.name));
  const token = tokens[0];

  const overrides = withoutKeys(node.overrides, ["paint", "token_bindings.fill"]);
  const overridesChanged = Object.keys(overrides).length !== Object.keys(node.overrides).length;
  let patch: Record<string, unknown>;
  let after: string;
  let tokenName: string | undefined;
  if (token) {
    patch = { token_bindings: { ...(node.token_bindings ?? {}), fill: token.id } };
    if (overridesChanged) patch.overrides = overrides;
    after = describeColour(token.color);
    tokenName = token.name;
  } else {
    const dark = nearestShade(opaque, BLACK, backgrounds, verdict.min);
    const light = nearestShade(opaque, WHITE, backgrounds, verdict.min);
    const candidates = [dark, light].filter((c): c is ColorValue => c !== null);
    if (candidates.length === 0) return null; // no colour can reach the ratio on this background
    candidates.sort((a, b) => distance(a, opaque) - distance(b, opaque));
    const best = candidates[0]!;
    const bindings = { ...(node.token_bindings ?? {}) };
    patch = { paint: { kind: "solid", r: best.r, g: best.g, b: best.b, a: 255 } };
    if (bindings.fill) {
      delete bindings.fill;
      patch.token_bindings = bindings;
    }
    if (overridesChanged) patch.overrides = overrides;
    after = describeColour(best);
  }
  return {
    id: issueKey(issue),
    kind: "contrast",
    ruleId: issue.ruleId,
    nodeIds: [nodeId],
    changes: [
      {
        nodeId,
        nodeName: node.name,
        property: "text_color",
        before: current.label,
        after,
        ...(tokenName ? { tokenName } : {}),
      },
    ],
    operations: [{ kind: "UpdateNode", id: node.id, patch } as Operation],
    baseRevision: document.manifest.revision,
  };
}

function collectText(document: Document, node: Node, out: string[]): void {
  for (const childId of node.children) {
    const child = findNode(document, childId.value);
    if (!child || !child.visible) continue;
    const characters = child.text && "characters" in child.text ? String(child.text.characters).trim() : "";
    if (characters) out.push(characters);
    collectText(document, child, out);
  }
}

function accessibleNameFix(document: Document, issue: QualityIssue): AutoFixProposal | null {
  const nodeId = issue.nodeId?.value;
  if (!nodeId) return null;
  const node = findNode(document, nodeId);
  if (!node || lockedChain(document, node)) return null;
  // The audit reads `text.characters` when the node has a text body: a name cannot fix that.
  if (node.text && "characters" in node.text) return null;
  if (node.name.trim().length > 0) return null; // already named: nothing left to fix
  const parts: string[] = [];
  collectText(withHiddenCopies(document), node, parts);
  const name = parts.join(" ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!name) return null; // nothing to take the name from: a person has to write it
  return {
    id: issueKey(issue),
    kind: "accessible-name",
    ruleId: issue.ruleId,
    nodeIds: [nodeId],
    changes: [{ nodeId, nodeName: node.name, property: "accessible_name", before: node.name, after: name }],
    operations: [{ kind: "UpdateNode", id: node.id, patch: { name } }],
    baseRevision: document.manifest.revision,
  };
}

function overlapFix(document: Document, issue: QualityIssue, options: AutoFixOptions): AutoFixProposal | null {
  const result = proposeSafeCorrection(document, issue, options.project ? { project: options.project } : {});
  if (!result.ok) return null;
  const { proposal } = result;
  const node = findNode(document, proposal.change_summary.moved_node_id);
  if (!node) return null;
  return {
    id: issueKey(issue),
    kind: "text-overlap",
    ruleId: issue.ruleId,
    nodeIds: [...proposal.collision.node_ids],
    changes: [
      {
        nodeId: node.id.value,
        nodeName: node.name,
        property: "position_y",
        before: String(proposal.change_summary.from_y),
        after: String(proposal.change_summary.to_y),
      },
    ],
    operations: proposal.operations,
    baseRevision: document.manifest.revision,
  };
}

/** The deterministic fix for one finding, or null when none is safe to offer. */
export function proposeAutoFix(
  document: Document,
  issue: QualityIssue,
  options: AutoFixOptions = {},
): AutoFixProposal | null {
  switch (issue.ruleId) {
    case "CONTRAST_LOW":
      return contrastFix(document, issue, options);
    case "KEYBOARD_PATH_MISSING":
      return accessibleNameFix(document, issue);
    case "TEXT_OVERLAP":
      return overlapFix(document, issue, options);
    default:
      return null;
  }
}

export interface FixBatch {
  operations: Operation[];
  changes: AutoFixChange[];
  includedIds: string[];
  /** A choice dropped because it edits the same property of the same layer as an earlier one. */
  skipped: Array<{ id: string; reason: "conflict" }>;
}

function samePatchValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Merge chosen fixes into one operation list: patches on the same layer are combined into a single
 * UpdateNode, so the whole selection is one batch (one revision, one undo). Two fixes that set the
 * same property of the same layer to different values conflict; the later one is skipped.
 */
export function buildFixBatch(proposals: readonly AutoFixProposal[]): FixBatch {
  const patches = new Map<string, { id: Id; patch: Record<string, unknown> }>();
  const order: string[] = [];
  const batch: FixBatch = { operations: [], changes: [], includedIds: [], skipped: [] };
  for (const proposal of proposals) {
    const updates = proposal.operations.filter(
      (op): op is Extract<Operation, { kind: "UpdateNode" }> => op.kind === "UpdateNode",
    );
    let conflict = proposal.operations.length !== updates.length;
    for (const op of updates) {
      const existing = patches.get(op.id.value);
      if (!existing) continue;
      for (const [key, value] of Object.entries(op.patch)) {
        if (key in existing.patch && !samePatchValue(existing.patch[key], value)) conflict = true;
      }
    }
    if (conflict) {
      batch.skipped.push({ id: proposal.id, reason: "conflict" });
      continue;
    }
    for (const op of updates) {
      const existing = patches.get(op.id.value);
      if (existing) Object.assign(existing.patch, structuredClone(op.patch));
      else {
        patches.set(op.id.value, { id: op.id, patch: structuredClone(op.patch) as Record<string, unknown> });
        order.push(op.id.value);
      }
    }
    batch.includedIds.push(proposal.id);
    batch.changes.push(...proposal.changes);
  }
  batch.operations = order.map((id) => {
    const entry = patches.get(id)!;
    return { kind: "UpdateNode", id: entry.id, patch: entry.patch } as Operation;
  });
  return batch;
}

export interface ReauditComparison {
  /** Findings of the earlier report that are gone. */
  resolved: QualityIssue[];
  /** Findings of the earlier report that are still there. */
  remaining: QualityIssue[];
  /** Findings that exist only in the new report. */
  introduced: QualityIssue[];
}

/** Which findings a fix resolved: matched by `issueKey`, one-to-one (a key present twice counts twice). */
export function compareAudits(before: QualityReport, after: QualityReport): ReauditComparison {
  const pool = new Map<string, QualityIssue[]>();
  for (const issue of after.issues) {
    const key = issueKey(issue);
    pool.set(key, [...(pool.get(key) ?? []), issue]);
  }
  const resolved: QualityIssue[] = [];
  const remaining: QualityIssue[] = [];
  for (const issue of before.issues) {
    const key = issueKey(issue);
    const left = pool.get(key);
    if (left && left.length > 0) {
      left.shift();
      remaining.push(issue);
    } else {
      resolved.push(issue);
    }
  }
  const introduced = Array.from(pool.values()).flat();
  return { resolved, remaining, introduced };
}
