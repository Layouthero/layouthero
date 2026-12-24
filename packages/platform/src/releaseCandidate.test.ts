import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  REQUIRED_RC_CHECKS,
  RC_SCHEMA,
  artifactSetDigest,
  evaluateDistribution,
  evaluateRcGate,
  type RcArtifact,
  type RcCheck,
  type RcManifest,
} from "./releaseCandidate";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const HEAD = "a".repeat(40);
const TREE = sha("tree-v1");

function artifacts(): RcArtifact[] {
  return [
    { path: "apps/web/dist/index.html", sha256: sha("html"), bytes: 4 },
    { path: "apps/web/dist/lh_adapter.wasm", sha256: sha("wasm"), bytes: 4 },
    { path: "apps/web/dist/assets/app.js", sha256: sha("js"), bytes: 2 },
  ];
}

function passingChecks(): RcCheck[] {
  return REQUIRED_RC_CHECKS.map((id) => ({
    id,
    title: id,
    command: `synthetic ${id}`,
    exitCode: 0,
    ok: true,
    summary: "synthetic pass",
    durationMs: 1,
  }));
}

function manifest(overrides: Partial<RcManifest> = {}): RcManifest {
  const list = artifacts();
  return {
    schema: RC_SCHEMA,
    generatedAt: "2026-12-20T00:00:00.000Z",
    headCommit: HEAD,
    sourceTreeSha256: TREE,
    dirtySource: false,
    tools: { node: "v22.0.0" },
    artifacts: list,
    artifactSetSha256: artifactSetDigest(list, sha),
    sourceOffer: {
      sourceCommit: HEAD,
      sourceTreeUrl: `https://example.invalid/tree/${HEAD}`,
      sourceArchiveUrl: `https://example.invalid/archive/${HEAD}.tar.gz`,
      buildScriptPath: "scripts/se02/source-build-drill.mjs",
      buildInstructionsPath: "README.md#development",
      licensePath: "LICENSE",
      noticesPath: "LICENSING.md",
      access: "public-free",
      publicationGate: "OPEN",
    },
    checks: passingChecks(),
    limitations: [],
    rollback: { lastSafeRelease: null, instructions: ["withdraw the candidate; keep the previous release"] },
    acceptance: null,
    ...overrides,
  };
}

describe("GO15 release candidate manifest", () => {
  it("Acceptance: a complete manifest with all checks passing is OPEN", () => {
    expect(evaluateRcGate(manifest(), sha)).toEqual({ gate: "OPEN", blockers: [] });
  });

  it("blocks on any failed check, with the check named", () => {
    for (const id of REQUIRED_RC_CHECKS) {
      const checks = passingChecks().map((c) => (c.id === id ? { ...c, ok: false, exitCode: 1, summary: "boom" } : c));
      const result = evaluateRcGate(manifest({ checks }), sha);
      expect(result.gate).toBe("BLOCKED");
      expect(result.blockers.join("\n")).toContain(`check ${id} failed`);
    }
  });

  it("blocks when a required check is absent (cannot be skipped)", () => {
    const result = evaluateRcGate(manifest({ checks: passingChecks().filter((c) => c.id !== "SE13") }), sha);
    expect(result.gate).toBe("BLOCKED");
    expect(result.blockers).toContain("required check SE13 missing");
  });

  it("blocks dirty source, missing engine, wrong artifact digest and a blocked source offer", () => {
    expect(evaluateRcGate(manifest({ dirtySource: true }), sha).gate).toBe("BLOCKED");
    const noWasm = artifacts().filter((a) => !a.path.endsWith(".wasm"));
    const r1 = evaluateRcGate(manifest({ artifacts: noWasm, artifactSetSha256: artifactSetDigest(noWasm, sha) }), sha);
    expect(r1.blockers).toContain("artifact set lacks lh_adapter.wasm (engine not built)");
    expect(evaluateRcGate(manifest({ artifactSetSha256: sha("other") }), sha).blockers).toContain(
      "artifactSetSha256 does not match the artifact list",
    );
    const m = manifest();
    const blockedOffer = { ...m, sourceOffer: { ...m.sourceOffer!, publicationGate: "BLOCKED" as const } };
    expect(evaluateRcGate(blockedOffer, sha).blockers).toContain("SE02 source publication gate is BLOCKED");
    expect(evaluateRcGate(manifest({ sourceOffer: null }), sha).gate).toBe("BLOCKED");
  });

  it("requires rollback instructions and a complete last safe release when given", () => {
    expect(evaluateRcGate(manifest({ rollback: { lastSafeRelease: null, instructions: [] } }), sha).gate).toBe("BLOCKED");
    const partial = manifest({
      rollback: { lastSafeRelease: { version: "0.0.1", sourceCommit: "abc", artifactSetSha256: "" }, instructions: ["x"] },
    });
    expect(evaluateRcGate(partial, sha).blockers).toContain("lastSafeRelease record incomplete (commit or artifact digest)");
  });

  it("Negative test: a mismatching artifact hash blocks distribution", () => {
    const tampered = artifacts().map((a) => (a.path.endsWith("app.js") ? { ...a, sha256: sha("evil") } : a));
    const accepted = manifest({
      acceptance: { testerRef: "tester-synthetic", acceptedAt: "2026-12-20T00:00:00.000Z", sourceTreeSha256: TREE, artifactSetSha256: manifest().artifactSetSha256 },
    });
    const result = evaluateDistribution(accepted, { sourceTreeSha256: TREE, artifacts: tampered }, sha);
    expect(result.gate).toBe("BLOCKED");
    expect(result.blockers).toContain("hash mismatch: apps/web/dist/assets/app.js");
    expect(result.acceptanceValid).toBe(false);
  });

  it("missing and unexpected artifacts block distribution", () => {
    const observed = [...artifacts().slice(1), { path: "apps/web/dist/extra.js", sha256: sha("x"), bytes: 1 }];
    const result = evaluateDistribution(manifest(), { sourceTreeSha256: TREE, artifacts: observed }, sha);
    expect(result.blockers).toContain("artifact missing: apps/web/dist/index.html");
    expect(result.blockers).toContain("unexpected artifact: apps/web/dist/extra.js");
  });

  it("Acceptance: a later source change invalidates acceptance of the binaries", () => {
    const m = manifest({
      acceptance: { testerRef: "tester-synthetic", acceptedAt: "2026-12-20T00:00:00.000Z", sourceTreeSha256: TREE, artifactSetSha256: manifest().artifactSetSha256 },
    });
    const same = evaluateDistribution(m, { sourceTreeSha256: TREE, artifacts: artifacts() }, sha);
    expect(same).toEqual({ gate: "OPEN", blockers: [], acceptanceValid: true });
    const changed = evaluateDistribution(m, { sourceTreeSha256: sha("tree-v2"), artifacts: artifacts() }, sha);
    expect(changed.gate).toBe("BLOCKED");
    expect(changed.acceptanceValid).toBe(false);
    expect(changed.blockers).toContain("source changed since the candidate was built: binary acceptance is void");
  });

  it("without independent tester acceptance distribution stays BLOCKED even when the RC is OPEN", () => {
    const result = evaluateDistribution(manifest(), { sourceTreeSha256: TREE, artifacts: artifacts() }, sha);
    expect(evaluateRcGate(manifest(), sha).gate).toBe("OPEN");
    expect(result.gate).toBe("BLOCKED");
    expect(result.blockers.join("\n")).toContain("independent tester acceptance missing");
  });

  it("acceptance bound to another artifact set does not count", () => {
    const m = manifest({
      acceptance: { testerRef: "t", acceptedAt: "2026-12-20T00:00:00.000Z", sourceTreeSha256: TREE, artifactSetSha256: sha("older build") },
    });
    const result = evaluateDistribution(m, { sourceTreeSha256: TREE, artifacts: artifacts() }, sha);
    expect(result.acceptanceValid).toBe(false);
    expect(result.blockers).toContain("independent tester acceptance refers to a different source or artifact set");
  });
});
