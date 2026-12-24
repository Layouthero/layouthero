/**
 * @vitest-environment node
 *
 * M2-01.01 / M2-01.02 — the literal acceptance numbers in the real lh_adapter.wasm, on the same
 * fixture and layout hash as `benchmarks/native/cli/tests/m2_01_acceptance.rs` (native CLI), and
 * the hierarchy cycle through the editor's command path.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, parseId, toJson } from "@layouthero/core";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixtures = path.join(repoDir, "benchmarks/native/adapter/fixtures");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const load = () => fromJson(fs.readFileSync(path.join(fixtures, "m2-01-acceptance.json"), "utf8"));

withWasm("M2-01 literal layout cases", () => {
  it("gives 100 px on the main axis and a 200 px Fill child, with the CLI's layout hash", async () => {
    const expected = JSON.parse(fs.readFileSync(path.join(fixtures, "m2-01-acceptance.expected.json"), "utf8"));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(load(), 320, 400);
      const box = (id: string) => scene.nodes.find((node) => node.id === id)!;
      expect(box("row3").width).toBe(100);
      expect(box("col3").height).toBe(100);
      expect(box("filler").width).toBe(200);
      expect(scene.layoutContentHash).toBe(expected.layoutContentHash);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

describe("M2-01.02 a hierarchy cycle", () => {
  it("returns an error and writes nothing", () => {
    const store = new DocumentStore({ document: load() });
    const before = toJson(store.getDocument());
    const result = applyCanvasCommand(store, {
      expected_revision: store.getRevision(),
      operations: [{ kind: "MoveNode", id: parseId("stack"), parent_id: parseId("row3"), index: 0 }],
    });
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(toJson(store.getDocument())).toBe(before);
    expect(store.getRevision()).toBe(1);
  });
});
