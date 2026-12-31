// V5-F11 (A175, C100): the tools for changes that reach across a file. The plan is made here by the core's own
// planners, so an agent sends a rule and not hundreds of commands, and gets every place or new name back. What
// follows is an ordinary proposal: the same limit of operations, the same approval by a person, one undo step.
import {
  canonicalJson,
  documentColors,
  planColorChange,
  planRenames,
  renameIssue,
  renameRule,
  similarColors,
  withheldLayerIds,
  MAX_RENAME_PATTERN,
  type ColorPlace,
  type DocumentStore,
  type Operation,
  type RenameIssue,
  type RenameRule,
  type Rgba,
} from "@layouthero/core";
import type { ProposalEngine } from "@layouthero/proposal";
import { proposeOperations } from "./proposeOperations";
import { withholding, WITHHELD_REFUSAL } from "./withhold";
import type { BuildDocumentWideToolsOptions, McpTool } from "./types";

/** As many operations as one proposal holds (`ProposalEngine`). */
const MAX_PROPOSED = 500;
/** As many places of one kind of list as an answer holds. */
const LISTED = 200;

const HEX = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;

function readColor(value: unknown, name: string): Rgba {
  const found = typeof value === "string" ? HEX.exec(value) : null;
  if (!found) throw new Error(`INVALID_COLOR: "${name}" must be written as #RRGGBB or #RRGGBBAA`);
  const rgb = Number.parseInt(found[1]!, 16);
  return { r: rgb >> 16, g: (rgb >> 8) & 255, b: rgb & 255, a: found[2] ? Number.parseInt(found[2], 16) : 255 };
}

const writeColor = ({ r, g, b, a }: Rgba): string =>
  `#${[r, g, b, ...(a === 255 ? [] : [a])].map((part) => part.toString(16).padStart(2, "0")).join("")}`.toUpperCase();

const countBy = <T>(items: readonly T[], key: (item: T) => string): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return counts;
};

/** A place in words an agent can use. The layers of a library release are not named: nothing can be done to them. */
const told = (place: ColorPlace & { reason?: string }) => ({
  kind: place.kind,
  where: place.where,
  holder: place.holderName,
  ...(place.nodeId && place.reason !== "library" ? { node_id: place.nodeId, node_name: place.nodeName } : {}),
  ...(place.reason ? { reason: place.reason } : {}),
});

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
      name: "colors",
      version: "1.0.0",
      description: "List the colors the file uses, the most used first; with `like`, also the ones close to that color (read-only)",
      inputSchema: {
        type: "object",
        properties: { like: { type: "string" } },
        required: [],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        const used = documentColors(withholding(store.getDocument(), options).document, excluded());
        const write = (list: typeof used) => list.slice(0, LISTED).map((entry) => ({ color: writeColor(entry.color), places: entry.places }));
        return {
          revision: store.getRevision(),
          color_count: used.length,
          colors: write(used),
          ...(args.like !== undefined ? { similar: write(similarColors(used, readColor(args.like, "like"))) } : {}),
          ...withholding(store.getDocument(), options).notice,
        };
      },
    },
    {
      name: "change_color",
      version: "1.0.0",
      description:
        "Propose changing one exact color everywhere (#RRGGBB or #RRGGBBAA): fills, gradient stops, strokes, shadows, text, components, instances, saved styles, page canvases, and the tokens you name in `variables`. Names every place and what is left unchanged",
      inputSchema: {
        type: "object",
        properties: { from: { type: "string" }, to: { type: "string" }, variables: { type: "array" }, brief: { type: "string" } },
        required: ["from", "to"],
        additionalProperties: false,
      },
      requiredScope: "preview",
      handler: async (args) => {
        const from = readColor(args.from, "from");
        const to = readColor(args.to, "to");
        const variables = Array.isArray(args.variables) ? args.variables.filter((id): id is string => typeof id === "string") : [];
        const withheld = withholding(store.getDocument(), options);
        const known = variables.filter((id) => !withheld.library.tokens.has(id));
        const input = { from, to, variables: known, excluded: excluded() };
        const plan = planColorChange(withheld.document, input);
        if (plan.operations.length > 0) {
          const whole = new Set(planColorChange(store.getDocument(), input).operations.map(canonicalJson));
          if (plan.operations.some((operation) => !whole.has(canonicalJson(operation)))) throw new Error(WITHHELD_REFUSAL);
        }
        return {
          from: writeColor(from),
          to: writeColor(to),
          place_count: plan.places.length,
          by_kind: countBy(plan.places, (place) => place.kind),
          by_where: countBy(plan.places, (place) => place.where),
          places: plan.places.slice(0, LISTED).map(told),
          left_count: plan.left.length,
          left: plan.left.slice(0, LISTED).map(told),
          truncated: plan.places.length > LISTED || plan.left.length > LISTED,
          variables: plan.variables.map((variable) => ({ ...variable, changes: known.includes(variable.id) })),
          // How many withheld places have this color is not told: asking color by color would find theirs.
          ...withholding(store.getDocument(), options).notice,
          ...proposal(plan.operations, args.brief, "Nothing that may be changed has this color.", "A person can make this change in the editor."),
        };
      },
    },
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
