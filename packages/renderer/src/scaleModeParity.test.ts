import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import { openRustRenderer } from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const binPath = path.join(repo, "target/release/lh-adapter");
const fixturePath = path.join(repo, "benchmarks/native/adapter/fixtures/m1-04-rects.json");

const required = process.env.M1_04_PARITY === "1";
const artifactsReady = fs.existsSync(wasmPath) && fs.existsSync(binPath);
const parity = required || artifactsReady || process.env.CI ? describe : describe.skip;

const WIDTH = 160;
const HEIGHT = 120;
const ASSET = "scale-parity-img";
const IMG_W = 4;
const IMG_H = 4;

/** 4x4 (not the card aspect, so fill and fit differ) fake asset with sixteen distinct opaque texels, so every mode paints a different picture. */
function fakeRgba(): Uint8Array {
  const out = new Uint8Array(IMG_W * IMG_H * 4);
  for (let i = 0; i < IMG_W * IMG_H; i += 1) {
    out.set([30 + i * 28, 255 - i * 30, (i * 97) % 256, 255], i * 4);
  }
  return out;
}

/** The rects fixture with the 80x40 "card" filled by the fake image in the given mode (fake data only). */
function wireWithMode(mode: string | null, tileScale?: number): string {
  const doc = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
    manifest: { pages: Array<{ nodes: Array<Record<string, unknown>> }> };
  };
  const card = doc.manifest.pages[0]!.nodes.find((node) => node.id === "card")!;
  const paint: Record<string, unknown> = { kind: "image", asset_ref: ASSET, status: "ok" };
  if (mode) paint.scale_mode = mode;
  if (tileScale !== undefined) paint.tile_scale = tileScale;
  card.surface = { fills: [{ id: "img", visible: true, opacity: 1, blend: "normal", paint }] };
  return JSON.stringify(doc);
}

function nativeRgba(wire: string, dir: string, name: string, assetPath: string): Buffer {
  const wirePath = path.join(dir, `${name}.json`);
  const rgbaPath = path.join(dir, `${name}.rgba`);
  fs.writeFileSync(wirePath, wire);
  const run = spawnSync(
    binPath,
    [
      "project",
      "--document",
      wirePath,
      "--width",
      String(WIDTH),
      "--height",
      String(HEIGHT),
      "--rgba",
      rgbaPath,
      "--asset-rgba",
      `${ASSET}=${assetPath}:${IMG_W}x${IMG_H}`,
    ],
    { encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  return fs.readFileSync(rgbaPath);
}

parity("image fill scale modes: native and wasm parity", () => {
  it("draws fill, fit, crop and tile (and tile_scale 2) identically in native and wasm, and each differs", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-scale-"));
    try {
      const assetPath = path.join(dir, "asset.rgba");
      fs.writeFileSync(assetPath, fakeRgba());
      const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      const registered = renderer.registerAssetRgba?.(ASSET, IMG_W, IMG_H, fakeRgba());
      expect(registered?.ok).toBe(true);
      const cases: Array<[string, string | null, number | undefined]> = [
        ["absent", null, undefined],
        ["fill", "fill", undefined],
        ["fit", "fit", undefined],
        ["crop", "crop", undefined],
        ["tile", "tile", undefined],
        ["tile2", "tile", 2],
      ];
      const pixels = new Map<string, Buffer>();
      for (const [name, mode, tileScale] of cases) {
        const wire = wireWithMode(mode, tileScale);
        const native = nativeRgba(wire, dir, name, assetPath);
        const wasm = Buffer.from(renderer.project(fromJson(wire), WIDTH, HEIGHT).rgba);
        expect(wasm.equals(native), `${name}: wasm must equal native byte for byte`).toBe(true);
        pixels.set(name, native);
      }
      renderer.dispose();
      // Absent mode is the historical cover, byte for byte.
      expect(pixels.get("absent")!.equals(pixels.get("fill")!)).toBe(true);
      for (const a of ["fill", "fit", "crop", "tile", "tile2"]) {
        for (const b of ["fill", "fit", "crop", "tile", "tile2"]) {
          if (a < b) expect(pixels.get(a)!.equals(pixels.get(b)!), `${a} must differ from ${b}`).toBe(false);
        }
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
