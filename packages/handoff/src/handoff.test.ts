import { describe, it, expect } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import {
  generateHandoffReport,
  serializeHandoff,
  handoffFileName,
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

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: Page[], tokens: any[] = []): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test Document",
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

describe("M4-03 handoff", () => {
  describe("generateHandoffReport", () => {
    it("produces complete report for clean document", () => {
      const root = makeRect("root", {
        kind: "frame",
        geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
        paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
      });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const report = generateHandoffReport(doc);
      expect(report.status).toBe("complete");
      expect(report.canDownload).toBe(true);
      expect(report.metadata.documentId.value).toBe("doc-1");
      expect(report.metadata.revision).toBe(1);
      expect(report.metadata.format).toBe("html");
      expect(report.qualityReport.passed).toBe(true);
      expect(report.exportResult.supported).toBe(true);
      expect(report.findings.length).toBe(0);
      expect(report.unresolved.length).toBe(0);
    });
    it("produces blocked report when quality errors exist", () => {
      const root = makeRect("root", {
        kind: "frame",
        min: [100, 100],
        max: [10, 10], // invalid: min > max
      });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const report = generateHandoffReport(doc);
      expect(report.status).toBe("blocked");
      expect(report.findings.some((f) => f.ruleId === "WIDTH_INVALID")).toBe(true);
      expect(report.unresolved.length).toBeGreaterThan(0);
    });
    it("produces partial report when warnings exist", () => {
      const root = makeRect("root", {
        kind: "text", // D18: only text is judged against its background; a plain frame fill is decorative
        text: { characters: "Sample", font_size: 14, font_id: "inter-regular-4.0" },
        paint: { kind: "solid", r: 127, g: 127, b: 127, a: 255 }, // contrast ~4.0 vs white → warning
      });
      const doc = makeDocument([makePage("p1", [root], ["root"])]);
      const report = generateHandoffReport(doc);
      expect(report.status).toBe("partial");
      expect(report.findings.some((f) => f.ruleId === "CONTRAST_LOW")).toBe(true);
    });
    it("includes metadata", () => {
      const doc = makeDocument([makePage("p1", [], [])]);
      const report = generateHandoffReport(doc);
      expect(report.metadata.sourceRevision).toBe(1);
      expect(report.metadata.sourceDocumentId.value).toBe("doc-1");
      expect(report.metadata.generatedAt).toMatch(/\d{4}-\d{2}-\d{2}/);
    });
    it("can disable quality or export", () => {
      const doc = makeDocument([makePage("p1", [], [])]);
      const report = generateHandoffReport(doc, { includeQuality: false, includeExport: false });
      expect(report.qualityReport.issues).toEqual([]);
      expect(report.exportResult.files).toEqual([]);
      expect(report.findings).toEqual([]);
    });
  });

  describe("serializeHandoff", () => {
    it("produces valid JSON", () => {
      const doc = makeDocument([makePage("p1", [], [])]);
      const report = generateHandoffReport(doc);
      const json = serializeHandoff(report);
      const parsed = JSON.parse(json);
      expect(parsed.status).toBe(report.status);
      expect(parsed.metadata.documentId.value).toBe("doc-1");
    });
  });

  describe("handoffFileName", () => {
    it("produces deterministic filename", () => {
      const name = handoffFileName(parseId("doc-1"), 1);
      expect(name).toBe("handoff-doc-1-rev1.json");
    });
  });
});

describe("handoff of component instances", () => {
  it("carries the layers of a nested instance in its export", () => {
    const base = { x: 0, y: 0, width: 40, height: 40, rotation: 0 };
    const layer = (id: string, over: Partial<Node>): Node =>
      ({
        id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
        geometry: base, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
        paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
      }) as Node;
    const component = (id: string, nodes: Node[]) =>
      ({ id: parseId(id), name: id, group: "g", root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [], variant_axes: [], variants: [] });
    const instance = layer("inst", { kind: "instance", component_ref: parseId("outer") });
    const document = makeDocument([{ id: parseId("pg"), name: "p", nodes: [instance], ordered_root_ids: [instance.id] } as Page]);
    document.components = [
      component("outer", [
        layer("root", { children: [parseId("in")] }),
        layer("in", { kind: "instance", parent_id: parseId("root"), component_ref: parseId("inner") }),
      ]),
      component("inner", [layer("deep", { paint: { kind: "solid", r: 7, g: 8, b: 9, a: 255 } })]),
    ] as Document["components"];
    expect(generateHandoffReport(document).exportResult.files[0]!.content).toContain("rgb(7,8,9)");
  });
});
