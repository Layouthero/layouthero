// M3-04.02: the limit blocks the next call, server counts and estimates stay apart, cost is unknown.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { AiBudgetControl } from "./AiBudgetControl.tsx";
import { getAiBudget, reserveAiTokens, resetAiTokenCount, setAiTokenLimit } from "./aiBudget.ts";
import { runAiProposal } from "./aiPipeline.ts";
import { TEST_PROFILE, installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")],
      nodes: [{
        id: parseId("frame-1"), kind: "frame", name: "Hero", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
  },
  tokens: [],
  components: [],
});
const run = () =>
  runAiProposal({ profile: TEST_PROFILE, brief: "Zielona ramka", document: doc(), selectionIds: ["frame-1"], engine: new ProposalEngine() });
const operations = [{ kind: "SetStyle" as const, id: parseId("frame-1"), paint: { kind: "solid" as const, r: 1, g: 2, b: 3, a: 255 } }];

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

describe("AI token limit", () => {
  it("books server-reported tokens and blocks the next call before anything is sent", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "s", operations, usage: { input_tokens: 900, output_tokens: 100 } }));
    setAiTokenLimit(1000);
    expect((await run()).ok).toBe(true);
    expect(getAiBudget()).toEqual({ limit: 1000, reported: 1000, estimated: 0 });
    const second = await run();
    expect(second.ok ? null : second.failure.kind).toBe("budget_exceeded");
    expect(provider.calls).toHaveLength(1);
    resetAiTokenCount();
    expect((await run()).ok).toBe(true);
  });

  it("counts an estimate, marked as such, when the server reports nothing", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "s", operations }));
    expect((await run()).ok).toBe(true);
    const budget = getAiBudget();
    expect(budget.reported).toBe(0);
    expect(budget.estimated).toBeGreaterThan(0);
  });

  it("blocks a request whose input alone would exceed the limit, and reservations are freed", async () => {
    const provider = installFakeAi(() => ({ proposal_id: "p", summary: "s", operations }));
    setAiTokenLimit(10);
    const result = await run();
    expect(result.ok ? null : result.failure.kind).toBe("budget_exceeded");
    expect(provider.calls).toHaveLength(0);
    const first = reserveAiTokens(6)!;
    expect(reserveAiTokens(6)).toBeNull();
    first.release();
    reserveAiTokens(6)!.release();
  });

  it("shows the limit, the split and an unknown cost", () => {
    render(<AiBudgetControl />);
    fireEvent.change(screen.getByLabelText(/Limit tokenów|Token limit/), { target: { value: "500" } });
    expect(getAiBudget().limit).toBe(500);
    expect(screen.getByTestId("ai-budget-used").textContent).toContain("500");
    expect(screen.getByTestId("ai-budget").textContent).toMatch(/nieznany|unknown/);
  });
});
