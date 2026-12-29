/**
 * @vitest-environment node
 *
 * layout.grid-tracks.1: the exported page puts the layers of a grid with sizes of its own where the
 * engine does, in Chromium, Firefox and WebKit. Many grids are made from a fixed seed: every kind of
 * track, widths that are too narrow and too wide, layers that keep their size, follow their content
 * or fill their cell, content that wraps, and layers across several columns. Where the two differ,
 * the browser is right and the engine is wrong.
 *
 * The browsers do not always agree with each other. A grid where one of the three stands alone and
 * the other two agree with the engine is counted and printed; it is not a fault of the engine. The
 * same holds for one difference of text, not of the grid: in a cell of no width Firefox and WebKit
 * give each space a line of its own, and Chromium and the engine do not.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";
import type { Alignment, Document, GridTrack, Layout, Node, SizeMode } from "@layouthero/core";
import { BUNDLED_FACES } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath, type Box } from "./layoutBoxes.test.util.ts";
// Named cases with their boxes; the engine's own tests run the same file.
import shared from "../../../../packages/core/src/__fixtures__/grid-cases.json";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fontDir = path.join(repoDir, "benchmarks/native/text/fonts");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const ENGINES: Record<string, BrowserType> = { chromium, firefox, webkit };
/** Browsers lay out in 1/60 or 1/64 px and the engine in fractions, so shares differ by such steps. */
const TOLERANCE = 0.6;

function seeded(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
    pick: <T,>(...items: T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}
type Random = ReturnType<typeof seeded>;

const pad = (all: number) => ({ top: all, right: all, bottom: all, left: all });
const track = (random: Random): GridTrack => {
  const kind = random.pick("fr", "px", "auto", "hug");
  if (kind === "px") return { kind, value: random.pick(0, 20, 60, 120, 240) };
  if (kind === "fr") return random.chance(0.7) ? { kind } : { kind, value: random.pick(2, 3, 0.5, 0.25) };
  return { kind };
};

const size = (width: number, height: number) => ({ x: 0, y: 0, width, height, rotation: 0 });

/** One layer of the grid, with the layers inside it. */
function item(random: Random, id: string, columns: number, text: boolean): Node[] {
  const span = columns > 1 && random.chance(0.25) ? random.int(2, columns) : 1;
  const content = random.pick("none", "none", "wrap", "row", "column", ...(text ? ["text", "text"] : []));
  const mode = (): SizeMode => random.pick("fixed", "fill", "hug");
  const widthMode = mode();
  const heightMode = mode();
  const min: [number, number] = [random.chance(0.15) ? random.pick(30, 90) : 0, random.chance(0.1) ? 12 : 0];
  const max: [number, number] = [random.chance(0.1) ? random.pick(100, 160) : 4000, 4000];
  const over: Partial<Node> = {
    size_mode: [widthMode, heightMode],
    geometry: size(random.pick(10, 40, 90, 200), random.pick(10, 24, 50)),
    min,
    max,
    ...(span > 1 ? { grid_span: { columns: span } } : {}),
  };
  if (content === "text") {
    const words = ["grid", "a", "track", "of", "columns", "wraps", "here"];
    const characters = Array.from({ length: random.int(1, 7) }, () => random.pick(...words)).join(" ");
    return [
      boxNode(id, "grid", [], {
        ...over,
        kind: "text",
        // A text is as high as its lines unless its height is given.
        size_mode: [widthMode, heightMode === "fill" ? "hug" : heightMode],
        // A line height of its own: the browsers round that of the font in different ways.
        text: { characters, font_size: 14, line_height: 18, font_id: "inter-regular-4.0" },
      }),
    ];
  }
  // A rect without content has nothing to follow.
  if (content === "none") {
    return [boxNode(id, "grid", [], { ...over, size_mode: [widthMode === "hug" ? "fixed" : widthMode, heightMode === "hug" ? "fixed" : heightMode] })];
  }
  const kids = Array.from({ length: random.int(1, 4) }, (_, index) =>
    boxNode(`${id}k${index}`, id, [], { geometry: size(random.pick(12, 30, 55), random.pick(8, 16)) }),
  );
  const layout = { kind: content, gap: 4, padding: pad(random.pick(0, 0, 5)), align: "start", ...(content === "wrap" ? { row_gap: 3 } : {}) } as Layout;
  return [boxNode(id, "grid", kids.map((kid) => kid.id.value), { ...over, kind: "frame", layout }), ...kids];
}

function scenario(seed: number, text: boolean): Document {
  const random = seeded(seed);
  const columns = random.int(1, 4);
  const align = random.pick<Alignment>("start", "start", "center", "end", "justify");
  const rows = random.chance(0.45) ? Array.from({ length: random.int(1, 4) }, () => track(random)) : undefined;
  const columnTracks = random.chance(0.9) || !rows ? Array.from({ length: columns }, () => track(random)) : undefined;
  const items = Array.from({ length: random.int(1, 7) }, (_, index) => item(random, `i${index}`, columns, text));
  const widthMode: SizeMode = random.chance(0.2) ? "hug" : "fixed";
  const heightMode: SizeMode = random.chance(0.6) ? "hug" : "fixed";
  const layout = {
    kind: "grid",
    columns,
    gap: random.pick(0, 8),
    row_gap: random.pick(0, 6),
    padding: pad(random.pick(0, 7)),
    align,
    ...(columnTracks ? { column_tracks: columnTracks } : {}),
    ...(rows ? { row_tracks: rows } : {}),
  } as Layout;
  const grid = boxNode("grid", "root", items.map((nodes) => nodes[0]!.id.value), {
    layout,
    size_mode: [widthMode, heightMode],
    geometry: size(random.pick(60, 150, 260, 420, 700), random.pick(40, 120, 300, 600)),
    min: [random.chance(0.1) ? 200 : 0, random.chance(0.1) ? 150 : 0],
    max: [random.chance(0.1) ? 180 : 4000, random.chance(0.1) ? 100 : 4000],
  });
  // A grid that hugs has no width of its own on a page, so every grid stands in a wide column.
  const root = boxNode("root", null, ["grid"], {
    layout: { kind: "column", gap: 0, padding: pad(0), align: "start" },
    size_mode: ["fixed", "hug"],
    geometry: size(1100, 100),
  });
  const nodes = [root, grid, ...items.flat()].map((node) => (node.min[0] > node.max[0] || node.min[1] > node.max[1] ? { ...node, max: [4000, 4000] } : node)) as Node[];
  return boxDocument(nodes);
}

const fonts = `<style>${BUNDLED_FACES.filter(({ file }) => file.startsWith("Inter"))
  .map(({ family, weight, file }) => `@font-face{font-family:"${family}";font-weight:${weight};src:url(data:font/ttf;base64,${fs.readFileSync(path.join(fontDir, file)).toString("base64")})}`)
  .join("")}</style>`;

async function exportedBoxes(page: Page, document: Document, ids: string[], text: boolean): Promise<Record<string, Box>> {
  const html = exportHtml(document, { format: "html" }).files.find((file) => file.path.endsWith(".html"))!.content;
  // A style before the doctype puts the page in quirks mode. Then a hug text whose letters
  // sit in the line-height 0 element is 0 px high, and the comparison fails.
  const head = `<style>body{margin:0}</style>${text ? fonts : ""}`;
  await page.setContent(html.replace("</head>", `${head}</head>`));

  return page.evaluate(async (wanted) => {
    await window.document.fonts.ready;
    const rect = (id: string) => window.document.querySelector(`.lh-id-${id}`)!.getBoundingClientRect();
    const origin = rect("root");
    return Object.fromEntries(
      wanted.map((id) => {
        const r = rect(id);
        return [id, { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height }];
      }),
    );
  }, ids);
}

let renderer: Awaited<ReturnType<typeof openCanvasRenderer>>;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
}, 120_000);
afterAll(() => renderer?.dispose());

function engineBoxes(document: Document): Record<string, Box> {
  const root = document.manifest.pages[0]!.nodes[0]!;
  const scene = renderer.projectShapes(document, root.geometry.width, root.geometry.height);
  const origin = scene.nodes.find((n) => n.id === root.id.value)!;
  return Object.fromEntries(scene.nodes.map((n) => [n.id, { x: n.x - origin.x, y: n.y - origin.y, width: n.width, height: n.height }]));
}

type Boxes = Record<string, Box>;
const KEYS = ["x", "y", "width", "height"] as const;

/** The first layer whose box differs, and by how much at most. */
function difference(engine: Boxes, exported: Boxes): { first: string | null; largest: number } {
  let first: string | null = null;
  let largest = 0;
  for (const [id, box] of Object.entries(engine)) {
    const off = KEYS.filter((key) => Math.abs(exported[id]![key] - box[key]) > TOLERANCE);
    largest = Math.max(largest, ...KEYS.map((key) => Math.abs(exported[id]![key] - box[key])));
    if (first === null && off.length > 0) {
      first = `${id}: ${off.map((key) => `${key} engine ${box[key].toFixed(2)} page ${exported[id]![key].toFixed(2)}`).join(", ")}`;
    }
  }
  return { first, largest };
}

withWasm("export vs engine: grid track sizes", () => {
  const pages: [string, Page][] = [];
  const browsers: Browser[] = [];
  beforeAll(async () => {
    // Chromium is always there; Firefox and WebKit only where somebody installed them.
    for (const [name, engine] of Object.entries(ENGINES).filter(([, type]) => type === chromium || fs.existsSync(type.executablePath()))) {
      const browser = await engine.launch({ headless: true });
      browsers.push(browser);
      pages.push([name, await browser.newPage({ viewport: { width: 1200, height: 900 } })]);
    }
  }, 120_000);
  afterAll(async () => {
    await Promise.all(browsers.map((browser) => browser.close()));
  });

  it.each(shared.cases)("puts the layers of a shared case in their boxes: $name", async (entry) => {
    const items = entry.items.map((item, index) =>
      boxNode(`n${index}`, "grid", [], {
        geometry: size(item.width, item.height),
        size_mode: item.size_mode as [SizeMode, SizeMode],
        ...(item.span > 1 ? { grid_span: { columns: item.span } } : {}),
      }),
    );
    const grid = boxNode("grid", "root", items.map((node) => node.id.value), {
      layout: entry.layout as Layout,
      size_mode: entry.size_mode as [SizeMode, SizeMode],
      geometry: size(entry.width, entry.height),
    });
    const root = boxNode("root", null, ["grid"], { layout: { kind: "column", gap: 0, padding: pad(0), align: "start" }, size_mode: ["fixed", "hug"], geometry: size(1100, 100) });
    const document = boxDocument([root, grid, ...items]);
    const ids = ["root", "grid", ...items.map((node) => node.id.value)];
    const rounded = (boxes: Boxes) => [
      [boxes.grid!.width, boxes.grid!.height].map(Math.round),
      items.map((node) => KEYS.map((key) => Math.round(boxes[node.id.value]![key] - (key === "x" || key === "y" ? boxes.grid![key] : 0)))),
    ];
    expect(rounded(engineBoxes(document)), "engine").toEqual([entry.size, entry.boxes]);
    for (const [name, page] of pages) expect(rounded(await exportedBoxes(page, document, ids, false)), name).toEqual([entry.size, entry.boxes]);
  });

  it.each([
    ["boxes", false, 0, 700],
    ["boxes and texts", true, 10_000, 250],
  ] as const)("agrees on every layer of many grids of %s", async (label, text, first, count) => {
    const wrong: string[] = [];
    const spaces: number[] = [];
    const alone: Record<string, number[]> = Object.fromEntries(pages.map(([name]) => [name, []]));
    const largest: Record<string, number> = Object.fromEntries(pages.map(([name]) => [name, 0]));
    for (let seed = first; seed < first + count; seed += 1) {
      const document = scenario(seed, text);
      const engine = engineBoxes(document);
      const ids = Object.keys(engine);
      const found = await Promise.all(
        pages.map(async ([name, page]) => ({ name, ...difference(engine, await exportedBoxes(page, document, ids, text)) })),
      );
      const differs = found.filter((result) => result.first !== null);
      if (differs.length === 1) alone[differs[0]!.name]!.push(seed);
      else if (differs.length > 1 && found[0]!.first === null && document.manifest.pages[0]!.nodes.some((n) => n.kind === "text" && engine[n.id.value]!.width < 1)) spaces.push(seed);
      else if (differs.length > 1) wrong.push(`seed ${seed} ${differs.map((result) => `[${result.name} ${result.first}]`).join(" ")}`);
      // The largest difference of the grids on which all agree with the engine.
      for (const result of found) if (differs.length === 0) largest[result.name] = Math.max(largest[result.name]!, result.largest);
    }
    const summary = pages.map(([name]) => `${name} alone on ${alone[name]!.length} (${alone[name]!.join(" ")}), all agreeing within ${largest[name]!.toFixed(3)} px`);
    console.log(`${count} grids of ${label}: ${wrong.length} differ from the engine in two browsers or more\ntext in no width: ${spaces.length} (${spaces.join(" ")})\n${summary.join("\n")}`);
    expect(wrong.slice(0, 25), `${wrong.length} of ${count} grids differ`).toEqual([]);
    // The engine follows Chromium: it never stands alone without a reason known here.
    expect(alone.chromium).toEqual([]);
  }, 600_000);
});
