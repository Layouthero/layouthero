import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import { exportHtml, exportReact } from "@layouthero/export";
import { STARTER_KITS, instantiateStarterKit } from "../kits/starterKits";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
// The committed C4-02 evidence is regenerated only on request (C4_02_WRITE=1); a normal test run
// writes to a temp dir so it never dirties the tree with new per-run document files.
const evidenceDir =
  process.env.C4_02_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C4-02")
    : path.join(os.tmpdir(), "layouthero-c4-02");

describe("C4-02 semantic export on 3 original starter kits", () => {
  it("exports clean HTML/CSS and React for all 3 kits, with semantics, responsive CSS and provenance", () => {
    fs.mkdirSync(evidenceDir, { recursive: true });
    const report: Array<Record<string, unknown>> = [];
    const c402Kits = STARTER_KITS.filter((kit) => kit.category !== "Tutorial");
    expect(c402Kits).toHaveLength(3);
    for (const kit of c402Kits) {
      const doc = instantiateStarterKit(kit.id);
      const html = exportHtml(doc, { format: "html", width: 1440 });
      const react = exportReact(doc, { format: "react", width: 1440 });
      expect(html.supported).toBe(true);
      expect(react.supported).toBe(true);
      expect(html.files.map((f) => f.path).sort()).toEqual([
        `document-${doc.manifest.document_id.value}.css`,
        `document-${doc.manifest.document_id.value}.html`,
      ]);
      expect(react.files[0]!.path).toBe(`Document-${doc.manifest.document_id.value}.tsx`);
      const htmlFile = html.files.find((f) => f.path.endsWith(".html"))!;
      const cssFile = html.files.find((f) => f.path.endsWith(".css"))!;
      expect(htmlFile.content).toContain("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">");
      expect(cssFile.content).toContain("@media (max-width: 768px)");
      expect(html.provenance).toEqual(
        expect.arrayContaining(
          (html.provenance ?? []).map((entry) => expect.objectContaining({ assetRef: entry.assetRef })),
        ),
      );
      // Validate generated React/TSX syntax as plain ESM (the output uses React.createElement, no JSX).
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-c402-"));
      const checkFile = path.join(tmp, `${kit.id}.mjs`);
      fs.writeFileSync(checkFile, react.files[0]!.content);
      execFileSync(process.execPath, ["--check", checkFile], { stdio: "pipe" });
      fs.rmSync(tmp, { recursive: true, force: true });

      const kitDir = path.join(evidenceDir, kit.id);
      fs.mkdirSync(kitDir, { recursive: true });
      fs.writeFileSync(path.join(kitDir, htmlFile.path), htmlFile.content);
      fs.writeFileSync(path.join(kitDir, cssFile.path), cssFile.content);
      fs.writeFileSync(path.join(kitDir, react.files[0]!.path), react.files[0]!.content);
      report.push({
        kit: kit.id,
        documentId: doc.manifest.document_id.value,
        supported: html.supported && react.supported,
        diagnostics: [...html.diagnostics, ...react.diagnostics].map((d) => ({
          ruleId: d.ruleId,
          severity: d.severity,
        })),
        provenance: html.provenance,
        responsiveCss: cssFile.content.includes("@media (max-width: 768px)"),
        reactSyntaxCheck: "node --check (ESM) passed",
        files: [htmlFile.path, cssFile.path, react.files[0]!.path],
      });
    }
    expect(report).toHaveLength(3);
    fs.writeFileSync(
      path.join(evidenceDir, "report.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c4-02-export-v1",
          kits: report,
          noBlanketPixelParity: "Export is semantic HTML/CSS + React code; pixel parity is not claimed. Visual comparison is tracked in C4-05.",
        },
        null,
        2,
      )}\n`,
    );
  });

  it("keeps markup-like text escaped, emits semantic tags, provenance and unsupported warnings", () => {
    const base = instantiateStarterKit(STARTER_KITS[0]!.id);
    const doc: Document = structuredClone(base);
    const page = doc.manifest.pages[0]!;
    const id = (v: string) => parseId(v);
    page.nodes.push(
      {
        id: id("c402-text"),
        kind: "text",
        name: "heading",
        parent_id: null,
        children: [],
        visible: true,
        locked: false,
        geometry: { x: 0, y: 0, width: 200, height: 30, rotation: 0 },
        layout: { kind: "none" },
        size_mode: ["fixed", "fixed"],
        min: [0, 0],
        max: [1000, 1000],
        paint: { kind: "none" },
        asset_ref: null,
        component_ref: null,
        overrides: {},
        semantic_role: "heading",
        text: { characters: "<script>alert(1)</script>", style: { font_family: "Inter", font_size: 16, font_weight: 700, line_height: 1.2, letter_spacing: 0, text_align: "left" } } as never,
      },
      {
        id: id("c402-btn"),
        kind: "rect",
        name: "Action button",
        parent_id: null,
        children: [],
        visible: true,
        locked: false,
        geometry: { x: 0, y: 40, width: 120, height: 32, rotation: 0 },
        layout: { kind: "none" },
        size_mode: ["fixed", "fixed"],
        min: [0, 0],
        max: [1000, 1000],
        paint: { kind: "solid", r: 20, g: 20, b: 20, a: 255 },
        asset_ref: null,
        component_ref: null,
        overrides: {},
        semantic_role: "button",
        text: null,
      },
      {
        id: id("c402-image"),
        kind: "image",
        name: "Hero image",
        parent_id: null,
        children: [],
        visible: true,
        locked: false,
        geometry: { x: 0, y: 80, width: 120, height: 80, rotation: 0 },
        layout: { kind: "grid" },
        size_mode: ["fixed", "fixed"],
        min: [0, 0],
        max: [1000, 1000],
        paint: { kind: "none" },
        asset_ref: "sha256:abc123",
        component_ref: null,
        overrides: {},
        semantic_role: null,
        text: null,
      } as never,
    );
    page.ordered_root_ids.push(id("c402-text"), id("c402-btn"), id("c402-image"));
    const html = exportHtml(doc, { format: "html", width: 1440 });
    const react = exportReact(doc, { format: "react", width: 1440 });
    const htmlContent = html.files.find((f) => f.path.endsWith(".html"))!.content;
    expect(htmlContent).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(htmlContent).not.toContain("<script>alert(1)</script>");
    expect(htmlContent).toContain("<h2");
    expect(htmlContent).toContain('<button type="button"');
    expect(react.files[0]!.content).toContain('"<script>alert(1)</script>"');
    expect(html.provenance).toEqual(
      expect.arrayContaining([
        { assetRef: "sha256:abc123", nodeIds: ["c402-image"], source: "document.asset_ref" },
      ]),
    );
    expect(html.diagnostics.some((d) => d.ruleId === "UNSUPPORTED_LAYOUT_KIND" && d.severity === "warning")).toBe(true);
    expect(html.diagnostics.some((d) => d.ruleId === "ASSET_NOT_EMBEDDED" && d.severity === "warning")).toBe(true);
  });
});
