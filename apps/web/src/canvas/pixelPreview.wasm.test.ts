/**
 * @vitest-environment node
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { buildPixelPreviewDocument, extractRgbaSlice, targetRasterSize } from "./pixelPreview.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

function decodePngRgba(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i += 1) {
    expect(png[i]).toBe(sig[i]);
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  const idats: Uint8Array[] = [];
  while (offset < png.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      png[offset + 4]!,
      png[offset + 5]!,
      png[offset + 6]!,
      png[offset + 7]!,
    );
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      const ihdr = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = ihdr.getUint32(0, false);
      height = ihdr.getUint32(4, false);
      expect(data[8]).toBe(8); // bit depth
      expect(data[9]).toBe(6); // RGBA color type
    } else if (type === "IDAT") {
      idats.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  const combined = new Uint8Array(idats.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let pos = 0;
  for (const chunk of idats) {
    combined.set(chunk, pos);
    pos += chunk.byteLength;
  }
  const inflated = new Uint8Array(inflateSync(combined));
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    const filter = inflated[rowStart]!;
    const src = inflated.subarray(rowStart + 1, rowStart + 1 + stride);
    const dst = rgba.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 4 ? dst[x - 4]! : 0;
      const up = y > 0 ? rgba[(y - 1) * stride + x]! : 0;
      const upLeft = y > 0 && x >= 4 ? rgba[(y - 1) * stride + x - 4]! : 0;
      let val = src[x]!;
      if (filter === 1) val = (val + left) & 0xff;
      else if (filter === 2) val = (val + up) & 0xff;
      else if (filter === 3) val = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
        val = (val + paeth) & 0xff;
      }
      dst[x] = val;
    }
  }
  return { width, height, rgba };
}

function makeHairlineDoc(): Document {
  const bg: Node = {
    id: parseId("bg"),
    kind: "rect",
    name: "Background",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 48, height: 32, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  const line: Node = {
    id: parseId("thin-line"),
    kind: "rect",
    name: "Thin Line",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 8, y: 12, width: 24, height: 1, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-wasm-pixel"),
      project_id: parseId("proj-wasm-pixel"),
      title: "WASM Pixel Preview",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [bg, line],
          ordered_root_ids: [bg.id, line.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

describe("ED14 WASM pixel preview vs exported PNG slice parity", () => {
  it("matches thin-line RGBA slice in 1x and 2x pixel preview byte-for-byte with decoded exported PNG", async () => {
    expect(fs.existsSync(wasmPath)).toBe(true);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = makeHairlineDoc();
      const baseSize = { width: 48, height: 32 };

      // 1x target export raster vs exported PNG thin line slice (x: 6..34, y: 10..15)
      const target1x = targetRasterSize(baseSize, 1);
      expect(target1x.ok).toBe(true);
      if (!target1x.ok) return;
      const scene1x = renderer.projectShapes(
        buildPixelPreviewDocument(doc, 1),
        target1x.width,
        target1x.height,
      );
      const png1x = decodePngRgba(scene1x.png);
      expect({ width: png1x.width, height: png1x.height }).toEqual({ width: 48, height: 32 });
      const previewSlice1x = extractRgbaSlice(scene1x.rgba, scene1x.width, { x: 6, y: 10, width: 28, height: 5 });
      const pngSlice1x = extractRgbaSlice(png1x.rgba, png1x.width, { x: 6, y: 10, width: 28, height: 5 });
      expect(previewSlice1x).toEqual(pngSlice1x);
      // Center of hairline at local (x=2, y=2) is pure red (220, 38, 38, 255).
      const linePixelOffset = (2 * 28 + 4) * 4;
      expect(Array.from(previewSlice1x.subarray(linePixelOffset, linePixelOffset + 4))).toEqual([
        220, 38, 38, 255,
      ]);

      // 2x target export raster vs exported 2x PNG thin line slice (x: 12..68, y: 20..30)
      const target2x = targetRasterSize(baseSize, 2);
      expect(target2x.ok).toBe(true);
      if (!target2x.ok) return;
      const scene2x = renderer.projectShapes(
        buildPixelPreviewDocument(doc, 2),
        target2x.width,
        target2x.height,
      );
      const png2x = decodePngRgba(scene2x.png);
      expect({ width: png2x.width, height: png2x.height }).toEqual({ width: 96, height: 64 });
      const previewSlice2x = extractRgbaSlice(scene2x.rgba, scene2x.width, {
        x: 12,
        y: 20,
        width: 56,
        height: 10,
      });
      const pngSlice2x = extractRgbaSlice(png2x.rgba, png2x.width, {
        x: 12,
        y: 20,
        width: 56,
        height: 10,
      });
      expect(previewSlice2x).toEqual(pngSlice2x);
      const line2xRow4 = (4 * 56 + 8) * 4;
      const line2xRow5 = (5 * 56 + 8) * 4;
      expect(Array.from(previewSlice2x.subarray(line2xRow4, line2xRow4 + 4))).toEqual([220, 38, 38, 255]);
      expect(Array.from(previewSlice2x.subarray(line2xRow5, line2xRow5 + 4))).toEqual([220, 38, 38, 255]);
    } finally {
      renderer.dispose();
    }
  });
});

describe("V5-F07 a rounded shape at 2x and 3x (real renderer)", () => {
  // The rounding is a length and is scaled with the rest; the largest one a layer may hold stays
  // legal in the scaled copy, so the page still renders.
  it.each([2, 3] as const)("renders a polygon with the largest rounding at %ix", async (factor) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = makeHairlineDoc();
      const node = doc.manifest.pages[0]!.nodes[0]!;
      node.shape = { kind: "polygon", sides: 4, radius: 10_000 };
      const scene = renderer.projectShapes(buildPixelPreviewDocument(doc, factor), 48 * factor, 32 * factor);
      // The middle of the rounded diamond is white, the corner of its box is not painted.
      const at = (x: number, y: number) => Array.from(extractRgbaSlice(scene.rgba, scene.width, { x: x * factor, y: y * factor, width: 1, height: 1 }));
      expect(at(24, 8)).toEqual([255, 255, 255, 255]);
      expect(at(1, 1)[3]).toBe(0);
    } finally {
      renderer.dispose();
    }
  });
});
