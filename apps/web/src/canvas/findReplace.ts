import { charLength, reconcileRuns, replaceInRuns, runsOf, type Document, type Operation, type Page, type StyledRange, type TextBody } from "@layouthero/core";
import { updateNodeCommand } from "./nodeCommand.ts";
import { paintOrder, selectionBlock, type SelectBlockReason } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";
import type { CanvasBatch } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export type FindScope = "page" | "selection" | "project";
export type FindField = "name" | "text";

export interface FindOptions {
  query: string;
  scope: FindScope;
  selection?: readonly string[];
  fields?: readonly FindField[];
  caseSensitive?: boolean;
}

export interface FindMatch {
  pageId: string;
  nodeId: string;
  nodeName: string;
  field: FindField;
  occurrences: number;
  before: string;
  after: string;
}

export interface BlockedMatch {
  pageId: string;
  nodeId: string;
  nodeName: string;
  field: FindField;
  occurrences: number;
  reason: SelectBlockReason;
}

export interface FindReplacePlan {
  revision: number;
  query: string;
  replacement: string;
  matches: FindMatch[];
  blocked: BlockedMatch[];
  replaceableOccurrences: number;
  blockedOccurrences: number;
  totalOccurrences: number;
}

export type FindReplaceCommandResult =
  | {
      ok: true;
      batch: CanvasBatch;
      plan: FindReplacePlan;
      replacedCount: number;
      recalculated: boolean;
    }
  | { ok: false; message: string; plan?: FindReplacePlan; recalculated?: boolean };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matcher(query: string, caseSensitive: boolean): RegExp {
  return new RegExp(escapeRegExp(query), caseSensitive ? "g" : "gi");
}

/** Count literal matches of `query` in `value`. Unicode code points are left intact. */
export function countMatches(value: string, query: string, caseSensitive = true): number {
  if (query.length === 0) return 0;
  const regex = matcher(query, caseSensitive);
  let count = 0;
  while (regex.exec(value) !== null) {
    count += 1;
    if (regex.lastIndex === 0) break;
  }
  return count;
}

/** Replace literal matches, keeping every character that is not part of a match. */
export function replaceMatches(
  value: string,
  query: string,
  replacement: string,
  caseSensitive = true,
): { value: string; count: number } {
  if (query.length === 0) return { value, count: 0 };
  let count = 0;
  const next = value.replace(matcher(query, caseSensitive), () => {
    count += 1;
    return replacement;
  });
  return { value: next, count };
}

/**
 * The styles of the parts of a text after the replacement, or null when they follow the new letters by themselves.
 * The command that writes the letters can follow one changed piece only, not several matches.
 */
function replacedRuns(text: TextBody, after: string, query: string, replacement: string, caseSensitive: boolean): StyledRange[] | null {
  const runs = runsOf(text);
  if (runs.length === 0) return null;
  const places: Array<{ start: number; end: number }> = [];
  let read = 0;
  let at = 0;
  for (const match of text.characters.matchAll(matcher(query, caseSensitive))) {
    at += charLength(text.characters.slice(read, match.index));
    const end = at + charLength(match[0]);
    places.push({ start: at, end });
    read = match.index + match[0].length;
    at = end;
  }
  const next = replaceInRuns(runs, places, charLength(replacement));
  return JSON.stringify(next) === JSON.stringify(reconcileRuns(text.characters, after, runs)) ? null : next;
}

/**
 * Scan layer names and text characters in page, selection or project scope.
 * Locked or hidden layers stay visible as blocked matches and are not counted
 * as replaceable.
 */
export function planFindReplace(input: {
  document: Document;
  pageId: string;
  query: string;
  replacement: string;
  scope: FindScope;
  selection?: readonly string[];
  fields?: readonly FindField[];
  caseSensitive?: boolean;
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
}): FindReplacePlan {
  const fields: readonly FindField[] = input.fields ?? ["name", "text"];
  const caseSensitive = input.caseSensitive ?? true;
  const plan: FindReplacePlan = {
    revision: input.document.manifest.revision,
    query: input.query,
    replacement: input.replacement,
    matches: [],
    blocked: [],
    replaceableOccurrences: 0,
    blockedOccurrences: 0,
    totalOccurrences: 0,
  };
  if (input.query.length === 0) return plan;

  const scopedPages: Array<{ page: Page; ids: string[] | null }> = [];
  if (input.scope === "project") {
    for (const page of input.document.manifest.pages) scopedPages.push({ page, ids: null });
  } else {
    const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
    if (page) {
      scopedPages.push({
        page,
        ids: input.scope === "selection" ? [...(input.selection ?? [])] : null,
      });
    }
  }
  const selectedIds = (spec: { page: Page; ids: string[] | null }): string[] => {
    const order = paintOrder(spec.page);
    if (spec.ids === null) return order;
    const selected = new Set(spec.ids);
    const inTree = order.filter((id) => selected.has(id));
    const onPage = new Set(spec.page.nodes.map((node) => node.id.value));
    const extra = spec.ids.filter((id) => onPage.has(id) && !inTree.includes(id));
    return [...inTree, ...extra];
  };

  for (const spec of scopedPages) {
    const page = spec.page;
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const shown = shownPage(input.document, page, input.sceneNodes);
    for (const nodeId of selectedIds(spec)) {
      const node = byId.get(nodeId);
      if (!node) continue;
      const block = selectionBlock(shown, nodeId);
      for (const field of fields) {
        if (field === "name") {
          const occurrences = countMatches(node.name, input.query, caseSensitive);
          if (occurrences === 0) continue;
          const replaced = replaceMatches(node.name, input.query, input.replacement, caseSensitive);
          if (block.ok) {
            plan.matches.push({
              pageId: page.id.value,
              nodeId,
              nodeName: node.name,
              field,
              occurrences,
              before: node.name,
              after: replaced.value,
            });
            plan.replaceableOccurrences += occurrences;
          } else {
            plan.blocked.push({
              pageId: page.id.value,
              nodeId,
              nodeName: node.name,
              field,
              occurrences,
              reason: block.reason,
            });
            plan.blockedOccurrences += occurrences;
          }
          plan.totalOccurrences += occurrences;
          continue;
        }
        const text = node.text;
        if (!text || typeof text.characters !== "string") continue;
        const occurrences = countMatches(text.characters, input.query, caseSensitive);
        if (occurrences === 0) continue;
        const replaced = replaceMatches(text.characters, input.query, input.replacement, caseSensitive);
        if (block.ok) {
          plan.matches.push({
            pageId: page.id.value,
            nodeId,
            nodeName: node.name,
            field,
            occurrences,
            before: text.characters,
            after: replaced.value,
          });
          plan.replaceableOccurrences += occurrences;
        } else {
          plan.blocked.push({
            pageId: page.id.value,
            nodeId,
            nodeName: node.name,
            field,
            occurrences,
            reason: block.reason,
          });
          plan.blockedOccurrences += occurrences;
        }
        plan.totalOccurrences += occurrences;
      }
    }
  }
  return plan;
}

/**
 * Build one UpdateNode batch for every replaceable layer. If `expectedRevision`
 * differs from the current document revision, hits are recalculated against
 * the current document before saving and the batch uses that new revision.
 */
export function findReplaceCommand(input: {
  document: Document;
  pageId: string;
  query: string;
  replacement: string;
  scope: FindScope;
  selection?: readonly string[];
  fields?: readonly FindField[];
  caseSensitive?: boolean;
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
  expectedRevision?: number;
}): FindReplaceCommandResult {
  const recalculated =
    input.expectedRevision !== undefined &&
    input.expectedRevision !== input.document.manifest.revision;
  if (input.query.length === 0) {
    const plan = planFindReplace(input);
    return { ok: false, message: translateNow("cmd.findReplace.searchTextIsEmpty"), plan, recalculated };
  }
  const plan = planFindReplace(input);
  if (plan.totalOccurrences === 0) {
    return { ok: false, message: translateNow("cmd.findReplace.noMatches"), plan, recalculated };
  }
  if (plan.replaceableOccurrences === 0) {
    return {
      ok: false,
      message: translateNow("cmd.findReplace.everyMatchIsInA"),
      plan,
      recalculated,
    };
  }

  const byNode = new Map<
    string,
    { pageId: string; name?: string; text?: TextBody; runs?: StyledRange[] | null }
  >();
  for (const match of plan.matches) {
    const current = byNode.get(match.nodeId) ?? { pageId: match.pageId };
    if (match.field === "name") current.name = match.after;
    else {
      const page = input.document.manifest.pages.find((item) => item.id.value === match.pageId);
      const node = page?.nodes.find((item) => item.id.value === match.nodeId);
      if (node?.text) {
        current.text = { ...structuredClone(node.text), characters: match.after };
        current.runs = replacedRuns(node.text, match.after, input.query, input.replacement, input.caseSensitive ?? true);
      }
    }
    byNode.set(match.nodeId, current);
  }

  const operations: Operation[] = [];
  for (const [nodeId, update] of byNode) {
    const patch: { name?: string; text?: TextBody } = {};
    if (update.name !== undefined) patch.name = update.name;
    if (update.text !== undefined) patch.text = update.text;
    const built = updateNodeCommand({
      document: input.document,
      pageId: update.pageId,
      id: nodeId,
      patch,
    });
    if (!built.ok) {
      return { ok: false, message: built.message, plan, recalculated };
    }
    operations.push(...built.batch.operations);
    if (update.runs) operations.push({ kind: "SetTextRuns", id: { value: nodeId }, runs: update.runs });
  }
  if (operations.length === 0) {
    return { ok: false, message: translateNow("cmd.findReplace.noReplacements"), plan, recalculated };
  }
  return {
    ok: true,
    batch: { expected_revision: input.document.manifest.revision, operations },
    plan,
    replacedCount: plan.replaceableOccurrences,
    recalculated,
  };
}
