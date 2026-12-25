/**
 * @vitest-environment node
 *
 * The picture of a frame in Play comes with the places of the links of its texts, from the real engine.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { rasterizeFrame } from "./framePreview.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixture = path.join(repoDir, "packages/core/src/__fixtures__/v41-text-runs/text-runs.json");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

withWasm("links of a text in Play", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  it("has the box of a link over its letters", async () => {
    const document = fromJson(fs.readFileSync(fixture, "utf8"));
    const result = await rasterizeFrame({ document, frameId: "frame", renderer });
    if (!result.ok) throw new Error(result.error);
    const links = result.raster.textLinks ?? [];
    expect(links.map((link) => [link.nodeId, link.url])).toEqual([["latin", "https://example.com/docs"]]);
    const [link] = links;
    // Inside the layer "latin" (16, 16, 328 × 64), a part of one line.
    expect(link!.x).toBeGreaterThan(16);
    expect(link!.x + link!.width).toBeLessThanOrEqual(344);
    expect(link!.y).toBeGreaterThanOrEqual(16);
    expect(link!.y + link!.height).toBeLessThanOrEqual(80);
    expect(link!.width).toBeGreaterThan(20);
    expect(link!.width).toBeLessThan(80);
  });
});
