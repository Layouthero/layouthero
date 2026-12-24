import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PF25_REAL_SUITE_ID,
  buildPerfFixtureDocument,
  runRealRegression,
  wasmHasSlowdownExport,
} from "./perfRegressionReal.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const prodWasm = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
// Built with `--features perf-slowdown` (see docs/production-plan/evidence/PF25/README.md).
const slowWasm = path.join(repo, "target/pf25-slowdown/lh_adapter_slow.wasm");
const wasmReady = fs.existsSync(prodWasm) && fs.existsSync(slowWasm);
// CI builds both artifacts: fail there, never skip.
const withWasm = wasmReady || process.env.CI ? describe : describe.skip;

withWasm("PF25 regression detector on the real wasm renderer", () => {
  it("production wasm has no slowdown code; the test build does", async () => {
    expect(fs.existsSync(prodWasm), `missing ${prodWasm}`).toBe(true);
    expect(fs.existsSync(slowWasm), `missing ${slowWasm}`).toBe(true);
    expect(await wasmHasSlowdownExport(new Uint8Array(fs.readFileSync(prodWasm)))).toBe(false);
    expect(await wasmHasSlowdownExport(new Uint8Array(fs.readFileSync(slowWasm)))).toBe(true);
  });

  it("flags the slowed build on the raster stage and passes an unmodified build", async () => {
    const prod = new Uint8Array(fs.readFileSync(prodWasm));
    const slow = new Uint8Array(fs.readFileSync(slowWasm));
    const report = await runRealRegression(
      { baseline: prod, candidate: prod, slowed: slow },
      {
        document: buildPerfFixtureDocument({ nodes: 300 }),
        width: 640,
        height: 400,
        frames: 7,
        warmup: 2,
        rounds: 5,
        factor: 2,
        identity: { hardwareClass: "vitest-node", browserVersion: `node-${process.version}`, suiteId: PF25_REAL_SUITE_ID },
        loadAvg1m: () => os.loadavg()[0] ?? 0,
      },
    );
    // Unmodified build, same bytes as the baseline: no regression.
    expect(report.candidateDecision, JSON.stringify(report)).toMatchObject({ verdict: "pass" });
    // Slowed build: the stage that carries the injected work is named, and layout is not blamed.
    expect(report.slowedDecision, JSON.stringify(report)).toMatchObject({ verdict: "fail", stage: "raster" });
    expect(report.slowed.stages.layout!).toBeLessThanOrEqual(report.limits.stages.layout!);
  }, 120_000);
});
