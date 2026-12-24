/**
 * @vitest-environment node
 *
 * X.05 — "fix the spacing in one frame: show the diff, audit again, undo in one step" on the real
 * engine layout (lh_adapter.wasm), with the same audit inputs and projector as the Review view.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, createOwnerActor, DocumentStore, type Document } from "@layouthero/core";
import { auditDocument, buildFixBatch, compareAudits, proposeAutoFix } from "@layouthero/quality";
import { formaOverlap } from "../kits/__fixtures__/formaOverlap.ts";
import { collectAuditOptions } from "./auditInputs.ts";
import { textCollisionProjector } from "./layoutProjections.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const open = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
const audit = async (document: Document) => auditDocument(document, await collectAuditOptions(document, undefined, open));
const layers = (document: Document) => document.manifest.pages[0]!.nodes;

withWasm("auto-fix of a spacing finding (real wasm)", () => {
  it("shows the move, clears the finding on re-audit and is undone in one step", async () => {
    // The Forma screen with its description drawn over a two-line header.
    const document = formaOverlap();
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const before = await audit(store.getDocument());
    const finding = before.issues.find((issue) => issue.ruleId === "TEXT_OVERLAP")!;
    expect(finding).toBeDefined();

    const renderer = await open();
    let fix: ReturnType<typeof proposeAutoFix>;
    try {
      fix = proposeAutoFix(store.getDocument(), finding, { project: textCollisionProjector(renderer) });
    } finally {
      renderer.dispose();
    }
    expect(fix).not.toBeNull();
    expect(fix!.changes).toEqual([
      expect.objectContaining({ nodeId: "go08-forma-desc", property: "position_y", before: "80" }),
    ]);

    const unchanged = canonicalJson(layers(store.getDocument()));
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: buildFixBatch([fix!]).operations,
      actor: createOwnerActor("owner-1"),
    });
    expect(applied).toMatchObject({ ok: true });
    const after = await audit(store.getDocument());
    const comparison = compareAudits(before, after);
    expect(comparison.resolved.map((issue) => issue.ruleId)).toContain("TEXT_OVERLAP");
    expect(comparison.introduced).toEqual([]);
    // Only the one layer moved.
    const moved = layers(store.getDocument()).filter((node, index) => canonicalJson(node) !== canonicalJson(layers(document)[index]));
    expect(moved.map((node) => node.id.value)).toEqual(["go08-forma-desc"]);

    expect(store.undo({ expected_revision: store.getRevision() })).toMatchObject({ ok: true });
    expect(canonicalJson(layers(store.getDocument()))).toBe(unchanged);
  });

  it("offers nothing for a locked layer", async () => {
    const document = formaOverlap();
    layers(document).find((node) => node.id.value === "go08-forma-desc")!.locked = true;
    const finding = (await audit(document)).issues.find((issue) => issue.ruleId === "TEXT_OVERLAP")!;
    const renderer = await open();
    try {
      expect(proposeAutoFix(document, finding, { project: textCollisionProjector(renderer) })).toBeNull();
    } finally {
      renderer.dispose();
    }
  });
});
