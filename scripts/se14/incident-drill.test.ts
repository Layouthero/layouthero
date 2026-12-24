// SE14 — incident drill protocol (synthetic sample leak).
// Runs the drill twice: owner available, and owner unavailable (deputy).
// Writes docs/production-plan/evidence/SE14/incident-drill.json.
// Run: node scripts/se14/incident-drill.mjs
import { describe, expect, it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runIncidentDrill, type IncidentRevoker } from "../../packages/provider/src/incident";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
// Committed SE14 evidence is regenerated only on request (SE14_WRITE=1): a normal run writes to a
// temp dir, because timestamps and durations differ on every run.
const EVIDENCE_DIR =
  process.env.SE14_WRITE === "1"
    ? join(ROOT, "docs/production-plan/evidence/SE14")
    : join(tmpdir(), "layouthero-se14");

function fakeRevoker(): IncidentRevoker {
  const revoked = new Set<string>();
  return {
    async revoke(id) {
      revoked.add(id);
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
  leakDescription:
    "Credential sk-test-se14-synthetic-leak-abcdef123456 for ACME Corp (client.person@example.com) leaked from /home/testuser/projects/ACME Corp/keys.env in version 0.1.0.",
  riskClass: "high" as const,
  affectedSecretIds: ["secret-provider-key", "secret-webhook"],
  withdrawVersions: ["0.1.0"],
};

describe("SE14 incident drill protocol", () => {
  it("runs the sample-leak drill with decision times and deputy substitution", async () => {
    const ownerRun = await runIncidentDrill(INPUT, {
      owner: "maintainer-oncall",
      deputy: "deputy-oncall",
      ownerAvailable: true,
      revoker: fakeRevoker(),
      now: clock(),
      sensitiveNames: ["ACME Corp"],
    });
    const deputyRun = await runIncidentDrill(INPUT, {
      owner: "maintainer-oncall",
      deputy: "deputy-oncall",
      ownerAvailable: false,
      revoker: fakeRevoker(),
      now: clock(),
      sensitiveNames: ["ACME Corp"],
    });

    expect(ownerRun.reverified).toBe(true);
    expect(deputyRun.deputyActivated).toBe(true);
    expect(deputyRun.containedBy).toBe("deputy-oncall");
    for (const run of [ownerRun, deputyRun]) {
      const serialized = JSON.stringify(run);
      expect(serialized).not.toContain("sk-test-se14-synthetic-leak-abcdef123456");
      expect(serialized).not.toContain("client.person@example.com");
      expect(serialized).not.toContain("ACME Corp");
      expect(serialized).not.toContain("/home/testuser");
    }

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, "incident-drill.json"),
      JSON.stringify(
        {
          schema: "layouthero-se14-incident-drill/1",
          generatedAt: new Date().toISOString(),
          note: "SYNTHETIC drill — not a real incident. Clock is simulated (5-minute steps).",
          input: { ...INPUT, leakDescription: "[private synthetic leak description]" },
          ownerAvailable: ownerRun,
          ownerUnavailable: deputyRun,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(`[se14] owner-run steps=${ownerRun.timeline.length} deputy-run steps=${deputyRun.timeline.length} reverified=${ownerRun.reverified && deputyRun.reverified}`);
  });
});
