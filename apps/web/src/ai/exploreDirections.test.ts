// Explore orchestration with a fake provider: parallel, bounded, cancel, partial failure, timeout,
// validation rejection, honest preflight failures. No network.
import { afterEach, describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";
import { setAiProviderFactoryForTests } from "./aiPipeline.ts";
import { FakeProvider, TEST_PROFILE, type FakePropose } from "./aiTest.fixture.ts";
import {
  EXPLORE_MAX_CONCURRENCY,
  buildDirectionBrief,
  generateExploreDirections,
  type ExploreDirectionStatus,
} from "./exploreDirections.ts";

function frame(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  } as Node;
}

function doc(): Document {
  const iso = "2026-12-21T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-x"),
      project_id: parseId("proj-x"),
      title: "Explore",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame("frame-1"), frame("frame-secret", { semantic_role: "private" })],
          ordered_root_ids: [parseId("frame-1"), parseId("frame-secret")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const fill = (shade: number): Operation[] => [
  { kind: "SetStyle", id: parseId("frame-1"), paint: { kind: "solid", r: shade, g: 40, b: 40, a: 255 } },
];
const variantOf = (prompt: string): number => Number(/Wariant (\d) z/.exec(prompt)?.[1] ?? "0");
const tick = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function use(handler: FakePropose): FakeProvider {
  const provider = new FakeProvider(handler);
  setAiProviderFactoryForTests(async () => provider);
  return provider;
}

afterEach(() => setAiProviderFactoryForTests(null));

const input = (extra: Partial<Parameters<typeof generateExploreDirections>[0]> = {}) => ({
  profile: TEST_PROFILE,
  brief: "Przeprojektuj hero",
  document: doc(),
  selectionIds: ["frame-1"] as string[],
  ...extra,
});

describe("generateExploreDirections", () => {
  it("makes three directions from one base; each is a validated proposal and the document is not touched", async () => {
    const provider = use((req) => ({
      proposal_id: "p",
      summary: `Kierunek ${variantOf(req.prompt)}`,
      operations: fill(40 * variantOf(req.prompt)),
    }));
    const document = doc();
    const before = JSON.stringify(document);
    const result = await generateExploreDirections(input({ document }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(provider.calls).toHaveLength(3);
    expect(result.directions.map((d) => d.id)).toEqual(["direction-1", "direction-2", "direction-3"]);
    expect(result.directions.map((d) => d.lens)).toEqual(["conservative", "bold", "calm"]);
    expect(result.directions.map((d) => d.summary)).toEqual(["Kierunek 1", "Kierunek 2", "Kierunek 3"]);
    expect(result.failures).toEqual([]);
    expect(new Set(result.directions.map((d) => d.branch.base_hash)).size).toBe(1);
    expect(new Set(result.directions.map((d) => d.branch.content_hash)).size).toBe(3);
    expect(result.comparison?.summary.materially_distinct).toBe(true);
    for (const direction of result.directions) {
      expect(result.engine.getProposal(direction.proposalId)?.status).toBe("draft");
      expect(direction.branch.operations).toHaveLength(1);
    }
    expect(JSON.stringify(document)).toBe(before);
    expect(result.context?.excludedPrivate).toEqual(["frame-secret"]);
  });

  it("gives every direction its own lens in the prompt and never sends private layers", async () => {
    const provider = use((req) => ({ proposal_id: "p", summary: "", operations: fill(variantOf(req.prompt) * 30) }));
    await generateExploreDirections(input());
    const prompts = provider.calls.map((c) => c.prompt);
    expect(prompts.some((p) => p.includes("zachowawczy"))).toBe(true);
    expect(prompts.some((p) => p.includes("wyrazisty"))).toBe(true);
    expect(prompts.some((p) => p.includes("spokojny"))).toBe(true);
    for (const prompt of prompts) {
      expect(prompt).toContain("Przeprojektuj hero");
      expect(prompt).not.toContain("frame-secret");
    }
    expect(buildDirectionBrief("A", 0, 3)).toContain("Wariant 1 z 3");
  });

  it("runs directions in parallel but never more than the bound at once", async () => {
    let running = 0;
    let peak = 0;
    use(async (req) => {
      running += 1;
      peak = Math.max(peak, running);
      await tick(25);
      running -= 1;
      return { proposal_id: "p", summary: "", operations: fill(variantOf(req.prompt) * 30) };
    });
    const result = await generateExploreDirections(input({ count: 4 }));
    expect(result.ok && result.directions).toHaveLength(4);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(EXPLORE_MAX_CONCURRENCY);
    peak = 0;
    await generateExploreDirections(input({ count: 4, maxConcurrency: 1 }));
    expect(peak).toBe(1);
  });

  it("keeps the other directions when one provider call fails, and says which and why", async () => {
    use((req) => {
      if (variantOf(req.prompt) === 2) throw new ProviderError(ProviderErrorCode.INTERNAL_ERROR);
      return { proposal_id: "p", summary: "ok", operations: fill(variantOf(req.prompt) * 50) };
    });
    const statuses: Array<[string, ExploreDirectionStatus]> = [];
    const result = await generateExploreDirections(input({ onDirectionStatus: (id, status) => statuses.push([id, status]) }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.directions.map((d) => d.id)).toEqual(["direction-1", "direction-3"]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatchObject({ id: "direction-2", failure: { kind: "provider_error" } });
    expect(statuses).toContainEqual(["direction-2", "failed"]);
    expect(statuses).toContainEqual(["direction-1", "done"]);
  });

  it("rejects one direction whose batch is invalid (AI06 reject-all) without losing the valid ones", async () => {
    use((req) => ({
      proposal_id: "p",
      summary: "",
      operations:
        variantOf(req.prompt) === 3
          ? [...fill(10), { kind: "DropEverything", id: { value: "frame-1" } }]
          : fill(variantOf(req.prompt) * 60),
    }));
    const result = await generateExploreDirections(input());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.directions.map((d) => d.id)).toEqual(["direction-1", "direction-2"]);
    expect(result.failures[0]).toMatchObject({ id: "direction-3", failure: { kind: "rejected" } });
    // The rejected direction never became a proposal.
    expect(result.engine.listProposals()).toHaveLength(2);
  });

  it("an operation that validates but does not apply to the document fails only that direction", async () => {
    use((req) => ({
      proposal_id: "p",
      summary: "",
      operations:
        variantOf(req.prompt) === 1
          ? [{ kind: "SetStyle", id: { value: "no-such-frame" }, paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 } }]
          : fill(variantOf(req.prompt) * 70),
    }));
    const result = await generateExploreDirections(input());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.directions).toHaveLength(2);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]!.id).toBe("direction-1");
  });

  it("a direction that exceeds the timeout fails as timeout; the others finish", async () => {
    use(async (req, signal) => {
      if (variantOf(req.prompt) === 2) {
        await new Promise<never>((_resolve, reject) => signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED))));
      }
      return { proposal_id: "p", summary: "", operations: fill(variantOf(req.prompt) * 80) };
    });
    const result = await generateExploreDirections(input({ timeoutMs: 80 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.directions.map((d) => d.id)).toEqual(["direction-1", "direction-3"]);
    expect(result.failures[0]).toMatchObject({ id: "direction-2", failure: { kind: "timeout" } });
  });

  it("cancel aborts running calls, starts nothing queued and leaves a cancelled result", async () => {
    const provider = use(
      (_req, signal) =>
        new Promise((_resolve, reject) => {
          signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED)));
        }),
    );
    const controller = new AbortController();
    const pending = generateExploreDirections(input({ count: 4, maxConcurrency: 2, signal: controller.signal }));
    await tick(60);
    expect(provider.calls).toHaveLength(2);
    controller.abort();
    const result = await pending;
    expect(result).toMatchObject({ ok: false, failure: { kind: "cancelled" } });
    await tick(20);
    expect(provider.calls).toHaveLength(2);
  });

  it("cancel after one direction is ready keeps it and marks the rest cancelled", async () => {
    const controller = new AbortController();
    use((req, signal) => {
      if (variantOf(req.prompt) === 1) return { proposal_id: "p", summary: "", operations: fill(30) };
      return new Promise((_resolve, reject) => {
        signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED)));
      });
    });
    const pending = generateExploreDirections(input({ signal: controller.signal }));
    await tick(80);
    controller.abort();
    const result = await pending;
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.directions.map((d) => d.id)).toEqual(["direction-1"]);
    expect(result.failures.map((f) => f.failure.kind)).toEqual(["cancelled", "cancelled"]);
  });

  it("without a profile nothing is called; with an empty brief nothing is called", async () => {
    const provider = use(() => ({ proposal_id: "p", summary: "", operations: fill(1) }));
    expect(await generateExploreDirections(input({ profile: null }))).toMatchObject({ ok: false, failure: { kind: "no_profile" } });
    expect(await generateExploreDirections(input({ brief: "   " }))).toMatchObject({ ok: false, failure: { kind: "invalid_output" } });
    expect(provider.calls).toHaveLength(0);
  });

  it("every direction fails the same way when the server is offline: each carries the technical message", async () => {
    use(() => {
      throw new ProviderError(ProviderErrorCode.ENDPOINT_UNREACHABLE);
    });
    const result = await generateExploreDirections(input());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.directions).toEqual([]);
    expect(result.failures.map((f) => f.failure.kind)).toEqual(["unreachable", "unreachable", "unreachable"]);
    expect(result.failures[0]!.failure.message.length).toBeGreaterThan(0);
  });

  it("clamps the number of directions to 2..4", async () => {
    const provider = use((req) => ({ proposal_id: "p", summary: "", operations: fill(variantOf(req.prompt) * 20) }));
    await generateExploreDirections(input({ count: 1 }));
    expect(provider.calls).toHaveLength(2);
    provider.calls.length = 0;
    await generateExploreDirections(input({ count: 9 }));
    expect(provider.calls).toHaveLength(4);
  });
});
