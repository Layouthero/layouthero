// AI12 — multiple agents: separate areas and tool sets, one shared spending
// limit reserved concurrently, and field-level conflict resolution instead of
// last-write-wins.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  type Document,
  type Node,
  type Operation,
  type Page,
} from "@layouthero/core";
import { createPriceTable } from "@layouthero/provider";
import {
  SharedBudgetLedger,
  runAgentTasks,
  type AgentExecutionContext,
  type AgentTask,
} from "./index";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "text",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 16, y: 16, width: 320, height: 32, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(overrides.text !== undefined
      ? { text: overrides.text }
      : { text: { characters: idValue, font_size: 16, font_id: "inter-regular-4.0" } }),
  };
}

function makeDocument(): Document {
  const frame = makeNode("frame-main", {
    kind: "frame",
    name: "Main frame",
    geometry: { x: 0, y: 0, width: 390, height: 600, rotation: 0 },
    children: [parseId("headline"), parseId("subtitle")],
  });
  const headline = makeNode("headline", {
    parent_id: parseId("frame-main"),
    text: { characters: "Original headline", font_size: 24, font_id: "inter-regular-4.0" },
  });
  const subtitle = makeNode("subtitle", {
    parent_id: parseId("frame-main"),
    geometry: { x: 16, y: 80, width: 320, height: 32, rotation: 0 },
    text: { characters: "Original subtitle", font_size: 16, font_id: "inter-regular-4.0" },
  });
  const page: Page = {
    id: parseId("page-1"),
    name: "Page 1",
    nodes: [frame, headline, subtitle],
    ordered_root_ids: [parseId("frame-main")],
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "AI12 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function priceTable() {
  return createPriceTable({
    id: "configured-table-ai12",
    effective_date: "2026-12-19",
    currency: "CONFIG-UNITS",
    models: [
      {
        provider_id: "local-1",
        model: "model-a",
        rates: {
          input_per_million: 60,
          cached_input_per_million: 30,
          output_per_million: 120,
          tool_call: 1,
        },
      },
    ],
  });
}

function updateText(id: string, characters: string): Operation {
  return {
    kind: "UpdateNode",
    id: parseId(id),
    patch: {
      text: { characters, font_size: 16, font_id: "inter-regular-4.0" },
    },
  };
}

function nodeText(document: Document, nodeId: string): string | undefined {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((candidate) => candidate.id.value === nodeId);
    if (node?.text && "characters" in node.text) return node.text.characters;
  }
  return undefined;
}

const runTasks = (tasks: AgentTask[], limit: number) => runAgentTasks(makeDocument(), { tasks, ledger: new SharedBudgetLedger({ limit, price_table: priceTable() }) });

describe("AI12 — multiple agents share separate areas, tools and one spending limit", () => {
  it("two parallel tasks reserve cost and the approved total never exceeds the limit", async () => {
    // Scenario 1: two tasks each need 60 units; limit is 100. Only one may run.
    const invoked: string[] = [];
    const tasks: AgentTask[] = ["agent-a", "agent-b"].map((id) => ({
      id,
      area: { id: `area-${id}`, node_ids: ["headline"] },
      allowed_tools: ["read", "propose", "write_nodes"],
      provider_id: "local-1",
      model: "model-a",
      reserved_usage: { input_tokens: 1_000_000 },
      generate: (ctx: AgentExecutionContext) => {
        invoked.push(ctx.agent_id);
        return {
          name: ctx.agent_id,
          rationale: `${ctx.agent_id} edits the assigned headline area.`,
          tradeoffs: "None.",
          operations: [updateText("headline", `${ctx.agent_id} headline`)],
        };
      },
    }));
    const outcome = await runTasks(tasks, 100);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error(outcome.error.message);
    const report = outcome.value;

    // Both tasks started in parallel; the ledger admitted only one reservation.
    expect(invoked).toEqual(["agent-a"]);
    expect(report.agents.map((agent) => [agent.agent_id, agent.status])).toEqual([
      ["agent-a", "completed"],
      ["agent-b", "budget_rejected"],
    ]);
    expect(report.agents[1]!.error?.code).toBe("SHARED_BUDGET_EXCEEDED");
    expect(report.budget.entries).toHaveLength(2);
    expect(report.budget.entries.map((entry) => [entry.status, entry.amount])).toEqual([
      ["approved", 60],
      ["rejected", 60],
    ]);
    expect(report.budget.limit).toBe(100);
    expect(report.budget.approved_total).toBe(60);
    expect(report.budget.remaining).toBe(40);
    expect(report.budget.all_within_limit).toBe(true);
    expect(report.budget.approved_total).toBeLessThanOrEqual(report.budget.limit);
    expect(report.branches).toHaveLength(1);
    expect(report.branches[0]!.branch_id).toBe("agent-a");
    expect(report.branches[0]!.base_revision).toBe(1);

    // Scenario 2: two parallel tasks each need 30 units; both run (barrier
    // proves they are concurrent) and approved total is 60 <= 100.
    let started = 0;
    let releaseBoth!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const parallelInvoked: string[] = [];
    const parallelTasks: AgentTask[] = [
      {
        id: "agent-c",
        area: { id: "area-c", frame_ids: ["frame-main"] },
        allowed_tools: ["read", "propose", "write_nodes"],
        provider_id: "local-1",
        model: "model-a",
        reserved_usage: { input_tokens: 500_000 },
        generate: async (ctx) => {
          parallelInvoked.push(ctx.agent_id);
          started += 1;
          if (started === 2) releaseBoth();
          await bothStarted;
          return {
            name: "Agent C",
            rationale: "Edits headline concurrently.",
            tradeoffs: "None.",
            operations: [updateText("headline", "Parallel headline")],
          };
        },
      },
      {
        id: "agent-d",
        area: { id: "area-d", frame_ids: ["frame-main"] },
        allowed_tools: ["read", "propose", "write_nodes"],
        provider_id: "local-1",
        model: "model-a",
        reserved_usage: { input_tokens: 500_000 },
        generate: async (ctx) => {
          parallelInvoked.push(ctx.agent_id);
          started += 1;
          if (started === 2) releaseBoth();
          await bothStarted;
          return {
            name: "Agent D",
            rationale: "Edits subtitle concurrently.",
            tradeoffs: "None.",
            operations: [updateText("subtitle", "Parallel subtitle")],
          };
        },
      },
    ];
    const parallelOutcome = await runTasks(parallelTasks, 100);
    expect(parallelOutcome.ok).toBe(true);
    if (!parallelOutcome.ok) throw new Error(parallelOutcome.error.message);
    expect(parallelInvoked).toEqual(["agent-c", "agent-d"]);
    expect(parallelOutcome.value.agents.map((agent) => agent.status)).toEqual([
      "completed",
      "completed",
    ]);
    expect(parallelOutcome.value.budget.entries.map((entry) => entry.status)).toEqual([
      "approved",
      "approved",
    ]);
    expect(parallelOutcome.value.budget.approved_total).toBe(60);
    expect(parallelOutcome.value.budget.approved_total).toBeLessThanOrEqual(100);
    expect(parallelOutcome.value.budget.all_within_limit).toBe(true);
    expect(parallelOutcome.value.branches).toHaveLength(2);
    expect(
      new Set(parallelOutcome.value.branches.map((branch) => branch.base_hash)).size,
    ).toBe(1);
    expect(
      new Set(parallelOutcome.value.branches.map((branch) => branch.branch_id)).size,
    ).toBe(2);
    expect(parallelOutcome.value.conflicts).toEqual([]);
  });

  it("refuses to apply unresolved conflicting fields and applies only an explicit resolution with undo/redo", async () => {
    const base = makeDocument();
    const store = new DocumentStore({ document: base });
    const tasks: AgentTask[] = [
      {
        id: "agent-a",
        area: { id: "area-a", node_ids: ["headline"] },
        allowed_tools: ["read", "propose", "write_nodes"],
        provider_id: "local-1",
        model: "model-a",
        reserved_usage: { input_tokens: 1_000_000 },
        generate: () => ({
          name: "Agent A",
          rationale: "Changes headline to variant A.",
          tradeoffs: "None.",
          operations: [updateText("headline", "Agent A headline")],
        }),
      },
      {
        id: "agent-b",
        area: { id: "area-b", node_ids: ["headline", "subtitle"] },
        allowed_tools: ["read", "propose", "write_nodes"],
        provider_id: "local-1",
        model: "model-a",
        reserved_usage: { input_tokens: 1_000_000 },
        generate: () => ({
          name: "Agent B",
          rationale: "Changes headline to variant B and edits subtitle.",
          tradeoffs: "None.",
          operations: [
            updateText("headline", "Agent B headline"),
            updateText("subtitle", "Agent B subtitle"),
          ],
        }),
      },
    ];
    const outcome = await runTasks(tasks, 1000);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error(outcome.error.message);

    expect(outcome.value.conflicts).toHaveLength(1);
    const conflict = outcome.value.conflicts[0]!;
    expect(conflict.key).toBe("headline#text");
    expect(conflict.id).toBe("headline");
    expect(conflict.field).toBe("text");
    expect(conflict.branches).toEqual(["agent-a", "agent-b"]);
    expect(JSON.stringify(conflict.values["agent-a"])).toContain("Agent A headline");
    expect(JSON.stringify(conflict.values["agent-b"])).toContain("Agent B headline");

    // Without a resolution the write is refused and the document is unchanged.
    const { board } = outcome.value;
    for (const id of conflict.branches) board.approveBranch(id);
    const blockedApply = await board.mergeSelected(store, conflict.branches.map((branch_id) => ({ branch_id })), 1, "local-owner");
    expect(blockedApply.ok).toBe(false);
    if (blockedApply.ok) throw new Error("expected unresolved conflicts");
    expect(blockedApply.error.code).toBe("MERGE_CONFLICT");
    expect(blockedApply.error.details).toMatchObject({ conflicts: [{ key: conflict.key }] });
    expect(store.getRevision()).toBe(1);
    expect(nodeText(store.getDocument(), "headline")).toBe("Original headline");
    expect(nodeText(store.getDocument(), "subtitle")).toBe("Original subtitle");

    // A resolution leaves out the losing side of the field, and only that.
    const unknown = await board.mergeSelected(store, [{ branch_id: "agent-x" }], 1, "local-owner");
    expect(unknown.ok).toBe(false);
    const kept = board.listBranchChanges("agent-b").map((change) => change.key).filter((key) => key !== conflict.keys!["agent-b"]);
    expect(kept).toEqual(["subtitle#text"]);
    const applied = await board.mergeSelected(store, [{ branch_id: "agent-a" }, { branch_id: "agent-b", change_ids: kept }], 1, "local-owner");
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.error.message);
    expect(applied.value.merge.revision).toBe(2);
    expect(applied.value.proposal.operations).toHaveLength(2);
    // Explicit resolution keeps agent-a's value, not the later agent-b write;
    // agent-b's non-conflicting subtitle edit is kept.
    expect(nodeText(store.getDocument(), "headline")).toBe("Agent A headline");
    expect(nodeText(store.getDocument(), "subtitle")).toBe("Agent B subtitle");

    const undone = store.undo({ expected_revision: 2 });
    expect(undone.ok).toBe(true);
    if (!undone.ok) throw new Error(undone.error.message);
    expect(nodeText(store.getDocument(), "headline")).toBe("Original headline");
    expect(nodeText(store.getDocument(), "subtitle")).toBe("Original subtitle");

    const redone = store.redo({ expected_revision: 3 });
    expect(redone.ok).toBe(true);
    if (!redone.ok) throw new Error(redone.error.message);
    expect(nodeText(store.getDocument(), "headline")).toBe("Agent A headline");
    expect(nodeText(store.getDocument(), "subtitle")).toBe("Agent B subtitle");
  });

  it("rejects operations outside the assigned area or outside the allowed tool set", async () => {
    const outcome = await runTasks([
      {
        id: "area-violation",
        area: { id: "only-subtitle", node_ids: ["subtitle"] },
        allowed_tools: ["read", "propose", "write_nodes"],
        provider_id: "local-1",
        model: "model-a",
        reserved_usage: { input_tokens: 1000 },
        generate: () => ({
          rationale: "Tries to edit headline outside its area.",
          tradeoffs: "None.",
          operations: [updateText("headline", "Out of area")],
        }),
      },
      {
        id: "tool-violation",
        area: { id: "headline-area", node_ids: ["headline"] },
        allowed_tools: ["read", "propose", "write_tokens"],
        provider_id: "local-1",
        model: "model-a",
        reserved_usage: { input_tokens: 1000 },
        generate: () => ({
          rationale: "Tries to edit a node without the node tool.",
          tradeoffs: "None.",
          operations: [updateText("headline", "Unauthorized tool")],
        }),
      },
    ], 1000);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.agents.map((agent) => [agent.agent_id, agent.status, agent.error?.code])).toEqual([
      ["area-violation", "rejected", "AREA_VIOLATION"],
      ["tool-violation", "rejected", "TOOL_NOT_ALLOWED"],
    ]);
    expect(outcome.value.branches).toEqual([]);
    expect(outcome.value.budget.entries.map((entry) => entry.status)).toEqual([
      "released",
      "released",
    ]);
    expect(outcome.value.budget.approved_total).toBe(0);
  });

  const task = (id: string, input_tokens: number, generate: AgentTask["generate"], node = "headline"): AgentTask => ({
    id, area: { id, node_ids: [node] }, allowed_tools: ["read", "propose", "write_nodes"], provider_id: "local-1", model: "model-a", reserved_usage: { input_tokens }, generate,
  });
  const edit = (node: string) => ({ operations: [updateText(node, "New")] });

  it("settles against actual use, so a task that waited can start, and never goes over the limit", async () => {
    const totals: number[] = [];
    const ledger = new SharedBudgetLedger({ limit: 100, price_table: priceTable() });
    const waited: string[] = [];
    const outcome = await runAgentTasks(makeDocument(), {
      ledger,
      on_status: (id, status) => void (status === "waiting_for_budget" && waited.push(id)),
      tasks: ["headline", "subtitle"].map((node) =>
        task(node, 1_000_000, async ({ spent }) => {
          totals.push(ledger.report().approved_total);
          spent(null);
          await Promise.resolve();
          totals.push(ledger.report().approved_total);
          spent({ input_tokens: 500_000 });
          return edit(node);
        }, node),
      ),
    });
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(waited).toEqual(["subtitle"]);
    expect(outcome.value.agents.map((agent) => agent.status)).toEqual(["completed", "completed"]);
    expect(outcome.value.budget).toMatchObject({ approved_total: 60, remaining: 40, all_within_limit: true });
    expect(outcome.value.budget.entries.map(({ status, amount, actual }) => [status, amount, actual])).toEqual([["settled", 60, 30], ["settled", 60, 30]]);
    expect(Math.max(...totals)).toBe(90);
  });

  it("counts the whole reservation when the use is not reported, also after a failure", async () => {
    const outcome = await runTasks([
      task("unknown", 1_000_000, ({ spent }) => { spent(null); throw new Error("connection lost"); }),
      task("late", 1_000_000, () => edit("headline")),
    ], 100);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.agents.map((agent) => [agent.status, agent.error?.code])).toEqual([["failed", "GENERATOR_ERROR"], ["budget_rejected", "SHARED_BUDGET_EXCEEDED"]]);
    expect(outcome.value.budget).toMatchObject({ approved_total: 60, all_within_limit: true });
  });

  it("says so when a task used more than it had reserved", () => {
    const ledger = new SharedBudgetLedger({ limit: 100, price_table: priceTable() });
    const { entry } = ledger.reserve({ agent_id: "a", provider_id: "local-1", model: "model-a", usage: { input_tokens: 1_000_000 } });
    ledger.settle(entry.reservation_id, { input_tokens: 2_000_000 });
    expect(ledger.report()).toMatchObject({ approved_total: 120, remaining: -20, all_within_limit: false });
  });

  it("a layer cannot be moved out of the area, and a new layer inside it can have children", async () => {
    const child = (id: string, parent: string) => ({ kind: "CreateNode", node: makeNode(id, { parent_id: parseId(parent), kind: "frame", text: undefined }), index: 0 }) as unknown as Operation;
    const area = { id: "frame", frame_ids: ["frame-main"] };
    const outcome = await runTasks([
      { ...task("move", 1000, () => ({ operations: [{ kind: "MoveNode", id: parseId("headline"), parent_id: null, index: 0 }] as Operation[] })), area },
      { ...task("nest", 1000, () => ({ operations: [child("box", "frame-main"), child("inner", "box")] })), area },
    ], 1000);
    if (!outcome.ok) throw new Error(outcome.error.message);
    expect(outcome.value.agents[0]).toMatchObject({ status: "rejected", error: { code: "AREA_VIOLATION" } });
    expect(outcome.value.agents[1]!.error?.code).not.toBe("AREA_VIOLATION");
  });
});
