// SE14 — incident drill: acceptance (sample leak drill records decision times)
// and negative probe (owner unavailable → deputy; no user data in the public
// description). Synthetic data only; the revoker is a fake port.
import { describe, expect, it } from "vitest";
import { redactPublicDescription, runIncidentDrill, type IncidentRevoker } from "./incident";

const SECRET = "sk-test-se14-synthetic-leak-abcdef123456";
const EMAIL = "client.person@example.com";
const CLIENT = "ACME Corp";
const PATH = "/home/testuser/projects/ACME Corp/keys.env";

const LEAK = `Credential ${SECRET} for ${CLIENT} (${EMAIL}) leaked from ${PATH} in version 0.1.0.`;

function fakeRevoker(): IncidentRevoker & { calls: Array<{ id: string; reason: string; by: string }> } {
  const revoked = new Set<string>();
  const calls: Array<{ id: string; reason: string; by: string }> = [];
  return {
    calls,
    async revoke(id, reason, by) {
      revoked.add(id);
      calls.push({ id, reason, by });
      return { ok: true };
    },
    isRevoked(id) {
      return revoked.has(id);
    },
  };
}

function clock() {
  let minute = 0;
  return () => {
    minute += 5;
    return `2026-12-19T10:${String(minute).padStart(2, "0")}:00.000Z`;
  };
}

const INPUT = {
  leakDescription: LEAK,
  riskClass: "high" as const,
  affectedSecretIds: ["secret-provider-key", "secret-webhook"],
  withdrawVersions: ["0.1.0"],
};

describe("SE14 incident drill", () => {
  it("Odbiór: sample leak drill records decision times and completes containment", async () => {
    const revoker = fakeRevoker();
    const result = await runIncidentDrill(INPUT, {
      owner: "maintainer-oncall",
      deputy: "deputy-oncall",
      ownerAvailable: true,
      revoker,
      now: clock(),
      sensitiveNames: [CLIENT],
    });

    expect(result.riskClass).toBe("high");
    expect(result.containedBy).toBe("maintainer-oncall");
    expect(result.deputyActivated).toBe(false);
    expect(result.revoked).toEqual(["secret-provider-key", "secret-webhook"]);
    expect(result.withdrawn).toEqual(["0.1.0"]);
    expect(result.reverified).toBe(true);
    expect(revoker.calls.every((call) => call.reason === "compromise")).toBe(true);

    const steps = result.timeline.map((decision) => decision.step);
    expect(steps).toEqual([
      "intake",
      "triage",
      "decision",
      "containment",
      "containment",
      "withdrawal",
      "communication",
      "re-verification",
    ]);
    // Decision times are recorded, ordered and distinct.
    const times = result.timeline.map((decision) => decision.at);
    expect(new Set(times).size).toBe(times.length);
    expect([...times].sort()).toEqual(times);
    expect(times[0]).toBe("2026-12-19T10:05:00.000Z");
  });

  it("Próba negatywna: owner unavailable activates the deputy", async () => {
    const revoker = fakeRevoker();
    const result = await runIncidentDrill(INPUT, {
      owner: "maintainer-oncall",
      deputy: "deputy-oncall",
      ownerAvailable: false,
      revoker,
      now: clock(),
      sensitiveNames: [CLIENT],
    });
    expect(result.deputyActivated).toBe(true);
    expect(result.containedBy).toBe("deputy-oncall");
    expect(result.timeline.some((d) => d.step === "deputy-activated")).toBe(true);
    expect(revoker.calls.every((call) => call.by === "deputy-oncall")).toBe(true);
    expect(result.reverified).toBe(true);
  });

  it("Próba negatywna: public description carries no user data", async () => {
    const revoker = fakeRevoker();
    const result = await runIncidentDrill(INPUT, {
      owner: "maintainer-oncall",
      deputy: "deputy-oncall",
      ownerAvailable: true,
      revoker,
      now: clock(),
      sensitiveNames: [CLIENT],
    });
    expect(result.publicDescription).not.toContain(SECRET);
    expect(result.publicDescription).not.toContain(EMAIL);
    expect(result.publicDescription).not.toContain(CLIENT);
    expect(result.publicDescription).not.toContain(PATH);
    expect(result.publicDescription).not.toContain("testuser");
    expect(result.publicDescription).toContain("[REDACTED]");
    expect(result.publicDescription).toContain("[REDACTED_EMAIL]");
    expect(result.publicDescription).toContain("[REDACTED_NAME]");
    expect(result.publicDescription).toContain("[REDACTED_PATH]");
    // The whole public result serializes without user data.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain(EMAIL);
    expect(serialized).not.toContain(CLIENT);
  });

  it("failed revocation is recorded and re-verification fails", async () => {
    const revoker: IncidentRevoker = {
      async revoke() {
        return { ok: false };
      },
      isRevoked() {
        return false;
      },
    };
    const result = await runIncidentDrill(INPUT, {
      owner: "maintainer-oncall",
      deputy: "deputy-oncall",
      ownerAvailable: true,
      revoker,
      now: clock(),
    });
    expect(result.revoked).toEqual([]);
    expect(result.reverified).toBe(false);
    expect(result.timeline.some((d) => d.detail.includes("failed"))).toBe(true);
  });

  it("redactPublicDescription handles emails and shared patterns", () => {
    const text = redactPublicDescription(
      `contact ${EMAIL} token Bearer abcdef1234567890abcdef at ${PATH}`,
      [CLIENT],
    );
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain("abcdef1234567890abcdef");
    expect(text).not.toContain(PATH);
  });
});
