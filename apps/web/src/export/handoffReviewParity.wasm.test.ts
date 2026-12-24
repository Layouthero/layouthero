/**
 * @vitest-environment node
 * The Deliver handoff report and Review give the same findings (real lh_adapter.wasm).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { auditDocument, createScopedReview, scopedReviewReport, type QualityIssue } from "@layouthero/quality";
import { collectAuditOptions } from "../canvas/auditInputs.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { buildExportBundle } from "./exportBundle.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const open = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

function node(id: string, kind: Node["kind"], parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [2000, 2000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  };
}

// Two texts authored on the same spot in a column (only the engine knows they do not collide) and an unknown image.
function document(): Document {
  const text = { characters: "Hello", font_id: "inter-regular-4.0", font_size: 14 };
  const paint = { kind: "solid", r: 200, g: 200, b: 200, a: 255 } as const;
  const layout: Node["layout"] = { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
        pages: [{ id: parseId("page"), name: "P", ordered_root_ids: [parseId("root")], nodes: [
          node("root", "frame", null, ["one", "two", "photo"], { layout, geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 } }),
          node("one", "text", "root", [], { text, paint }),
          node("two", "text", "root", [], { text, paint }),
          node("photo", "image", "root", [], { asset_ref: "a".repeat(64) }),
        ] }],
      },
      tokens: [], components: [],
    },
  }).getDocument();
}

const sorted = (issues: readonly QualityIssue[]) =>
  issues.map((issue) => `${issue.ruleId}:${issue.severity}:${issue.nodeId?.value ?? ""}:${issue.message}`).sort();
const session = { listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) } as never;

withWasm("Deliver report == Review findings", () => {
  it("uses the engine layout and the known assets", async () => {
    const doc = document();
    const review = scopedReviewReport(createScopedReview(doc, await collectAuditOptions(doc, [], open)), doc);
    const built = await buildExportBundle(doc, session, open);
    if (!built.ok) throw new Error(built.error);
    const report = JSON.parse(built.value.files.find((file) => file.path.startsWith("handoff-"))!.text!) as { qualityReport: { issues: QualityIssue[] } };
    expect(sorted(report.qualityReport.issues)).toEqual(sorted(review.issues));
    expect(review.issues.length).toBeGreaterThan(0);
    // The old inputs (no engine, no asset list) judge this document differently, so equality above means something.
    expect(sorted(auditDocument(doc).issues)).not.toEqual(sorted(review.issues));
    expect(sorted(auditDocument(doc, { assetHashes: [] }).issues)).not.toEqual(sorted(review.issues));
  }, 120_000);

  it("falls back like Review when the engine cannot open", async () => {
    const doc = document();
    const broken = async () => {
      throw new Error("no wasm");
    };
    const built = await buildExportBundle(doc, session, broken);
    if (!built.ok) throw new Error(built.error);
    const report = JSON.parse(built.value.files.find((file) => file.path.startsWith("handoff-"))!.text!) as { qualityReport: { issues: QualityIssue[] } };
    expect(sorted(report.qualityReport.issues)).toEqual(sorted(auditDocument(doc, await collectAuditOptions(doc, [], broken)).issues));
  }, 120_000);
});
