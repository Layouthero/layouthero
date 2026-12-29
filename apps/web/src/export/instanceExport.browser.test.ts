/**
 * @vitest-environment node
 *
 * DS07: nested component instances export to the boxes the engine draws. The engine scene only lists
 * page layers, so every layer has its own colour and its engine box is read from the engine raster.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, type Browser } from "playwright";
import { fromJson, parseId, toJson, type Component, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath, type Box } from "./layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

const rect = (width: number, height: number, x = 0, y = 0) => ({ x, y, width, height, rotation: 0 });
const paint = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
const none = { kind: "none" as const };
const pad = (n: number) => ({ top: n, right: n, bottom: n, left: n });

function instance(id: string, parent: string, component: string, over: Partial<Node> = {}): Node {
  return boxNode(id, parent, [], { kind: "instance", component_ref: parseId(component), paint: none, ...over });
}

function component(id: string, nodes: Node[], whitelist: string[] = []): Component {
  return {
    id: parseId(id), name: id, group: "g", root_node_id: nodes[0]!.id, nodes,
    overrides_whitelist: whitelist, variant_axes: [], variants: [],
  } as unknown as Component;
}

/** page row -> outer (column) -> [card (grid), pinned card] -> [chip, spanning chip] -> dot. */
function nestedDocument(): Document {
  const base = boxDocument([
    boxNode("page", null, ["inst"], { paint: paint(250, 250, 250), geometry: rect(300, 300) }),
    instance("inst", "page", "outer", {
      geometry: rect(240, 250, 12, 14),
      overrides: { "o-card/c-chip/dot.paint": { solid: { r: 1, g: 2, b: 3, a: 255 } } },
    }),
  ]);
  const components = [
    component("outer", [
      boxNode("o-root", null, ["o-card", "pinned"], {
        paint: paint(200, 0, 0), geometry: rect(240, 250),
        layout: { kind: "column", gap: 8, padding: pad(10), align: "start" },
      }),
      instance("o-card", "o-root", "card", { geometry: rect(200, 120) }),
      instance("pinned", "o-root", "chip", {
        geometry: rect(50, 40),
        placement: { x: { kind: "end", offset: 6 }, y: { kind: "end", offset: 5 } },
      }),
    ]),
    component("card", [
      boxNode("c-root", null, ["wide", "c-chip"], {
        paint: paint(0, 200, 0), geometry: rect(200, 120),
        layout: { kind: "grid", columns: 3, gap: 4, row_gap: 4, padding: pad(6), align: "start" },
      }),
      instance("wide", "c-root", "chip", {
        geometry: rect(100, 30), size_mode: ["fill", "fixed"], grid_span: { columns: 2 },
      } as Partial<Node>),
      instance("c-chip", "c-root", "chip", { geometry: rect(50, 40) }),
    ]),
    component("chip", [
      // The wide chip takes its width from the grid cells, so the chip root fills.
      boxNode("h-root", null, ["dot"], { paint: paint(0, 0, 200), geometry: rect(50, 40) }),
      boxNode("dot", "h-root", [], { paint: paint(200, 200, 0), geometry: rect(12, 10, 5, 7) }),
    ], ["dot.paint"]),
  ];
  return fromJson(toJson({ ...base, components }));
}

/** Bounding box of every solid colour in `rgba` among `colours` ("r,g,b"). */
function colourBoxes(rgba: ArrayLike<number>, width: number, colours: string[]): Record<string, Box[]> {
  const seen = new Set<number>();
  const out: Record<string, Box[]> = Object.fromEntries(colours.map((c) => [c, []]));
  const height = rgba.length / 4 / width;
  const key = (i: number) => `${rgba[i * 4]},${rgba[i * 4 + 1]},${rgba[i * 4 + 2]}`;
  // One box per connected area, so two layers of one colour stay two boxes.
  for (let start = 0; start < width * height; start += 1) {
    const colour = key(start);
    if (seen.has(start) || !(colour in out)) continue;
    let [x0, y0, x1, y1] = [width, height, 0, 0];
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % width;
      const y = Math.floor(i / width);
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)];
      for (const next of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= width * height || seen.has(next) || key(next) !== colour) continue;
        seen.add(next);
        stack.push(next);
      }
    }
    out[colour]!.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  for (const boxes of Object.values(out)) boxes.sort((a, b) => a.y - b.y || a.x - b.x);
  return out;
}

withWasm("export vs engine: nested component instances (Chromium)", () => {
  it("draws every layer of every level where the engine does", async () => {
    const document = nestedDocument();
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    let raster: Buffer;
    try {
      raster = Buffer.from(renderer.projectShapes(document, 300, 300).rgba);
    } finally {
      renderer.dispose();
    }
    const html = exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".html"))!.content;
    const context = await browser!.newContext({ viewport: { width: 400, height: 400 } });
    try {
      const page = await context.newPage();
      await page.setContent(html.replace("</head>", "<style>body{margin:0}</style></head>"));
      const layers = await page.evaluate(() =>
        [...window.document.querySelectorAll(".lh-node")].map((el) => {
          const r = el.getBoundingClientRect();
          const colour = getComputedStyle(el).backgroundColor.match(/\d+/g)!.slice(0, 3).join(",");
          return { colour, box: { x: r.x, y: r.y, width: r.width, height: r.height } };
        }),
      );
      // page, outer, card, 3 chips (two in the card, one pinned) with a dot each.
      expect(layers).toHaveLength(9);
      const colours = [...new Set(layers.map((l) => l.colour))];
      expect(colours).toContain("1,2,3");
      const exported = Object.fromEntries(
        colours.map((c) => [
          c,
          layers.filter((l) => l.colour === c).map((l) => l.box).sort((a, b) => a.y - b.y || a.x - b.x),
        ]),
      );
      expect(exported).toEqual(colourBoxes(raster, 300, colours));
    } finally {
      await context.close();
    }
  }, 120_000);
});
