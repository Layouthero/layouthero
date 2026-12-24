import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import {
  QualityDismissalRegistry,
  auditDocument,
  defaultOptions,
  makeEvidence,
  type QualityIssue,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
// Committed C4-01 evidence is regenerated only on request (C4_01_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C4_01_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C4-01")
    : path.join(os.tmpdir(), "layouthero-c4-01");

function node(id: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? id,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [1000, 1000],
    paint: overrides.paint ?? { kind: "solid", r: 10, g: 10, b: 10, a: 255 },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
    token_bindings: overrides.token_bindings,
  };
}

function doc(nodes: Node[], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-c401"),
      project_id: parseId("proj-c401"),
      title: "C4-01 rule fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
    ...extra,
  };
}

describe("C4-01 deterministic quality rule set", () => {
  it("emits stable rule IDs, severity, safe fix preview and evidence for seeded defects", () => {
    const text = (id: string, x: number, y: number, parent_id?: string): Node =>
      node(id, {
        kind: "text",
        text: { characters: "Hello", style: { font_family: "Inter", font_size: 16, font_weight: 400, line_height: 1.2, letter_spacing: 0, text_align: "left" } } as never,
        geometry: { x, y, width: 80, height: 20, rotation: 0 },
        paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
        parent_id: parent_id ? parseId(parent_id) : null,
      });
    const parent = node("frame-1", {
      kind: "frame",
      layout: { kind: "row", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } },
      geometry: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      children: [parseId("clip-1")],
    });
    const clip = node("clip-1", {
      kind: "rect",
      parent_id: parseId("frame-1"),
      geometry: { x: 80, y: 0, width: 60, height: 20, rotation: 0 },
    });
    const nodes = [
      parent,
      clip,
      text("t1", 10, 10),
      text("t2", 20, 14),
      node("btn-1", { semantic_role: "button", name: " ", text: null }),
      node("low-contrast", {
        kind: "text",
        text: { characters: "Low contrast", font_size: 14, font_id: "inter-regular-4.0" },
        geometry: { x: 0, y: 100, width: 80, height: 30, rotation: 0 },
        paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
      }),
      node("asset-node", { asset_ref: "sha256:deadbeef" }),
      node("unresolved-token", { token_bindings: { fill: parseId("missing-token") } as never }),
    ];
    const document = doc(nodes, {
      tokens: [],
      components: [
        {
          id: parseId("comp-btn"),
          name: "Button",
          variant_axes: [{ name: "tone", values: ["primary", "secondary"] }],
          variants: [{ id: parseId("comp-btn-primary"), name: "primary", combination: { tone: "primary" }, node_ids: [] }],
        } as never,
      ],
    });

    const report = auditDocument(document, { assetHashes: [] });
    expect(report.passed).toBe(false);
    const ruleIds = new Set(report.issues.map((issue) => issue.ruleId));
    for (const expected of [
      "CONTRAST_LOW",
      "TOKEN_UNRESOLVED",
      "MISSING_ASSET",
      "TEXT_OVERLAP",
      "TEXT_CLIPPED",
      "COMPONENT_MISSING_STATES",
      "KEYBOARD_PATH_MISSING",
    ]) {
      expect(ruleIds.has(expected as never)).toBe(true);
    }
    const evidence = makeEvidence({ revision: document.manifest.revision, document });
    for (const issue of report.issues) {
      expect(issue.message.length).toBeGreaterThan(0);
      expect(["error", "warning", "info"]).toContain(issue.severity);
      expect(issue.evidence.snapshotHash).toBe(evidence.snapshotHash);
      if (issue.ruleId !== "CONTRAST_LOW") {
        expect(issue.fix?.safe).toBe(true);
        expect(issue.fix?.description.length).toBeGreaterThan(0);
      }
    }
    const overlap = report.issues.find((issue) => issue.ruleId === "TEXT_OVERLAP");
    expect(overlap?.nodeIds?.map((id) => id.value).sort()).toEqual(["t1", "t2"]);
    expect(overlap?.fix?.safe).toBe(true);
  });

  it("is deterministic and tracks false-positive dismissals per snapshot", () => {
    const document = doc([
      node("asset-node", { asset_ref: "sha256:deadbeef", geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 } }),
    ]);
    const evidence = makeEvidence({ revision: document.manifest.revision, document });
    const a = auditDocument(document, { assetHashes: [] });
    const b = auditDocument(document, { assetHashes: [] });
    expect(JSON.stringify({ ...a, generatedAt: "" })).toBe(JSON.stringify({ ...b, generatedAt: "" }));
    const issue = a.issues.find((item) => item.ruleId === "MISSING_ASSET")!;
    const registry = new QualityDismissalRegistry();
    expect(registry.isDismissed(issue)).toBe(false);
    const record = registry.dismiss(issue, "asset is injected by host runtime", "owner-1");
    expect(record.ruleId).toBe("MISSING_ASSET");
    expect(record.snapshotHash).toBe(evidence.snapshotHash);
    expect(registry.isDismissed(issue)).toBe(true);
    expect(registry.list()).toHaveLength(1);
    const nextRevision = auditDocument(
      { ...document, manifest: { ...document.manifest, revision: 2 } },
      { assetHashes: [] },
    );
    const nextIssue = nextRevision.issues.find((item) => item.ruleId === "MISSING_ASSET")!;
    expect(registry.isDismissed(nextIssue)).toBe(false);
  });

  it("writes evidence report with rule catalog", () => {
    const document = doc([
      node("asset-node", { asset_ref: "sha256:deadbeef", geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 } }),
    ]);
    const report = auditDocument(document, { assetHashes: [] });
    const issue: QualityIssue = report.issues.find((item) => item.ruleId === "MISSING_ASSET")!;
    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(
      path.join(evidenceDir, "rule-report.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c4-01-quality-v1",
          deterministic: true,
          ruleVersion: report.ruleVersion,
          defaultOptions: defaultOptions(),
          ruleCatalog: [
            "OVERFLOW_HORIZONTAL",
            "OVERFLOW_VERTICAL",
            "OVERFLOW_BOTH",
            "FILL_IN_HUG_PARENT",
            "INVALID_CONSTRAINT",
            "CHILD_MIN_EXCEEDS_CONTAINER",
            "PADDING_EXCEEDS_SIZE",
            "CONTRAST_LOW",
            "TOKEN_ALIAS_CYCLE",
            "TOKEN_UNKNOWN_ALIAS",
            "TOKEN_UNRESOLVED",
            "MISSING_ASSET",
            "TEXT_OVERLAP",
            "TEXT_CLIPPED",
            "COMPONENT_MISSING_STATES",
            "KEYBOARD_PATH_MISSING",
            "WIDTH_INVALID",
            "COORDINATE_OUT_OF_BOUNDS",
          ],
          evidence: { revision: issue.evidence.revision, snapshotHash: issue.evidence.snapshotHash },
          sampleIssue: { ruleId: issue.ruleId, severity: issue.severity, fix: issue.fix },
          dismissalTracking: {
            key: "ruleId + nodeKey",
            snapshotScoped: true,
            fields: ["ruleId", "nodeKey", "reason", "actor", "dismissedAt", "snapshotHash", "revision"],
          },
          limitations: ["Text overlap uses node geometry, not rendered glyph metrics."],
        },
        null,
        2,
      )}\n`,
    );
  });
});
