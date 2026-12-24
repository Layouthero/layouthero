/**
 * @vitest-environment node
 * X.06 / M4-01: pseudo-localisation (+40 %) and RTL derived-copy check through the real renderer
 * (real lh_adapter.wasm). The document under test is never modified.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, fromJson } from "@layouthero/core";
import { analyzeStressLayout, deriveStressDocument, pseudoLocalize } from "@layouthero/quality";
import { stressProjector } from "./layoutProjections.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixture = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const base = { visible: true, locked: false, min: [0, 0], max: [10000, 10000], asset_ref: null, component_ref: null, overrides: {}, semantic_role: null };

function label(id: string, characters: string, w: number, h: number) {
  return {
    ...base, id, kind: "text", name: id, parent_id: "col", children: [],
    geometry: { x: 0, y: 0, width: w, height: h, rotation: 0 },
    layout: "none", size_mode: ["fixed", "fixed"],
    paint: { solid: { r: 20, g: 20, b: 20, a: 255 } },
    text: { characters, font_size: 14, font_id: "inter-regular-4.0" },
  };
}

function documentWith(shortText: string, longText: string) {
  const raw = JSON.parse(fs.readFileSync(fixture, "utf8"));
  const column = { column: { gap: 8, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } };
  raw.manifest.pages[0].nodes = [
    {
      ...base, id: "col", kind: "frame", name: "col", parent_id: null, children: ["short", "long"],
      geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 }, layout: column, size_mode: ["fixed", "fixed"],
      paint: { solid: { r: 245, g: 245, b: 250, a: 255 } },
    },
    label("short", shortText, 150, 24),
    label("long", longText, 150, 24),
  ];
  raw.manifest.pages[0].ordered_root_ids = ["col"];
  return fromJson(JSON.stringify(raw));
}

withWasm("pseudo-localisation + RTL check on the real renderer (real wasm)", () => {
  it("reports the text that no longer fits after +40 % and mirroring, per width, without touching the document", async () => {
    const document = documentWith("OK", "Checkout now please");
    const before = canonicalJson(document);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const report = analyzeStressLayout(document, stressProjector(renderer), { widths: [320, 768] });
      expect(canonicalJson(document)).toBe(before); // derived copy only
      expect(report.documentRevision).toBe(document.manifest.revision);
      expect(report.expansion).toBe(0.4);
      expect(report.rtl).toBe(true);
      expect(report.nodes.map((n) => n.nodeId).sort()).toEqual(["long", "short"]);

      const short = report.nodes.find((n) => n.nodeId === "short")!;
      const long = report.nodes.find((n) => n.nodeId === "long")!;
      expect(short.status).toBe("ok");
      expect(long.status).toBe("overflow");
      expect(long.widths.map((w) => w.width)).toEqual([320, 768]);
      for (const w of long.widths) {
        expect(w.reasons).toContain("text_taller_than_box");
        // The engine measured the wrapped pseudo text: it needs more height than the 24 px box.
        expect(w.needed.height).toBeGreaterThan(w.available.height);
        expect(w.available.height).toBe(24);
        // The unchanged document's text fits on one line (so the overflow is caused by the expansion).
        expect(w.original).toEqual({ width: 150, height: 24 });
      }
      expect(report.overflowCount).toBe(1);

      // The pseudo text is really longer: the same engine needs more height for it than for the source.
      const sourceNeed = renderer.projectShapes(
        (() => {
          const copy = structuredClone(document);
          for (const n of copy.manifest.pages[0]!.nodes) if (n.kind === "text") { n.size_mode = ["fixed", "hug"]; n.min = [0, 0]; }
          return copy;
        })(),
        320,
        180,
      ).nodes.find((n) => n.id === "long")!;
      const grown = long.widths[0]!.needed.height;
      expect(grown).toBeGreaterThan(sourceNeed.height);
      expect(Array.from(pseudoLocalize("Checkout now please")).length).toBe(19 + Math.ceil(19 * 0.4));
    } finally {
      renderer.dispose();
    }
  });

  it("mirrors a row for RTL in the copy only: the engine places the first child at the right edge", async () => {
    const raw = JSON.parse(fs.readFileSync(fixture, "utf8"));
    const row = { row: { gap: 8, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } };
    const rect = (id: string, w: number) => ({
      ...base, id, kind: "rect", name: id, parent_id: "r", children: [],
      geometry: { x: 0, y: 0, width: w, height: 20, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
      paint: { solid: { r: 10, g: 10, b: 10, a: 255 } },
    });
    raw.manifest.pages[0].nodes = [
      { ...base, id: "r", kind: "frame", name: "r", parent_id: null, children: ["a", "b"], geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: row, size_mode: ["fixed", "fixed"], paint: { solid: { r: 250, g: 250, b: 250, a: 255 } } },
      rect("a", 40),
      rect("b", 60),
    ];
    raw.manifest.pages[0].ordered_root_ids = ["r"];
    const document = fromJson(JSON.stringify(raw));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const x = (doc: typeof document, id: string) => renderer.projectShapes(doc, 200, 40).nodes.find((n) => n.id === id)!.x;
      expect(x(document, "a")).toBeLessThan(x(document, "b"));
      const mirrored = deriveStressDocument(document);
      expect(x(mirrored, "b")).toBeLessThan(x(mirrored, "a")); // order reversed by the derived copy
      expect(document.manifest.pages[0]!.nodes[0]!.children.map((c) => c.value)).toEqual(["a", "b"]);
    } finally {
      renderer.dispose();
    }
  });
});
