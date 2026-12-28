// Explore: bounded concurrency and caller cancellation of generateParallelDirections.
import { describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { generateParallelDirections, type ParallelDirectionTask } from "./index";

function frame(id: string): Node {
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
  };
}

function base(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "control",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "P", nodes: [frame("frame-1")], ordered_root_ids: [parseId("frame-1")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function fill(shade: number): Operation[] {
  return [{ kind: "SetStyle", id: parseId("frame-1"), paint: { kind: "solid", r: shade, g: 10, b: 10, a: 255 } }];
}

function task(id: string, generate: ParallelDirectionTask["generate"]): ParallelDirectionTask {
  return { id, name: id, rationale: "r", tradeoffs: "t", generate };
}

const tick = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("generateParallelDirections: max_concurrency", () => {
  it("never runs more directions at once than the limit and still finishes all of them", async () => {
    let running = 0;
    let peak = 0;
    const gen = (shade: number) => async () => {
      running += 1;
      peak = Math.max(peak, running);
      await tick(20);
      running -= 1;
      return { operations: fill(shade) };
    };
    const outcome = await generateParallelDirections(base(), {
      total_budget: {},
      max_concurrency: 2,
      directions: [task("a", gen(10)), task("b", gen(20)), task("c", gen(30)), task("d", gen(40))],
    });
    expect(outcome.ok && outcome.value.branches.map((b) => b.direction_id).sort()).toEqual(["a", "b", "c", "d"]);
    expect(peak).toBe(2);
  });

  it("without a limit runs all directions together", async () => {
    let running = 0;
    let peak = 0;
    const gen = (shade: number) => async () => {
      running += 1;
      peak = Math.max(peak, running);
      await tick(20);
      running -= 1;
      return { operations: fill(shade) };
    };
    await generateParallelDirections(base(), {
      total_budget: {},
      directions: [task("a", gen(10)), task("b", gen(20)), task("c", gen(30))],
    });
    expect(peak).toBe(3);
  });

  it("keeps the other directions when one fails while the pool is full", async () => {
    const outcome = await generateParallelDirections(base(), {
      total_budget: {},
      max_concurrency: 1,
      directions: [
        task("a", async () => {
          throw new Error("provider exploded");
        }),
        task("b", async () => ({ operations: fill(20) })),
        task("c", async () => ({ operations: fill(30) })),
      ],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.branches.map((b) => b.direction_id)).toEqual(["b", "c"]);
    expect(outcome.value.failures).toEqual([{ direction_id: "a", code: "GENERATOR_ERROR", message: "provider exploded" }]);
  });
});

describe("generateParallelDirections: signal", () => {
  it("cancels running directions, starts no queued one, and reports CANCELLED", async () => {
    const controller = new AbortController();
    const started: string[] = [];
    const never = (id: string) => (ctx: { signal: AbortSignal }) =>
      new Promise<never>((_resolve, reject) => {
        started.push(id);
        ctx.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const run = generateParallelDirections(base(), {
      total_budget: {},
      max_concurrency: 2,
      directions: [task("a", never("a")), task("b", never("b")), task("c", never("c"))],
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(started).toEqual(["a", "b"]), { timeout: 10_000 });
    controller.abort();
    const outcome = await run;
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(started).toEqual(["a", "b"]);
    expect(outcome.value.branches).toEqual([]);
    expect(outcome.value.failures.map((f) => [f.direction_id, f.code])).toEqual([
      ["a", "CANCELLED"],
      ["b", "CANCELLED"],
      ["c", "CANCELLED"],
    ]);
  });

  it("an already aborted signal starts nothing", async () => {
    const controller = new AbortController();
    controller.abort();
    let called = 0;
    const outcome = await generateParallelDirections(base(), {
      total_budget: {},
      signal: controller.signal,
      directions: [task("a", () => ((called += 1), { operations: fill(1) })), task("b", () => ((called += 1), { operations: fill(2) }))],
    });
    expect(called).toBe(0);
    expect(outcome.ok && outcome.value.failures.every((f) => f.code === "CANCELLED")).toBe(true);
  });

  it("a timeout is reported as TIMEOUT, not as a cancellation, and the others finish", async () => {
    const controller = new AbortController();
    const outcome = await generateParallelDirections(base(), {
      total_budget: {},
      timeout_ms: 30,
      signal: controller.signal,
      directions: [
        task("slow", () => new Promise<never>(() => undefined)),
        task("fast", async () => ({ operations: fill(5) })),
      ],
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.failures.map((f) => [f.direction_id, f.code])).toEqual([["slow", "TIMEOUT"]]);
    expect(outcome.value.branches.map((b) => b.direction_id)).toEqual(["fast"]);
  });
});
