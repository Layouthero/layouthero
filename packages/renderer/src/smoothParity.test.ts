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

/** The rects fixture with the 80x40 "card" given 16px corners at the requested smoothing (fake data only). */
function wireWithSmooth(smooth: number): string {
  const doc = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
    manifest: { pages: Array<{ nodes: Array<Record<string, unknown>> }> };
  };
  const card = doc.manifest.pages[0]!.nodes.find((node) => node.id === "card")!;
  card.surface = { corners: { radii: [16, 16, 16, 16], smooth, proportion_lock: false } };
  return JSON.stringify(doc);
}

function nativeRgba(wire: string, dir: string, name: string): Buffer {
  const wirePath = path.join(dir, `${name}.json`);
  const rgbaPath = path.join(dir, `${name}.rgba`);
  fs.writeFileSync(wirePath, wire);
  const run = spawnSync(
    binPath,
    ["project", "--document", wirePath, "--width", String(WIDTH), "--height", String(HEIGHT), "--rgba", rgbaPath],
    { encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  return fs.readFileSync(rgbaPath);
}

parity("D59 corner smoothing: native and wasm parity", () => {
  it("renders smooth 0 and smooth 1 identically in native and wasm, and smooth 1 differs from smooth 0", async () => {
    expect(fs.existsSync(binPath), `missing native binary ${binPath}`).toBe(true);
    expect(fs.existsSync(wasmPath), `missing wasm ${wasmPath}`).toBe(true);
    // Never writes tracked files: temp dir only.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-d59-"));
    try {
      const renderer = await openRustRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
      const pixels: Record<string, Buffer> = {};
      for (const smooth of [0, 1]) {
        const wire = wireWithSmooth(smooth);
        const native = nativeRgba(wire, dir, `smooth-${smooth}`);
        const wasm = Buffer.from(renderer.project(fromJson(wire), WIDTH, HEIGHT).rgba);
        expect(wasm.equals(native), `smooth ${smooth}: wasm must equal native byte for byte`).toBe(true);
        pixels[String(smooth)] = native;
      }
      renderer.dispose();
      expect(pixels["1"]!.equals(pixels["0"]!)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
