/**
 * @vitest-environment node
 *
 * Parity on the real WASM engine: cooperative async layout projection and scoped review
 * produce the exact same findings in the same order and content as the synchronous path
 * across every starter kit fixture.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createScopedReview, createScopedReviewAsync, scopedReviewReport } from "@layouthero/quality";
import { collectAuditOptions, collectAuditOptionsAsync } from "../canvas/auditInputs.ts";
import { ALL_KITS, instantiateStarterKit } from "../kits/starterKits.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

withWasm("Review async audit parity on starter kits", () => {
  it.each(ALL_KITS.map((kit) => kit.id))("%s yields identical findings list in async mode", async (kitId) => {
    const wasmBytes = new Uint8Array(fs.readFileSync(wasmPath));
    const open = () => openCanvasRenderer(wasmBytes);
    const document = instantiateStarterKit(kitId, `Parity ${kitId}`);

    const syncOptions = await collectAuditOptions(document, [], open);
    const syncScoped = createScopedReview(document, syncOptions);
    const syncReport = scopedReviewReport(syncScoped, document);

    let pauses = 0;
    const asyncOptions = await collectAuditOptionsAsync(document, [], open, {
      measureBatch: 4,
      pause: async () => {
        pauses += 1;
      },
    });
    const asyncScoped = await createScopedReviewAsync(document, asyncOptions, {
      nodeBatch: 8,
      pause: async () => {
        pauses += 1;
      },
    });
    const asyncReport = scopedReviewReport(asyncScoped, document);

    expect(pauses).toBeGreaterThan(5);
    expect(asyncOptions.layoutProjections).toEqual(syncOptions.layoutProjections);
    expect(asyncScoped).toEqual(syncScoped);
    expect(asyncReport.issues).toEqual(syncReport.issues);
    expect(asyncReport.passed).toBe(syncReport.passed);
  }, 60_000);
});
