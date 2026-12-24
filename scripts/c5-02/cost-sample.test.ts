// C5-02 — produces cost-sample.json: real broker job cost counters exercised
// with synthetic secrets, proving redaction and absence of billing fields.
//
// Run: pnpm --filter @layouthero/provider exec vitest run --root <repo> scripts/c5-02/cost-sample.test.ts
import { describe, expect, it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ProviderBroker,
  MockProvider,
  createDefaultMockConfig,
  ProviderError,
  ProviderErrorCode,
  type Provider,
} from "../../packages/provider/src/index";

// Committed C5-02 evidence is regenerated only on request (C5_02_WRITE=1): a normal run writes to a
// temp dir, because timestamps and durations differ on every run.
const EVIDENCE_DIR =
  process.env.C5_02_WRITE === "1"
    ? fileURLToPath(new URL("../../docs/competitive/evidence/C5-02/", import.meta.url))
    : join(tmpdir(), "layouthero-c5-02");

const SYNTHETIC = {
  apiKey: "sk-test-c5-02-abc123def456ghi789",
  bearer: "Bearer c502abcdefghijklmnopqrstuvwxyz123456",
  urlWithPassword: "https://c502user:synthetic-pass-123@provider.example/v1",
};

const ctx = { actor_id: "actor-c5-02", document_id: "doc-c5-02", project_id: "proj-c5-02", revision: 1 };

describe("C5-02 cost sample", () => {
  it("records redacted job cost counters with no billing data", async () => {
    const broker = new ProviderBroker({ rateLimitPerMinute: 0, enableOfflineHandling: false });

    const mockConfig = createDefaultMockConfig("mock-c5-02", true);
    broker.registerProvider(mockConfig, new MockProvider(mockConfig));

    // A prompt that embeds synthetic secrets must never surface in counters.
    await broker.propose("mock-c5-02", {
      prompt: `use key ${SYNTHETIC.apiKey} and ${SYNTHETIC.bearer}`,
      context: ctx,
    });
    await broker.read("mock-c5-02", { query: "hero section", context: ctx, limit: 3 });

    // A failing remote-style provider whose error carries credentials.
    const failConfig = { ...createDefaultMockConfig("fail-c5-02", true), kind: "remote" as const, endpoint: "https://provider.example/v1" };
    const mock = new MockProvider(failConfig);
    const failing = {
      ...mock,
      getCapabilities: () => mock.getCapabilities(),
      propose: async () => {
        throw new ProviderError(
          ProviderErrorCode.AUTHENTICATION_FAILED,
          `auth failed against ${SYNTHETIC.urlWithPassword} with ${SYNTHETIC.apiKey}`,
          { details: { apiKey: SYNTHETIC.apiKey, endpoint: "https://provider.example/v1" } },
        );
      },
    } as unknown as Provider;
    broker.registerProvider(failConfig, failing);
    broker.requestCustomEndpointConsent("https://provider.example/v1", "c5-02-drill");
    const failed = await broker.propose("fail-c5-02", { prompt: "hello", context: ctx });
    expect(failed.ok).toBe(false);

    const snapshot = broker.getJobCostSnapshot();
    const json = JSON.stringify(snapshot, null, 2);

    // Redaction: none of the synthetic secrets may appear anywhere.
    for (const secret of Object.values(SYNTHETIC)) {
      expect(json).not.toContain(secret);
    }
    expect(json).not.toContain("synthetic-pass-123");
    expect(json).toContain("[REDACTED]");
    if (!failed.ok) {
      expect(failed.error.message).not.toContain(SYNTHETIC.apiKey);
      expect(failed.error.details?.["apiKey"]).toBe("[REDACTED]");
    }

    // No billing: no price/currency/amount/invoice/payment keys anywhere.
    const keys: string[] = [];
    const collect = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (value !== null && typeof value === "object") {
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          keys.push(k);
          collect(v);
        }
      }
    };
    collect(snapshot);
    const billingKeys = keys.filter((k) => /price|currency|amount|usd|eur|invoice|payment|charge|subscription/i.test(k));
    expect(billingKeys).toEqual([]);
    expect(snapshot.billing).toBe("none");

    // Counters reflect the three jobs (2 ok, 1 failed).
    expect(snapshot.totals.jobs).toBe(3);
    expect(snapshot.totals.ok).toBe(2);
    expect(snapshot.totals.failed).toBe(1);
    expect(snapshot.by_provider["mock-c5-02"].jobs).toBe(2);
    expect(snapshot.by_provider["fail-c5-02"].failed).toBe(1);

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, "cost-sample.json"),
      JSON.stringify(
        {
          task: "C5-02",
          generated_at: new Date().toISOString(),
          note: "Real ProviderBroker counters; prompts/errors contained synthetic secrets (sk-test..., Bearer ..., user:pass@ URL). All redacted; usage-only, no billing.",
          synthetic_secrets_used: Object.values(SYNTHETIC),
          redaction_verified: true,
          billing_keys_found: billingKeys,
          snapshot,
        },
        null,
        2,
      ) + "\n",
    );
  });
});
