// An angular gradient on a non-square (or unfixed) box cannot be a CSS conic-gradient: CSS measures
// the angle in pixels, the editor in box space. The export therefore draws that one fill with the
// real Rust/WASM renderer and ships the PNG in the bundle (see `angularRasterTargets` in
// @layouthero/export). The derived document holds only that fill, so nothing else lands in the PNG.
import { angularRasterTargets, type AngularRasterTarget, type RasterFillRef } from "@layouthero/export";
import { sha256Hex, type Document, type Node } from "@layouthero/core";
import { layersLeftOut, type RustRenderer } from "@layouthero/renderer";
import { MAX_RENDER_SURFACE } from "../canvas/surface.ts";

/** Device pixel ratio of the exported image; reduced only to stay inside the render surface limit. */
export const ANGULAR_RASTER_DPR = 2;

export interface AngularRasterFile {
  /** Path in the bundle, e.g. `assets/lh-angular-n1-f1.png`. */
  path: string;
  bytes: Uint8Array;
  sha256: string;
  width: number;
  height: number;
  nodeId: string;
  fillId: string;
}

export interface AngularRasterResult {
  files: AngularRasterFile[];
  refs: Record<string, RasterFillRef>;
  /** Fills that could not be drawn; the exporter keeps a conic-gradient for them and says so. */
  failed: Array<{ nodeId: string; fillId: string; reason: string }>;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
}

/** Pixel size of the PNG for a box, or null when even 1x does not fit the render surface. */
export function angularRasterPixels(width: number, height: number): { w: number; h: number } | null {
  const scale = Math.min(ANGULAR_RASTER_DPR, MAX_RENDER_SURFACE / width, MAX_RENDER_SURFACE / height);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  if (w < Math.round(width) || h < Math.round(height) || w < 1 || h < 1) return null;
  return { w, h };
}

/** Document holding one root rect that carries only the fill, `w` x `h` raster pixels at the origin. */
export function buildAngularRasterDocument(document: Document, target: AngularRasterTarget, w: number, h: number): Document {
  const node: Node = {
    id: target.node.id,
    kind: "rect",
    name: target.node.name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [MAX_RENDER_SURFACE, MAX_RENDER_SURFACE],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    // CSS keeps the layer's blend mode (`background-blend-mode`); the image itself is drawn normal.
    surface: { fills: [{ ...target.fill, visible: true, blend: "normal" }] },
  } as Node;
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: [{ id: document.manifest.pages[0]!.id, name: "angular-raster", nodes: [node], ordered_root_ids: [node.id] }],
    },
  };
}

export async function rasterizeAngularFills(document: Document, renderer: RustRenderer): Promise<AngularRasterResult> {
  const result: AngularRasterResult = { files: [], refs: {}, failed: [] };
  for (const target of angularRasterTargets(document)) {
    const fail = (reason: string) => result.failed.push({ nodeId: target.nodeId, fillId: target.fillId, reason });
    const pixels = angularRasterPixels(target.width, target.height);
    if (!pixels) {
      fail(`box ${target.width}x${target.height} exceeds the ${MAX_RENDER_SURFACE}px render surface`);
      continue;
    }
    try {
      const derived = buildAngularRasterDocument(document, target, pixels.w, pixels.h);
      const scene = renderer.projectShapes(derived, pixels.w, pixels.h);
      if (layersLeftOut(derived, scene).length > 0) {
        fail("the renderer did not draw the layer");
        continue;
      }
      const { png } = scene;
      if (!png || png.byteLength === 0 || !hasPngSignature(png)) {
        fail("the renderer returned no PNG");
        continue;
      }
      result.files.push({
        path: target.path,
        bytes: png,
        sha256: await sha256Hex(png),
        width: pixels.w,
        height: pixels.h,
        nodeId: target.nodeId,
        fillId: target.fillId,
      });
      result.refs[target.key] = { path: target.path, width: pixels.w, height: pixels.h };
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : String(cause));
    }
  }
  return result;
}
