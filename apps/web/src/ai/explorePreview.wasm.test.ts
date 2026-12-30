/**
 * @vitest-environment node
 *
 * Explore previews with the real WASM renderer: every direction's derived document is drawn from its
 * own operations (distinct pixels), the base document is untouched, and limits are reported honestly.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { ExplorationBoard } from "@layouthero/proposal";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { previewPageId, renderDocumentPreview } from "./explorePreview.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

function frame(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 64, height: 48, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  } as Node;
}

function doc(): Document {
  const iso = "2026-12-21T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-p"),
      project_id: parseId("proj-p"),
      title: "P",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "P1", nodes: [frame("frame-1")], ordered_root_ids: [parseId("frame-1")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function decodeUrl(src: string): Uint8Array {
  return new Uint8Array(Buffer.from(src.replace("data:image/png;base64,", ""), "base64"));
}

/** One pixel of an 8-bit RGBA PNG (all five scanline filters handled). */
function pixel(png: Uint8Array, x: number, y: number): number[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let width = 0;
  const idats: Uint8Array[] = [];
  while (offset < png.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(png[offset + 4]!, png[offset + 5]!, png[offset + 6]!, png[offset + 7]!);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") width = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, false);
    if (type === "IDAT") idats.push(data);
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idats));
  const stride = width * 4;
  const rows: Uint8Array[] = [];
  for (let row = 0; row <= y; row += 1) {
    const filter = raw[row * (stride + 1)]!;
    const line = new Uint8Array(raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1)));
    const prev = rows[row - 1] ?? new Uint8Array(stride);
    for (let i = 0; i < stride; i += 1) {
      const left = i >= 4 ? line[i - 4]! : 0;
      const up = prev[i]!;
      const upLeft = i >= 4 ? prev[i - 4]! : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      line[i] = (line[i]! + add) & 0xff;
    }
    rows.push(line);
  }
  const at = x * 4;
  return [rows[y]![at]!, rows[y]![at + 1]!, rows[y]![at + 2]!, rows[y]![at + 3]!];
}

describe("Explore preview (real WASM renderer)", () => {
  it("draws each direction's derived document with its own pixels and leaves the base alone", async () => {
    expect(fs.existsSync(wasmPath)).toBe(true);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const base = doc();
      const board = new ExplorationBoard(structuredClone(base));
      const paints = [
        { r: 200, g: 20, b: 20 },
        { r: 20, g: 200, b: 20 },
        { r: 20, g: 20, b: 200 },
      ];
      for (const [index, paint] of paints.entries()) {
        const created = await board.createBranch({
          id: `direction-${index + 1}`,
          name: `d${index + 1}`,
          rationale: "r",
          tradeoffs: "t",
          operations: [{ kind: "SetStyle", id: parseId("frame-1"), paint: { kind: "solid", ...paint, a: 255 } }],
        });
        expect(created.ok).toBe(true);
      }
      const pageId = previewPageId(base, ["frame-1"]);
      expect(pageId).toBe("page-1");
      const baseState = await renderDocumentPreview(renderer, board.getBaseDocument(), pageId);
      expect(baseState.status).toBe("ready");
      if (baseState.status !== "ready") return;
      expect(pixel(decodeUrl(baseState.src), 10, 10).slice(0, 3)).toEqual([255, 255, 255]);

      const seen: string[] = [];
      for (const [index, paint] of paints.entries()) {
        const branch = board.getBranch(`direction-${index + 1}`)!;
        const state = await renderDocumentPreview(renderer, branch.document, pageId);
        expect(state.status).toBe("ready");
        if (state.status !== "ready") return;
        expect(state.width).toBeGreaterThan(0);
        expect(pixel(decodeUrl(state.src), 10, 10).slice(0, 3)).toEqual([paint.r, paint.g, paint.b]);
        seen.push(state.src);
      }
      expect(new Set(seen).size).toBe(3);
      // The base document object was never changed by deriving or drawing directions.
      expect(base.manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "solid", r: 255, g: 255, b: 255, a: 255 });
    } finally {
      renderer.dispose();
    }
  });

  it("draws a page wider than a picture may be smaller, with the sizes and places of the page", async () => {
    const wide = doc();
    const page = wide.manifest.pages[0]!;
    const place = (x: number) => ({ geometry: { x, y: 0, width: 2000, height: 1000, rotation: 0 } });
    page.nodes = [frame("left", { ...place(0), paint: { kind: "solid", r: 250, g: 0, b: 0, a: 255 } }), frame("right", { ...place(4000), paint: { kind: "solid", r: 0, g: 0, b: 250, a: 255 } })];
    page.ordered_root_ids = [parseId("left"), parseId("right")];
    const renderer = await openCanvasRenderer(fs.readFileSync(wasmPath));
    try {
      const state = await renderDocumentPreview(renderer, wide, "page-1");
      if (state.status !== "ready") throw new Error(state.reason);
      expect([state.width, state.height]).toEqual([6000, 1000]);
      expect(state.boxes!.get("right")).toMatchObject({ x: 4000, width: 2000, height: 1000 });
      const png = decodeUrl(state.src);
      const drawn = new DataView(png.buffer, png.byteOffset).getUint32(16, false);
      expect(drawn).toBeLessThanOrEqual(4096);
      const at = (x: number) => pixel(png, Math.floor((x * drawn) / 6000), 20);
      expect(at(1000)).toEqual([250, 0, 0, 255]);
      expect(at(5000)).toEqual([0, 0, 250, 255]);
    } finally {
      renderer.dispose();
    }
  });

  it("reports an empty page and a missing page instead of drawing", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const empty = doc();
      empty.manifest.pages[0]!.nodes = [];
      empty.manifest.pages[0]!.ordered_root_ids = [];
      expect(await renderDocumentPreview(renderer, empty, "page-1")).toEqual({ status: "unavailable", reason: "empty" });
      expect(await renderDocumentPreview(renderer, doc(), "nope")).toEqual({ status: "unavailable", reason: "no-page" });
    } finally {
      renderer.dispose();
    }
  });
});
