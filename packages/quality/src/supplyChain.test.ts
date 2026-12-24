// SE13 — supply chain: acceptance (clean build reproduces the inventory;
// every drift has reason+owner) and negative probe (checksum mismatch blocks
// publication).
import { describe, expect, it } from "vitest";
import {
  RELEASE_TOOL_PINS,
  annotateDrift,
  diffInventory,
  evaluateSupplyChainGate,
  verifyArtifactChecksums,
  verifyLockfilePins,
  verifyReleaseToolPins,
} from "./supplyChain";
import { parseCargoLock, parsePnpmLock } from "./provenance";

const LOCK_OK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      clsx:
        specifier: ^2.1.1
        version: 2.1.1

packages:

  clsx@2.1.1:
    resolution: {integrity: sha512-abc==}

snapshots:

  clsx@2.1.1: {}
`;

const LOCK_MISSING_PIN = LOCK_OK.replace("resolution: {integrity: sha512-abc==}", "resolution: {}");

const CARGO_OK = `version = 4

[[package]]
name = "serde"
version = "1.0.230"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "abc123"

[[package]]
name = "lh-core"
version = "0.1.0"
`;

const CARGO_MISSING_PIN = CARGO_OK.replace('checksum = "abc123"', "");

describe("SE13 lockfile pins", () => {
  it("Acceptance: fully pinned lockfiles pass", () => {
    const result = verifyLockfilePins(parsePnpmLock(LOCK_OK), parseCargoLock(CARGO_OK));
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("Negative test: missing integrity/checksum is reported", () => {
    const npm = verifyLockfilePins(parsePnpmLock(LOCK_MISSING_PIN), parseCargoLock(CARGO_OK));
    expect(npm.ok).toBe(false);
    expect(npm.issues[0]).toMatchObject({ component: "clsx@2.1.1", kind: "npm" });

    const cargo = verifyLockfilePins(parsePnpmLock(LOCK_OK), parseCargoLock(CARGO_MISSING_PIN));
    expect(cargo.ok).toBe(false);
    expect(cargo.issues[0]).toMatchObject({ component: "serde@1.0.230", kind: "crate" });
    // Workspace crates (no source) need no registry checksum.
    expect(cargo.issues.some((issue) => issue.component === "lh-core@0.1.0")).toBe(false);
  });
});

describe("SE13 artifact checksums", () => {
  const expected = [
    { path: "dist/index.html", sha256: "aaa" },
    { path: "dist/app.js", sha256: "bbb" },
  ];

  it("Acceptance: matching checksums pass", () => {
    const result = verifyArtifactChecksums(expected, [
      { path: "dist/index.html", sha256: "aaa" },
      { path: "dist/app.js", sha256: "bbb" },
    ]);
    expect(result.ok).toBe(true);
  });

  it("Negative test: a mismatched checksum blocks publication", () => {
    const result = verifyArtifactChecksums(expected, [
      { path: "dist/index.html", sha256: "aaa" },
      { path: "dist/app.js", sha256: "TAMPERED" },
    ]);
    expect(result.ok).toBe(false);
    expect(result.mismatches).toEqual([{ path: "dist/app.js", expected: "bbb", actual: "TAMPERED" }]);
    const gate = evaluateSupplyChainGate({ pinsOk: true, checksumsOk: result.ok, toolsPinned: true, drift: [] });
    expect(gate.gate).toBe("BLOCKED");
    expect(gate.problems).toContain("artifact checksum mismatch");
  });

  it("missing or unexpected artifacts fail verification", () => {
    const missing = verifyArtifactChecksums(expected, [{ path: "dist/index.html", sha256: "aaa" }]);
    expect(missing.ok).toBe(false);
    expect(missing.missing).toEqual(["dist/app.js"]);

    const extra = verifyArtifactChecksums(expected, [
      ...expected,
      { path: "dist/injected.js", sha256: "ccc" },
    ]);
    expect(extra.ok).toBe(false);
    expect(extra.unexpected).toEqual(["dist/injected.js"]);
  });
});

describe("SE13 inventory drift", () => {
  const baseline = [
    { id: "pkg:npm/clsx@2.1.1", version: "2.1.1" },
    { id: "pkg:cargo/serde@1.0.230", version: "1.0.230" },
  ];

  it("Acceptance: identical inventory reproduces with zero drift", () => {
    expect(diffInventory(baseline, [...baseline])).toEqual([]);
    const gate = evaluateSupplyChainGate({ pinsOk: true, checksumsOk: true, toolsPinned: true, drift: [] });
    expect(gate.gate).toBe("OPEN");
  });

  it("detects added, removed and version-changed components", () => {
    const current = [
      { id: "pkg:npm/clsx@2.1.1", version: "2.1.1" },
      { id: "pkg:cargo/serde@1.0.231", version: "1.0.231" },
      { id: "pkg:npm/new-dep@1.0.0", version: "1.0.0" },
    ];
    const drift = diffInventory(baseline, current);
    expect(drift.map((d) => `${d.change}:${d.id}`)).toEqual([
      "version-changed:pkg:cargo/serde@1.0.231",
      "added:pkg:npm/new-dep@1.0.0",
    ]);
    expect(drift[0]!.from).toBe("1.0.230");
    expect(drift[0]!.to).toBe("1.0.231");
  });

  it("Negative test: unexplained drift blocks; reason+owner opens the gate", () => {
    const current = [...baseline, { id: "pkg:npm/new-dep@1.0.0", version: "1.0.0" }];
    const drift = diffInventory(baseline, current);

    const blocked = evaluateSupplyChainGate({ pinsOk: true, checksumsOk: true, toolsPinned: true, drift });
    expect(blocked.gate).toBe("BLOCKED");
    expect(blocked.problems.some((p) => p.includes("unexplained inventory drift"))).toBe(true);

    const annotated = annotateDrift(drift, {
      "pkg:npm/new-dep@1.0.0": { reason: "needed for feature X, license MIT reviewed", owner: "whereapp" },
    });
    const open = evaluateSupplyChainGate({ pinsOk: true, checksumsOk: true, toolsPinned: true, drift: annotated });
    expect(open.gate).toBe("OPEN");

    // Owner without reason (or vice versa) is still unexplained.
    const partial = annotateDrift(drift, {
      "pkg:npm/new-dep@1.0.0": { reason: "", owner: "whereapp" },
    });
    expect(evaluateSupplyChainGate({ pinsOk: true, checksumsOk: true, toolsPinned: true, drift: partial }).gate).toBe("BLOCKED");
  });
});

describe("SE13 release tool pins", () => {
  it("Acceptance: pinned toolchain passes", () => {
    const result = verifyReleaseToolPins({ pnpm: "9.15.0", node: "22", cargoAudit: "0.23.0" });
    expect(result.ok).toBe(true);
    expect(RELEASE_TOOL_PINS.pnpm).toBe("9.15.0");
  });

  it("Negative test: drifted tool versions are reported", () => {
    const result = verifyReleaseToolPins({ pnpm: "9.14.0", node: "22", cargoAudit: "0.23.0" });
    expect(result.ok).toBe(false);
    expect(result.issues[0]).toContain("pnpm");
    const gate = evaluateSupplyChainGate({ pinsOk: true, checksumsOk: true, toolsPinned: false, drift: [] });
    expect(gate.gate).toBe("BLOCKED");
  });
});
