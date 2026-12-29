// V5-F11 (A175): the tool for a change that reaches across a file. The plan is made here by the core's own
// planner, so an agent sends a rule and not hundreds of commands, and gets every new name back. What
// follows is an ordinary proposal: the same limit of operations, the same approval by a person, one undo step.
import {
  planRenames,
  renameIssue,
  renameRule,
  withheldLayerIds,
  MAX_RENAME_PATTERN,
  type DocumentStore,
  type Operation,
  type RenameIssue,
  type RenameRule,
} from "@layouthero/core";
import type { ProposalEngine } from "@layouthero/proposal";
import { proposeOperations } from "./proposeOperations";
import { withholding } from "./withhold";
import type { BuildDocumentWideToolsOptions, McpTool } from "./types";

/** As many operations as one proposal holds (`ProposalEngine`). */
const MAX_PROPOSED = 500;
/** As many of the layers left as an answer lists. */
const LISTED = 200;

const RULE_ISSUES: Record<RenameIssue, string> = {
  empty: "the pattern is empty",
  too_long: `a pattern holds at most ${MAX_RENAME_PATTERN} characters`,
  bad_pattern: "this is not a regular expression",
  no_number: "a numbering pattern holds {n}",
  bad_number: "start and padding are whole numbers from 0, padding at most 12",
};

function readRule(args: Record<string, unknown>): RenameRule {
  const text = (name: string): string => (typeof args[name] === "string" ? (args[name] as string) : "");
  let rule: RenameRule;
  if (args.mode === "replace") {
    rule = { kind: "replace", find: text("find"), replace: text("replace"), regex: args.regex === true, matchCase: args.match_case === true };
  } else if (args.mode === "case" && (args.to === "upper" || args.to === "lower" || args.to === "title")) {
    rule = { kind: "case", to: args.to };
  } else if (args.mode === "number") {
    rule = {
      kind: "number",
      pattern: text("pattern"),
      ...(args.start !== undefined ? { start: args.start as number } : {}),
      ...(args.padding !== undefined ? { padding: args.padding as number } : {}),
    };
  } else {
    throw new Error('INVALID_RULE: "mode" is replace, case (with "to": upper, lower or title) or number');
  }
  const issue = renameIssue(rule);
  if (issue) throw new Error(`INVALID_RULE: ${RULE_ISSUES[issue]}`);
  return rule;
}

export function buildDocumentWideTools(store: DocumentStore, engine: ProposalEngine, options: BuildDocumentWideToolsOptions = {}): McpTool[] {
  const excluded = () => new Set(withheldLayerIds(store.getDocument(), options));
  /** The proposal for a plan, or why there is none. */
  const proposal = (operations: Operation[], brief: unknown, nothing: string, tooLarge: string) => {
    if (operations.length === 0) return { proposed: false, reason: nothing };
    if (operations.length > MAX_PROPOSED) return { proposed: false, reason: `${operations.length} operations are more than the ${MAX_PROPOSED} of one proposal. ${tooLarge}` };
    return proposeOperations(store, engine, options, operations, typeof brief === "string" ? brief : "MCP proposal");
  };

  return [
    {
      name: "rename_layers",
      version: "1.0.0",
      description:
        "Propose renaming layers by a rule and see every new name: mode replace (`find`, `replace`, `regex`, `match_case`), case (`to`: upper, lower, title) or number (`pattern` with {n} and {name}, `start`, `padding`). All pages, or `page_id`, or the layers in `ids`",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string" },
          find: { type: "string" },
          replace: { type: "string" },
          regex: { type: "boolean" },
          match_case: { type: "boolean" },
          to: { type: "string" },
          pattern: { type: "string" },
          start: { type: "number" },
          padding: { type: "number" },
          page_id: { type: "string" },
          ids: { type: "array" },
          brief: { type: "string" },
        },
        required: ["mode"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        const rule = readRule(args);
        const regex = rule.kind === "replace" && rule.regex;
        // A regular expression can take longer than anyone waits; only a host that can stop it runs one.
        if (regex && !options.runBounded) throw new Error("REGEX_UNAVAILABLE: this server cannot stop a regular expression; use plain find and replace");
        const document = store.getDocument();
        const hidden = excluded();
        const all = document.manifest.pages;
        const pages = typeof args.page_id === "string" ? all.filter((page) => page.id.value === args.page_id) : all;
        if (pages.length === 0 && typeof args.page_id === "string") throw new Error(`Page ${args.page_id} not found`);
        const ids = Array.isArray(args.ids) ? args.ids.filter((id): id is string => typeof id === "string") : null;
        if (ids) {
          const known = new Set(pages.flatMap((page) => page.nodes.map((node) => node.id.value)));
          const unknown = ids.find((id) => !known.has(id) || hidden.has(id));
          if (unknown !== undefined) throw new Error(`Node ${unknown} not found`);
        }
        const plan = () => planRenames(document, { pages: pages.map((page) => ({ pageId: page.id.value, ids })), name: renameRule(rule), excluded: hidden });
        const planned = regex ? options.runBounded!(plan) : plan();
        // Every new name that would be proposed; of those left, only as many as a list holds.
        let leftListed = 0;
        const shown = planned.changed > MAX_PROPOSED ? planned.entries.slice(0, LISTED) : planned.entries.filter((entry) => !entry.left || (leftListed += 1) <= LISTED);
        return {
          changed: planned.changed,
          left: planned.left,
          entries: shown.map((entry) => ({
            page_id: entry.pageId,
            node_id: entry.nodeId,
            before: entry.before,
            after: entry.after,
            ...(entry.left ? { left: entry.left } : {}),
          })),
          truncated: shown.length < planned.entries.length,
          ...withholding(document, options).notice,
          ...proposal(planned.operations, args.brief, "No name would change.", "Rename one page at a time, or name the layers in `ids`."),
        };
      },
    },
  ];
}
