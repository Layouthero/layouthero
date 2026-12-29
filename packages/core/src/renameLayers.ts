/**
 * Renaming many layers (A175): the rule that turns an old name into a new one, and the list of every new name before
 * anything changes. The editor, the command line and MCP use both; a host that must not freeze on a regular
 * expression runs the rule where it can stop it. Names only, never the words of a text.
 */
import type { Document, Node, Operation, Page } from "./index";

export type RenameRule =
  /** `regex`: `find` is a regular expression and `$1` in `replace` stands for its groups. */
  | { kind: "replace"; find: string; replace: string; regex?: boolean; matchCase?: boolean }
  | { kind: "case"; to: "upper" | "lower" | "title" }
  /** `{n}` is the number, `{name}` the old name. */
  | { kind: "number"; pattern: string; start?: number; padding?: number };

export const MAX_RENAME_PATTERN = 200;
/** The longest name a rule makes; `propose` takes no longer string either. A name that is longer already may shrink. */
export const MAX_RENAMED_NAME = 500;

export type RenameName = ((name: string, index: number) => string) & {
  /** Whether the rule matches only nothing in this name, which is therefore left as it is. */
  matchesOnlyNothing?: (name: string) => boolean;
};

export type RenameIssue = "empty" | "too_long" | "bad_pattern" | "no_number" | "bad_number";

/** `find` as a regular expression; a plain one matches its signs only. */
function expression(rule: Extract<RenameRule, { kind: "replace" }>): RegExp {
  const source = rule.regex ? rule.find : rule.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(source, rule.matchCase ? "gu" : "giu");
}

export function renameIssue(rule: RenameRule): RenameIssue | null {
  if (rule.kind === "case") return null;
  if (rule.kind === "number") {
    if (rule.pattern.trim() === "") return "empty";
    if (rule.pattern.length > MAX_RENAME_PATTERN) return "too_long";
    if (!rule.pattern.includes("{n}")) return "no_number";
    const start = rule.start ?? 1;
    const padding = rule.padding ?? 0;
    return Number.isSafeInteger(start) && start >= 0 && Number.isInteger(padding) && padding >= 0 && padding <= 12 ? null : "bad_number";
  }
  if (rule.find === "") return "empty";
  if (rule.find.length > MAX_RENAME_PATTERN || rule.replace.length > MAX_RENAME_PATTERN) return "too_long";
  try {
    expression(rule);
    return null;
  } catch {
    return "bad_pattern";
  }
}

/** The browser gave up on a regular expression in the middle and called that "no match". */
export class RenameGaveUp extends Error {}

/**
 * Every match in `name`. Safari's engine stops after a fixed amount of work and answers as if nothing matched. The end
 * of the name always matches, so an expression that may also take the end and finds nothing was given up on.
 */
function matchesOf(name: string, find: RegExp): RegExpMatchArray[] {
  const matches = [...name.matchAll(find)];
  const last = matches.at(-1);
  const orEnd = new RegExp(`(?:${find.source})|$`, find.flags);
  orEnd.lastIndex = last ? last.index! + last[0].length : 0;
  if (orEnd.exec(name) === null) throw new RenameGaveUp("The regular expression takes too long.");
  return matches;
}

/** `name` with every match replaced but those of nothing, which would put text between all the letters. */
function replacedMatches(name: string, find: RegExp, replacement: string): string {
  const matches = matchesOf(name, find);
  if (matches.every((match) => match[0] !== "")) return name.replace(find, replacement);
  // The engine's own replacement at one place, so `$1` and the other signs mean what they always do.
  const at = new RegExp(find.source, find.flags.replace("g", "y"));
  let out = "";
  let from = 0;
  for (const match of matches) {
    if (match[0] === "") continue;
    at.lastIndex = match.index!;
    const whole = name.replace(at, replacement);
    const end = match.index! + match[0].length;
    out += name.slice(from, match.index) + whole.slice(match.index, whole.length - (name.length - end));
    from = end;
  }
  return out + name.slice(from);
}

/** A word starts at a letter that no letter, digit or apostrophe stands before. */
const WORD_START = /(?<![\p{L}\p{N}'’])\p{L}/gu;

/** The new name of a layer; `index` is its place among those that are renamed, from 0. */
export function renameRule(rule: RenameRule): RenameName {
  const issue = renameIssue(rule);
  if (issue) throw new Error(`Rename rule cannot be used: ${issue}`);
  if (rule.kind === "number") {
    return (name, index) => rule.pattern.replaceAll("{n}", String((rule.start ?? 1) + index).padStart(rule.padding ?? 0, "0")).replaceAll("{name}", () => name);
  }
  if (rule.kind === "case") {
    if (rule.to === "upper") return (name) => name.toUpperCase();
    if (rule.to === "lower") return (name) => name.toLowerCase();
    return (name) => name.toLowerCase().replace(WORD_START, (letter) => letter.toUpperCase());
  }
  const find = expression(rule);
  if (!rule.regex) return (name) => name.replace(find, () => rule.replace);
  // `^` and `$` alone ask for text at the start or the end; any other match of nothing is passed over.
  if (rule.find === "^" || rule.find === "$") return (name) => name.replace(find, rule.replace);
  const renamed: RenameName = (name) => replacedMatches(name, find, rule.replace);
  renamed.matchesOnlyNothing = (name) => {
    const matches = matchesOf(name, find);
    return matches.length > 0 && matches.every((match) => match[0] === "");
  };
  return renamed;
}

/** `empty_match`: the pattern matches only nothing there. `too_long`: longer than `MAX_RENAMED_NAME`. */
export type RenameLeft = "locked" | "hidden" | "empty" | "too_long" | "empty_match";

export interface RenameEntry {
  pageId: string;
  pageName: string;
  nodeId: string;
  before: string;
  after: string;
  /** Null: this name changes. */
  left: RenameLeft | null;
}

export interface RenamePlanned {
  /** Every layer whose name would change, and those left for a match of nothing, in the order of the layer tree. */
  entries: RenameEntry[];
  changed: number;
  left: number;
  /** Layers that may not be read; counted and not named. */
  withheld: number;
  operations: Operation[];
}

export interface RenameInput {
  /** The layers to rename, page by page; `ids` null: all of the page. */
  pages: ReadonlyArray<{ pageId: string; ids: readonly string[] | null }>;
  name: RenameName;
  excluded?: ReadonlySet<string>;
}

/** The layers of a page in the order of the layer tree, each with why it cannot be renamed. */
function inTreeOrder(page: Page): Array<{ node: Node; left: "locked" | "hidden" | null }> {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const out: Array<{ node: Node; left: "locked" | "hidden" | null }> = [];
  const seen = new Set<string>();
  const stack = page.ordered_root_ids.map((id) => ({ id: id.value, locked: false, hidden: false })).reverse();
  while (stack.length > 0) {
    const { id, ...around } = stack.pop()!;
    const node = byId.get(id);
    if (!node || seen.has(id)) continue;
    seen.add(id);
    const locked = around.locked || node.locked;
    const hidden = around.hidden || !node.visible;
    out.push({ node, left: locked ? "locked" : hidden ? "hidden" : null });
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push({ id: node.children[i]!.value, locked, hidden });
  }
  return out;
}

export function planRenames(document: Document, input: RenameInput): RenamePlanned {
  const plan: RenamePlanned = { entries: [], changed: 0, left: 0, withheld: 0, operations: [] };
  let index = 0;
  for (const { pageId, ids } of input.pages) {
    const page = document.manifest.pages.find((item) => item.id.value === pageId);
    if (!page) continue;
    const wanted = ids ? new Set(ids) : null;
    for (const { node, left } of inTreeOrder(page)) {
      const nodeId = node.id.value;
      if (wanted && !wanted.has(nodeId)) continue;
      if (input.excluded?.has(nodeId)) {
        plan.withheld += 1;
        continue;
      }
      const after = input.name(node.name, index);
      const nothing = after === node.name && input.name.matchesOnlyNothing?.(node.name) === true;
      const tooLong = after.length > MAX_RENAMED_NAME && after.length > node.name.length;
      const why: RenameLeft | null = left ?? (nothing ? "empty_match" : after.trim() === "" ? "empty" : tooLong ? "too_long" : null);
      if (!why) index += 1;
      if (after === node.name && why !== "empty_match") continue;
      plan.entries.push({ pageId, pageName: page.name, nodeId, before: node.name, after, left: why });
      if (why) plan.left += 1;
      else {
        plan.changed += 1;
        plan.operations.push({ kind: "UpdateNode", id: node.id, patch: { name: after } });
      }
    }
  }
  return plan;
}
