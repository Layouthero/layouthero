// Release secrets gate — SE12 (M5-03).
// Publication requires a valid signature, the correct protected environment,
// a passing secret scan, provenance and source-offer gates. Missing signature
// or wrong environment blocks the release stage. Fork PRs run tests without
// any secrets (CI permissions matrix: docs/security/CI-PERMISSIONS.md).

export type ReleaseEnvironment = "fork-pr" | "main-ci" | "release";

export interface ReleaseGateEvidence {
  /** Ed25519 signature verification result for the release package. */
  signatureValid: boolean;
  /** Environment the release stage is running in. */
  environment: ReleaseEnvironment;
  /** Secret scan over the release artifacts passed. */
  secretScanPassed: boolean;
  /** SE01 provenance gate passed. */
  provenancePassed: boolean;
  /** SE02 source offer present and its publication gate open. */
  sourceOfferPresent: boolean;
  /** SE13 supply-chain verification passed. */
  supplyChainPassed: boolean;
}

export type ReleaseGateCode = "OPEN" | "BLOCKED";

export interface ReleaseGateResult {
  gate: ReleaseGateCode;
  missing: string[];
}

/** Only the protected "release" environment may publish; fork PRs never get secrets. */
export function evaluateReleaseSecretsGate(evidence: ReleaseGateEvidence): ReleaseGateResult {
  const missing: string[] = [];
  if (evidence.environment !== "release") {
    missing.push(`environment '${evidence.environment}' is not the protected release environment`);
  }
  if (!evidence.signatureValid) missing.push("valid package signature");
  if (!evidence.secretScanPassed) missing.push("release artifact secret scan");
  if (!evidence.provenancePassed) missing.push("provenance gate (SE01)");
  if (!evidence.sourceOfferPresent) missing.push("source offer (SE02)");
  if (!evidence.supplyChainPassed) missing.push("supply-chain verification (SE13)");
  return { gate: missing.length === 0 ? "OPEN" : "BLOCKED", missing };
}

/** Fork PRs must pass tests with no secrets available at all. */
export function forkPrSecretPolicy(): { secretsAvailable: false; reason: string } {
  return {
    secretsAvailable: false,
    reason:
      "pull_request workflows from forks receive no repository secrets; tests use fake credentials and fixtures only",
  };
}
