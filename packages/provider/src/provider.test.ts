import { describe, expect, it } from "vitest";
import {
  MockProvider,
  createMockProvider,
  createDefaultMockConfig,
  ProviderError,
  normalizeError,
  isProviderError,
  createCancelToken,
  throwIfCancelled,
  createStreamEvent,
  chunkStreamEvent,
  doneStreamEvent,
  cancelledStreamEvent,
  collectStream,
} from "./index";

const ctx = {
  actor_id: "actor-1",
  document_id: "doc-1",
  project_id: "proj-1",
  revision: 1,
};

function makeProvider(seed?: string): MockProvider {
  const config = createDefaultMockConfig("mock-provider-test", true);
  return new MockProvider(config, seed);
}

describe("MockProvider — capabilities", () => {
  it("returns fixed capabilities with streaming and cancel enabled", () => {
    const p = makeProvider("seed-1");
    const caps = p.getCapabilities();
    expect(p.id).toBe("mock-provider-test");
    expect(p.name).toBe("Mock Provider");
    expect(p.kind).toBe("mock");
    expect(p.enabled).toBe(true);
    expect(caps.tools).toContain("read");
    expect(caps.tools).toContain("propose");
    expect(caps.tools).toContain("apply");
    expect(caps.tools).toContain("render");
    expect(caps.tools).toContain("cancel");
    expect(caps.tools).toContain("capabilities");
    expect(caps.streaming).toBe(true);
    expect(caps.cancel).toBe(true);
    expect(caps.output_formats).toContain("png");
    expect(caps.output_formats).toContain("svg");
    expect(caps.output_formats).toContain("json");
    expect(caps.auth_required).toBe(false);
  });

  it("is deterministic: same seed produces same capabilities", () => {
    const p1 = makeProvider("fixed-seed");
    const p2 = makeProvider("fixed-seed");
    expect(p1.getCapabilities()).toEqual(p2.getCapabilities());
  });
});

describe("MockProvider — read", () => {
  it("returns deterministic results for a query", async () => {
    const p = makeProvider("seed-read");
    const out = await p.read({ query: "button", context: ctx });
    expect(out.results.length).toBeGreaterThan(0);
    expect(out.total).toBe(5);
    expect(out.results[0].id).toBe("mock-item-0");
    expect(out.results[0].score).toBeCloseTo(0.9);
  });

  it("respects limit", async () => {
    const p = makeProvider("seed-read-limit");
    const out = await p.read({ query: "x", context: ctx, limit: 2 });
    expect(out.results.length).toBe(2);
    expect(out.total).toBe(5);
  });

  it("is deterministic: same seed same query same result", async () => {
    const p1 = makeProvider("det-read");
    const p2 = makeProvider("det-read");
    const r1 = await p1.read({ query: "q", context: ctx });
    const r2 = await p2.read({ query: "q", context: ctx });
    expect(r1).toEqual(r2);
  });
});

describe("MockProvider — propose", () => {
  it("returns a deterministic proposal with operations", async () => {
    const p = makeProvider("seed-propose");
    const out = await p.propose({ prompt: "create a button", context: ctx });
    expect(out.proposal_id).toBeDefined();
    expect(out.summary).toContain("create a button");
    expect(Array.isArray(out.operations)).toBe(true);
    expect(out.operations!.length).toBeGreaterThan(0);
    expect(out.diagnostics).toEqual([]);
  });

  it("is deterministic: same seed same prompt same proposal", async () => {
    const p1 = makeProvider("det-prop");
    const p2 = makeProvider("det-prop");
    const r1 = await p1.propose({ prompt: "make a card", context: ctx });
    const r2 = await p2.propose({ prompt: "make a card", context: ctx });
    expect(r1.proposal_id).toBe(r2.proposal_id);
    expect(r1.summary).toBe(r2.summary);
    expect(r1.operations!).toEqual(r2.operations!);
  });

  it("different prompts produce different proposals", async () => {
    const p = makeProvider("seed-diff");
    const r1 = await p.propose({ prompt: "button", context: ctx });
    const r2 = await p.propose({ prompt: "card", context: ctx });
    expect(r1.proposal_id).not.toBe(r2.proposal_id);
  });
});

describe("MockProvider — apply", () => {
  it("applies a previously proposed proposal", async () => {
    const p = makeProvider("seed-apply");
    const prop = await p.propose({ prompt: "apply test", context: ctx });
    const out = await p.apply({ proposal_id: prop.proposal_id, context: ctx });
    expect(out.ok).toBe(true);
    expect(out.revision).toBe(2);
    expect(out.changed_ids!.length).toBeGreaterThan(0);
  });

  it("rejects unknown proposal id", async () => {
    const p = makeProvider("seed-apply-bad");
    await expect(
      p.apply({ proposal_id: "prop-nonexistent", context: ctx }),
    ).rejects.toBeInstanceOf(ProviderError);
  });

  it("rejects revision mismatch", async () => {
    const p = makeProvider("seed-apply-rev");
    const prop = await p.propose({ prompt: "rev test", context: { ...ctx, revision: 5 } });
    await expect(
      p.apply({ proposal_id: prop.proposal_id, context: ctx, expected_revision: 1 }),
    ).rejects.toBeInstanceOf(ProviderError);
  });
});

describe("MockProvider — render", () => {
  it("renders a document deterministically", async () => {
    const p = makeProvider("seed-render");
    const out = await p.render({
      document_id: "doc-1",
      width: 320,
      height: 480,
      format: "png",
    });
    expect(out.format).toBe("png");
    expect(out.byte_length).toBeGreaterThan(0);
    expect(typeof out.data).toBe("object");
  });

  it("is deterministic: same inputs same output", async () => {
    const p1 = makeProvider("det-render");
    const p2 = makeProvider("det-render");
    const r1 = await p1.render({ document_id: "d", width: 320, height: 480 });
    const r2 = await p2.render({ document_id: "d", width: 320, height: 480 });
    expect(r1.format).toBe(r2.format);
    expect(r1.byte_length).toBe(r2.byte_length);
  });
});

describe("MockProvider — cancel", () => {
  it("cancels an in-flight propose operation", async () => {
    const p = makeProvider("seed-cancel");
    const signal = createCancelToken();
    const promise = p.propose(
      { prompt: "slow operation", context: ctx },
      signal,
    );
    // Cancel immediately
    signal.cancel();
    await expect(promise).rejects.toThrow();
  });

  it("cancel() method triggers token", () => {
    const signal = createCancelToken();
    let cancelled = false;
    signal.onCancel(() => {
      cancelled = true;
    });
    const p = makeProvider("seed-cancel-method");
    p.cancel(signal);
    expect(cancelled).toBe(true);
    expect(signal.cancelled).toBe(true);
  });
});

describe("MockProvider — streamPropose", () => {
  it("streams normalized events and returns a proposal", async () => {
    const p = makeProvider("seed-stream");
    const events: unknown[] = [];
    const out = await p.streamPropose(
      { prompt: "streamed button", context: ctx },
      (ev) => {
        events.push(ev);
      },
    );
    expect(out.proposal_id).toBeDefined();
    expect(events.length).toBeGreaterThan(0);
    const types = events.map((e) => (e as { type: string }).type);
    expect(types).toContain("start");
    expect(types).toContain("chunk");
    expect(types).toContain("done");
  });

  it("streamPropose respects cancellation", async () => {
    const p = makeProvider("seed-stream-cancel");
    const signal = createCancelToken();
    const events: unknown[] = [];
    const promise = p.streamPropose(
      { prompt: "cancellable stream", context: ctx },
      (ev) => {
        events.push(ev);
      },
      signal,
    );
    signal.cancel();
    await expect(promise).rejects.toThrow();
  });
});

describe("MockProvider — streamRender", () => {
  it("streams render events and returns output", async () => {
    const p = makeProvider("seed-stream-render");
    const events: unknown[] = [];
    const out = await p.streamRender(
      { document_id: "doc-1", width: 320, height: 480 },
      (ev) => {
        events.push(ev);
      },
    );
    expect(out.byte_length).toBeGreaterThan(0);
    const types = events.map((e) => (e as { type: string }).type);
    expect(types).toContain("start");
    expect(types).toContain("done");
  });
});

describe("ProviderError and normalization", () => {
  it("ProviderError has code, message, retryable", () => {
    const err = new ProviderError("ENDPOINT_UNREACHABLE", "down", {
      details: { host: "example.com" },
    });
    expect(err.code).toBe("ENDPOINT_UNREACHABLE");
    expect(err.message).toBe("down");
    expect(err.retryable).toBe(true);
    expect(err.toInfo().code).toBe("ENDPOINT_UNREACHABLE");
  });

  it("normalizeError wraps plain Error", () => {
    const info = normalizeError(new Error("boom"));
    expect(info.code).toBe("UNKNOWN_ERROR");
    expect(info.message).toBe("boom");
    expect(info.retryable).toBe(true);
  });

  it("isProviderError identifies instances", () => {
    expect(isProviderError(new ProviderError("INVALID_INPUT", "bad"))).toBe(true);
    expect(isProviderError(new Error("not"))).toBe(false);
  });
});

describe("CancelToken", () => {
  it("starts not cancelled", () => {
    const s = createCancelToken();
    expect(s.cancelled).toBe(false);
  });

  it("onCancel fires after cancel", () => {
    const s = createCancelToken();
    let fired = false;
    s.onCancel(() => {
      fired = true;
    });
    s.cancel();
    expect(fired).toBe(true);
    expect(s.cancelled).toBe(true);
  });

  it("onCancel fires immediately if already cancelled", () => {
    const s = createCancelToken();
    s.cancel();
    let fired = false;
    s.onCancel(() => {
      fired = true;
    });
    expect(fired).toBe(true);
  });

  it("throwIfCancelled throws when cancelled", () => {
    const s = createCancelToken();
    s.cancel();
    expect(() => throwIfCancelled(s)).toThrow();
  });
});

describe("Stream events", () => {
  it("createStreamEvent assigns seq and timestamp", () => {
    const ev = createStreamEvent("chunk", "hello", "msg");
    expect(ev.seq).toBeGreaterThan(0);
    expect(ev.type).toBe("chunk");
    expect(ev.payload).toBe("hello");
    expect(ev.message).toBe("msg");
    expect(ev.timestamp).toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it("chunkStreamEvent and doneStreamEvent produce correct types", () => {
    expect(chunkStreamEvent("ab").type).toBe("chunk");
    expect(doneStreamEvent().type).toBe("done");
    expect(cancelledStreamEvent().type).toBe("cancelled");
  });

  it("collectStream gathers events from an async iterator", async () => {
    async function* gen() {
      yield "a";
      yield "b";
      yield "c";
    }
    const events = await collectStream(gen());
    expect(events.length).toBe(5); // start + 3 chunks + done
    expect(events[0].type).toBe("start");
    expect(events[events.length - 1].type).toBe("done");
  });
});

describe("createMockProvider and createDefaultMockConfig", () => {
  it("createMockProvider returns a MockProvider", () => {
    const config = createDefaultMockConfig();
    const p = createMockProvider(config);
    expect(p).toBeInstanceOf(MockProvider);
    expect(p.id).toBe(config.id);
  });

  it("createDefaultMockConfig has expected fields", () => {
    const config = createDefaultMockConfig("cid", false);
    expect(config.id).toBe("cid");
    expect(config.name).toBe("Mock Provider");
    expect(config.kind).toBe("mock");
    expect(config.enabled).toBe(false);
  });
});
