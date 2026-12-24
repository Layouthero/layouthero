// SE12 — release secrets gate runner for the publication stage.
// Reads docs/production-plan/evidence/SE12/release-evidence.json (maintainer-
// provided signed release evidence). Without it, the gate is BLOCKED and this
// runner fails, so publication cannot proceed.
// Run: node scripts/se12/release-gate.mjs
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateReleaseSecretsGate } from "../../packages/platform/src/releaseGate";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const COMMITTED_EVIDENCE_DIR = join(ROOT, "docs/production-plan/evidence/SE12");
// Committed SE12 evidence is regenerated only on request (SE12_WRITE=1): a normal run writes to a
// temp dir, because timestamps and durations differ on every run.
// release-evidence.json is maintainer-provided input and is always read from the committed dir.
const EVIDENCE_DIR = process.env.SE12_WRITE === "1" ? COMMITTED_EVIDENCE_DIR : join(tmpdir(), "layouthero-se12");
const EVIDENCE_FILE = join(COMMITTED_EVIDENCE_DIR, "release-evidence.json");

describe("SE12 release secrets gate (publication stage)", () => {
  it("opens only with complete signed evidence in the release environment", () => {
    const evidence = existsSync(EVIDENCE_FILE)
      ? JSON.parse(readFileSync(EVIDENCE_FILE, "utf8"))
      : {
          signatureValid: false,
          environment: "main-ci",
          secretScanPassed: false,
          provenancePassed: false,
          sourceOfferPresent: false,
          supplyChainPassed: false,
          note: "no release evidence provided — publication blocked",
        };
    const result = evaluateReleaseSecretsGate(evidence);
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, "release-gate.json"),
      JSON.stringify({ schema: "layouthero-se12-release-gate/1", generatedAt: new Date().toISOString(), evidence, result }, null, 2) + "\n",
    );
    console.log(`[se12-gate] gate=${result.gate} missing=${result.missing.length}`);
    expect(result.gate).toBe("OPEN");
  });
});
