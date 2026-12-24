/**
 * @vitest-environment node
 */
// An angular gradient on a non-square box is exported as a PNG drawn by the real Rust/WASM renderer.
// Parity: those pixels equal the engine's own render of the same node (export area, 2x).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { FORMAT_VERSION, parseId, sha256Hex, type Document, type FillLayer, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { angularRasterPixels, rasterizeAngularFills } from "./angularRaster.ts";
import { buildExportBundle } from "./exportBundle.ts";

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


const stop = (id: string, offset: number, r: number, g: number, b: number) => ({ id, offset, color: { r, g, b, a: 255 } });

function angularFill(id: string, opacity = 1): FillLayer {
  return {
    id,
    visible: true,
    opacity,
    blend: "normal",
    paint: {
      kind: "gradient",
      gradient: {
        kind: "angular",
        cx: 0.3,
        cy: 0.6,
        rotation: 35,
        stops: [stop("s1", 0, 255, 0, 0), stop("s2", 0.5, 0, 200, 40), stop("s3", 1, 0, 0, 255)],
      },
    },
  } as FillLayer;
}

function makeNode(id: string, x: number, y: number, w: number, h: number, fill: FillLayer, sizeMode: Node["size_mode"] = ["fixed", "fixed"]): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: sizeMode,
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    surface: { fills: [fill] },
  } as Node;
}

function makeDocument(nodes: Node[], areas: Array<{ id: string; rect: { x: number; y: number; width: number; height: number } }> = []): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-angular"),
      project_id: parseId("proj-angular"),
      title: "Angular raster",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.map((n) => n.id),
          export_areas: areas.map((a) => ({ id: parseId(a.id), name: a.id, rect: a.rect })),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as Document;
}

describeWasm("angular gradient export through the real WASM renderer", () => {
  const open = async () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

  it.each([
    ["non-square fixed 200x100, opaque", makeNode("wide", 30, 20, 200, 100, angularFill("f1")), ["fixed", "fixed"]],
    ["non-square fixed 90x150, fill opacity 0.6", makeNode("tall", 10, 40, 90, 150, angularFill("f2", 0.6)), ["fixed", "fixed"]],
    ["unfixed (fill width) 120x60", makeNode("hug", 5, 5, 120, 60, angularFill("f3"), ["fill", "fixed"]), ["fill", "fixed"]],
  ] as const)("PNG pixels equal the engine's own render of the node fill: %s", async (_name, target) => {
    const renderer = await open();
    try {
      const { x, y, width, height } = target.geometry;
      const doc = makeDocument([target], [{ id: "area-node", rect: { x, y, width, height } }]);
      const before = JSON.stringify(doc);
      const editor = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 2, renderer, generatedAt: "2026-12-21T00:00:00.000Z" });
      expect(editor.ok).toBe(true);
      if (!editor.ok) return;
      const raster = await rasterizeAngularFills(doc, renderer);
      expect(raster.failed).toEqual([]);
      expect(raster.files).toHaveLength(1);
      const exported = decodePng(raster.files[0]!.bytes);
      const engine = decodePng(editor.files[0]!.bytes);
      expect([exported.width, exported.height]).toEqual([width * 2, height * 2]);
      expect([engine.width, engine.height]).toEqual([width * 2, height * 2]);
      expect(Buffer.from(exported.rgba).equals(Buffer.from(engine.rgba))).toBe(true);
      // Not a flat colour: the gradient is really there.
      const distinct = new Set<number>();
      for (let i = 0; i < exported.rgba.length; i += 4 * 97) distinct.add((exported.rgba[i]! << 16) | (exported.rgba[i + 1]! << 8) | exported.rgba[i + 2]!);
      expect(distinct.size).toBeGreaterThan(20);
      expect(JSON.stringify(doc)).toBe(before);
    } finally {
      renderer.dispose();
    }
  });

  it("draws only the fill: a stroke, shadow or node opacity of the node never lands in the PNG", async () => {
    const renderer = await open();
    try {
      const plain = makeNode("a", 0, 0, 160, 80, angularFill("f1"));
      const dressed = {
        ...makeNode("a", 0, 0, 160, 80, angularFill("f1")),
        surface: {
          fills: [angularFill("f1")],
          strokes: [{ id: "s", visible: true, color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 6, align: "inner", dash: [], cap: "butt", join: "miter" }],
        },
      } as Node;
      const a = await rasterizeAngularFills(makeDocument([plain]), renderer);
      const b = await rasterizeAngularFills(makeDocument([dressed]), renderer);
      expect(b.files[0]!.sha256).toBe(a.files[0]!.sha256);
    } finally {
      renderer.dispose();
    }
  });

  it("caps the size at the render surface and gives up when even 1x does not fit", () => {
    expect(angularRasterPixels(200, 100)).toEqual({ w: 400, h: 200 });
    expect(angularRasterPixels(3000, 100)).toEqual({ w: 4096, h: 137 });
    expect(angularRasterPixels(5000, 100)).toBeNull();
  });

  it("buildExportBundle ships the PNG, points the CSS and the React code at it, and keeps conic on a square box", async () => {
    const wide = makeNode("wide", 0, 0, 200, 100, angularFill("f1"));
    const square = makeNode("sq", 0, 0, 80, 80, angularFill("f2"));
    const doc = makeDocument([wide, square]);
    const result = await buildExportBundle(doc, {}, open);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { files, diagnostics } = result.value;
    const pngs = files.filter((f) => f.kind === "png");
    // Content-hash naming (M4-03.01): the path is the sha256 of the PNG bytes.
    const hashed = `assets/${await sha256Hex(pngs[0]!.bytes!)}.png`;
    expect(pngs.map((f) => f.path)).toEqual([hashed]);
    expect(pngs[0]!.mimeType).toBe("image/png");
    const decoded = decodePng(pngs[0]!.bytes!);
    expect([decoded.width, decoded.height]).toEqual([400, 200]);
    const css = files.find((f) => f.kind === "css")!.text!;
    expect(css).toContain(`background-image: url("${hashed}");`);
    expect(css).toContain("background-size: 100% 100%;");
    expect(css.match(/conic-gradient/g)).toHaveLength(1); // only the square box
    expect(css.indexOf("conic-gradient")).toBeGreaterThan(css.indexOf(".lh-sq {"));
    expect(files.find((f) => f.kind === "tsx")!.text!).toContain(hashed);
    expect(result.value.manifest.files.map((f) => f.path)).toContain(hashed);
    const note = diagnostics.filter((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR");
    expect(note.length).toBeGreaterThan(0);
    expect(note.every((d) => d.nodeId === "wide" && /PNG image/.test(d.message))).toBe(true);
  });

  it("buildExportBundle falls back to conic-gradient and reports it when the renderer cannot open", async () => {
    const doc = makeDocument([makeNode("wide", 0, 0, 200, 100, angularFill("f1"))]);
    const result = await buildExportBundle(doc, {}, async () => {
      throw new Error("no wasm");
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.files.some((f) => f.kind === "png")).toBe(false);
    expect(result.value.files.find((f) => f.kind === "css")!.text).toContain("conic-gradient");
    expect(result.value.diagnostics.some((d) => d.ruleId === "SURFACE_GRADIENT_ANGULAR_RASTER_FAILED" && /no wasm/.test(d.message))).toBe(true);
  });
});
