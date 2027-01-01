// Several tasks at once — AI12.
// Every task has its own area and tool set, all of them share one spending limit: an upper bound is reserved
// before a task starts and settled against what it really used. Results are branches of one ExplorationBoard
// (AI11): the same field changed by two tasks is a merge conflict there and is applied only after a decision.

import type { Document, Operation, Id } from "@layouthero/core";
import type { PriceTable, TaskUsageCounts } from "@layouthero/provider";
import { computeTaskCost } from "@layouthero/provider";
import type { BaseSnapshot, ExplorationBoard, ExplorationComparison, MergeConflict } from "./exploration";
import { OPERATION_COMMAND_SCHEMA_VERSION, validateOperationBatch, type OperationValidationIssue } from "./operation-validation";
import { generateParallelDirections, withTimeout, type ParallelBranchSummary } from "./parallel-directions";

export type AgentTool =
  | "read"
  | "propose"
  | "apply"
  | "write_nodes"
  | "write_tokens"
  | "write_components"
  | "write_pages";

export interface AgentArea {
  id: string;
  /** Root frame IDs; every descendant node in the snapshot belongs to the area. */
  frame_ids?: string[];
  /** Explicit node IDs included in the area. */
  node_ids?: string[];
  /** Explicit token IDs included in the area. */
  token_ids?: string[];
}

export interface SharedBudgetOptions {
  /** Shared spending limit in the currency of the configured price table. */
  limit: number;
  /** AI04 configured price table; never a real-world price source. */
  price_table: PriceTable;
}

export interface BudgetReserveInput {
  agent_id: string;
  provider_id: string;
  model: string;
  usage: TaskUsageCounts;
}

export interface BudgetReservationEntry {
  reservation_id: string;
  agent_id: string;
  provider_id: string;
  model: string;
  /** `settled`: the task is over and `actual` says what it used. */
  status: "approved" | "rejected" | "released" | "settled";
  /** What was reserved. */
  amount: number | null;
  /** What was used. Null: not reported, so the whole reservation stays counted. */
  actual?: number | null;
  error_code?: string;
  message?: string;
  usage: TaskUsageCounts;
}

export interface SharedBudgetReport {
  schema: "layouthero.shared-budget.v1";
  limit: number;
  currency: string;
  price_table_id: string;
  effective_date: string;
  rate_source: "configuration";
  is_real_world_price: false;
  approved_total: number;
  remaining: number;
  all_within_limit: boolean;
  entries: BudgetReservationEntry[];
}

export type BudgetReserveOutcome =
  | { ok: true; entry: BudgetReservationEntry }
  | { ok: false; entry: BudgetReservationEntry; error: { code: string; message: string } };

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function cloneUsage(usage: TaskUsageCounts): TaskUsageCounts {
  return { ...usage };
}

/**
 * Shared budget ledger. Reservation checks the remaining limit and commits the
 * amount synchronously, so concurrent tasks can never over-commit the limit.
 */
export class SharedBudgetLedger {
  private readonly limit: number;
  private readonly priceTable: PriceTable;
  private entries: BudgetReservationEntry[] = [];
  private approvedTotal = 0;
  private sequence = 0;

  constructor(options: SharedBudgetOptions) {
    if (!Number.isFinite(options.limit) || options.limit < 0) {
      throw new Error("Shared budget limit must be a finite non-negative number.");
    }
    if (options.price_table.currency.trim().length === 0) {
      throw new Error("Shared budget price table must have a currency label.");
    }
    this.limit = round6(options.limit);
    this.priceTable = options.price_table;
  }

  get currency(): string {
    return this.priceTable.currency;
  }

  get remaining(): number {
    return round6(this.limit - this.approvedTotal);
  }

  /** Atomically price and reserve budget for one agent task. */
  reserve(input: BudgetReserveInput): BudgetReserveOutcome {
    this.sequence += 1;
    const reservationId = `resv-${this.sequence}`;
    const amount = this.priceOf(input);
    if (amount === null) {
      const entry: BudgetReservationEntry = {
        reservation_id: reservationId,
        agent_id: input.agent_id,
        provider_id: input.provider_id,
        model: input.model,
        status: "rejected",
        amount: null,
        error_code: "BUDGET_UNPRICED",
        message: "Reservation cost is unknown; unknown rates are never treated as zero.",
        usage: cloneUsage(input.usage),
      };
      this.entries.push(entry);
      return {
        ok: false,
        entry,
        error: { code: entry.error_code!, message: entry.message! },
      };
    }
    const rounded = amount;
    if (rounded > this.remaining + 1e-9) {
      const entry: BudgetReservationEntry = {
        reservation_id: reservationId,
        agent_id: input.agent_id,
        provider_id: input.provider_id,
        model: input.model,
        status: "rejected",
        amount: rounded,
        error_code: "SHARED_BUDGET_EXCEEDED",
        message: `Reservation ${rounded} ${this.currency} exceeds remaining shared budget ${this.remaining} ${this.currency}.`,
        usage: cloneUsage(input.usage),
      };
      this.entries.push(entry);
      return {
        ok: false,
        entry,
        error: { code: "SHARED_BUDGET_EXCEEDED", message: entry.message! },
      };
    }
    this.approvedTotal = round6(this.approvedTotal + rounded);
    const entry: BudgetReservationEntry = {
      reservation_id: reservationId,
      agent_id: input.agent_id,
      provider_id: input.provider_id,
      model: input.model,
      status: "approved",
      amount: rounded,
      usage: cloneUsage(input.usage),
    };
    this.entries.push(entry);
    return { ok: true, entry: { ...entry, usage: cloneUsage(entry.usage) } };
  }

  /** True when a reservation of this size would be accepted now. */
  fits(input: BudgetReserveInput): boolean {
    const amount = this.priceOf(input);
    return amount !== null && amount <= this.remaining + 1e-9;
  }

  private priceOf({ provider_id, model, usage }: BudgetReserveInput): number | null {
    const { total } = computeTaskCost([{ id: "price", attempt: 1, ok: true, provider_id, model, usage: cloneUsage(usage) }], this.priceTable).totals;
    return total === null ? null : round6(total);
  }

  /**
   * Replace a reservation by what was really used. Usage nobody reported (or that has no price) keeps the
   * whole reservation counted. A use above the reservation is counted in full, never hidden.
   */
  settle(reservationId: string, usage: TaskUsageCounts | null): boolean {
    const entry = this.entries.find((candidate) => candidate.reservation_id === reservationId);
    if (!entry || (entry.status !== "approved" && entry.status !== "settled") || entry.amount === null) return false;
    const actual = usage ? this.priceOf({ ...entry, usage }) : null;
    this.approvedTotal = round6(this.approvedTotal - (entry.actual ?? entry.amount) + (actual ?? entry.amount));
    entry.status = "settled";
    entry.actual = actual;
    return true;
  }

  /** Release an approved reservation (for example when the task fails before producing changes). */
  release(reservationId: string): boolean {
    const entry = this.entries.find((candidate) => candidate.reservation_id === reservationId);
    if (!entry || entry.status !== "approved" || entry.amount === null) return false;
    entry.status = "released";
    this.approvedTotal = round6(this.approvedTotal - entry.amount);
    return true;
  }

  report(): SharedBudgetReport {
    return {
      schema: "layouthero.shared-budget.v1",
      limit: this.limit,
      currency: this.priceTable.currency,
      price_table_id: this.priceTable.id,
      effective_date: this.priceTable.effective_date,
      rate_source: "configuration",
      is_real_world_price: false,
      approved_total: round6(this.approvedTotal),
      remaining: this.remaining,
      all_within_limit: this.approvedTotal <= this.limit + 1e-9,
      entries: this.entries.map((entry) => ({ ...entry, usage: cloneUsage(entry.usage) })),
    };
  }
}

export interface AgentGeneratedDirection {
  operations: Operation[];
  name?: string;
  rationale?: string;
  tradeoffs?: string;
}

/** What a task used so far: counts, or null when a request is out and nobody knows yet. */
export type ReportSpent = (usage: TaskUsageCounts | null) => void;

export interface AgentExecutionContext {
  agent_id: string;
  base_revision: number;
  base_hash: string;
  /** Identical snapshot copy of the base document for this agent. */
  snapshot: Document;
  area: { id: string; node_ids: string[]; token_ids: string[] };
  allowed_tools: AgentTool[];
  reservation: {
    reservation_id: string;
    amount: number;
    currency: string;
  } | null;
  /**
   * Tells the ledger what was used. Call it with null before a request goes out. A task that never calls it
   * and fails gives its reservation back.
   */
  spent: ReportSpent;
  signal: AbortSignal;
}

export interface AgentTask {
  id: string;
  area: AgentArea;
  allowed_tools: AgentTool[];
  provider_id: string;
  model: string;
  /** Projected usage used to price the reservation with the AI04 price table. */
  reserved_usage: TaskUsageCounts;
  generate: (
    context: AgentExecutionContext,
  ) => Promise<AgentGeneratedDirection> | AgentGeneratedDirection;
}

export interface AgentTasksOptions {
  tasks: AgentTask[];
  ledger: SharedBudgetLedger;
  /** Time for one task, counted from its start, not from the wait for the budget. */
  timeout_ms?: number;
  max_concurrency?: number;
  signal?: AbortSignal;
  on_status?: (agentId: string, status: "waiting_for_budget" | "running") => void;
}

export interface AgentScope {
  id: string;
  node_ids: string[];
  token_ids: string[];
}

export interface AgentRunOutcome {
  agent_id: string;
  status: "completed" | "budget_rejected" | "rejected" | "failed" | "cancelled";
  area: AgentScope;
  allowed_tools: AgentTool[];
  reservation_id: string | null;
  reservation_amount: number | null;
  operations: Operation[];
  branch_id?: string;
  error?: {
    code: string;
    message: string;
    issues?: OperationValidationIssue[];
  };
}

export interface AgentTasksReport {
  schema: "layouthero.multi-agent-run.v1";
  snapshot: BaseSnapshot;
  agents: AgentRunOutcome[];
  budget: SharedBudgetReport;
  branches: ParallelBranchSummary[];
  comparison: ExplorationComparison | null;
  /** Fields several tasks changed differently. `board.mergeSelected` refuses them until one side is chosen. */
  conflicts: MergeConflict[];
  board: ExplorationBoard;
}

export type AgentTasksOutcome = { ok: true; value: AgentTasksReport } | { ok: false; error: { code: string; message: string } };

const TOOL_CATEGORIES: readonly AgentTool[] = [
  "read",
  "propose",
  "apply",
  "write_nodes",
  "write_tokens",
  "write_components",
  "write_pages",
];

function collectDocumentNodes(doc: Document): Map<string, { parent_id: Id | null; children: Id[] }> {
  const map = new Map<string, { parent_id: Id | null; children: Id[] }>();
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) {
      map.set(node.id.value, {
        parent_id: node.parent_id,
        children: node.children.map((child) => child),
      });
    }
  }
  for (const component of doc.components) {
    for (const node of component.nodes) {
      map.set(node.id.value, {
        parent_id: node.parent_id,
        children: node.children.map((child) => child),
      });
    }
  }
  return map;
}

function resolveAgentArea(
  area: AgentArea,
  doc: Document,
): { ok: true; value: AgentScope } | { ok: false; message: string } {
  if (!area.id.trim()) return { ok: false, message: "Agent area requires a non-empty id." };
  const frames = area.frame_ids ?? [];
  const explicitNodes = area.node_ids ?? [];
  const tokens = area.token_ids ?? [];
  if (frames.length === 0 && explicitNodes.length === 0 && tokens.length === 0) {
    return { ok: false, message: `Area "${area.id}" has no frames, nodes or tokens.` };
  }
  const allNodes = collectDocumentNodes(doc);
  const nodeIds = new Set<string>(explicitNodes);
  for (const nodeId of explicitNodes) {
    if (!allNodes.has(nodeId)) {
      return { ok: false, message: `Area "${area.id}" references unknown node "${nodeId}".` };
    }
  }
  for (const frameId of frames) {
    if (!allNodes.has(frameId)) {
      return { ok: false, message: `Area "${area.id}" references unknown frame "${frameId}".` };
    }
    const stack = [frameId];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      nodeIds.add(current);
      const node = allNodes.get(current);
      if (!node) continue;
      for (const child of node.children) stack.push(child.value);
    }
  }
  const knownTokens = new Set([...doc.tokens, ...(doc.token_collections ?? [])].map((entry) => entry.id.value));
  for (const tokenId of tokens) {
    if (!knownTokens.has(tokenId)) {
      return { ok: false, message: `Area "${area.id}" references unknown token "${tokenId}".` };
    }
  }
  return {
    ok: true,
    value: {
      id: area.id,
      node_ids: Array.from(nodeIds).sort(),
      token_ids: Array.from(new Set(tokens)).sort(),
    },
  };
}

function validateTools(tools: readonly AgentTool[]): string | null {
  if (!Array.isArray(tools) || tools.length === 0) {
    return "Agent requires a non-empty tool set.";
  }
  for (const tool of tools) {
    if (!TOOL_CATEGORIES.includes(tool)) {
      return `Unknown agent tool "${String(tool)}".`;
    }
  }
  if (!tools.includes("propose")) {
    return "Agent tool set must include \"propose\" to produce operations.";
  }
  return null;
}

function requiredToolForOperation(op: Operation): AgentTool {
  switch (op.kind) {
    case "CreateNode":
    case "UpdateNode":
    case "FormatText":
    case "SetTextRuns":
    case "FormatList":
    case "SwapIcon":
    case "SetIconStyle":
    case "MoveNode":
    case "DeleteNode":
    case "SetLayout":
    case "SetPlacement":
    case "SetGridSpan":
    case "SetGridCell":
    case "SetLayoutItem":
    case "SetWidthOverride":
    case "ClearWidthOverride":
    case "DefineBreakpoint":
    case "UpdateBreakpoint":
    case "DeleteBreakpoint":
    case "SetStyle":
    case "BindToken":
    case "BindItemToken":
      return "write_nodes";
    case "CreateToken":
    case "UpdateToken":
    case "DeleteToken":
    case "CreateTokenCollection":
    case "UpdateTokenCollection":
    case "DeleteTokenCollection":
    case "MoveTokenCollection":
    case "MoveTokens":
    case "CreateStyle":
    case "UpdateStyle":
    case "DeleteStyle":
    case "MoveStyle":
      return "write_tokens";
    case "CreateComponent":
    case "UpdateComponent":
    case "DeleteComponent":
    case "CreateComponentSet":
    case "UpdateComponentSet":
    case "DeleteComponentSet":
    case "CreateInstance":
    case "SetOverride":
    case "ResetOverride":
    case "PushOverrides":
    case "SetInstanceVariant":
    case "SwapInstance":
    case "DetachInstance":
    case "PublishLibraryRelease":
    case "PinLibraryRelease":
    case "MigrateInstances":
    case "RecordCodeConsistency":
      return "write_components";
    case "CreatePage":
    case "RenamePage":
    case "SetPageCanvas":
    case "ReorderPage":
    case "DeletePage":
    case "DuplicatePage":
    case "MoveNodeToPage":
    case "CreateSection":
    case "RenameSection":
    case "DeleteSection":
    case "SetSectionFrames":
    case "CreateExportArea":
    case "UpdateExportArea":
    case "DeleteExportArea":
    case "AddGuide":
    case "UpdateGuide":
    case "RemoveGuide":
    case "SetPrototypeStartFrame":
    case "CreatePrototypeLink":
    case "DeletePrototypeLink":
    case "SetArtworkTheme":
    case "SetPageModes":
    case "SetExportPresets":
    case "SetLanguage":
      return "write_pages";
    case "SetQualityReview":
    case "ClearQualityReview":
    case "AddProjectFont":
    case "RemoveProjectFont":
    case "SetProjectFontLicense":
    case "SetFallbackFonts":
    case "SetAnimatedPictures":
    case "SetSite":
    case "PutSiteFile":
    case "DeleteSiteFile":
    case "SetPageWeb":
      return "write_pages";
  }
}

function operationTargets(op: Operation): {
  nodeIds: string[];
  tokenIds: string[];
  documentLevel: boolean;
} {
  switch (op.kind) {
    case "CreateNode":
      return {
        nodeIds: [
          op.node.id.value,
          ...(op.node.parent_id ? [op.node.parent_id.value] : []),
        ],
        tokenIds: [],
        documentLevel: false,
      };
    case "MoveNode":
      // The new parent must be in the area too; the page level is outside every area.
      return { nodeIds: [op.id.value, ...(op.parent_id ? [op.parent_id.value] : [])], tokenIds: [], documentLevel: op.parent_id === null };
    case "UpdateNode":
    case "FormatText":
    case "SetTextRuns":
    case "FormatList":
    case "SwapIcon":
    case "SetIconStyle":
    case "DeleteNode":
    case "SetLayout":
    case "SetPlacement":
    case "SetGridSpan":
    case "SetGridCell":
    case "SetLayoutItem":
    case "SetWidthOverride":
    case "ClearWidthOverride":
    case "SetStyle":
      return { nodeIds: [op.id.value], tokenIds: [], documentLevel: false };
    case "DefineBreakpoint":
    case "UpdateBreakpoint":
    case "DeleteBreakpoint":
      // Ranges are shared by every page.
      return { nodeIds: [], tokenIds: [], documentLevel: true };
    case "BindToken":
    case "BindItemToken":
      return {
        nodeIds: [op.node_id.value],
        tokenIds: op.token_id ? [op.token_id.value] : [],
        documentLevel: false,
      };
    case "CreateToken":
      return { nodeIds: [], tokenIds: [op.token.id.value], documentLevel: false };
    case "UpdateToken":
    case "DeleteToken":
      return { nodeIds: [], tokenIds: [op.id.value], documentLevel: false };
    case "CreateTokenCollection":
      return { nodeIds: [], tokenIds: [op.collection.id.value], documentLevel: false };
    // A saved style belongs to the design system, as a token does.
    case "CreateStyle":
      return { nodeIds: [], tokenIds: [op.style.id.value], documentLevel: false };
    case "UpdateTokenCollection":
    case "DeleteTokenCollection":
    case "MoveTokenCollection":
    case "UpdateStyle":
    case "DeleteStyle":
    case "MoveStyle":
      return { nodeIds: [], tokenIds: [op.id.value], documentLevel: false };
    case "MoveTokens":
      return { nodeIds: [], tokenIds: op.ids.map((id) => id.value), documentLevel: false };
    case "CreateComponent":
      return {
        nodeIds: op.component.nodes.map((node) => node.id.value),
        tokenIds: [],
        documentLevel: false,
      };
    case "UpdateComponent":
      return {
        nodeIds: [op.id.value, ...(op.patch.nodes ?? []).map((node) => node.id.value)],
        tokenIds: [],
        documentLevel: false,
      };
    case "DeleteComponent":
      return {
        nodeIds: [op.id.value],
        tokenIds: [],
        documentLevel: false,
      };
    // A set is kept inside the agent's area like a component: by its own id and those of its variants.
    case "CreateComponentSet":
      return { nodeIds: [op.set.id.value, ...(op.set.members ?? []).map((member) => member.component_id.value)], tokenIds: [], documentLevel: false };
    case "UpdateComponentSet":
      return { nodeIds: [op.id.value, ...(op.patch.members ?? []).map((member) => member.component_id.value)], tokenIds: [], documentLevel: false };
    case "DeleteComponentSet":
      return { nodeIds: [op.id.value], tokenIds: [], documentLevel: false };
    case "CreateInstance":
      return { nodeIds: [op.id.value], tokenIds: [], documentLevel: false };
    case "SetOverride":
    case "ResetOverride":
    case "PushOverrides":
    case "SetInstanceVariant":
    case "SwapInstance":
    case "DetachInstance":
      return { nodeIds: [op.instance_id.value], tokenIds: [], documentLevel: false };
    case "PublishLibraryRelease":
    case "PinLibraryRelease":
      return { nodeIds: [], tokenIds: [], documentLevel: true };
    case "MigrateInstances":
      return {
        nodeIds: op.instance_ids.map((id) => id.value),
        tokenIds: [],
        documentLevel: false,
      };
    case "RecordCodeConsistency":
      return { nodeIds: [], tokenIds: [], documentLevel: true };
    case "AddGuide":
    case "UpdateGuide":
    case "RemoveGuide": {
      // A guide of a frame changes that frame; a guide of the page, the page.
      const to = op.kind === "UpdateGuide" ? op.to : undefined;
      const frames = [op.node_id, to].flatMap((id) => (id ? [id.value] : []));
      return { nodeIds: frames, tokenIds: [], documentLevel: !op.node_id || to === null };
    }
    case "MoveNodeToPage":
      // The layers must be in the area; the other page is outside every area.
      return { nodeIds: [op.id.value, ...(op.with ?? []).map((id) => id.value)], tokenIds: [], documentLevel: true };
    case "DuplicatePage":
    case "CreatePage":
    case "RenamePage":
    case "SetPageWeb":
    case "SetSite":
    case "PutSiteFile":
    case "DeleteSiteFile":
    case "SetPageCanvas":
    case "ReorderPage":
    case "DeletePage":
    case "CreateSection":
    case "RenameSection":
    case "DeleteSection":
    case "SetSectionFrames":
    case "CreateExportArea":
    case "UpdateExportArea":
    case "DeleteExportArea":
    case "SetPrototypeStartFrame":
    case "CreatePrototypeLink":
    case "DeletePrototypeLink":
    case "SetArtworkTheme":
    case "SetExportPresets":
    case "SetLanguage":
    case "SetQualityReview":
    case "ClearQualityReview":
    case "AddProjectFont":
    case "RemoveProjectFont":
    case "SetProjectFontLicense":
    case "SetPageModes":
    case "SetFallbackFonts":
    case "SetAnimatedPictures":
      return { nodeIds: [], tokenIds: [], documentLevel: true };
  }
}

function checkAgentScope(
  operations: Operation[],
  area: AgentScope,
  allowedTools: readonly AgentTool[],
): { ok: true } | { ok: false; code: string; message: string } {
  const nodeSet = new Set(area.node_ids);
  const tokenSet = new Set(area.token_ids);
  const toolSet = new Set(allowedTools);
  for (let index = 0; index < operations.length; index += 1) {
    const op = operations[index]!;
    const tool = requiredToolForOperation(op);
    if (!toolSet.has(tool)) {
      return {
        ok: false,
        code: "TOOL_NOT_ALLOWED",
        message: `Operation #${index} (${op.kind}) requires tool "${tool}" which is not in the agent tool set [${allowedTools.join(", ")}].`,
      };
    }
    const targets = operationTargets(op);
    if (targets.documentLevel) {
      return {
        ok: false,
        code: "AREA_VIOLATION",
        message: `Operation #${index} (${op.kind}) targets the document outside the assigned area "${area.id}".`,
      };
    }
    if (op.kind === "CreateNode") {
      const parentAllowed = op.node.parent_id
        ? nodeSet.has(op.node.parent_id.value)
        : false;
      const explicitAllowed = nodeSet.has(op.node.id.value);
      if (!parentAllowed && !explicitAllowed) {
        return {
          ok: false,
          code: "AREA_VIOLATION",
          message: `Operation #${index} (CreateNode) creates "${op.node.id.value}" outside the assigned area "${area.id}".`,
        };
      }
      nodeSet.add(op.node.id.value);
      continue;
    }
    for (const nodeId of targets.nodeIds) {
      if (!nodeSet.has(nodeId)) {
        return {
          ok: false,
          code: "AREA_VIOLATION",
          message: `Operation #${index} (${op.kind}) targets node "${nodeId}" outside the assigned area "${area.id}".`,
        };
      }
    }
    for (const tokenId of targets.tokenIds) {
      if (!tokenSet.has(tokenId)) {
        return {
          ok: false,
          code: "AREA_VIOLATION",
          message: `Operation #${index} (${op.kind}) targets token "${tokenId}" outside the assigned area "${area.id}".`,
        };
      }
    }
  }
  return { ok: true };
}

/** Areas and tool sets are checked before anything is reserved or started. */
function resolveTasks(tasks: readonly AgentTask[], base: Document): { ok: true; areas: Map<string, AgentScope> } | { ok: false; error: { code: string; message: string } } {
  const areas = new Map<string, AgentScope>();
  for (const task of tasks) {
    const area = resolveAgentArea(task.area, base);
    if (!area.ok) return { ok: false, error: { code: "INVALID_AREA", message: area.message } };
    const toolsError = validateTools(task.allowed_tools);
    if (toolsError) return { ok: false, error: { code: "INVALID_TOOLSET", message: toolsError } };
    areas.set(task.id, area.value);
  }
  return { ok: true, areas };
}

/**
 * Run several tasks from one snapshot. A task starts only when its whole reservation fits the shared limit;
 * one that does not fit yet waits for others to settle and is refused when nothing can free the budget.
 */
export async function runAgentTasks(base: Document, options: AgentTasksOptions): Promise<AgentTasksOutcome> {
  const { tasks, ledger } = options;
  const resolved = resolveTasks(tasks, base);
  if (!resolved.ok) return resolved;
  const outcomes = new Map<string, AgentRunOutcome>();
  let running = 0;
  let waiters: Array<() => void> = [];

  const outcome = await generateParallelDirections(base, {
    total_budget: {},
    ...(options.max_concurrency !== undefined ? { max_concurrency: options.max_concurrency } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    directions: tasks.map((task) => ({
      id: task.id,
      name: task.id,
      rationale: task.id,
      tradeoffs: task.id,
      generate: async ({ base_revision, base_hash, snapshot, signal }) => {
        const area = resolved.areas.get(task.id)!;
        const input = { agent_id: task.id, provider_id: task.provider_id, model: task.model, usage: task.reserved_usage };
        const result: AgentRunOutcome = { agent_id: task.id, status: "failed", area, allowed_tools: [...task.allowed_tools], reservation_id: null, reservation_amount: null, operations: [] };
        const stop = (status: AgentRunOutcome["status"], error: NonNullable<AgentRunOutcome["error"]>): never => {
          outcomes.set(task.id, { ...result, status, error });
          throw new Error(error.message);
        };
        while (!ledger.fits(input) && running > 0 && !signal.aborted) {
          options.on_status?.(task.id, "waiting_for_budget");
          await new Promise<void>((resolve) => waiters.push(resolve));
        }
        if (signal.aborted) return stop("cancelled", { code: "CANCELLED", message: "Cancelled before it started." });
        const reservation = ledger.reserve(input);
        const { reservation_id, amount } = reservation.entry;
        result.reservation_id = reservation_id;
        result.reservation_amount = amount;
        if (!reservation.ok) return stop("budget_rejected", reservation.error);

        running += 1;
        let reported = false;
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener("abort", abort, { once: true });
        // Whatever was reported stays; a task that sent nothing and failed used nothing.
        const giveBack = () => void (reported || ledger.release(reservation_id));
        try {
          options.on_status?.(task.id, "running");
          const context: AgentExecutionContext = {
            agent_id: task.id,
            base_revision,
            base_hash,
            snapshot,
            area: { id: area.id, node_ids: [...area.node_ids], token_ids: [...area.token_ids] },
            allowed_tools: [...task.allowed_tools],
            reservation: { reservation_id, amount: amount ?? 0, currency: ledger.currency },
            spent: (usage) => {
              reported = true;
              ledger.settle(reservation_id, usage);
            },
            signal: controller.signal,
          };
          let generated: AgentGeneratedDirection;
          try {
            generated = await withTimeout(Promise.resolve().then(() => task.generate(context)), options.timeout_ms, controller);
          } catch (cause) {
            giveBack();
            const cancelled = signal.aborted;
            const timedOut = !cancelled && (controller.signal.aborted || (cause instanceof Error && cause.name === "AbortError"));
            return stop(cancelled ? "cancelled" : "failed", {
              code: cancelled ? "CANCELLED" : timedOut ? "TIMEOUT" : "GENERATOR_ERROR",
              message: cause instanceof Error ? cause.message : String(cause),
            });
          }
          if (!generated || !Array.isArray(generated.operations)) {
            giveBack();
            return stop("rejected", { code: "INVALID_AGENT_OUTPUT", message: `Agent "${task.id}" returned no operations array.` });
          }
          const document_id = base.manifest.document_id.value;
          const validation = validateOperationBatch({ schema_version: OPERATION_COMMAND_SCHEMA_VERSION, document_id, commands: generated.operations }, { expected_document_id: document_id });
          if (!validation.ok) {
            giveBack();
            return stop("rejected", { code: validation.error.code, message: validation.error.message, issues: validation.error.issues });
          }
          const scope = checkAgentScope(validation.operations, area, task.allowed_tools);
          if (!scope.ok) {
            giveBack();
            return stop("rejected", { code: scope.code, message: scope.message });
          }
          outcomes.set(task.id, { ...result, status: "completed", operations: validation.operations, branch_id: task.id });
          return { ...generated, operations: validation.operations };
        } finally {
          signal.removeEventListener("abort", abort);
          running -= 1;
          const woken = waiters;
          waiters = [];
          for (const wake of woken) wake();
        }
      },
    })),
  });
  if (!outcome.ok) return outcome;
  const { board, branches, comparison, failures, snapshot } = outcome.value;

  const agents = tasks.map((task): AgentRunOutcome => {
    const known = outcomes.get(task.id);
    const failure = failures.find((entry) => entry.direction_id === task.id);
    if (known && !(known.status === "completed" && failure)) return known;
    // Cancelled before it started, or valid operations that do not apply to the document.
    const { branch_id: _none, ...rest } = known ?? { agent_id: task.id, area: resolved.areas.get(task.id)!, allowed_tools: [...task.allowed_tools], reservation_id: null, reservation_amount: null, operations: [], branch_id: "" };
    const cancelled = failure?.code === "CANCELLED";
    return { ...rest, status: cancelled ? "cancelled" : "rejected", error: { code: failure?.code ?? "GENERATOR_ERROR", message: failure?.message ?? "No result." } };
  });
  const merged = branches.length > 1 ? await board.previewMerge(branches.map(({ branch_id }) => ({ branch_id }))) : null;
  return {
    ok: true,
    value: { schema: "layouthero.multi-agent-run.v1", snapshot, agents, budget: ledger.report(), branches, comparison, conflicts: merged?.ok ? merged.value.conflicts : [], board },
  };
}
