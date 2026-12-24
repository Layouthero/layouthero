// SE13 — supply-chain verification protocol (real data).
// Checks: lockfile pins, release tool pins, the package against a second build of the same sources,
// inventory drift vs the approved baseline, and clean-build inventory
// reproduction (regenerates the SE01 register and compares component sets).
// Writes docs/production-plan/evidence/SE13/verification-protocol.json.
//
// Run: node scripts/se13/verify-supply-chain.mjs   (after pnpm run build)
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  verifyLockfilePins,
  verifyArtifactChecksums,
  verifyReleaseToolPins,
  diffInventory,
  annotateDrift,
  evaluateSupplyChainGate,
} from "../../packages/quality/src/supplyChain";
import { parsePnpmLock, parseCargoLock } from "../../packages/quality/src/provenance";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
// Committed SE13 evidence is regenerated only on request (SE13_WRITE=1): a normal run writes to a
// temp dir, because timestamps and durations differ on every run.
// Baselines in docs/security are always READ from the committed copy; recording a new baseline
// writes to the temp dir unless SE13_WRITE=1.
const WRITE = process.env.SE13_WRITE === "1";
const EVIDENCE_DIR = WRITE ? join(ROOT, "docs/production-plan/evidence/SE13") : join(tmpdir(), "layouthero-se13");
const SECURITY_DIR = join(ROOT, "docs/security");
const SECURITY_WRITE_DIR = WRITE ? SECURITY_DIR : join(tmpdir(), "layouthero-se13-security");
const DIST = join(ROOT, "apps/web/dist");
const ENGINE = "apps/web/dist/lh_adapter.wasm";
const BUILD_INPUTS = ["apps/web", "packages", "package.json", "pnpm-lock.yaml", "benchmarks/native", "Cargo.toml", "Cargo.lock", "rust-toolchain.toml"];
// The recorded list belongs to one state of the sources and one kind of machine. A release asks for it (SE13_RELEASE=1);
// between releases it is only compared when it applies, and the protocol says whether it did.
const RELEASE = process.env.SE13_RELEASE === "1";
const HOST = `${process.platform}-${process.arch}`;
function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Every file of a built app, the engine included, under the path it has in the package. */
function checksumsOf(dir: string): Array<{ path: string; sha256: string }> {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((full) => ({ path: join("apps/web/dist", relative(dir, full)), sha256: sha256(readFileSync(full)) }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

/** Builds the app from the sources once more, into an empty folder: what the package must be equal to. */
function buildAgain(outDir: string): void {
  // Vitest sets both; with them the build would not be the one that is shipped.
  const { VITEST: _vitest, NODE_ENV: _env, ...env } = process.env;
  const built = spawnSync("pnpm", ["--filter", "web", "exec", "vite", "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"], {
    cwd: ROOT,
    encoding: "utf8",
    env,
  });
  if (built.status !== 0) throw new Error(`second build failed: ${built.stderr || built.stdout}`);
}

// SHA-256 over the paths and on-disk contents of tracked build inputs.
function buildInputFingerprint(): string {
  const listed = spawnSync("git", ["ls-files", "-z", "--", ...BUILD_INPUTS], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const hash = createHash("sha256");
  for (const path of listed.stdout.split("\0").filter(Boolean).sort()) {
    const full = join(ROOT, path);
    if (!existsSync(full)) continue;
    hash.update(path).update("\0").update(readFileSync(full)).update("\0");
  }
  return hash.digest("hex");
}

function currentInventory() {
  const pnpmLock = parsePnpmLock(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8"));
  const cargoLock = parseCargoLock(readFileSync(join(ROOT, "Cargo.lock"), "utf8"));
  const items = [
    ...pnpmLock.packages.map((pkg) => ({ id: `pkg:npm/${pkg.name}@${pkg.version}`, version: pkg.version })),
    ...cargoLock.map((pkg) => ({ id: `pkg:cargo/${pkg.name}@${pkg.version}`, version: pkg.version })),
  ];
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { pnpmLock, cargoLock, items };
}

describe("SE13 supply-chain verification protocol", () => {
  it("verifies pins, tools, checksums, drift and clean-build reproduction", { timeout: 300_000 }, () => {
    const { pnpmLock, cargoLock, items } = currentInventory();
    const pins = verifyLockfilePins(pnpmLock, cargoLock);

    // Release tool pins from the actual configuration.
    const rootManifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const ciYml = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
    const pnpmPin = String(rootManifest.packageManager ?? "").split("@")[1];
    const nodePin = /NODE_VERSION:\s*"(\d+)"/.exec(ciYml)?.[1];
    const auditPin = /cargo install cargo-audit --version ([0-9.]+)/.exec(ciYml)?.[1];
    const tools = verifyReleaseToolPins({ pnpm: pnpmPin, node: nodePin, cargoAudit: auditPin });

    // The package against a second build of the same sources. The expected sums never come from the files that are
    // checked: an old package, a changed or added file and another engine are all differences.
    if (!existsSync(DIST)) throw new Error("apps/web/dist missing — run pnpm run build first");
    const again = mkdtempSync(join(tmpdir(), "layouthero-se13-build-"));
    const actual = checksumsOf(DIST);
    let rebuilt: ReturnType<typeof checksumsOf>;
    try {
      buildAgain(again);
      rebuilt = checksumsOf(again);
    } finally {
      rmSync(again, { recursive: true, force: true });
    }
    expect(actual.map((file) => file.path), "the engine is in the package").toContain(ENGINE);
    const checksums = verifyArtifactChecksums(rebuilt, actual);

    const sourceFingerprint = buildInputFingerprint();
    const checksumFile = join(SECURITY_DIR, "artifact-checksums.json");
    const recorded = existsSync(checksumFile) ? JSON.parse(readFileSync(checksumFile, "utf8")) : null;
    const listApplies = recorded?.sourceFingerprint === sourceFingerprint && recorded.host === HOST;
    const list = listApplies ? verifyArtifactChecksums(recorded.artifacts, actual) : null;
    const listOk = list ? list.ok : !RELEASE;
    mkdirSync(SECURITY_WRITE_DIR, { recursive: true });
    if (!listApplies && checksums.ok) {
      writeFileSync(
        join(SECURITY_WRITE_DIR, "artifact-checksums.json"),
        JSON.stringify({ schema: "layouthero-artifact-checksums/3", sourceFingerprint, host: HOST, artifacts: actual }, null, 2) + "\n",
      );
    }

    // Inventory drift vs the approved baseline (recorded only with SE13_WRITE=1).
    const baselineFile = join(SECURITY_DIR, "approved-dependency-set.json");
    let driftBaselineCreated = false;
    let baseline = items;
    if (existsSync(baselineFile)) {
      baseline = JSON.parse(readFileSync(baselineFile, "utf8")).items;
    } else {
      if (!WRITE) throw new Error("docs/security/approved-dependency-set.json is missing: without it nothing is compared");
      writeFileSync(
        join(SECURITY_WRITE_DIR, "approved-dependency-set.json"),
        JSON.stringify(
          {
            schema: "layouthero-approved-dependency-set/1",
            note: "Engineering baseline recorded by SE13; maintainer approval of the set is OPEN.",
            owner: "whereapp",
            reason: "initial SE13 baseline from pnpm-lock.yaml + Cargo.lock",
            items,
          },
          null,
          2,
        ) + "\n",
      );
      driftBaselineCreated = true;
    }
    const annotationsFile = join(SECURITY_DIR, "drift-annotations.json");
    const annotations = existsSync(annotationsFile)
      ? JSON.parse(readFileSync(annotationsFile, "utf8")).annotations ?? {}
      : {};
    const drift = annotateDrift(diffInventory(baseline, items), annotations);

    // Clean-build reproduction: regenerate the SE01 register and compare the
    // component set with the committed register (timestamps excluded).
    const registerPath = join(SECURITY_DIR, "provenance-register.json");
    const committedRaw = readFileSync(registerPath, "utf8");
    const committedRegister = JSON.parse(committedRaw);
    // Regenerate into a temp dir (--out-dir): the script also rewrites distribution-manifest.json
    // with a new timestamp/base commit, which must not dirty the tracked docs/security copy.
    const regenDir = mkdtempSync(join(tmpdir(), "layouthero-se13-regen-"));
    const regen = spawnSync("node", ["scripts/se01/build-provenance.mts", "--out-dir", regenDir], { cwd: ROOT, encoding: "utf8" });
    expect(regen.status).toBe(0);
    const regeneratedRegister = JSON.parse(readFileSync(join(regenDir, "provenance-register.json"), "utf8"));
    const committedIds = committedRegister.entries.map((e: { id: string }) => e.id).sort();
    const regeneratedIds = regeneratedRegister.entries.map((e: { id: string }) => e.id).sort();
    const inventoryReproduced = JSON.stringify(committedIds) === JSON.stringify(regeneratedIds);
    rmSync(regenDir, { recursive: true, force: true });

    const gate = evaluateSupplyChainGate({
      pinsOk: pins.ok,
      checksumsOk: checksums.ok && listOk,
      toolsPinned: tools.ok,
      drift,
    });

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    const protocol = {
      schema: "layouthero-se13-verification-protocol/2",
      generatedAt: new Date().toISOString(),
      pins: { ok: pins.ok, issues: pins.issues, npmPackages: pnpmLock.packages.length, crates: cargoLock.length },
      tools: { ok: tools.ok, issues: tools.issues, actual: { pnpm: pnpmPin, node: nodePin, cargoAudit: auditPin } },
      checksums: {
        ok: checksums.ok,
        comparedWith: "a second build of the same sources on this machine",
        sourceFingerprint,
        artifacts: actual.length,
        engine: actual.find((file) => file.path === ENGINE)?.sha256,
        // The second build takes the compiled engine as it is; the job compiles it from these sources just before.
        engineCompiledAgain: false,
        mismatches: checksums.mismatches,
        missing: checksums.missing,
        unexpected: checksums.unexpected,
        recordedList: { applies: listApplies, required: RELEASE, ok: list?.ok ?? null, mismatches: list?.mismatches ?? [], missing: list?.missing ?? [], unexpected: list?.unexpected ?? [] },
      },
      drift: { baselineCreated: driftBaselineCreated, entries: drift },
      inventoryReproduced,
      gate,
    };
    writeFileSync(join(EVIDENCE_DIR, "verification-protocol.json"), JSON.stringify(protocol, null, 2) + "\n");
    console.log(`[se13] pins=${pins.ok} tools=${tools.ok} checksums=${checksums.ok} recordedList=${list ? list.ok : "for other sources"} drift=${drift.length} reproduced=${inventoryReproduced} gate=${gate.gate}`);

    expect(pins.ok).toBe(true);
    expect(tools.ok).toBe(true);
    expect(checksums, "the package is what the sources build").toMatchObject({ ok: true, mismatches: [], missing: [], unexpected: [] });
    expect(listOk, RELEASE ? "a release needs the recorded list of these sources: SE13_WRITE=1, then commit it" : "the recorded list").toBe(true);
    expect(inventoryReproduced).toBe(true);
    expect(gate.gate).toBe("OPEN");
  });

  it("a changed engine, an old file and a missing one block the gate", () => {
    const built = checksumsOf(DIST);
    const other = [
      ...built.filter((file) => file.path !== "apps/web/dist/index.html").map((file) => (file.path === ENGINE ? { ...file, sha256: sha256("another engine") } : file)),
      { path: "apps/web/dist/assets/index-old.js", sha256: sha256("old") },
    ];
    const checksums = verifyArtifactChecksums(built, other);
    expect([checksums.mismatches.map((file) => file.path), checksums.missing, checksums.unexpected]).toEqual([
      [ENGINE],
      ["apps/web/dist/index.html"],
      ["apps/web/dist/assets/index-old.js"],
    ]);
    expect(evaluateSupplyChainGate({ pinsOk: true, checksumsOk: checksums.ok, toolsPinned: true, drift: [] }).gate).toBe("BLOCKED");
  });
});
