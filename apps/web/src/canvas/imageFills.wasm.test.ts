/**
 * @vitest-environment node
 *
 * D06 through the real lh_adapter.wasm: image fills draw the decoded pixels of the registered
 * asset (never a hash colour), with the image adjustment applied, inside a D05 render region,
 * and show a visible placeholder when the asset is missing or cannot be decoded.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { GRID4_TEXEL, grid4Png, grid4Rgba } from "../test/pngFixture.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixturePath = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const W = 160;
const H = 120;
const SHA = "d".repeat(64);

/** Fixture `card` (80x40 at 10,10) with one image fill for `assetRef`. */
function documentWithImageFill(assetRef: string, adjust: Record<string, unknown> | null = null): Document {
  const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  const card = raw.manifest.pages[0].nodes.find((n: { id: string }) => n.id === "card");
  card.surface = {
    fills: [
      { id: "img", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: assetRef, status: "ok" } },
    ],
    ...(adjust ? { image_adjust: adjust } : {}),
  };
  return fromJson(JSON.stringify(raw));
}

async function open(): Promise<RustRenderer> {
  return openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
}

function pixel(rgba: Uint8Array, width: number, x: number, y: number): number[] {
  const i = (y * width + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
}

function near(got: number[], want: readonly number[], tol = 4): void {
  for (let c = 0; c < 4; c += 1) expect(Math.abs(got[c]! - want[c]!), `${got} vs ${want}`).toBeLessThanOrEqual(tol);
}

withWasm("D06 image fills in the real WASM renderer", () => {
  it("paints the decoded PNG pixels at their canvas positions (cover, centred)", async () => {
    const renderer = await open();
    try {
      expect(renderer.registerAsset!(SHA, grid4Png())).toEqual({ ok: true, width: 4, height: 4 });
      const { rgba } = renderer.projectShapes(documentWithImageFill(SHA), W, H);
      // Card box 80x40 at (10,10): cover scale 20 px/texel, texel rows 1..2 visible.
      near(pixel(rgba, W, 10 + 10, 10 + 10), GRID4_TEXEL(0, 1));
      near(pixel(rgba, W, 10 + 70, 10 + 10), GRID4_TEXEL(3, 1));
      near(pixel(rgba, W, 10 + 10, 10 + 30), GRID4_TEXEL(0, 2));
      near(pixel(rgba, W, 10 + 70, 10 + 30), GRID4_TEXEL(3, 2));
      // Outside the card the page background is untouched.
      expect(pixel(rgba, W, 5, 5)).toEqual([240, 240, 240, 255]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("changes the pixels with an adjustment, and RGBA registered by the host paints the same", async () => {
    const renderer = await open();
    try {
      renderer.registerAsset!(SHA, grid4Png());
      renderer.registerAssetRgba!("e".repeat(64), 4, 4, grid4Rgba());
      const plain = renderer.projectShapes(documentWithImageFill(SHA), W, H).rgba.slice();
      const viaRgba = renderer.projectShapes(documentWithImageFill("e".repeat(64)), W, H).rgba.slice();
      expect(Buffer.from(viaRgba).equals(Buffer.from(plain))).toBe(true);
      const ev1 = { exposure: 1, saturation: 0, contrast: 0, decode: "ok", last_good: null };
      const adjusted = renderer.projectShapes(documentWithImageFill(SHA, ev1), W, H).rgba;
      // +1 EV doubles each channel: texel (0,1) = [20,80,200] -> [40,160,255].
      near(pixel(adjusted, W, 20, 20), [40, 160, 255, 255]);
      expect(pixel(adjusted, W, 20, 20)).not.toEqual(pixel(plain, W, 20, 20));
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("keeps the pixels inside a D05 render region and at the right offset", async () => {
    const renderer = await open();
    try {
      renderer.registerAsset!(SHA, grid4Png());
      const doc = documentWithImageFill(SHA);
      const whole = renderer.projectFrame!(doc, W, H, { profile: "shapes" }).rgba.slice();
      const region = { x: 30, y: 15, width: 60, height: 40 };
      const part = renderer.projectFrame!(doc, W, H, { profile: "shapes", region });
      expect(part.width).toBe(60);
      expect(part.height).toBe(40);
      // World (40,20) is window (10,5) and card-local (30,10): the centre of texel (1,1).
      near(pixel(part.rgba, 60, 10, 5), pixel(whole, W, 40, 20), 1);
      near(pixel(part.rgba, 60, 10, 5), GRID4_TEXEL(1, 1), 6);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("paints a visible placeholder, not a flat colour, for a missing asset", async () => {
    const renderer = await open();
    try {
      const { rgba } = renderer.projectShapes(documentWithImageFill("f".repeat(64)), W, H);
      const seen = new Set<string>();
      for (let y = 12; y < 48; y += 1) for (let x = 12; x < 88; x += 1) seen.add(pixel(rgba, W, x, y).join(","));
      expect([...seen].sort()).toEqual(["190,190,190,255", "226,226,226,255"]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("reports undecodable bytes, paints the error placeholder, and drops an asset on removeAsset", async () => {
    const renderer = await open();
    try {
      const bad = renderer.registerAsset!("a".repeat(64), new TextEncoder().encode("not an image"));
      expect(bad.ok).toBe(false);
      const { rgba } = renderer.projectShapes(documentWithImageFill("a".repeat(64)), W, H);
      const seen = new Set<string>();
      for (let y = 12; y < 48; y += 1) for (let x = 12; x < 88; x += 1) seen.add(pixel(rgba, W, x, y).join(","));
      expect([...seen].sort()).toEqual(["214,96,96,255", "250,205,205,255"]);

      renderer.registerAsset!(SHA, grid4Png());
      const good = renderer.projectShapes(documentWithImageFill(SHA), W, H).rgba.slice();
      renderer.removeAsset!(SHA);
      const gone = renderer.projectShapes(documentWithImageFill(SHA), W, H).rgba;
      expect(Buffer.from(gone).equals(Buffer.from(good))).toBe(false);
      renderer.registerAsset!(SHA, grid4Png());
      renderer.clearAssets!();
      expect(
        Buffer.from(renderer.projectShapes(documentWithImageFill(SHA), W, H).rgba).equals(Buffer.from(good)),
      ).toBe(false);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
