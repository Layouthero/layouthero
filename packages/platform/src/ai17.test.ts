// AI17 — implementation verification: compare implementation renders with a
// pinned design revision after fonts load and animations settle; an 8 px
// offset only at 768 is reported with its width and component; an unavailable
// font makes the comparison unreliable.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  PINNED_FONT_ID,
  parseId,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import {
  verifyImplementation,
  type ImplementationCapture,
  type ImplementationVerificationReport,
} from "./index";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: null,
    component_ref: overrides.component_ref ?? null,
    overrides: {},
    semantic_role: null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
  };
}

function makeDocument(fontId = PINNED_FONT_ID): Document {
  const screen = makeNode("screen", {
    kind: "frame",
    geometry: { x: 0, y: 0, width: 1440, height: 600, rotation: 0 },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    children: [parseId("header"), parseId("card"), parseId("cta-button"), parseId("heading")],
  });
  const header = makeNode("header", {
    parent_id: parseId("screen"),
    geometry: { x: 24, y: 24, width: 400, height: 48, rotation: 0 },
    paint: { kind: "solid", r: 15, g: 23, b: 42, a: 255 },
  });
  const card = makeNode("card", {
    parent_id: parseId("screen"),
    geometry: { x: 24, y: 96, width: 400, height: 120, rotation: 0 },
    paint: { kind: "solid", r: 226, g: 232, b: 240, a: 255 },
  });
  const cta = makeNode("cta-button", {
    parent_id: parseId("screen"),
    geometry: { x: 24, y: 240, width: 160, height: 48, rotation: 0 },
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
  });
  const heading = makeNode("heading", {
    kind: "text",
    parent_id: parseId("screen"),
    geometry: { x: 24, y: 312, width: 400, height: 32, rotation: 0 },
    paint: { kind: "solid", r: 15, g: 23, b: 42, a: 255 },
    text: { characters: "Tytuł strony", font_size: 16, font_id: fontId },
  });
  const page: Page = {
    id: parseId("page-1"),
    name: "Page 1",
    nodes: [screen, header, card, cta, heading],
    ordered_root_ids: [parseId("screen")],
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ai17"),
      project_id: parseId("proj-ai17"),
      title: "AI17 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 7,
    },
    tokens: [],
    components: [],
  };
}

function fillRect(
  rgba: Uint8Array,
  canvasWidth: number,
  canvasHeight: number,
  x: number,
  y: number,
  width: number,
  height: number,
  color: [number, number, number, number],
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(canvasWidth, Math.ceil(x + width));
  const y1 = Math.min(canvasHeight, Math.ceil(y + height));
  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const offset = (py * canvasWidth + px) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = color[3];
    }
  }
}

function renderDocumentRgba(
  document: Document,
  width: number,
  height: number,
  options: { shift?: { node_id: string; dx: number; dy: number } } = {},
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!node.visible || node.paint.kind !== "solid") continue;
      const dx = options.shift?.node_id === node.id.value ? options.shift.dx : 0;
      const dy = options.shift?.node_id === node.id.value ? options.shift.dy : 0;
      fillRect(
        rgba,
        width,
        height,
        node.geometry.x + dx,
        node.geometry.y + dy,
        node.geometry.width,
        node.geometry.height,
        [node.paint.r, node.paint.g, node.paint.b, node.paint.a],
      );
    }
  }
  return rgba;
}

function captureFor(
  document: Document,
  width: number,
  height: number,
  options: { shiftCtaAt?: number } = {},
): ImplementationCapture {
  const shifted = options.shiftCtaAt === width;
  return {
    width,
    height,
    reference_rgba: renderDocumentRgba(document, width, height),
    implementation_rgba: renderDocumentRgba(
      document,
      width,
      height,
      shifted ? { shift: { node_id: "cta-button", dx: 8, dy: 0 } } : {},
    ),
    fonts: { loaded: [PINNED_FONT_ID], unavailable: [] },
    animations: { settled: true, pending: [] },
  };
}

describe("AI17 — implementation render compared with a pinned design revision", () => {
  it("reports an 8 px offset only at 768 with the width and component", () => {
    const document = makeDocument();
    const result = verifyImplementation({
      pinned_revision: 7,
      document,
      captures: [
        captureFor(document, 390, 600),
        captureFor(document, 768, 600, { shiftCtaAt: 768 }),
        captureFor(document, 1440, 600),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    const report = result.report;

    expect(report.schema).toBe("layouthero.implementation-verification.v1");
    expect(report.pinned_revision).toBe(7);
    expect(report.required_fonts).toEqual([PINNED_FONT_ID]);
    expect(report.widths_checked).toEqual([390, 768, 1440]);
    expect(report.reliable).toBe(true);
    expect(report.verified).toBe(false);
    expect(report.status).toBe("differences_detected");

    const at390 = report.results.find((entry) => entry.width === 390)!;
    const at768 = report.results.find((entry) => entry.width === 768)!;
    const at1440 = report.results.find((entry) => entry.width === 1440)!;
    expect(at390.status).toBe("match");
    expect(at390.changed_pixels).toBe(0);
    expect(at390.differences).toEqual([]);
    expect(at1440.status).toBe("match");
    expect(at1440.changed_pixels).toBe(0);
    expect(at1440.differences).toEqual([]);

    expect(at768.status).toBe("diff");
    expect(at768.reliable).toBe(true);
    expect(at768.changed_pixels).toBeGreaterThan(0);
    expect(at768.diff?.withinTolerance).toBe(false);
    expect(at768.differences).toHaveLength(1);
    expect(at768.differences[0]).toMatchObject({
      width: 768,
      component_id: "cta-button",
      node_id: "cta-button",
    });
    expect(at768.differences[0]!.changed_pixels).toBeGreaterThan(0);
    // The changed pixels span the original CTA box and the 8 px shifted strip.
    expect(at768.differences[0]!.changed_bounds.x).toBeLessThanOrEqual(24);
    expect(at768.differences[0]!.changed_bounds.x + at768.differences[0]!.changed_bounds.width).toBeGreaterThanOrEqual(192);

    expect(report.summary).toMatchObject({
      total_widths: 3,
      matched_widths: 2,
      widths_with_differences: 1,
      unreliable_widths: 0,
    });
    expect(report.summary.differing_components).toHaveLength(1);
    expect(report.summary.differing_components[0]).toMatchObject({
      width: 768,
      component_id: "cta-button",
      node_id: "cta-button",
    });

    // Deterministic JSON report usable as a CI artifact.
    const artifact = JSON.stringify(report, null, 2);
    const artifactDir = process.env["AI17_ARTIFACT_DIR"];
    if (artifactDir) {
      fs.mkdirSync(artifactDir, { recursive: true });
      const artifactPath = path.join(artifactDir, "verification-report.json");
      fs.writeFileSync(artifactPath, `${artifact}\n`);
      const reread = JSON.parse(fs.readFileSync(artifactPath, "utf8")) as ImplementationVerificationReport;
      expect(reread.pinned_revision).toBe(7);
      expect(reread.summary.differing_components[0]).toMatchObject({
        width: 768,
        component_id: "cta-button",
      });
    }
  });

  it("marks the comparison unreliable when a required font is unavailable", () => {
    const document = makeDocument("brand-display-9.0");
    const capture = captureFor(document, 768, 600);
    capture.fonts = { loaded: [PINNED_FONT_ID], unavailable: ["brand-display-9.0"] };
    const result = verifyImplementation({
      pinned_revision: 7,
      document,
      captures: [captureFor(document, 390, 600), capture],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    const report = result.report;
    expect(report.reliable).toBe(false);
    expect(report.verified).toBe(false);
    expect(report.status).toBe("unreliable");
    expect(report.required_fonts).toContain("brand-display-9.0");
    expect(report.summary.unreliable_widths).toBe(2);
    const at768 = report.results.find((entry) => entry.width === 768)!;
    expect(at768.status).toBe("unreliable");
    expect(at768.reliable).toBe(false);
    expect(at768.diff).toBeNull();
    expect(at768.unreliability_reasons).toEqual([
      {
        code: "FONT_UNAVAILABLE",
        font_id: "brand-display-9.0",
        message: 'Required font "brand-display-9.0" is unavailable at width 768; comparison is unreliable.',
      },
    ]);
  });

  it("refuses to compare against a different revision than the pinned one", () => {
    const document = makeDocument();
    const result = verifyImplementation({
      pinned_revision: 8,
      document,
      captures: [captureFor(document, 390, 600)],
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected revision mismatch");
    expect(result.error.code).toBe("PINNED_REVISION_MISMATCH");
  });
});
