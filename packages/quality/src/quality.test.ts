import { describe, it, expect } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import {
  auditDocument,
  checkLayoutOverflow,
  checkContrast,
  checkTokenValidity,
  checkDimensions,
  defaultOptions,
  makeEvidence,
  contrastFailSeverity,
  QUALITY_RULE_VERSION,
} from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): { id: any; name: string; nodes: Node[]; ordered_root_ids: any[] } {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: any[], tokens: any[] = []): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens,
    components: [],
  };
}

describe("M4-01 quality rules", () => {
  describe("defaultOptions", () => {
    it("returns sensible defaults", () => {
      const o = defaultOptions();
      expect(o.contrastMinRatio).toBe(4.5);
      expect(o.maxContrastFailures).toBe(0);
      expect(o.includeContrast).toBe(true);
      expect(o.includeTokens).toBe(true);
      expect(o.includeLayout).toBe(true);
      expect(o.includeDimensions).toBe(true);
    });
  });

  describe("contrastFailSeverity", () => {
    it("returns error below 3.0", () => {
      expect(contrastFailSeverity(2.0, 4.5)).toBe("error");
    });
    it("returns warning below min but >= 3.0", () => {
      expect(contrastFailSeverity(3.5, 4.5)).toBe("warning");
    });
    it("returns info at or above min", () => {
      expect(contrastFailSeverity(5.0, 4.5)).toBe("info");
    });
  });

  describe("makeEvidence", () => {
    it("produces revision and snapshot hash", () => {
      const doc = makeDocument([makePage("p1", [], [])]);
      const ev = makeEvidence({ revision: 3, document: doc });
      expect(ev.revision).toBe(3);
      expect(ev.snapshotHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    });
    it("is deterministic", () => {
      const doc = makeDocument([makePage("p1", [], [])]);
      const ev1 = makeEvidence({ revision: 1, document: doc });
      const ev2 = makeEvidence({ revision: 1, document: doc });
      expect(ev1.snapshotHash).toBe(ev2.snapshotHash);
    });
  });

  describe("auditDocument — clean document passes", () => {
    it("passes with no issues", () => {
      const root = makeRect("root", {
        layout: { kind: "none" },
        paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const report = auditDocument(doc);
      expect(report.passed).toBe(true);
      expect(report.ruleVersion).toBe(QUALITY_RULE_VERSION);
      expect(report.revision).toBe(1);
      expect(report.documentId.value).toBe("doc-1");
    });
  });

  describe("checkLayoutOverflow", () => {
    it("detects fill_in_hug_parent", () => {
      const parent = makeRect("parent", {
        size_mode: ["hug", "fixed"],
        layout: { kind: "row", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } },
        children: [parseId("child")],
      });
      const child = makeRect("child", {
        parent_id: parseId("parent"),
        size_mode: ["fill", "fixed"],
        min: [0, 0],
        max: [100, 100],
      });
      const doc = makeDocument([makePage("p1", [parent, child], ["parent"])]);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkLayoutOverflow(doc, ev);
      expect(issues.some((i) => i.ruleId === "FILL_IN_HUG_PARENT")).toBe(true);
    });
    it("returns empty for no parent", () => {
      const root = makeRect("root", { parent_id: null });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkLayoutOverflow(doc, ev);
      expect(issues).toEqual([]);
    });
  });

  describe("checkContrast", () => {
    it("flags low contrast against white", () => {
      const node = makeRect("n1", {
        kind: "text",
        text: { characters: "Sample", font_size: 14, font_id: "inter-regular-4.0" },
        paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkContrast(doc, defaultOptions(), ev);
      expect(issues.length).toBeGreaterThan(0);
      expect(issues[0].ruleId).toBe("CONTRAST_LOW");
    });
    it("passes high contrast", () => {
      const node = makeRect("n1", {
        paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkContrast(doc, defaultOptions(), ev);
      expect(issues).toEqual([]);
    });
  });

  describe("checkTokenValidity", () => {
    it("detects alias cycle", () => {
      const tokens = [
        { id: parseId("t1"), name: "t1", kind: { kind: "color" }, value: "#000000", alias: parseId("t2"), modes: null },
        { id: parseId("t2"), name: "t2", kind: { kind: "color" }, value: "#000000", alias: parseId("t1"), modes: null },
      ];
      const doc = makeDocument([makePage("p1", [], [])], tokens);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkTokenValidity(doc, ev);
      expect(issues.some((i) => i.ruleId === "TOKEN_ALIAS_CYCLE")).toBe(true);
    });
    it("detects unknown alias", () => {
      const tokens = [
        { id: parseId("t1"), name: "t1", kind: { kind: "color" }, value: "#000000", alias: parseId("missing"), modes: null },
      ];
      const doc = makeDocument([makePage("p1", [], [])], tokens);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkTokenValidity(doc, ev);
      expect(issues.some((i) => i.ruleId === "TOKEN_UNKNOWN_ALIAS")).toBe(true);
    });
    it("passes valid tokens", () => {
      const tokens = [
        { id: parseId("t1"), name: "t1", kind: { kind: "color" }, value: "#000000", alias: null, modes: null },
      ];
      const doc = makeDocument([makePage("p1", [], [])], tokens);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkTokenValidity(doc, ev);
      expect(issues).toEqual([]);
    });
  });

  describe("checkDimensions", () => {
    it("detects min > max", () => {
      const node = makeRect("n1", { min: [100, 100], max: [10, 10] });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkDimensions(doc, ev);
      expect(issues.some((i) => i.ruleId === "WIDTH_INVALID" && i.severity === "error")).toBe(true);
    });
    it("detects non-finite geometry", () => {
      const node = makeRect("n1", { geometry: { x: NaN, y: 0, width: 10, height: 10, rotation: 0 } });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const ev = makeEvidence({ revision: doc.manifest.revision, document: doc });
      const issues = checkDimensions(doc, ev);
      expect(issues.some((i) => i.ruleId === "COORDINATE_OUT_OF_BOUNDS")).toBe(true);
    });
  });

  describe("auditDocument — full pipeline", () => {
    it("fails on low contrast and marks passed false", () => {
      const node = makeRect("n1", {
        kind: "text",
        text: { characters: "Sample", font_size: 14, font_id: "inter-regular-4.0" },
        paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const report = auditDocument(doc, { includeLayout: false, includeTokens: false, includeDimensions: false });
      expect(report.passed).toBe(false);
      expect(report.issues.some((i) => i.ruleId === "CONTRAST_LOW")).toBe(true);
    });
    it("passes when only warnings present", () => {
      const node = makeRect("n1", {
        paint: { kind: "solid", r: 140, g: 140, b: 140, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const report = auditDocument(doc, {
        includeLayout: false,
        includeTokens: false,
        includeDimensions: false,
        contrastMinRatio: 3.0,
      });
      expect(report.passed).toBe(true);
    });
  });
});
