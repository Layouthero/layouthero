// AI14 — safe correction for collisions: acceptance checks 320/390/768/1440 px
// with no new collisions and one undo; negative checks a locked layer returns a
// manual step and changes no other layer.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  fromJson,
  parseId,
  type Document,
} from "@layouthero/core";
import {
  applySafeCorrection,
  auditDocument,
  proposeSafeCorrection,
  type CollisionBox,
  type LayoutProjector,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const formaBadPath = path.join(repo, "docs/production-plan/evidence/M2-01.03/forma-bad.json");
const formaExpectedPath = path.join(
  repo,
  "docs/production-plan/evidence/M2-01.03/forma-bad.expected.json",
);
const fontMetricsPath = path.join(repo, "docs/production-plan/evidence/M2-01.03/font-metrics.json");

interface FormaExpected {
  nodes: {
    header: { x: number; y: number; width: number; height: number };
    description: { x: number; y: number; width: number; height: number };
  };
}

interface FontMetrics {
  cssPx: {
    "32": { lineHeight: number };
    "16": { lineHeight: number };
  };
  texts: {
    header: string;
    description: string;
  };
  headerLineCounts: Record<string, number>;
  descriptionLineCounts: Record<string, number>;
}

const metrics = JSON.parse(fs.readFileSync(fontMetricsPath, "utf8")) as FontMetrics;
const formaExpected = JSON.parse(fs.readFileSync(formaExpectedPath, "utf8")) as FormaExpected;

function loadForma(): Document {
  const doc = fromJson(fs.readFileSync(formaBadPath, "utf8"));
  doc.manifest.revision = 1;
  // Raw bad-fixed fixture stores hug heights as 0; apply the verified 390 px
  // measured boxes from forma-bad.expected.json (header 77.4375, description 38.71875).
  for (const page of doc.manifest.pages) {
    for (const node of page.nodes) {
      if (node.id.value === "header") {
        node.geometry = { ...node.geometry, ...formaExpected.nodes.header };
      } else if (node.id.value === "description") {
        node.geometry = { ...node.geometry, ...formaExpected.nodes.description };
      }
    }
  }
  return doc;
}

/** Deterministic projection using the verified Forma line counts per viewport width. */
const formaProjector: LayoutProjector = (document, width) => {
  const boxes: CollisionBox[] = [];
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!node.visible) continue;
      const id = node.id.value;
      if (id === "header") {
        const lines = metrics.headerLineCounts[String(width)] ?? 1;
        boxes.push({
          id,
          x: node.geometry.x,
          y: node.geometry.y,
          width: node.geometry.width,
          height: lines * metrics.cssPx["32"].lineHeight,
        });
      } else if (id === "description") {
        const lines = metrics.descriptionLineCounts[String(width)] ?? 1;
        boxes.push({
          id,
          x: node.geometry.x,
          y: node.geometry.y,
          width: node.geometry.width,
          height: lines * metrics.cssPx["16"].lineHeight,
        });
      } else if (node.text) {
        boxes.push({
          id,
          x: node.geometry.x,
          y: node.geometry.y,
          width: node.geometry.width,
          height: node.geometry.height,
        });
      }
    }
  }
  return boxes;
};

function formaOverlapIssue(document: Document) {
  const report = auditDocument(document);
  const issue = report.issues.find(
    (entry) =>
      entry.ruleId === "TEXT_OVERLAP" &&
      entry.nodeIds?.map((id) => id.value).includes("header") === true,
  );
  expect(issue).toBeDefined();
  expect(issue?.nodeIds?.map((id) => id.value)).toEqual(["header", "description"]);
  return issue!;
}

describe("AI14 — safe correction for collision", () => {
  it("accepts a shift correction and checks 320, 390, 768 and 1440 px with no new collisions and one undo", () => {
    const base = loadForma();
    const issue = formaOverlapIssue(base);
    expect(issue.overlap).toMatchObject({ x: 24, y: 80, width: 342, height: 21.4375 });

    const proposed = proposeSafeCorrection(base, issue, { project: formaProjector });
    expect(proposed.ok).toBe(true);
    if (!proposed.ok) throw new Error(proposed.message);
    const proposal = proposed.proposal;

    expect(proposal.strategy).toBe("shift");
    expect(proposal.gap).toBe(12);
    expect(proposal.operations).toHaveLength(1);
    expect(proposal.operations[0]).toMatchObject({
      kind: "UpdateNode",
      id: parseId("description"),
      patch: { geometry: { y: 152.15625 } },
    });
    // No font-size change and no text change; only the lower node moves.
    const op = proposal.operations[0]!;
    expect(op.kind).toBe("UpdateNode");
    if (op.kind === "UpdateNode") {
      expect(op.patch.text).toBeUndefined();
      expect(op.patch.geometry).toBeDefined();
    }
    expect(proposal.no_text_shrink).toBe(true);
    expect(proposal.change_summary).toMatchObject({
      moved_node_id: "description",
      from_y: 80,
      to_y: 152.15625,
      other_nodes_changed: [],
      text_changes: 0,
      font_size_before: 32,
      font_size_after: 32,
      font_size_unchanged: true,
    });
    expect(proposal.widths_checked).toEqual([320, 390, 768, 1440]);
    expect(proposal.checks).toHaveLength(4);
    for (const check of proposal.checks) {
      expect(check.checked).toBe(true);
      expect(check.projection).toBe("projected");
      expect(check.target_resolved).toBe(true);
      expect(check.collisions).toEqual([]);
      expect(check.new_collisions).toEqual([]);
      expect(check.passed).toBe(true);
    }
    // Required target comes from 320 px (3 lines: 24 + 116.15625 + 12 = 152.15625).
    expect(24 + 3 * metrics.cssPx["32"].lineHeight + 12).toBe(152.15625);
    expect(proposal.no_new_collisions).toBe(true);

    const store = new DocumentStore({
      document: structuredClone(base) as Document,
      defaultActor: createOwnerActor("owner-1"),
    });
    const applied = applySafeCorrection(store, proposal, "owner-1");
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.message);
    expect(applied.revision).toBe(2);
    expect(applied.changed_ids.map((id) => id.value)).toEqual(["description"]);
    expect(store.getRevision()).toBe(2);

    const corrected = store.getDocument();
    const header = corrected.manifest.pages[0]!.nodes.find((node) => node.id.value === "header")!;
    const description = corrected.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === "description",
    )!;
    expect(header.geometry).toMatchObject({ x: 24, y: 24, width: 342, height: 77.4375 });
    expect(header.text?.characters).toBe(metrics.texts.header);
    expect(header.text?.font_size).toBe(32);
    expect(description.geometry).toMatchObject({ x: 24, y: 152.15625, width: 342 });
    expect(description.text?.characters).toBe(metrics.texts.description);
    expect(description.text?.font_size).toBe(16);

    // No TEXT_OVERLAP warning remains and projection shows no collision at any checked width.
    const afterReport = auditDocument(corrected);
    expect(afterReport.issues.filter((entry) => entry.ruleId === "TEXT_OVERLAP")).toEqual([]);
    for (const width of [320, 390, 768, 1440]) {
      const boxes = formaProjector(corrected, width);
      const headerBox = boxes.find((box) => box.id === "header")!;
      const descriptionBox = boxes.find((box) => box.id === "description")!;
      expect(descriptionBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height + 12);
      expect(boxes.some((box, index) =>
        boxes.slice(index + 1).some((other) => {
          const w = Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x);
          const h = Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y);
          return w > 0 && h > 0;
        }),
      )).toBe(false);
    }

    // One undo restores the original revision-1 document geometry and collision.
    const undo = store.undo({ expected_revision: 2 });
    expect(undo.ok).toBe(true);
    if (!undo.ok) throw new Error(undo.error.message);
    const restored = store.getDocument();
    expect(canonicalJson(restored.manifest.pages[0]!.nodes)).toBe(
      canonicalJson(base.manifest.pages[0]!.nodes),
    );
    const restoredIssue = formaOverlapIssue(restored);
    expect(restoredIssue.overlap).toMatchObject({ x: 24, y: 80, width: 342, height: 21.4375 });
  });

  it("returns a manual step for a locked layer and leaves every layer unchanged", () => {
    const base = loadForma();
    const description = base.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === "description",
    )!;
    description.locked = true;
    const snapshotBefore = canonicalJson(base);
    const issue = formaOverlapIssue(base);

    const lockedDescription = proposeSafeCorrection(base, issue, { project: formaProjector });
    expect(lockedDescription.ok).toBe(false);
    if (lockedDescription.ok) throw new Error("expected locked layer failure");
    expect(lockedDescription.code).toBe("LOCKED_LAYER");
    expect(lockedDescription.operations).toEqual([]);
    expect(lockedDescription.locked_ids).toEqual(["description"]);
    expect(lockedDescription.manual_step).toBeDefined();
    expect(lockedDescription.manual_step?.code).toBe("LOCKED_LAYER");
    expect(lockedDescription.manual_step?.locked_ids).toEqual(["description"]);
    expect(lockedDescription.manual_step?.node_ids).toEqual(["header", "description"]);
    expect(lockedDescription.manual_step?.target_y).toBe(152.15625);
    expect(lockedDescription.manual_step?.instructions).toContain("Unlock layer description");
    expect(lockedDescription.manual_step?.instructions).toContain("move \"description\" to y = 152.15625");
    expect(lockedDescription.manual_step?.instructions).toContain("No other layer was changed");
    expect(canonicalJson(base)).toBe(snapshotBefore);
    expect(description.geometry).toMatchObject({ x: 24, y: 80, width: 342, height: 38.71875 });

    // Parent frame lock also blocks and returns a manual step with no operations.
    const baseParentLock = loadForma();
    const frame = baseParentLock.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === "forma",
    )!;
    frame.locked = true;
    const snapshotParent = canonicalJson(baseParentLock);
    const parentIssue = formaOverlapIssue(baseParentLock);
    const lockedParent = proposeSafeCorrection(baseParentLock, parentIssue, {
      project: formaProjector,
    });
    expect(lockedParent.ok).toBe(false);
    if (lockedParent.ok) throw new Error("expected locked parent failure");
    expect(lockedParent.code).toBe("LOCKED_LAYER");
    expect(lockedParent.operations).toEqual([]);
    expect(lockedParent.locked_ids).toEqual(["forma"]);
    expect(lockedParent.manual_step?.instructions).toContain("Unlock layer forma");
    expect(canonicalJson(baseParentLock)).toBe(snapshotParent);
    expect(
      baseParentLock.manifest.pages[0]!.nodes.find((node) => node.id.value === "description")?.geometry,
    ).toMatchObject({ y: 80, height: 38.71875 });
    expect(
      baseParentLock.manifest.pages[0]!.nodes.find((node) => node.id.value === "header")?.geometry,
    ).toMatchObject({ y: 24, height: 77.4375 });
  });
});
