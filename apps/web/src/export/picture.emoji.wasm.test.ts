/**
 * @vitest-environment node
 *
 * V5-F14 with V5-E03: a picture is not made with boxes where emoji belong because the emoji font did not load.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EMOJI_FONT, PINNED_FONT_ID, readPictureRequest, type Document } from "@layouthero/core";
import { drawPicture } from "@layouthero/export";
import { keepEmojiFont } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const design = (): Document => ({
  ...documentOf("Emoji", [[
    layer("frame", "Card", [0, 0, 200, 60], { rgb: [255, 255, 255] }),
    layer("text", "Title", [10, 10, 180, 30], { inside: "Card", rgb: [0, 0, 0], text: { characters: "Hi 😀", font_size: 16, font_id: PINNED_FONT_ID } }),
  ]]),
  script_fonts: { emoji: true },
});

describeWasm("pictures with color emoji", () => {
  const draw = async (source: { kind: "layers"; layer_ids: string[] }) => {
    const read = readPictureRequest({ page_id: "page-1", source });
    if (!read.ok) throw new Error(read.message);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      return await drawPicture({ document: design(), request: read.request, renderer, imageProblem: () => null });
    } finally {
      renderer.dispose();
    }
  };

  // The order matters: once a font is kept, this thread has it.
  it.each([["the frame", "Card"], ["the text alone", "Title"]])("is refused in words without the emoji font: %s", async (_, id) => {
    const result = await draw({ kind: "layers", layer_ids: [id] });
    expect(result.ok ? "drawn" : result.message).toMatch(/^The picture of \w+ needs the emoji font/);
  }, 120_000);

  it("is made once the font is there", async () => {
    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/fonts/box-color.ttf"))));
    expect((await draw({ kind: "layers", layer_ids: ["Card"] })).ok).toBe(true);
  }, 120_000);
});
