/**
 * @vitest-environment node
 * UX10: engine-computed boxes at 320/390/768/1440 feed the quality rules (real lh_adapter.wasm).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson } from "@layouthero/core";
import { auditDocument } from "@layouthero/quality";
import { projectLayoutBoxes } from "./layoutProjections.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = path.join(repoDir, "docs/production-plan/evidence/M2-01-PF01/nested-fill-fixture.json");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

withWasm("projectLayoutBoxes (real wasm)", () => {
  it("returns PF01 nested Fill boxes per width and the audit reports no clipping", async () => {
    const document = fromJson(fs.readFileSync(fixture, "utf8"));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const projections = projectLayoutBoxes(renderer, document);
      expect(projections.map((p) => p.width)).toEqual([320, 390, 768, 1440]);
      // Hand-derived PF01 expectations: child W-32 (x16), grandchild W-56 (x28).
      for (const p of projections) {
        const box = (id: string) => p.boxes.find((b) => b.id === id)!;
        expect(box("root").width).toBeCloseTo(p.width, 1);
        expect(box("fill-child")).toMatchObject({ x: 16, width: expect.closeTo(p.width - 32, 1) });
        expect(box("grandchild")).toMatchObject({ x: 28, width: expect.closeTo(p.width - 56, 1) });
      }
      const issues = auditDocument(document, { layoutProjections: projections }).issues;
      expect(issues.filter((i) => ["TEXT_CLIPPED", "TEXT_OVERLAP", "OVERFLOW_HORIZONTAL", "OVERFLOW_BOTH"].includes(i.ruleId))).toEqual([]);
    } finally {
      renderer.dispose();
    }
  });
});
