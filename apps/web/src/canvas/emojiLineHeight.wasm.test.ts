/**
 * @vitest-environment node
 */
// V5-E03: an emoji makes no line higher in the engine; the browser's copies of the text follow it.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMOJI_FONT, parseId, PINNED_FONT_ID } from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const root = path.join(__dirname, "../../../..");
const WASM = path.join(root, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const FONT = path.join(root, "apps/web/public/fonts", `emoji-${EMOJI_FONT.sha256.slice(0, 16)}.ttf`);

describe.skipIf(!fs.existsSync(WASM) || !fs.existsSync(FONT))("the height of a line with emoji (needs the fetched emoji font)", () => {
  it("is that of the words alone", async () => {
    const engine = await openRustRenderer(new Uint8Array(fs.readFileSync(WASM)));
    try {
      engine.registerAsset!(`emoji:${EMOJI_FONT.sha256}`, new Uint8Array(fs.readFileSync(FONT)));
      const height = (characters: string) => {
        const node = makeSurfaceNode("t", { kind: "text", size_mode: ["hug", "hug"], text: { characters, font_size: 28, font_id: PINNED_FONT_ID } });
        const document = { ...makeSurfaceDocument([node]), script_fonts: { emoji: true as const } };
        document.manifest = { ...document.manifest, required_features: ["text.emoji.1"] };
        const scene = engine.projectShapes(document, 600, 200);
        expect(scene.diagnostics.filter((item) => item.code === "EMOJI_FONT_MISSING" || item.code === "MISSING_GLYPH")).toEqual([]);
        return scene.nodes.find((item) => item.id === parseId("t").value)!.height;
      };
      expect(height("Ship it 🚀 ❤️")).toBe(height("Ship it"));
      expect(height("🚀")).toBe(height("Ship it"));
    } finally {
      engine.dispose();
    }
  });
});
