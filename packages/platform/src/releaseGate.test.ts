// SE12 — release secrets gate: acceptance (fork PRs run without secrets;
// rotated signing keys stop working) and negative probe (missing signature or
// wrong environment blocks the release stage).
import { describe, expect, it } from "vitest";
import {
  evaluateReleaseSecretsGate,
  forkPrSecretPolicy,
  type ReleaseGateEvidence,
} from "./releaseGate";
import {
  generateEphemeralSigningKey,
  signPackage,
  verifyPackage,
} from "./release";

const FULL_EVIDENCE: ReleaseGateEvidence = {
  signatureValid: true,
  environment: "release",
  secretScanPassed: true,
  provenancePassed: true,
  sourceOfferPresent: true,
  supplyChainPassed: true,
};

describe("SE12 release secrets gate", () => {
  it("Acceptance: complete evidence in the release environment opens the gate", () => {
    const result = evaluateReleaseSecretsGate(FULL_EVIDENCE);
    expect(result.gate).toBe("OPEN");
    expect(result.missing).toEqual([]);
  });

  it("Acceptance: fork PR policy provides no secrets", () => {
    const policy = forkPrSecretPolicy();
    expect(policy.secretsAvailable).toBe(false);
    expect(policy.reason).toContain("no repository secrets");
  });

  it("Negative test: missing signature blocks the release stage", () => {
    const result = evaluateReleaseSecretsGate({ ...FULL_EVIDENCE, signatureValid: false });
    expect(result.gate).toBe("BLOCKED");
    expect(result.missing).toContain("valid package signature");
  });

  it("Negative test: wrong environment blocks the release stage", () => {
    for (const environment of ["fork-pr", "main-ci"] as const) {
      const result = evaluateReleaseSecretsGate({ ...FULL_EVIDENCE, environment });
      expect(result.gate).toBe("BLOCKED");
      expect(result.missing.some((m) => m.includes("environment"))).toBe(true);
    }
  });

  it("Negative test: failed secret scan / provenance / source offer / supply chain block", () => {
    const cases: Array<Partial<ReleaseGateEvidence>> = [
      { secretScanPassed: false },
      { provenancePassed: false },
      { sourceOfferPresent: false },
      { supplyChainPassed: false },
    ];
    for (const patch of cases) {
      const result = evaluateReleaseSecretsGate({ ...FULL_EVIDENCE, ...patch });
      expect(result.gate).toBe("BLOCKED");
      expect(result.missing.length).toBeGreaterThan(0);
    }
  });

  it("Acceptance: after signing-key rotation the previous test key no longer verifies", () => {
    const oldKey = generateEphemeralSigningKey();
    const newKey = generateEphemeralSigningKey();
    const payload = JSON.stringify({ version: "0.1.0", target: "linux-x64" });

    const signedWithOld = signPackage(payload, oldKey.privateKeyPem, "test-key-2026-01");
    expect(verifyPackage(signedWithOld, oldKey.publicKeyPem, "test-key-2026-01").ok).toBe(true);

    // Rotation: the trusted key id and public key change.
    const afterRotation = verifyPackage(signedWithOld, newKey.publicKeyPem, "test-key-2026-02");
    expect(afterRotation.ok).toBe(false);
    if (!afterRotation.ok) expect(afterRotation.code).toBe("KEY_MISMATCH");

    // Even with the old public key, the retired key id is no longer trusted.
    const oldId = verifyPackage(signedWithOld, oldKey.publicKeyPem, "test-key-2026-02");
    expect(oldId.ok).toBe(false);

    // A package signed with the rotated key verifies under the new identity.
    const signedWithNew = signPackage(payload, newKey.privateKeyPem, "test-key-2026-02");
    expect(verifyPackage(signedWithNew, newKey.publicKeyPem, "test-key-2026-02").ok).toBe(true);
    // The old key cannot verify the new package's signature.
    const cross = verifyPackage(signedWithNew, oldKey.publicKeyPem, "test-key-2026-02");
    expect(cross.ok).toBe(false);
  });
});
