// C5-02 — redacted job cost counters, no billing, offline has no forced telemetry.
import { describe, expect, it, afterEach, vi } from "vitest";
import { JobCostMeter, estimatePayloadBytes, MAX_JOB_RECORDS } from "./cost";
import { ProviderBroker } from "./broker";
import { MockProvider, createDefaultMockConfig } from "./mock";
import { ProviderError, ProviderErrorCode } from "./errors";
import type { Provider, ProviderProposeInput } from "./types";

const SYNTHETIC_SECRETS = [
  "sk-test-abc123def456ghi789jkl",
  "AIzaSyD-test-1234567890abcdefghij",
  "ghp_test1234567890abcdefghij",
  "Bearer abcdefghijklmnopqrstuvwxyz123456",
  "https://user:supersecretpass@provider.example/v1",
  "https://provider.example/v1?api_key=sk-test-abc123def456ghi789jkl",
];

const ctx = {
  actor_id: "actor-1",
  document_id: "doc-1",
  project_id: "proj-1",
  revision: 1,
};

function proposeInput(prompt = "add a hero section"): ProviderProposeInput {
  return { prompt, context: ctx };
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value !== null && typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      keys.push(key);
      collectKeys(val, keys);
    }
  }
  return keys;
}

function makeBroker(offlineHandling = false) {
  return new ProviderBroker({ rateLimitPerMinute: 0, enableOfflineHandling: offlineHandling });
}

function registerMock(broker: ProviderBroker, id = "mock-1") {
  const config = createDefaultMockConfig(id, true);
  broker.registerProvider(config, new MockProvider(config));
  return config;
}

/** Minimal provider stub whose propose always throws the given error. */
function failingProvider(id: string, fail: () => Error): Provider {
  const config = createDefaultMockConfig(id, true);
  const mock = new MockProvider(config);
  return {
    ...mock,
    id: config.id,
    name: config.name,
    kind: config.kind,
    enabled: true,
    getCapabilities: () => mock.getCapabilities(),
    propose: async () => {
      throw fail();
    },
  } as unknown as Provider;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("JobCostMeter — counters", () => {
  it("records per-job counters and aggregates totals per provider", () => {
    const meter = new JobCostMeter();
    meter.record({ provider_id: "p1", tool: "propose", ok: true, duration_ms: 120, request_bytes: 100, response_bytes: 200, tokens_in: 10, tokens_out: 20 });
    meter.record({ provider_id: "p1", tool: "read", ok: false, error_code: "ENDPOINT_UNREACHABLE", duration_ms: 30, request_bytes: 50 });
    meter.record({ provider_id: "p2", tool: "render", ok: true, duration_ms: 10, request_bytes: 5, response_bytes: 500 });

    const snap = meter.snapshot();
    expect(snap.schema).toBe("layouthero.job-costs.v1");
    expect(snap.totals).toEqual({
      jobs: 3,
      ok: 2,
      failed: 1,
      duration_ms: 160,
      request_bytes: 155,
      response_bytes: 700,
      tokens_in: 10,
      tokens_out: 20,
    });
    expect(snap.by_provider["p1"]).toMatchObject({ jobs: 2, ok: 1, failed: 1 });
    expect(snap.by_provider["p2"]).toMatchObject({ jobs: 1, ok: 1, failed: 0 });
    expect(snap.jobs.map((j) => j.tool)).toEqual(["propose", "read", "render"]);
    expect(snap.jobs[1].error_code).toBe("ENDPOINT_UNREACHABLE");
  });

  it("keeps a bounded job window while totals keep counting", () => {
    const meter = new JobCostMeter();
    for (let i = 0; i < MAX_JOB_RECORDS + 10; i++) {
      meter.record({ provider_id: "p1", tool: "read", ok: true, duration_ms: 1 });
    }
    const snap = meter.snapshot();
    expect(snap.jobs.length).toBe(MAX_JOB_RECORDS);
    expect(snap.totals.jobs).toBe(MAX_JOB_RECORDS + 10);
  });

  it("reset clears counters and records", () => {
    const meter = new JobCostMeter();
    meter.record({ provider_id: "p1", tool: "read", ok: true, duration_ms: 1 });
    meter.reset();
    const snap = meter.snapshot();
    expect(snap.totals.jobs).toBe(0);
    expect(snap.jobs).toEqual([]);
    expect(snap.by_provider).toEqual({});
  });

  it("estimatePayloadBytes counts raw bytes and serialized JSON", () => {
    expect(estimatePayloadBytes(new Uint8Array(7))).toBe(7);
    expect(estimatePayloadBytes({ a: 1 })).toBe(new TextEncoder().encode('{"a":1}').byteLength);
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(estimatePayloadBytes(circular)).toBe(0);
  });
});

describe("JobCostMeter — redaction and no billing", () => {
  it("redacts synthetic secrets in free-text fields", () => {
    const meter = new JobCostMeter();
    meter.record({
      provider_id: "p1",
      tool: "propose",
      ok: false,
      error_code: "AUTHENTICATION_FAILED",
      message: `upstream rejected ${SYNTHETIC_SECRETS.join(" | ")}`,
      duration_ms: 5,
    });
    const json = JSON.stringify(meter.exportDiagnostics());
    for (const secret of SYNTHETIC_SECRETS) {
      expect(json).not.toContain(secret);
    }
    expect(json).toContain("[REDACTED]");
    // userinfo and query-parameter redaction keep the URL shape usable
    expect(json).toContain("//[REDACTED]@provider.example");
    expect(json).toContain("api_key=[REDACTED]");
  });

  it("never emits billing fields (prices, currencies, amounts, invoices)", () => {
    const meter = new JobCostMeter();
    meter.record({ provider_id: "p1", tool: "propose", ok: true, duration_ms: 5, tokens_in: 100, tokens_out: 200 });
    const snap = meter.snapshot();
    expect(snap.billing).toBe("none");
    const billingKeys = collectKeys(snap).filter((key) =>
      /price|currency|amount|usd|eur|invoice|payment|charge|subscription/i.test(key),
    );
    expect(billingKeys).toEqual([]);
  });
});

describe("ProviderBroker — job cost integration", () => {
  it("meters successful broker calls with request/response byte counters", async () => {
    const broker = makeBroker();
    registerMock(broker, "mock-1");
    const result = await broker.propose("mock-1", proposeInput());
    expect(result.ok).toBe(true);

    const snap = broker.getJobCostSnapshot();
    expect(snap.totals.jobs).toBe(1);
    expect(snap.totals.ok).toBe(1);
    expect(snap.by_provider["mock-1"].ok).toBe(1);
    const job = snap.jobs[0];
    expect(job.provider_id).toBe("mock-1");
    expect(job.tool).toBe("propose");
    expect(job.ok).toBe(true);
    expect(job.request_bytes).toBeGreaterThan(0);
    expect(job.response_bytes).toBeGreaterThan(0);
    expect(job.duration_ms).toBeGreaterThanOrEqual(0);
    expect(snap.billing).toBe("none");
  });

  it("redacts secrets from error messages in results and cost records", async () => {
    const broker = makeBroker();
    const provider = failingProvider("bad-1", () =>
      new Error(`upstream said ${SYNTHETIC_SECRETS[0]} and ${SYNTHETIC_SECRETS[3]}`),
    );
    broker.registerProvider(createDefaultMockConfig("bad-1", true), provider);

    const result = await broker.propose("bad-1", proposeInput());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).not.toContain(SYNTHETIC_SECRETS[0]);
      expect(result.error.message).not.toContain(SYNTHETIC_SECRETS[3]);
      expect(result.error.message).toContain("[REDACTED]");
    }
    const json = JSON.stringify(broker.getJobCostSnapshot());
    expect(json).not.toContain(SYNTHETIC_SECRETS[0]);
    expect(json).not.toContain(SYNTHETIC_SECRETS[3]);
    expect(broker.getJobCostSnapshot().totals.failed).toBe(1);
  });

  it("redacts secret-bearing ProviderError details", async () => {
    const broker = makeBroker();
    const provider = failingProvider("bad-2", () =>
      new ProviderError(ProviderErrorCode.AUTHENTICATION_FAILED, `auth failed for ${SYNTHETIC_SECRETS[4]}`, {
        details: undefined,
      }),
    );
    broker.registerProvider(createDefaultMockConfig("bad-2", true), provider);
    const result = await broker.propose("bad-2", proposeInput());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.message).toContain("//[REDACTED]@provider.example");
      expect(result.error.message).not.toContain("supersecretpass");
    }
  });

  it("redacts secret-like keys in ProviderError details objects", async () => {
    const broker = makeBroker();
    const provider = failingProvider("bad-3", () =>
      new ProviderError(ProviderErrorCode.INTERNAL_ERROR, "boom", {
        details: { apiKey: SYNTHETIC_SECRETS[0], endpoint: "https://provider.example/v1" },
      }),
    );
    broker.registerProvider(createDefaultMockConfig("bad-3", true), provider);
    const result = await broker.propose("bad-3", proposeInput());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.details?.["apiKey"]).toBe("[REDACTED]");
      expect(JSON.stringify(result.error)).not.toContain(SYNTHETIC_SECRETS[0]);
    }
  });

  it("offline mode skips remote calls without any fetch (no forced telemetry)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not be called"));
    Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
    try {
      const broker = makeBroker(true);
      registerMock(broker, "mock-1");
      const result = await broker.propose("mock-1", proposeInput());
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe(ProviderErrorCode.ENDPOINT_UNREACHABLE);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      const snap = broker.getJobCostSnapshot();
      expect(snap.totals.failed).toBe(1);
      expect(snap.jobs[0].error_code).toBe(ProviderErrorCode.ENDPOINT_UNREACHABLE);
    } finally {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  });

  it("records consent-blocked remote calls as failed jobs without network access", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("must not be called"));
    const broker = makeBroker();
    const config = { ...createDefaultMockConfig("remote-1", true), kind: "remote" as const, endpoint: "https://provider.example/v1" };
    broker.registerProvider(config, new MockProvider(config));
    const result = await broker.propose("remote-1", proposeInput());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe(ProviderErrorCode.AUTHENTICATION_REQUIRED);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(broker.getJobCostSnapshot().totals.failed).toBe(1);
  });

  it("resetJobCosts clears broker counters", async () => {
    const broker = makeBroker();
    registerMock(broker, "mock-1");
    await broker.propose("mock-1", proposeInput());
    expect(broker.getJobCostSnapshot().totals.jobs).toBe(1);
    broker.resetJobCosts();
    expect(broker.getJobCostSnapshot().totals.jobs).toBe(0);
  });
});
