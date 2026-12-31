// Check of a RESULT against the brief — AI10.
// A request is only words; what counts is the document that would come out of it. For every "must"
// requirement this collects the evidence the document has now and names what the changed document would lose.
// Evidence that was missing before the change is not blamed on it.

import { componentsInUse, documentInUse, withShownElements, resolveInstance, resolveNodePaint, resolveNodeTypography, sortedBreakpoints, widthOverrideFor, type BriefDocument, type Document, type Node, controlRole } from "@layouthero/core";
import { conflictRequirement, requirementMatchesCta, requirementNames, type BriefConflictRequirement } from "./brief-conflict";

export type BriefResultConflictKind = "SCREEN_LOST" | "CONTENT_LOST" | "COLOUR_LOST" | "CTA_LOST" | "STATE_LOST" | "TEXT_TOO_SMALL";

export interface BriefResultConflict {
  kind: BriefResultConflictKind;
  requirement: BriefConflictRequirement;
  /** What is lost: a layer name, a text, a colour or a state. */
  subject: string;
  /** Width range where it is lost, when it is not lost everywhere. */
  width?: string;
}

export interface BriefResultCheckInput {
  brief: BriefDocument;
  before: Document;
  after: Document;
  /** Brief states with evidence in a document. The caller owns the rules of state evidence. */
  coveredStates?: (document: Document) => ReadonlySet<string>;
}

const CTA_LAYER_RE = /(?:\b(?:cta|button|btn)\b|przycisk)/iu;
const HEX_RE = /#[0-9a-f]{6}\b/giu;
const TEXT_WORD_RE = /(?:\btext\b|\bfont\b|\btype\b|tekst|czcionk|pism)/iu;
const MIN_SIZE_RE = /(?:at\s+least|min(?:imum|\.)?|co\s+najmniej|nie\s+mniej\s+niż|≥|>=)\s*(\d+(?:[.,]\d+)?)\s*(?:px|pt)\b/iu;

const fold = (value: string) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase();

interface Visible {
  ids: Set<string>;
  /** Folded texts and layer names that can be seen. */
  words: string[];
  colours: Set<string>;
  ctas: number;
  /** Font size of every visible text, by layer id. */
  sizes: Map<string, { name: string; size: number }>;
}

function hexes(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) value.forEach((entry) => hexes(entry, into));
  else if (typeof value === "object" && value !== null) {
    const { r, g, b, a } = value as Record<string, unknown>;
    if ([r, g, b].every((channel) => typeof channel === "number") && a !== 0) {
      into.add(`#${[r, g, b].map((channel) => (channel as number).toString(16).padStart(2, "0")).join("")}`);
    } else Object.values(value).forEach((entry) => hexes(entry, into));
  }
}

/** What a person can see at one width; `rangeId` null: the widths without their own values. */
function visibleAt(stored: Document, rangeId: string | null): Visible {
  const document = withShownElements(stored, componentsInUse(stored));
  const theme = document.manifest.artwork_theme ?? "light";
  const seen: Visible = { ids: new Set(), words: [], colours: new Set(), ctas: 0, sizes: new Map() };
  const note = (node: Node, id: string) => {
    seen.words.push(fold(node.name));
    if (node.text) {
      seen.words.push(fold(node.text.characters));
      seen.sizes.set(id, { name: node.name, size: resolveNodeTypography(document, node, theme)?.font_size ?? node.text.font_size });
    }
    hexes([resolveNodePaint(document, node, theme), node.surface], seen.colours);
  };
  for (const page of document.manifest.pages) {
    const nodes = new Map(page.nodes.map((node) => [node.id.value, node]));
    const visit = (id: string, insideCta: boolean) => {
      const node = nodes.get(id);
      if (!node || seen.ids.has(id)) return;
      if (!((rangeId ? widthOverrideFor(node, rangeId)?.set.visible : undefined) ?? node.visible)) return;
      seen.ids.add(id);
      note(node, id);
      const cta = controlRole(node) === "button" || CTA_LAYER_RE.test(node.name);
      if (cta && !insideCta) seen.ctas += 1;
      if (node.kind === "instance") {
        for (const part of resolveInstance(documentInUse(document), node, theme).resolved_nodes) if (part.node.visible) note(part.node, `${id}/${part.template_node_id.value}`);
      }
      for (const child of node.children) visit(child.value, insideCta || cta);
    };
    for (const root of page.ordered_root_ids) visit(root.value, false);
  }
  return seen;
}

/** The "must" requirements the change would break. Empty: nothing the document proves today is lost. */
export function checkResultAgainstBrief({ brief, before, after, coveredStates }: BriefResultCheckInput): BriefResultConflict[] {
  const must = brief.requirements.filter((requirement) => requirement.priority === "must");
  if (must.length === 0) return [];
  const ranges = [null, ...sortedBreakpoints(before.manifest.breakpoints ?? []).map((range) => ({ id: range.id.value, name: range.name }))];
  const statesBefore = coveredStates?.(before);
  const statesAfter = coveredStates?.(after);
  const found = new Map<string, BriefResultConflict>();

  for (const range of ranges) {
    const was = visibleAt(before, range?.id ?? null);
    const is = visibleAt(after, range?.id ?? null);
    for (const requirement of must) {
      const add = (kind: BriefResultConflictKind, subject: string) => {
        const key = `${requirement.id}|${kind}|${subject}`;
        // The first range is the general one; a loss at one width only names that width.
        if (!found.has(key)) found.set(key, { kind, subject, requirement: conflictRequirement(brief, requirement), ...(range ? { width: range.name } : {}) });
      };
      const wording = `${requirement.title} ${requirement.acceptance}`;
      for (const screen of brief.screens) {
        if (!screen.frameId || !(screen.requirementId === requirement.id || requirement.screenIds.includes(screen.id))) continue;
        if (was.ids.has(screen.frameId) && !is.ids.has(screen.frameId)) add("SCREEN_LOST", screen.name);
        for (const state of range ? [] : screen.states) if (state.required && statesBefore?.has(state.id) && !statesAfter!.has(state.id)) add("STATE_LOST", `${screen.name}: ${state.name}`);
      }
      for (const name of requirementNames(brief, requirement)) {
        const shows = (visible: Visible) => visible.words.some((word) => word.includes(fold(name)));
        if (shows(was) && !shows(is)) add("CONTENT_LOST", name);
      }
      for (const colour of new Set((wording.match(HEX_RE) ?? []).map((entry) => entry.toLowerCase()))) if (was.colours.has(colour) && !is.colours.has(colour)) add("COLOUR_LOST", colour);
      if (was.ctas > 0 && is.ctas === 0 && requirementMatchesCta(brief, requirement)) add("CTA_LOST", requirement.title);
      const smallest = TEXT_WORD_RE.test(wording) ? MIN_SIZE_RE.exec(wording)?.[1] : undefined;
      if (smallest) {
        const limit = Number(smallest.replace(",", "."));
        for (const [id, text] of is.sizes) if (text.size < limit && !((was.sizes.get(id)?.size ?? limit) < limit)) add("TEXT_TOO_SMALL", `${text.name}: ${text.size} < ${limit}`);
      }
    }
  }
  return [...found.values()];
}

/**
 * The largest part of a proposal, in its own order, that breaks no requirement: operations that would are
 * left out, and so is what only works together with them. Null when nothing is left.
 */
export function keepBriefCompliant<T>(operations: readonly T[], preview: (operations: T[]) => Document | null, conflicts: (after: Document) => readonly BriefResultConflict[]): T[] | null {
  const kept: T[] = [];
  for (const operation of operations) {
    const after = preview([...kept, operation]);
    if (after && conflicts(after).length === 0) kept.push(operation);
  }
  return kept.length > 0 ? kept : null;
}
