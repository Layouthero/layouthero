/**
 * @vitest-environment node
 */
// D29: an outer shadow that an export area cuts is reported (shadowExportBounds), and an area with
// room for it paints it. Real Rust renderer, real PNG pixels.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { decodePng, pixelAt } from "./png.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const BLUE = [0, 0, 255, 255];

/** Red 60x40 card at (20,20) with a hard blue outer shadow moved by (20,20): ink reaches x=100, y=80. */
function documentWith(areas: Array<{ id: string; name: string; rect: { x: number; y: number; width: number; height: number } }>): Document {
  const card = {
    id: parseId("card"), kind: "rect", name: "Karta", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 20, y: 20, width: 60, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: 255, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    surface: { shadows: [{ id: "s", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 20, offset_y: 20, color: { r: 0, g: 0, b: 255, a: 255 } }] },
  } as Node;
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "P", nodes: [card], ordered_root_ids: [card.id],
        export_areas: areas.map((a) => ({ id: parseId(a.id), name: a.name, rect: a.rect })),
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}

describeWasm("export area vs outer shadow (real renderer)", () => {
  it("an area cut at the card edge loses the shadow and says so; an area with room keeps it", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = documentWith([
        { id: "tight", name: "Tight", rect: { x: 20, y: 20, width: 60, height: 40 } },
        { id: "roomy", name: "Roomy", rect: { x: 0, y: 0, width: 120, height: 120 } },
      ]);
      const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 1, renderer });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const tight = decodePng(result.files[0]!.bytes);
      const roomy = decodePng(result.files[1]!.bytes);
      expect([tight.width, tight.height]).toEqual([60, 40]);
      let blueInTight = 0;
      for (let i = 0; i < tight.rgba.length; i += 4) if (tight.rgba[i + 2] === 255 && tight.rgba[i] === 0) blueInTight += 1;
      expect(blueInTight).toBe(0); // the crop leaves no shadow pixel
      // The shadow (x 40..100, y 40..80) is visible right of / below the card (20..80 x 20..60).
      expect(pixelAt(roomy, 90, 70)).toEqual(BLUE);
      expect(pixelAt(roomy, 50, 50)).toEqual([255, 0, 0, 255]); // the card is still on top
      // Only the cut area is reported, naming the card and how far the shadow is cut.
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toMatchObject({ kind: "shadow-clipped", areaId: "tight", nodeId: "card", areaName: "Tight", nodeName: "Karta", cut: { left: 0, top: 0, right: 20, bottom: 20 } });
    } finally {
      renderer.dispose();
    }
  });

  it("the shadow scales with the export: at 3x the cut is still 20 px of the page and the shadow lands on the scaled pixels", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = documentWith([
        { id: "tight", name: "Tight", rect: { x: 20, y: 20, width: 60, height: 40 } },
        { id: "roomy", name: "Roomy", rect: { x: 0, y: 0, width: 120, height: 120 } },
      ]);
      const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 3, renderer });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const roomy = decodePng(result.files[1]!.bytes);
      expect([roomy.width, roomy.height]).toEqual([360, 360]);
      expect(pixelAt(roomy, 270, 210)).toEqual(BLUE); // world (90,70)
      expect(pixelAt(roomy, 140, 140)).toEqual([255, 0, 0, 255]); // world (46.7,46.7): card
      expect(pixelAt(roomy, 310, 210)[3]).toBe(0); // past the shadow (world x 103)
      expect(result.warnings.map((w) => [w.areaId, w.cut.right])).toEqual([["tight", 20]]);
    } finally {
      renderer.dispose();
    }
  });

  it("a shadow that ends at the edge of its frame is not blamed on the area of that frame", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = documentWith([{ id: "whole", name: "Whole frame", rect: { x: 0, y: 0, width: 90, height: 70 } }]);
      const page = doc.manifest.pages[0]!;
      const card = page.nodes[0]!;
      const frame = { ...card, id: parseId("frame"), kind: "frame", name: "Ramka", children: [card.id], geometry: { x: 0, y: 0, width: 90, height: 70, rotation: 0 }, surface: undefined } as Node;
      page.nodes = [frame, { ...card, parent_id: frame.id }];
      page.ordered_root_ids = [frame.id];
      for (const includeShadows of [false, true]) {
        const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 1, renderer, includeShadows });
        expect(result.ok && result.warnings).toEqual([]);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("a frame that does not clip leaves the shadow to the area, which cuts it and says so", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = documentWith([{ id: "whole", name: "Whole frame", rect: { x: 0, y: 0, width: 90, height: 70 } }]);
      const page = doc.manifest.pages[0]!;
      const card = page.nodes[0]!;
      const frame = { ...card, id: parseId("frame"), kind: "frame", name: "Ramka", children: [card.id], clip_content: false, paint: { kind: "none" }, geometry: { x: 0, y: 0, width: 90, height: 70, rotation: 0 }, surface: undefined } as Node;
      page.nodes = [frame, { ...card, parent_id: frame.id }];
      page.ordered_root_ids = [frame.id];
      const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 1, renderer });
      expect(result.ok && result.warnings.map((w) => [w.nodeId, w.cut.right, w.cut.bottom])).toEqual([["card", 10, 10]]);
    } finally {
      renderer.dispose();
    }
  });

  it("no warning when no shadow is cut", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = documentWith([{ id: "roomy", name: "Roomy", rect: { x: 0, y: 0, width: 120, height: 120 } }]);
      const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 1, renderer });
      expect(result.ok && result.warnings).toEqual([]);
    } finally {
      renderer.dispose();
    }
  });
});

describeWasm("ED25: outer shadows are complete in the export (real renderer)", () => {
  const wide = (doc: Document) => {
    const card = doc.manifest.pages[0]!.nodes[0]!;
    // Blurred and offset up-left, so the shadow ends outside the page extent (negative coordinates).
    card.surface!.shadows = [
      { id: "far", visible: true, kind: "outer", blur: 12, spread: 4, offset_x: -30, offset_y: -30, color: { r: 0, g: 0, b: 255, a: 255 } },
      { id: "in", visible: true, kind: "inner", blur: 6, spread: 0, offset_x: 0, offset_y: 0, color: { r: 0, g: 255, b: 0, a: 255 } },
    ];
    return doc;
  };
  const area = { id: "tight", name: "Tight", rect: { x: 20, y: 20, width: 60, height: 40 } };

  it("grows the PNG to the shadow, loses no pixel of it, and leaves layout and the inner shadow alone", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const scale of [1, 2] as const) {
        const grownResult = await exportAreasToPng({
          document: wide(documentWith([area])), pageId: "pg", scale, renderer, includeShadows: true,
        });
        // The reference is a crop far larger than any shadow, around the same card.
        const hugeResult = await exportAreasToPng({
          document: wide(documentWith([{ id: "huge", name: "Huge", rect: { x: -100, y: -100, width: 300, height: 260 } }])),
          pageId: "pg", scale, renderer,
        });
        if (!grownResult.ok || !hugeResult.ok) throw new Error("export failed");
        expect(grownResult.warnings).toEqual([]);
        const grown = decodePng(grownResult.files[0]!.bytes);
        const huge = decodePng(hugeResult.files[0]!.bytes);
        // margins: soft edge 1.5 x 12 + spread 4 = 22, moved by -30: 52 px left/top, nothing right/bottom.
        expect([grown.width, grown.height]).toEqual([(60 + 52) * scale, (40 + 52) * scale]);
        const originX = (100 + 20 - 52) * scale;
        const originY = (100 + 20 - 52) * scale;
        let outside = 0;
        let different = 0;
        for (let y = 0; y < huge.height; y++) {
          for (let x = 0; x < huge.width; x++) {
            const reference = pixelAt(huge, x, y);
            const inside = x >= originX && y >= originY && x < originX + grown.width && y < originY + grown.height;
            if (!inside) outside += reference[3] === 0 ? 0 : 1;
            else if (String(pixelAt(grown, x - originX, y - originY)) !== String(reference)) different += 1;
          }
        }
        expect({ scale, outside, different }).toEqual({ scale, outside: 0, different: 0 });
      }
    } finally {
      renderer.dispose();
    }
  });

  it("holds the whole shadow of a rotated layer", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const turned = (rect: { x: number; y: number; width: number; height: number }) => {
        const doc = wide(documentWith([{ id: "a", name: "A", rect }]));
        doc.manifest.pages[0]!.nodes[0]!.geometry.rotation = 40;
        return doc;
      };
      const ink = async (doc: Document, includeShadows: boolean) => {
        const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 1, renderer, includeShadows });
        if (!result.ok) throw new Error(result.error);
        const { rgba } = decodePng(result.files[0]!.bytes);
        let painted = 0;
        for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 0) painted += 1;
        return { painted, warnings: result.warnings };
      };
      const grown = await ink(turned({ x: 5, y: 0, width: 90, height: 80 }), true);
      expect(grown.warnings).toEqual([]);
      expect(grown.painted).toBe((await ink(turned({ x: -150, y: -150, width: 400, height: 400 }), false)).painted);
    } finally {
      renderer.dispose();
    }
  });

  it("a hidden shadow changes neither the PNG size nor the layout", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = wide(documentWith([area]));
      doc.manifest.pages[0]!.nodes[0]!.surface!.shadows!.forEach((shadow) => (shadow.visible = false));
      const result = await exportAreasToPng({ document: doc, pageId: "pg", scale: 1, renderer, includeShadows: true });
      expect(result.ok && [result.files[0]!.width, result.files[0]!.height]).toEqual([60, 40]);
    } finally {
      renderer.dispose();
    }
  });
});

/** A level line from x=40 to x=80 with a triangle head at its start, turned to stand out of a tight area. */
function lineWithHead(): Document {
  const doc = documentWith([{ id: "line", name: "Line", rect: { x: 40, y: 20, width: 40, height: 40 } }]);
  const node = doc.manifest.pages[0]!.nodes[0]!;
  node.geometry = { x: 40, y: 20, width: 40, height: 40, rotation: 0 };
  node.paint = { kind: "none" };
  // The path stands upright at the left edge of the box, so its head reaches 2 widths past it.
  node.surface = {
    curves: [{ id: "c", p0: { x: 0, y: 0 }, c1: { x: 0, y: 13 }, c2: { x: 0, y: 27 }, p1: { x: 0, y: 40 } }],
    path_open: true,
    strokes: [{ id: "k", visible: true, thickness: 4, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 255, a: 255 }, start_head: "triangle" }],
  };
  return doc;
}

describeWasm("export area that grows by stroke heads (real renderer)", () => {
  it("includes a head that stands out of the box, and crops it when the area is kept exact", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const exact = await exportAreasToPng({ document: lineWithHead(), pageId: "pg", scale: 1, renderer });
      const grown = await exportAreasToPng({ document: lineWithHead(), pageId: "pg", scale: 1, renderer, includeShadows: true });
      expect(exact.ok && grown.ok).toBe(true);
      if (!exact.ok || !grown.ok) return;
      expect(decodePng(exact.files[0]!.bytes).width).toBe(40);
      const png = decodePng(grown.files[0]!.bytes);
      expect(png.width).toBe(48);
      // 16 px below the tip the head is 16 px wide: x 32..48 of the page.
      expect(pixelAt(png, 2, 14)).toEqual(BLUE);
    } finally {
      renderer.dispose();
    }
  });
});
