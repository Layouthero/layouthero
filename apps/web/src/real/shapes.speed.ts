/**
 * @vitest-environment node
 *
 * V5-F07: what a page of 500 shapes costs the engine against 500 rectangles of the same size and paint, with 500
 * plain ellipses as a third page to tell the cost of curved outlines from that of shapes. The engine is called
 * directly (layout, drawing and PNG), the pages take turns, and the figure is the median.
 *
 *   cd apps/web && npx vitest run --config vitest.speed.mts src/real/shapes.speed
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { parseId, shapeLayer, type LayerShape, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentOf, layer } from "../test/realDoc.ts";

const ROUNDS = 15;
const [WIDTH, HEIGHT] = [1200, 960];
const wasm = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");

const KINDS: readonly LayerShape[] = [
  { kind: "polygon", sides: 6 },
  { kind: "polygon", sides: 5, radius: 6 },
  { kind: "star", points: 5, ratio: 0.4 },
  { kind: "star", points: 12, ratio: 0.7, radius: 2 },
  { kind: "arc", start: 0, sweep: 260, inner: 0.5 },
];

/** 25 across, 20 down, 40 px each. */
function page(of: (index: number) => LayerShape | null, plain: "rect" | "ellipse" = "rect") {
  const board = layer("frame", "Board", [0, 0, WIDTH, HEIGHT], { rgb: [255, 255, 255] });
  const items = Array.from({ length: 500 }, (_, index): Node => {
    const geometry = { x: 8 + (index % 25) * 47, y: 8 + Math.floor(index / 25) * 47, width: 40, height: 40, rotation: 0 };
    const paint = { kind: "solid" as const, r: 36, g: 82, b: 209, a: 255 };
    const shape = of(index);
    if (!shape) return layer(plain, `r${index}`, [geometry.x, geometry.y, 40, 40], { inside: "Board", rgb: [36, 82, 209] });
    return shapeLayer({ shape, id: parseId(`s${index}`), name: `s${index}`, parent_id: parseId("Board"), geometry, paint });
  });
  return documentOf("Speed", [[board, ...items]]);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

it("times 500 shapes against 500 rectangles and ellipses", { timeout: 300_000 }, async () => {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasm)));
  try {
    const pages = { rectangles: page(() => null), ellipses: page(() => null, "ellipse"), shapes: page((index) => KINDS[index % KINDS.length]!) };
    const names = Object.keys(pages) as (keyof typeof pages)[];
    const times: Record<keyof typeof pages, number[]> = { rectangles: [], ellipses: [], shapes: [] };
    for (let round = -2; round < ROUNDS; round += 1) {
      for (const name of names) {
        const start = performance.now();
        const scene = renderer.projectShapes(pages[name], WIDTH, HEIGHT);
        const spent = performance.now() - start;
        expect(scene.width).toBe(WIDTH);
        // The first two rounds warm the engine up.
        if (round >= 0) times[name].push(spent);
      }
    }
    const figures = names.map((name) => `500 ${name} ${median(times[name]).toFixed(1)} ms`).join(", ");
    console.log(`${figures}; ${WIDTH}x${HEIGHT}, ${ROUNDS} rounds, load ${os.loadavg()[0]!.toFixed(1)} on ${os.cpus().length} cores`);
  } finally {
    renderer.dispose();
  }
});
