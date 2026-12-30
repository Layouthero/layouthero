/**
 * @vitest-environment node
 *
 * The exported page puts the layers of rows, columns, wrapping frames and grids where the engine does, in Chromium,
 * Firefox and WebKit. Many frames are made from a fixed seed: layers that keep their size, follow their content or
 * fill the room, minimums and maximums, different paddings, every alignment, texts and layers inside layers. Then the
 * same with margins, alignments, percents and strokes of their own.
 *
 * Not compared, because the design asks for something that has no answer or a page has a better one:
 * - a layer that fills a frame which follows its content (the editor warns about it);
 * - a layer smaller than its own padding or that of a layer it shares the room with, or a text with no room for a word;
 * - content that hugs and is wider than the frame it stands in: the page breaks the line, the editor lets it stick out;
 * - in WebKit, a frame turned round that spreads its layers "around" or "evenly" and has no room for them: WebKit starts
 *   them at the far side, the other browsers and the editor at the near one, and CSS has no word for it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";
import type { Alignment, Document, Layout, Node, SizeMode } from "@layouthero/core";
import { BUNDLED_FACES } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath, type Box } from "./layoutBoxes.test.util.ts";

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

const size = (width: number, height: number) => ({ x: 0, y: 0, width, height, rotation: 0 });

/** One layer of the frame, with the layers inside it. */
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
    boxNode(`${id}k${index}`, id, [], {
      geometry: size(random.pick(12, 30, 55), random.pick(8, 16)),
      ...(text && random.chance(0.5)
        ? {
            kind: "text" as const,
            size_mode: [random.pick("hug", "hug", "fill", "fixed"), "hug"] as [SizeMode, SizeMode],
            max: [random.chance(0.3) ? 60 : 4000, 4000] as [number, number],
            text: { characters: random.pick("grid", "a track of columns", "wraps here a", "of"), font_size: 14, line_height: 18, font_id: "inter-regular-4.0" },
          }
        : random.chance(0.3)
          ? { size_mode: [random.pick("fill", "fixed"), random.pick("fill", "fixed")] as [SizeMode, SizeMode], max: [random.chance(0.3) ? 40 : 4000, 4000] as [number, number], min: [random.chance(0.2) ? 20 : 0, 0] as [number, number] }
          : {}),
    }),
  );
  const layout = { kind: content, gap: 4, padding: pad(random.pick(0, 0, 5)), align: random.pick("start", "center", "end"), ...(content === "wrap" ? { row_gap: 3 } : {}) } as Layout;
  return [boxNode(id, "grid", kids.map((kid) => kid.id.value), { ...over, kind: "frame", layout }), ...kids];
}

/** Gives layers margins, alignments, percents and strokes of their own, and turns some frames round. */
function withOwnPlaces(document: Document, seed: number): Document {
  const random = seeded(seed + 500_000);
  const nodes = document.manifest.pages[0]!.nodes;
  const frame = nodes.find((node) => node.id.value === "grid")!;
  const flips = frame.layout.kind !== "grid" && random.chance(0.25);
  if (flips) frame.layout = { ...frame.layout, reverse: true } as Layout;
  if (["row", "column", "wrap"].includes(frame.layout.kind) && random.chance(0.2)) frame.layout = { ...frame.layout, distribute: random.pick("around", "evenly") } as Layout;
  if (frame.layout.kind === "wrap" && random.chance(0.4)) frame.layout = { ...frame.layout, align_content: random.pick("center", "end", "between", "around", "evenly") } as Layout;
  const strokes = random.chance(0.3);
  if (strokes) frame.layout = { ...frame.layout, strokes_take_space: true } as Layout;
  for (const node of nodes) {
    const parent = nodes.find((other) => other.id.value === node.parent_id?.value);
    if (!parent || parent.id.value === "root") continue;
    if (random.chance(0.3)) node.margin = { [random.pick("top", "bottom")]: random.pick(-4, 6, 11), [random.pick("left", "right")]: random.pick(-3, 5, 12) };
    if (random.chance(0.3)) node.align_self = random.pick("start", "center", "end");
    if (random.chance(0.15)) {
      const axis = random.pick("width", "width", "height");
      if (axis === "width" && random.chance(0.3)) node.size_rel = { width: { percent: random.pick(5, 20, 50), of: "main_frame" } };
      else if (parent.size_mode[axis === "width" ? 0 : 1] !== "hug") node.size_rel = { [axis]: { percent: random.pick(20, 50, 100), of: "parent" } };
    }
    if (strokes && parent === frame && random.chance(0.4)) {
      const stroke = { id: `${node.id.value}s`, visible: true, thickness: random.pick(1, 4), align: random.pick("inner", "center", "outer"), cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 1 } };
      node.surface = { ...node.surface, strokes: [stroke] } as unknown as Node["surface"];
    }
  }
  return document;
}

function scenario(seed: number, text: boolean): Document {
  const random = seeded(seed);
  const columns = random.int(1, 4);
  const align = random.pick<Alignment>("start", "start", "center", "end", "justify");
  const items = Array.from({ length: random.int(1, 7) }, (_, index) => item(random, `i${index}`, columns, text));
  const widthMode: SizeMode = random.chance(0.2) ? "hug" : "fixed";
  const heightMode: SizeMode = random.chance(0.6) ? "hug" : "fixed";
  const kind = random.pick("grid", "grid", "row", "column", "wrap");
  const distribute = kind !== "grid" && random.chance(0.4) ? { distribute: random.pick("start", "center", "end", "between") } : {};
  const layout = {
    kind,
    ...(kind === "grid" ? { columns } : {}),
    gap: random.pick(0, 8),
    ...(kind === "grid" || kind === "wrap" ? { row_gap: random.pick(0, 6) } : {}),
    padding: pad(random.pick(0, 7)),
    align,
    ...distribute,
  } as unknown as Layout;
  const grid = boxNode("grid", "root", items.map((nodes) => nodes[0]!.id.value), {
    layout,
    size_mode: [widthMode, heightMode],
    geometry: size(random.pick(60, 150, 260, 420, 700), random.pick(40, 120, 300, 600)),
    min: [random.chance(0.1) ? 200 : 0, random.chance(0.1) ? 150 : 0],
    max: [random.chance(0.1) ? 180 : 4000, random.chance(0.1) ? 100 : 4000],
  });
  // A frame that hugs has no width of its own on a page, so every frame stands in a wide column.
  const root = boxNode("root", null, ["grid"], {
    layout: { kind: "column", gap: 0, padding: pad(0), align: "start" },
    size_mode: ["fixed", "hug"],
    geometry: size(1100, 100),
  });
  // Nothing fills a frame that follows its content.
  for (const [first] of items) {
    const [w, h] = first!.size_mode;
    const plain = (mode: SizeMode, hugs: boolean): SizeMode => (mode === "fill" && hugs ? (first!.children.length > 0 || first!.kind === "text" ? "hug" : "fixed") : mode);
    first!.size_mode = [plain(w, widthMode === "hug"), plain(h, heightMode === "hug")];
  }
  for (const [first, ...kids] of items) for (const kid of kids) {
    const text = kid!.kind === "text";
    kid!.size_mode = kid!.size_mode.map((mode, axis) => (mode === "fill" && first!.size_mode[axis] === "hug" ? (text ? "hug" : "fixed") : mode)) as [SizeMode, SizeMode];
  }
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
    const rect = (id: string) => window.document.querySelector(`.lh-${id}`)!.getBoundingClientRect();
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

/** The first layer whose box differs. */
function difference(engine: Boxes, exported: Boxes): string | null {
  for (const [id, box] of Object.entries(engine)) {
    const off = KEYS.filter((key) => Math.abs(exported[id]![key] - box[key]) > TOLERANCE);
    if (off.length > 0) return `${id}: ${off.map((key) => `${key} engine ${box[key].toFixed(2)} page ${exported[id]![key].toFixed(2)}`).join(", ")}`;
  }
  return null;
}

/** Whether the frame asks for something that is not compared, see the top of the file. */
function hasNoAnswer(document: Document, engine: Boxes): boolean {
  const nodes = document.manifest.pages[0]!.nodes;
  const sides = (id: string) => {
    const layout = nodes.find((node) => node.id.value === id)!.layout;
    return layout.kind === "none" ? 0 : layout.padding.left + layout.padding.right;
  };
  return nodes.some((node) => {
    const box = engine[node.id.value]!;
    const own = sides(node.id.value);
    if (box.width < own || box.height < own || (node.kind === "text" && node.size_mode[0] !== "hug" && box.width < 45)) return true;
    const parent = node.parent_id?.value;
    if (node.size_mode.some((mode, axis) => mode === "fill" && nodes.some((other) => other.parent_id?.value === parent && other.size_mode[axis] === "fill" && box[axis === 0 ? "width" : "height"] < sides(other.id.value)))) return true;
    return node.size_mode[0] === "hug" && parent !== undefined && box.width > engine[parent]!.width - sides(parent) + TOLERANCE;
  });
}

/** Whether WebKit starts the layers of the frame at the other side, see the top of the file. */
function startsAtFarSide(document: Document, engine: Boxes): boolean {
  const nodes = document.manifest.pages[0]!.nodes;
  const frame = nodes.find((node) => node.id.value === "grid")!;
  const layout = frame.layout as { kind: string; reverse?: boolean; distribute?: string };
  if (!layout.reverse || !["around", "evenly"].includes(layout.distribute ?? "")) return false;
  const [at, size] = layout.kind === "column" ? (["y", "height"] as const) : (["x", "width"] as const);
  const box = engine.grid!;
  return nodes.some((node) => node.parent_id?.value === "grid" && (engine[node.id.value]![at] < box[at] || engine[node.id.value]![at] + engine[node.id.value]![size] > box[at] + box[size]));
}

withWasm("export vs engine: rows, columns, wrapping frames and grids", () => {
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

  it.each([
    ["boxes", false, 0, 1000, false],
    ["boxes and texts", true, 10_000, 500, false],
    ["boxes with places of their own", false, 20_000, 1000, true],
    ["boxes and texts with places of their own", true, 30_000, 500, true],
  ] as const)("agrees on every layer of many frames of %s", async (label, text, first, count, places) => {
    const wrong: string[] = [];
    let compared = 0;
    for (let seed = first; seed < first + count; seed += 1) {
      const document = places ? withOwnPlaces(scenario(seed, text), seed) : scenario(seed, text);
      const engine = engineBoxes(document);
      if (hasNoAnswer(document, engine)) continue;
      compared += 1;
      const ids = Object.keys(engine);
      const found = await Promise.all(pages.filter(([name]) => name !== "webkit" || !startsAtFarSide(document, engine)).map(async ([name, page]) => [name, difference(engine, await exportedBoxes(page, document, ids, text))] as const));
      const differs = found.filter(([, result]) => result !== null).map(([name, result]) => `[${name} ${result}]`);
      if (differs.length > 0) wrong.push(`seed ${seed} ${document.manifest.pages[0]!.nodes[1]!.layout.kind} ${differs.join(" ")}`);
    }
    console.log(`${compared} of ${count} frames of ${label} compared, ${wrong.length} differ`);
    expect(wrong, `${wrong.length} of ${compared} frames differ`).toEqual([]);
    // Most of the frames have to say something.
    expect(compared).toBeGreaterThan(count / 3);
  }, 600_000);
});
