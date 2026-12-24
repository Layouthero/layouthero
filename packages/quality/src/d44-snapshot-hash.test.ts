// D44: snapshotHash must be a real SHA-256 labelled "sha256:"; legacy "sha1:" values
// (32-bit rolling hash) stay readable but are stale-compare only.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson, parseId, type Document } from "@layouthero/core";
import {
  QualityDismissalRegistry,
  auditDocument,
  isLegacySnapshotHash,
  makeEvidence,
  snapshotHashesMatch,
} from "./index";

function docWithMissingAsset(): Document {
  const node = {
    id: parseId("n1"), kind: "rect", name: "n1", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: "sha256:deadbeef", component_ref: null, overrides: {}, semantic_role: null, text: null,
  };
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p1", nodes: [node], ordered_root_ids: [parseId("n1")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("D44 snapshot hash", () => {
  it("is the real SHA-256 of the canonical document JSON", () => {
    const d = docWithMissingAsset();
    const expected = createHash("sha256").update(canonicalJson(d)).digest("hex");
    expect(makeEvidence({ revision: 1, document: d }).snapshotHash).toBe(`sha256:${expected}`);
  });

  it("changes when the document changes (no 32-bit collision shortcut)", () => {
    const a = docWithMissingAsset();
    const b = docWithMissingAsset();
    b.manifest.title = "T2";
    expect(makeEvidence({ revision: 1, document: a }).snapshotHash).not.toBe(
      makeEvidence({ revision: 1, document: b }).snapshotHash,
    );
  });

  it("legacy sha1: values never match, even when identical", () => {
    expect(isLegacySnapshotHash("sha1:40e637cb")).toBe(true);
    expect(isLegacySnapshotHash("sha256:" + "0".repeat(64))).toBe(false);
    expect(snapshotHashesMatch("sha1:40e637cb", "sha1:40e637cb")).toBe(false);
    expect(snapshotHashesMatch("sha256:aa", "sha256:aa")).toBe(true);
    expect(snapshotHashesMatch("sha256:aa", "sha256:bb")).toBe(false);
  });

  it("a dismissal recorded under a legacy hash reads as stale", () => {
    const report = auditDocument(docWithMissingAsset(), { assetHashes: [] });
    const issue = report.issues.find((i) => i.ruleId === "MISSING_ASSET")!;
    const registry = new QualityDismissalRegistry();
    registry.dismiss(issue, "reason", "owner");
    expect(registry.isDismissed(issue)).toBe(true);
    const legacyIssue = { ...issue, evidence: { ...issue.evidence, snapshotHash: "sha1:40e637cb" } };
    const legacyRegistry = new QualityDismissalRegistry();
    legacyRegistry.dismiss(legacyIssue, "reason", "owner");
    expect(legacyRegistry.isDismissed(legacyIssue)).toBe(false);
  });
});
