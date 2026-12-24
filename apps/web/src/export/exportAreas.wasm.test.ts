/**
 * @vitest-environment node
 */
// ED20 — real Rust WASM raster export of export areas (120x80 at 2x -> 240x160 PNG).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "./exportAreas.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const wasmReady = fs.existsSync(wasmPath);
const describeWasm = wasmReady || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function decodePng(png: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i += 1) expect(png[i]).toBe(sig[i]);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  const idats: Uint8Array[] = [];
  while (offset < png.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(png[offset + 4]!, png[offset + 5]!, png[offset + 6]!, png[offset + 7]!);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      const ihdr = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = ihdr.getUint32(0, false);
      height = ihdr.getUint32(4, false);
      expect(data[8]).toBe(8);
      expect(data[9]).toBe(6);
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

function makeNode(id: string, name: string, x: number, y: number, w: number, h: number, r: number, g: number, b: number): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r, g, b, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDocument(): Document {
  const inside = makeNode("inside", "Inside", 20, 10, 120, 80, 220, 40, 40);
  const outside = makeNode("outside", "Outside", 200, 10, 80, 80, 10, 20, 200);
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ed20-wasm"),
      project_id: parseId("proj-ed20-wasm"),
      title: "ED20 WASM",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [inside, outside],
          ordered_root_ids: [inside.id, outside.id],
          export_areas: [
            { id: parseId("area-hero"), name: "Hero", rect: { x: 20, y: 10, width: 120, height: 80 } },
            { id: parseId("area-second"), name: "Hero", rect: { x: 0, y: 0, width: 40, height: 30 } },
          ],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

describeWasm("ED20 export areas with real Rust WASM renderer", () => {
  it("exports 120x80 at 2x to a 240x160 PNG containing only the selected area", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const doc = makeDocument();
      const before = JSON.stringify(doc);
      const result = await exportAreasToPng({
        document: doc,
        pageId: "page-1",
        scale: 2,
        renderer,
        generatedAt: "2026-12-19T12:00:00.000Z",
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.files).toHaveLength(2);
      const hero = result.files[0]!;
      expect(hero.fileName).toBe("Hero.png");
      const decoded = decodePng(hero.bytes);
      expect(decoded.width).toBe(240);
      expect(decoded.height).toBe(160);
      expect(hero.width).toBe(240);
      expect(hero.height).toBe(160);
      // Selected area rect (20,10,120,80) is solid red at 2x; sample center pixel.
      const centerIdx = (80 * 240 + 120) * 4;
      expect(decoded.rgba[centerIdx]).toBe(220);
      expect(decoded.rgba[centerIdx + 1]).toBe(40);
      expect(decoded.rgba[centerIdx + 2]).toBe(40);
      expect(decoded.rgba[centerIdx + 3]).toBe(255);
      // Outside blue rect (x=200..280 in world) must not appear anywhere in the 240x160 PNG.
      let bluePixels = 0;
      let redPixels = 0;
      for (let i = 0; i < decoded.rgba.length; i += 4) {
        const r = decoded.rgba[i]!;
        const g = decoded.rgba[i + 1]!;
        const b = decoded.rgba[i + 2]!;
        const a = decoded.rgba[i + 3]!;
        if (a > 0 && b > 150 && r < 80 && g < 80) bluePixels += 1;
        if (a > 0 && r > 150 && g < 80 && b < 80) redPixels += 1;
      }
      expect(bluePixels).toBe(0);
      expect(redPixels).toBe(240 * 160);
      expect(JSON.stringify(doc)).toBe(before);

      // Duplicate name "Hero" resolved to distinct file without overwriting the first.
      const second = result.files[1]!;
      expect(second.fileName).toBe("Hero-2.png");
      const decodedSecond = decodePng(second.bytes);
      expect(decodedSecond.width).toBe(80);
      expect(decodedSecond.height).toBe(60);
      expect(second.sha256).not.toBe(hero.sha256);
      // First file was not overwritten by the second export.
      expect(decodePng(hero.bytes).width).toBe(240);
      expect(result.manifest.files.map((entry) => [entry.file, entry.width, entry.height])).toEqual([
        ["Hero.png", 240, 160],
        ["Hero-2.png", 80, 60],
      ]);
      expect(result.manifest.files[0]!.sha256).toBe(hero.sha256);
      expect(result.manifest.files[1]!.sha256).toBe(second.sha256);
    } finally {
      renderer.dispose();
    }
  });
});
