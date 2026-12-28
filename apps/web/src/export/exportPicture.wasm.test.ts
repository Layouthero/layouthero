/**
 * @vitest-environment node
 *
 * V5-F14: what the editor adds to the picture export: the stored files of the design, the name of the file, the
 * encoders and the words of a refusal in the language of the interface.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, readPictureRequest, type Document, type Node, type PictureRequest } from "@layouthero/core";
import type { EncoderName } from "@layouthero/export/src/encoders";
import { setLocale } from "../i18n/index.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { GRID4_TEXEL, decodePngForTest, grid4Png } from "../test/pngFixture.ts";
import { layer, documentOf } from "../test/realDoc.ts";
import { exportPicture, type PictureRunInput } from "./exportPicture.ts";
import { EncoderUnavailable } from "./encoderLoader.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const jpgPath = path.join(repo, "target/wasm32-unknown-unknown/encoders/lh_encode_jpg.wasm");
const describeWasm = (fs.existsSync(wasmPath) && fs.existsSync(jpgPath)) || process.env.CI ? describe : describe.skip;

const SHA = "b".repeat(64);
const image: PictureRunInput["assets"][number] = { sha256: SHA, mimeType: "image/png", bytes: grid4Png() };

/** A 4 x 4 layer filled with the 4 x 4 test image. */
const withImage = (): Document => {
  const document = documentOf("Picture", [[layer("rect", "Hero image", [10, 10, 4, 4], {
    surface: { fills: [{ id: "img", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: SHA, status: "ok" } }] },
  } as unknown as Partial<Node>)]]);
  return document;
};

function request(more: Record<string, unknown> = {}): PictureRequest {
  const read = readPictureRequest({ page_id: "page-1", source: { kind: "layers", layer_ids: ["Hero image"] }, ...more });
  if (!read.ok) throw new Error(read.message);
  return read.request;
}

const fromDisk = async (name: EncoderName): Promise<BufferSource> =>
  new Uint8Array(fs.readFileSync(path.join(repo, `target/wasm32-unknown-unknown/encoders/lh_encode_${name}.wasm`)));

describeWasm("V5-F14 the picture of the editor", () => {
  afterEach(() => setLocale("en"));

  const run = async (wanted: PictureRequest, more: { assets?: PictureRunInput["assets"]; encoders?: typeof fromDisk; signal?: AbortSignal; onStage?: (stage: string) => void } = {}) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      return await exportPicture(
        { document: withImage(), request: wanted, assets: more.assets ?? [image] },
        { renderer, encoders: more.encoders ?? fromDisk, ...(more.signal ? { signal: more.signal } : {}), ...(more.onStage ? { onStage: more.onStage } : {}) },
      );
    } finally {
      renderer.dispose();
    }
  };

  it("draws the stored images of the design and names the file after the layer", async () => {
    const stages: string[] = [];
    const result = await run(request(), { onStage: (stage) => stages.push(stage) });
    if (!result.ok) throw new Error(result.message);
    expect([result.fileName, result.mimeType, result.width, result.height]).toEqual(["Hero_image.png", "image/png", 4, 4]);
    expect(Array.from(decodePngForTest(result.bytes).rgba.subarray(0, 4))).toEqual(Array.from(GRID4_TEXEL(0, 0)));
    expect(stages).toEqual(["drawing", "writing"]);
  });

  it("writes an SVG with the stored bytes of the image, as the command line does", async () => {
    const result = await run(request({ format: "svg" }));
    if (!result.ok) throw new Error(result.message);
    expect(new TextDecoder().decode(result.bytes)).toContain(Buffer.from(image.bytes).toString("base64"));
    expect([result.fileName, result.mimeType]).toEqual(["Hero_image.svg", "image/svg+xml"]);
  });

  it("writes the other formats with the encoder it is given", async () => {
    const result = await run(request({ format: "jpg" }));
    if (!result.ok) throw new Error(result.message);
    expect([result.fileName, result.mimeType]).toEqual(["Hero_image.jpg", "image/jpeg"]);
    expect(Array.from(result.bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  });

  it("says that an image is missing, in the language of the interface", async () => {
    setLocale("pl");
    const result = await run(request(), { assets: [] });
    expect(result).toEqual({ ok: false, message: "Obraz warstwy Hero image wymaga zdjęcia, którego nie ma w tym projekcie." });
  });

  it("says that an encoder is not on this device and gives no file", async () => {
    const offline = async (name: EncoderName): Promise<BufferSource> => {
      throw new EncoderUnavailable(name);
    };
    const result = await run(request({ format: "webp" }), { encoders: offline });
    expect(result).toEqual({ ok: false, message: "The WebP encoder is not on this device yet. Connect to the network and export again." });
  });

  it("a cancelled picture gives no file", async () => {
    const control = new AbortController();
    control.abort();
    const result = await run(request(), { signal: control.signal });
    expect(result).toMatchObject({ ok: false, cancelled: true });
  });
});
