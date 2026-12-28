// @vitest-environment node
//
// A moving picture stills: the canvas, a PNG, an SVG and a PDF all show its first frame.
// The GIF below is 2x1: the first frame is red, the second blue, so a second frame leaking in
// would show blue, and the GIF bytes themselves in an SVG or PDF would show the header.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readPictureRequest, type Document } from "@layouthero/core";
import { pictureFile } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { decodePng, pixelAt } from "./png.test.util.ts";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..", "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

/** Codes 4 (clear), the pixel twice, 5 (end): the end code stands in four bits, the code size having grown. */
const frame = (index: number): number[] => {
  const codes: Array<[number, number]> = [
    [4, 3],
    [index, 3],
    [index, 3],
    [5, 4],
  ];
  const bits: number[] = [];
  for (const [code, width] of codes) for (let at = 0; at < width; at += 1) bits.push((code >> at) & 1);
  const bytes: number[] = [];
  for (let at = 0; at < bits.length; at += 8) {
    let byte = 0;
    for (let bit = 0; bit < 8 && at + bit < bits.length; bit += 1) byte |= bits[at + bit]! << bit;
    bytes.push(byte);
  }
  return [2, bytes.length, ...bytes, 0];
};

const gif = (frames: readonly number[]): Uint8Array =>
  new Uint8Array([
    ..."GIF89a".split("").map((char) => char.charCodeAt(0)), 2, 0, 1, 0, 0xf1, 0, 0,
    255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255,
    ...frames.flatMap((index) => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, ...frame(index)]),
    0x3b,
  ]);

const SHA = "c".repeat(64);
const GIF = gif([0, 1]);

const withGif = (): Document =>
  documentOf("Moving", [[layer("image", "Pic", [0, 0, 2, 1], { asset_ref: SHA, paint: { kind: "none" } })]]);

const request = (format: string) => {
  const read = readPictureRequest({ page_id: "page-1", source: { kind: "layers", layer_ids: ["Pic"] }, format, size: { by: "scale", value: 1 } });
  if (!read.ok) throw new Error(read.message);
  return read.request;
};

describeWasm("a moving picture stills", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  it("the canvas shows the first frame", () => {
    expect(renderer.registerAsset!(SHA, GIF).ok).toBe(true);
    const scene = renderer.projectShapes(withGif(), 2, 1);
    expect(Array.from(scene.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(Array.from(scene.rgba.subarray(4, 8))).toEqual([255, 0, 0, 255]);
  });

  it("a PNG holds the first frame", async () => {
    renderer.registerAsset!(SHA, GIF);
    const made = await pictureFile({ document: withGif(), request: request("png"), renderer, imageProblem: () => null, originals: { [SHA]: GIF } });
    if (!made.ok) throw new Error(made.message);
    const decoded = decodePng(made.bytes);
    expect(pixelAt(decoded, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(decoded, 1, 0)).toEqual([255, 0, 0, 255]);
  });

  it("an SVG holds a PNG of the first frame, never the GIF", async () => {
    const made = await pictureFile({ document: withGif(), request: request("svg"), renderer, imageProblem: () => null, originals: { [SHA]: GIF } });
    if (!made.ok) throw new Error(made.message);
    const svg = new TextDecoder().decode(made.bytes);
    expect(svg).toContain("data:image/png;base64,");
    expect(svg).not.toContain("data:image/gif");
    expect(svg).not.toContain("GIF89a");
  });

  it("a PDF holds pixels of the first frame, never the GIF", async () => {
    const made = await pictureFile({ document: withGif(), request: request("pdf"), renderer, imageProblem: () => null, originals: { [SHA]: GIF } });
    if (!made.ok) throw new Error(made.message);
    expect(new TextDecoder("latin1").decode(made.bytes)).not.toContain("GIF89a");
    expect(new TextDecoder("latin1").decode(made.bytes)).toContain("/Image");
  });
});
