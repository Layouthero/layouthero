// Release candidate manifest — GO15 (M5-05).
// One manifest ties the exact source (SE02), provenance (SE01), release scan
// (SE12), supply chain (SE13) and test results to the built artifacts and their
// hashes. Any failed or missing check blocks the candidate. A later change of
// the source invalidates binary acceptance; a hash mismatch blocks distribution.
// No release, tag or upload happens here — this module only decides.
//
// Self-contained on purpose (no imports): scripts/go15/rc-manifest.mts loads it
// through Node type stripping.

export const RC_SCHEMA = "layouthero-rc-manifest/1";

/** Checks every candidate must carry; each one must have passed. */
export const REQUIRED_RC_CHECKS: readonly string[] = [
  "TESTS",
  "BUILD",
  "SE01",
  "SE02",
  "SE12",
  "SE13",
  "INSTALL-SMOKE",
];

export interface RcCheck {
  id: string;
  title: string;
  command: string;
  exitCode: number | null;
  ok: boolean;
  summary: string;
  durationMs: number;
}

export interface RcArtifact {
  path: string;
  sha256: string;
  bytes: number;
}

export interface RcSourceOffer {
  sourceCommit: string;
  sourceTreeUrl: string;
  sourceArchiveUrl: string;
  buildScriptPath: string;
  buildInstructionsPath: string;
  licensePath: string;
  noticesPath: string;
  access: "public-free";
  /** Result of the SE02 publication gate for the files of this revision. */
  publicationGate: "OPEN" | "BLOCKED";
}

export interface RcLastSafeRelease {
  version: string;
  sourceCommit: string;
  artifactSetSha256: string;
}

export interface RcIndependentAcceptance {
  /** Reference to the tester record (no personal data in the manifest). */
  testerRef: string;
  acceptedAt: string;
  sourceTreeSha256: string;
  artifactSetSha256: string;
}

export interface RcManifest {
  schema: typeof RC_SCHEMA;
  generatedAt: string;
  /** HEAD when the manifest was built. Informational: a doc-only amend changes it. */
  headCommit: string;
  /** Content pin: sha256 over `git ls-tree -r HEAD` of the source paths. */
  sourceTreeSha256: string;
  /** True when tracked source files differed from HEAD at build time. */
  dirtySource: boolean;
  tools: Record<string, string>;
  artifacts: RcArtifact[];
  artifactSetSha256: string;
  sourceOffer: RcSourceOffer | null;
  checks: RcCheck[];
  limitations: string[];
  rollback: {
    lastSafeRelease: RcLastSafeRelease | null;
    instructions: string[];
  };
  /** Independent tester acceptance of the binaries; null until a real person did it. */
  acceptance: RcIndependentAcceptance | null;
}

export type RcGateCode = "OPEN" | "BLOCKED";
export interface RcGateResult {
  gate: RcGateCode;
  blockers: string[];
}

export type Sha256Hex = (text: string) => string;

/** Digest of the artifact list: stable under ordering, sensitive to path, hash and size. */
export function artifactSetDigest(artifacts: readonly RcArtifact[], sha256: Sha256Hex): string {
  const lines = [...artifacts]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((a) => `${a.path}\t${a.sha256}\t${a.bytes}`);
  return sha256(lines.join("\n"));
}

const SHA_RE = /^[0-9a-f]{40}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;

/** The candidate is ready only if nothing is missing and every check passed. */
export function evaluateRcGate(manifest: RcManifest, sha256: Sha256Hex): RcGateResult {
  const blockers: string[] = [];
  if (manifest.schema !== RC_SCHEMA) blockers.push(`unknown manifest schema '${manifest.schema}'`);
  if (!SHA_RE.test(manifest.headCommit)) blockers.push("headCommit is not a full 40-hex SHA");
  if (!HEX64_RE.test(manifest.sourceTreeSha256)) blockers.push("sourceTreeSha256 missing");
  if (manifest.dirtySource) blockers.push("tracked source differs from HEAD (uncommitted changes)");

  if (manifest.artifacts.length === 0) blockers.push("no artifacts recorded");
  for (const artifact of manifest.artifacts) {
    if (!HEX64_RE.test(artifact.sha256)) blockers.push(`artifact ${artifact.path}: missing sha256`);
  }
  if (!manifest.artifacts.some((a) => a.path.endsWith("index.html"))) {
    blockers.push("artifact set lacks index.html");
  }
  if (!manifest.artifacts.some((a) => a.path.endsWith("lh_adapter.wasm"))) {
    blockers.push("artifact set lacks lh_adapter.wasm (engine not built)");
  }
  if (manifest.artifacts.length > 0 && artifactSetDigest(manifest.artifacts, sha256) !== manifest.artifactSetSha256) {
    blockers.push("artifactSetSha256 does not match the artifact list");
  }

  const offer = manifest.sourceOffer;
  if (!offer) blockers.push("source offer (SE02) missing");
  else {
    if (offer.sourceCommit !== manifest.headCommit) blockers.push("source offer commit differs from headCommit");
    if (offer.access !== "public-free") blockers.push("source offer is not public and free");
    if (offer.publicationGate !== "OPEN") blockers.push("SE02 source publication gate is BLOCKED");
  }

  for (const id of REQUIRED_RC_CHECKS) {
    const check = manifest.checks.find((c) => c.id === id);
    if (!check) blockers.push(`required check ${id} missing`);
  }
  for (const check of manifest.checks) {
    if (!check.ok) blockers.push(`check ${check.id} failed: ${check.summary}`);
    else if (check.exitCode !== 0 && check.exitCode !== null) blockers.push(`check ${check.id}: ok flag with exit ${check.exitCode}`);
  }

  const rb = manifest.rollback;
  if (rb.instructions.length === 0) blockers.push("rollback instructions missing");
  if (rb.lastSafeRelease) {
    if (!SHA_RE.test(rb.lastSafeRelease.sourceCommit) || !HEX64_RE.test(rb.lastSafeRelease.artifactSetSha256)) {
      blockers.push("lastSafeRelease record incomplete (commit or artifact digest)");
    }
  }
  return { gate: blockers.length === 0 ? "OPEN" : "BLOCKED", blockers };
}

export interface RcObservedState {
  sourceTreeSha256: string;
  artifacts: readonly RcArtifact[];
}

export interface DistributionResult {
  gate: RcGateCode;
  blockers: string[];
  /** Binary acceptance still refers to the current sources and artifacts. */
  acceptanceValid: boolean;
}

/**
 * Distribution gate. Blocks on: a failed RC gate, changed sources (acceptance of
 * the binaries is void), any artifact hash mismatch, missing or unexpected file,
 * and absent / stale independent tester acceptance.
 */
export function evaluateDistribution(
  manifest: RcManifest,
  observed: RcObservedState,
  sha256: Sha256Hex,
): DistributionResult {
  const blockers: string[] = [];
  const rc = evaluateRcGate(manifest, sha256);
  for (const b of rc.blockers) blockers.push(`RC gate: ${b}`);

  const sourceChanged = observed.sourceTreeSha256 !== manifest.sourceTreeSha256;
  if (sourceChanged) blockers.push("source changed since the candidate was built: binary acceptance is void");

  const expected = new Map(manifest.artifacts.map((a) => [a.path, a]));
  const actual = new Map(observed.artifacts.map((a) => [a.path, a]));
  for (const [path, exp] of expected) {
    const got = actual.get(path);
    if (!got) blockers.push(`artifact missing: ${path}`);
    else if (got.sha256 !== exp.sha256) blockers.push(`hash mismatch: ${path}`);
  }
  for (const path of actual.keys()) {
    if (!expected.has(path)) blockers.push(`unexpected artifact: ${path}`);
  }

  const artifactsMatch = !blockers.some((b) => b.startsWith("hash mismatch") || b.startsWith("artifact missing") || b.startsWith("unexpected artifact"));
  const acc = manifest.acceptance;
  let acceptanceValid = false;
  if (!acc) {
    blockers.push("independent tester acceptance missing (OPEN: needs a real person)");
  } else if (
    acc.sourceTreeSha256 !== manifest.sourceTreeSha256 ||
    acc.artifactSetSha256 !== manifest.artifactSetSha256
  ) {
    blockers.push("independent tester acceptance refers to a different source or artifact set");
  } else if (sourceChanged || !artifactsMatch) {
    blockers.push("independent tester acceptance invalidated by later change");
  } else {
    acceptanceValid = true;
  }
  return { gate: blockers.length === 0 ? "OPEN" : "BLOCKED", blockers, acceptanceValid };
}
