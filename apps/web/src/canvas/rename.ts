import type { Document, Operation, Page } from "@layouthero/core";
import { updateNodeCommand } from "./nodeCommand.ts";
import { paintOrder, selectionBlock, type SelectBlockReason } from "./selection.ts";
import type { CanvasBatch } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export type RenameScope = "selection" | "page";

export interface RenameEntry {
  id: string;
  before: string;
  after: string | null;
  blockedReason: SelectBlockReason | null;
}

export type RenamePlan =
  | {
      ok: true;
      entries: RenameEntry[];
      changedCount: number;
      blockedCount: number;
    }
  | { ok: false; message: string };

export type RenameCommandResult =
  | {
      ok: true;
      batch: CanvasBatch;
      entries: RenameEntry[];
      changedCount: number;
      blockedCount: number;
    }
  | { ok: false; message: string; entries?: RenameEntry[] };

export interface RenameOptions {
  pattern: string;
  startIndex: number;
  padding: number;
}

/** Render one serial name. `{n}` is the padded index, `{name}` is the old name. */
export function renderRenamePattern(
  pattern: string,
  index: number,
  padding: number,
  originalName: string,
): string {
  const digits = String(index).padStart(Math.max(0, Math.trunc(padding)), "0");
  return pattern.replaceAll("{n}", digits).replaceAll("{name}", originalName);
}

export function validateRenameOptions(options: RenameOptions): string | null {
  if (options.pattern.trim().length === 0) return translateNow("cmd.rename.patternIsEmpty");
  if (!options.pattern.includes("{n}")) return translateNow("cmd.rename.patternMustContain");
  if (!Number.isInteger(options.startIndex) || options.startIndex < 0) {
    return translateNow("cmd.rename.startIndexMustBeA");
  }
  if (!Number.isInteger(options.padding) || options.padding < 0 || options.padding > 12) {
    return translateNow("cmd.rename.paddingMustBeAnInteger");
  }
  return null;
}

function findPage(document: Document, pageId: string): Page | undefined {
  return document.manifest.pages.find((page) => page.id.value === pageId);
}

function targetIds(page: Page, scope: RenameScope, selection: readonly string[]): string[] {
  const order = paintOrder(page);
  const orderIndex = new Map(order.map((id, index) => [id, index]));
  const known = new Set(order);
  const wanted =
    scope === "page" ? order : selection.filter((id) => known.has(id));
  return [...new Set(wanted)].sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));
}

/**
 * Compute the preview of a batch rename in tree order. Locked, hidden or
 * missing-ancestor layers stay in the list as blocked and keep their names.
 */
export function planRename(input: {
  document: Document;
  pageId: string;
  scope: RenameScope;
  selection?: readonly string[];
  options: RenameOptions;
}): RenamePlan {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.rename.pageIsNotInThis", { pageId: input.pageId }) };
  const optionError = validateRenameOptions(input.options);
  if (optionError) return { ok: false, message: optionError };

  const ids = targetIds(page, input.scope, input.selection ?? []);
  if (ids.length === 0) return { ok: false, message: translateNow("cmd.rename.noLayersToRename") };

  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const entries: RenameEntry[] = [];
  let changedCount = 0;
  let blockedCount = 0;
  let index = input.options.startIndex;
  for (const id of ids) {
    const node = byId.get(id);
    if (!node) continue;
    const block = selectionBlock(page, id);
    if (!block.ok) {
      blockedCount += 1;
      entries.push({ id, before: node.name, after: null, blockedReason: block.reason });
      continue;
    }
    const after = renderRenamePattern(
      input.options.pattern,
      index,
      input.options.padding,
      node.name,
    );
    index += 1;
    if (after.trim().length === 0) {
      return { ok: false, message: translateNow("cmd.rename.patternProducesAnEmptyName", { name: node.name }) };
    }
    if (after !== node.name) changedCount += 1;
    entries.push({ id, before: node.name, after, blockedReason: null });
  }
  return { ok: true, entries, changedCount, blockedCount };
}

/** Build a single rename batch. Empty results and all-blocked plans do not mutate. */
export function renameLayersCommand(input: {
  document: Document;
  pageId: string;
  scope: RenameScope;
  selection?: readonly string[];
  options: RenameOptions;
}): RenameCommandResult {
  const plan = planRename(input);
  if (!plan.ok) return plan;
  if (plan.changedCount === 0) {
    return {
      ok: false,
      message:
        plan.blockedCount === plan.entries.length
          ? translateNow("cmd.rename.everySelectedLayerIsLocked")
          : translateNow("cmd.rename.namesAreUnchanged"),
      entries: plan.entries,
    };
  }
  const operations: Operation[] = [];
  for (const entry of plan.entries) {
    if (entry.after === null || entry.after === entry.before) continue;
    const built = updateNodeCommand({
      document: input.document,
      pageId: input.pageId,
      id: entry.id,
      patch: { name: entry.after },
    });
    if (!built.ok) {
      return { ok: false, message: built.message, entries: plan.entries };
    }
    operations.push(...built.batch.operations);
  }
  if (operations.length === 0) {
    return { ok: false, message: translateNow("cmd.rename.nothingToRename"), entries: plan.entries };
  }
  return {
    ok: true,
    batch: { expected_revision: input.document.manifest.revision, operations },
    entries: plan.entries,
    changedCount: operations.length,
    blockedCount: plan.blockedCount,
  };
}
