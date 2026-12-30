/**
 * @vitest-environment node
 * Release 0.5.1 "Order and overlap", compared with real browsers: every case of the shared
 * `layout-order-cases.json` (reverse on rows, columns and wraps, with distributes, fill
 * children, min/max and overflow) is exported as HTML and measured in Chromium, Firefox and
 * WebKit, against the shared positions and against the box the real Rust engine
 * (`lh_adapter.wasm`) projects for the same document. Each measured box must be within 1px.
 * The same file then checks what a position cannot say: where two items overlap, the colour
 * in the middle is the same in the engine picture and in all three browsers, the click in the
 * exported page names the layer Play's hotspot order puts on top, and Tab and reading order
 * stay in layer order when `reverse` is on. Finally it measures a 1,000-item row with
 * `stack_order` on 100 items against the same row without it. Skips with a reason when the
 * wasm artifact is missing or a browser cannot launch (CI builds both).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseId,
  siblingDrawOrder,
  type Document,
  type Layout,
  type Node,
  type SizeMode,
} from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, firefox, webkit, type Browser, type LaunchOptions, type Page } from "playwright";
import { openCanvasRenderer, type RustRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const casesPath = path.join(repoDir, "packages/core/src/__fixtures__/layout-order-cases.json");

type ChildSpec =
  | [number, number]
  | { width: number; height: number; size_mode?: [SizeMode, SizeMode]; min?: [number, number]; max?: [number, number] };

type Case = {
  name: string;
  kind: "row" | "column" | "wrap";
  width: number;
  height: number;
  size_mode: [SizeMode, SizeMode];
  gap: number;
  row_gap?: number;
  padding: { top: number; right: number; bottom: number; left: number };
  align: "start" | "center" | "end" | "justify";
  distribute?: "start" | "center" | "end" | "between" | "around" | "evenly";
  align_content?: "start" | "center" | "end" | "between" | "around" | "evenly";
  reverse?: boolean;
  stacking?: "first_on_top";
  children: ChildSpec[];
  child_stack_order?: number[];
  child_visible?: boolean[];
  positions: [number, number][];
};

const cases = JSON.parse(fs.readFileSync(casesPath, "utf8")) as Case[];

const AT: [number, number] = [20, 30];
const PALETTE: Array<[number, number, number]> = [
  [220, 20, 30],
  [20, 40, 210],
  [10, 170, 60],
  [240, 190, 0],
  [140, 30, 190],
  [0, 160, 160],
];

function childGeometry(spec: ChildSpec): { width: number; height: number; size_mode: [SizeMode, SizeMode]; min: [number, number]; max: [number, number] } {
  if (Array.isArray(spec)) return { width: spec[0], height: spec[1], size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000] };
  return {
    width: spec.width,
    height: spec.height,
    size_mode: spec.size_mode ?? ["fixed", "fixed"],
    min: spec.min ?? [0, 0],
    max: spec.max ?? [10000, 10000],
  };
}

function makeNode(over: Partial<Node> & { id: string }): Node {
  const { id, ...rest } = over;
  return {
    id: parseId(id),
    kind: "rect",
    name: over.id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 120, g: 120, b: 220, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    ...rest,
  } as Node;
}

function makeDocument(nodes: Node[], orderedRootIds: string[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: orderedRootIds.map((id) => parseId(id)) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

function documentOf(entry: Case): Document {
  const layout: Layout =
    entry.kind === "wrap"
      ? {
          kind: "wrap",
          gap: entry.gap,
          row_gap: entry.row_gap ?? 0,
          padding: entry.padding,
          align: entry.align,
          ...(entry.distribute ? { distribute: entry.distribute } : {}),
          ...(entry.align_content ? { align_content: entry.align_content } : {}),
          ...(entry.reverse ? { reverse: true } : {}),
          ...(entry.stacking ? { stacking: entry.stacking } : {}),
        }
      : {
          kind: entry.kind,
          gap: entry.gap,
          padding: entry.padding,
          align: entry.align,
          ...(entry.distribute ? { distribute: entry.distribute } : {}),
          ...(entry.reverse ? { reverse: true } : {}),
          ...(entry.stacking ? { stacking: entry.stacking } : {}),
        };
  const frame = makeNode({
    id: "frame",
    kind: "frame",
    children: entry.children.map((_, i) => parseId(`c${i}`)),
    geometry: { x: AT[0], y: AT[1], width: entry.width, height: entry.height, rotation: 0 },
    layout,
    size_mode: entry.size_mode,
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const children = entry.children.map((spec, i) => {
    const [r, g, b] = PALETTE[i % PALETTE.length]!;
    const geo = childGeometry(spec);
    return makeNode({
      id: `c${i}`,
      parent_id: parseId("frame"),
      visible: entry.child_visible?.[i] ?? true,
      geometry: { x: 0, y: 0, width: geo.width, height: geo.height, rotation: 0 },
      size_mode: geo.size_mode,
      min: geo.min,
      max: geo.max,
      paint: { kind: "solid", r, g, b, a: 255 },
      ...(entry.child_stack_order?.[i] ? { stack_order: entry.child_stack_order[i] } : {}),
    });
  });
  return makeDocument([frame, ...children], ["frame"]);
}

/** A row (or wrap/column) frame at `AT` whose children overlap through a negative gap. */
interface ChildSpec2 {
  id: string;
  width: number;
  height: number;
  color: [number, number, number];
  stack_order?: number;
  visible?: boolean;
  opacity?: number;
  blend?: string;
  semantic_role?: Node["semantic_role"];
}

function rowDoc(layout: Layout, children: ChildSpec2[], frameWidth = 320, frameHeight = 120): Document {
  const frame = makeNode({
    id: "frame",
    kind: "frame",
    children: children.map((child) => parseId(child.id)),
    geometry: { x: AT[0], y: AT[1], width: frameWidth, height: frameHeight, rotation: 0 },
    layout,
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const nodes = children.map((child) =>
    makeNode({
      id: child.id,
      parent_id: parseId("frame"),
      visible: child.visible ?? true,
      geometry: { x: 0, y: 0, width: child.width, height: child.height, rotation: 0 },
      paint: { kind: "solid", r: child.color[0], g: child.color[1], b: child.color[2], a: 255 },
      ...(child.stack_order !== undefined ? { stack_order: child.stack_order } : {}),
      ...(child.opacity !== undefined ? { opacity: child.opacity } : {}),
      ...(child.blend ? { surface: { blend: { mode: child.blend, isolated: false } } } : {}),
      ...(child.semantic_role ? { semantic_role: child.semantic_role } : {}),
    }),
  );
  return makeDocument([frame, ...nodes], ["frame"]);
}

const pad0 = { top: 0, right: 0, bottom: 0, left: 0 };
const RED: [number, number, number] = [220, 20, 30];
const BLUE: [number, number, number] = [20, 40, 210];
const GREEN: [number, number, number] = [10, 170, 60];
const YELLOW: [number, number, number] = [240, 190, 0];
const PURPLE: [number, number, number] = [140, 30, 190];
const TEAL: [number, number, number] = [0, 160, 160];

/** Hand-built overlap documents, one per thing the brief names. */
function overlapScenarios(): Array<{ name: string; doc: Document; parentId: string; childIds: string[]; hiddenId?: string }> {
  const overlapping = (extra: Partial<ChildSpec2> & { id: string; color: [number, number, number] }): ChildSpec2 => ({
    width: 80,
    height: 60,
    ...extra,
  });
  const five = [
    overlapping({ id: "a", color: RED }),
    overlapping({ id: "b", color: BLUE, stack_order: 1 }),
    overlapping({ id: "c", color: GREEN, stack_order: 2 }),
    overlapping({ id: "d", color: YELLOW, stack_order: -1 }),
    overlapping({ id: "e", color: PURPLE }),
  ];
  return [
    {
      name: "last on top (default)",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start" }, [
        overlapping({ id: "c0", color: RED }),
        overlapping({ id: "c1", color: BLUE }),
        overlapping({ id: "c2", color: GREEN }),
      ]),
      parentId: "frame",
      childIds: ["c0", "c1", "c2"],
    },
    {
      name: "first on top",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start", stacking: "first_on_top" }, [
        overlapping({ id: "c0", color: RED }),
        overlapping({ id: "c1", color: BLUE }),
        overlapping({ id: "c2", color: GREEN }),
      ]),
      parentId: "frame",
      childIds: ["c0", "c1", "c2"],
    },
    {
      name: "one raised item",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start" }, [
        overlapping({ id: "c0", color: RED }),
        overlapping({ id: "c1", color: BLUE, stack_order: 2 }),
        overlapping({ id: "c2", color: GREEN }),
      ]),
      parentId: "frame",
      childIds: ["c0", "c1", "c2"],
    },
    {
      name: "first_on_top with stack_order 1, 2 and -1 in the middle of five",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start", stacking: "first_on_top" }, five, 320, 120),
      parentId: "frame",
      childIds: five.map((child) => child.id),
    },
    {
      name: "an item with opacity over its neighbour",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start" }, [
        overlapping({ id: "c0", color: BLUE }),
        overlapping({ id: "c1", color: RED, opacity: 0.5 }),
      ]),
      parentId: "frame",
      childIds: ["c0", "c1"],
    },
    {
      name: "an item with a blend mode over its neighbour",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start" }, [
        overlapping({ id: "c0", color: BLUE }),
        overlapping({ id: "c1", color: GREEN, blend: "multiply" }),
      ]),
      parentId: "frame",
      childIds: ["c0", "c1"],
    },
    {
      name: "a hidden item between two overlapping neighbours",
      doc: rowDoc({ kind: "row", gap: -20, padding: pad0, align: "start" }, [
        overlapping({ id: "c0", color: RED }),
        overlapping({ id: "c1", color: GREEN, visible: false }),
        overlapping({ id: "c2", color: BLUE }),
      ]),
      parentId: "frame",
      childIds: ["c0", "c1", "c2"],
      hiddenId: "c1",
    },
    {
      name: "reverse with wrap over two lines",
      doc: rowDoc(
        { kind: "wrap", gap: -16, row_gap: -8, padding: pad0, align: "start", reverse: true },
        Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, width: 40, height: 20, color: PALETTE[i % PALETTE.length]! })),
        130,
        200,
      ),
      parentId: "frame",
      childIds: ["c0", "c1", "c2", "c3", "c4"],
    },
  ];
}

/**
 * A raised item inside a frame next to another frame: the raised item must not climb out of
 * its own frame. The left frame is a row whose second child has `stack_order: 99`; the right
 * frame stands 20px into the left frame's box and its own child covers that strip.
 */
function nestedDoc(): { doc: Document; probes: Probe[] } {
  const left = makeNode({
    id: "left",
    parent_id: parseId("root"),
    kind: "frame",
    children: [parseId("c0"), parseId("c1")],
    geometry: { x: 0, y: 0, width: 180, height: 100, rotation: 0 },
    layout: { kind: "row", gap: -20, padding: pad0, align: "start" },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const right = makeNode({
    id: "right",
    parent_id: parseId("root"),
    kind: "frame",
    children: [parseId("g0")],
    geometry: { x: 160, y: 0, width: 180, height: 100, rotation: 0 },
    layout: { kind: "none" },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const c0 = makeNode({
    id: "c0",
    parent_id: parseId("left"),
    geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
    paint: { kind: "solid", r: RED[0], g: RED[1], b: RED[2], a: 255 },
  });
  const c1 = makeNode({
    id: "c1",
    parent_id: parseId("left"),
    stack_order: 99,
    geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
    paint: { kind: "solid", r: BLUE[0], g: BLUE[1], b: BLUE[2], a: 255 },
  });
  const g0 = makeNode({
    id: "g0",
    parent_id: parseId("right"),
    geometry: { x: 0, y: 0, width: 180, height: 100, rotation: 0 },
    paint: { kind: "solid", r: GREEN[0], g: GREEN[1], b: GREEN[2], a: 255 },
  });
  const root = makeNode({
    id: "root",
    kind: "frame",
    children: [parseId("left"), parseId("right")],
    geometry: { x: AT[0], y: AT[1], width: 400, height: 120, rotation: 0 },
    layout: { kind: "none" },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  return {
    doc: makeDocument([root, left, right, c0, c1, g0], ["root"]),
    probes: [
      // Inside the left frame, where its two children overlap: the raised child is on top.
      { x: AT[0] + 70, y: AT[1] + 30, top: "c1" },
      // In the strip where the right frame stands over the left frame: the right frame's
      // child is on top, not the raised child inside the left frame.
      { x: AT[0] + 170, y: AT[1] + 30, top: "g0" },
    ],
  };
}

interface Probe {
  x: number;
  y: number;
  top: string;
}

interface EngineBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The centre of every overlap between the projected children, with the layer drawn last there. */
function probesFromBoxes(boxes: Map<string, EngineBox>, drawOrder: string[]): Probe[] {
  const probes: Probe[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < drawOrder.length; i++) {
    for (let j = i + 1; j < drawOrder.length; j++) {
      const a = boxes.get(drawOrder[i]!);
      const b = boxes.get(drawOrder[j]!);
      if (!a || !b) continue;
      const x = Math.max(a.x, b.x);
      const y = Math.max(a.y, b.y);
      const right = Math.min(a.x + a.width, b.x + b.width);
      const bottom = Math.min(a.y + a.height, b.y + b.height);
      if (right - x < 4 || bottom - y < 4) continue;
      const point = { x: (x + right) / 2, y: (y + bottom) / 2 };
      const key = `${Math.round(point.x)},${Math.round(point.y)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const top = [...drawOrder].reverse().find((id) => {
        const box = boxes.get(id);
        return box !== undefined && point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height;
      });
      if (top) probes.push({ ...point, top });
    }
  }
  return probes;
}

/** Probes for one document from the engine's own projected boxes, in Play's hotspot draw order. */
function engineProbes(renderer: RustRenderer, doc: Document, parentId: string, childIds: string[]): { scene: ReturnType<RustRenderer["projectShapes"]>; probes: Probe[] } {
  const scene = renderer.projectShapes(doc, 900, 1200);
  const nodes = doc.manifest.pages.flatMap((page) => page.nodes);
  const parent = nodes.find((node) => node.id.value === parentId)!;
  const children = parent.children.map((child) => nodes.find((node) => node.id.value === child.value)!);
  const draw = siblingDrawOrder(
    children,
    parent.layout.kind !== "none" ? (parent.layout.stacking as "first_on_top" | undefined) : undefined,
    parent.layout.kind !== "none",
  ).map((index) => children[index]!.id.value);
  // A hidden child still gets a projected box, but it is not painted and takes no click.
  const boxes = new Map(
    scene.nodes.filter((node) => node.painted).map((node) => [node.id, { x: node.x, y: node.y, width: node.width, height: node.height }]),
  );
  return { scene, probes: probesFromBoxes(boxes, draw.filter((id) => childIds.includes(id))) };
}

function engineColour(scene: ReturnType<RustRenderer["projectShapes"]>, probe: Probe): [number, number, number] {
  const at = (Math.floor(probe.y) * scene.width + Math.floor(probe.x)) * 4;
  return [scene.rgba[at]!, scene.rgba[at + 1]!, scene.rgba[at + 2]!];
}

async function browserColours(page: Page, png: Buffer, points: Array<[number, number]>): Promise<Array<[number, number, number]>> {
  return page.evaluate(
    async ([data, at]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(img, 0, 0);
      return at.map(([x, y]) => [...context.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3) as [number, number, number]);
    },
    [png.toString("base64"), points] as const,
  );
}

/** The viewport pixel of a world point, from the exported frame's place on the page. */
async function worldToViewport(page: Page, rootId: string): Promise<(probe: Probe) => [number, number]> {
  const offset = await page.evaluate(
    ([id, ax, ay]) => {
      const rect = document.querySelector(`.lh-id-${id}`)!.getBoundingClientRect();
      return { x: rect.x - ax, y: rect.y - ay };
    },
    [rootId, AT[0], AT[1]] as const,
  );
  return (probe) => [offset.x + probe.x, offset.y + probe.y];
}

const engines = [
  ["chromium", chromium],
  ["firefox", firefox],
  ["webkit", webkit],
] as const;

const pages = new Map<string, Page>();
const skipped = new Map<string, string>();
let renderer: RustRenderer | null = null;

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    for (const [name] of engines) skipped.set(name, "lh_adapter.wasm is not built");
    return;
  }
  renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  for (const [name, launch] of engines) {
    try {
      const browser: Browser = await launch.launch({ headless: true } as LaunchOptions);
      const page = await browser.newPage({ viewport: { width: 900, height: 1200 }, deviceScaleFactor: 1 });
      page.on("close", () => void browser.close());
      pages.set(name, page);
    } catch (error) {
      skipped.set(name, `${name} cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
  }
}, 120_000);

afterAll(async () => {
  for (const page of pages.values()) await page.close().catch(() => undefined);
  renderer?.dispose();
});

describe("layout.order.1: every shared case in a real browser", () => {
  for (const [name] of engines) {
    it(`${name}: exported boxes are within 1px of the engine and of the shared cases`, async (ctx) => {
      const page = pages.get(name);
      if (!page || !renderer) return ctx.skip(skipped.get(name) ?? "browser or engine unavailable");
      const wrong: string[] = [];
      for (const entry of cases) {
        const doc = documentOf(entry);
        const engine = renderer.projectShapes(doc, Math.max(400, entry.width + 100), Math.max(400, entry.height + 200)).nodes;
        const byId = Object.fromEntries(engine.map((box) => [box.id, box]));
        const out = exportHtml(doc, { format: "html" });
        await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
        const measured = await page.evaluate(() => {
          const origin = document.querySelector(".lh-document")!.getBoundingClientRect();
          const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {};
          for (const el of Array.from(document.querySelectorAll(".lh-node"))) {
            const id = Array.from(el.classList).find((c) => c.startsWith("lh-id-"))!.slice(6);
            const r = el.getBoundingClientRect();
            boxes[id] = { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height };
          }
          return boxes;
        });
        const frame = measured.frame!;
        for (let i = 0; i < entry.children.length; i++) {
          const id = `c${i}`;
          const want = entry.positions[i]!;
          const gotEngine = byId[id]!;
          if (Math.abs(gotEngine.x - AT[0] - want[0]) > 1 || Math.abs(gotEngine.y - AT[1] - want[1]) > 1) {
            wrong.push(`${entry.name} ${id}: engine (${gotEngine.x - AT[0]}, ${gotEngine.y - AT[1]}) vs shared (${want[0]}, ${want[1]})`);
          }
          const got = measured[id];
          if (!got) {
            wrong.push(`${entry.name} ${id}: missing from the export`);
            continue;
          }
          if (Math.abs(got.x - frame.x - want[0]) > 1 || Math.abs(got.y - frame.y - want[1]) > 1) {
            wrong.push(`${entry.name} ${id}: ${name} (${got.x - frame.x}, ${got.y - frame.y}) vs shared (${want[0]}, ${want[1]})`);
          }
          if (Math.abs(got.x - frame.x - (gotEngine.x - AT[0])) > 1 || Math.abs(got.y - frame.y - (gotEngine.y - AT[1])) > 1) {
            wrong.push(`${entry.name} ${id}: ${name} (${got.x - frame.x}, ${got.y - frame.y}) vs engine (${gotEngine.x - AT[0]}, ${gotEngine.y - AT[1]})`);
          }
        }
      }
      expect(wrong).toEqual([]);
    }, 180_000);
  }
});

describe("layout.order.1: the colour in the middle of an overlap", () => {
  for (const [name] of engines) {
    it(`${name}: engine and browser draw the same layer on top of every overlap`, async (ctx) => {
      const page = pages.get(name);
      if (!page || !renderer) return ctx.skip(skipped.get(name) ?? "browser or engine unavailable");
      const wrong: string[] = [];
      const check = async (label: string, doc: Document, rootId: string, probes: Probe[], engine: ReturnType<RustRenderer["projectShapes"]>) => {
        const out = exportHtml(doc, { format: "html" });
        await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
        const toViewport = await worldToViewport(page, rootId);
        const shot = await page.screenshot();
        const seen = await browserColours(page, shot, probes.map((probe) => toViewport(probe)));
        probes.forEach((probe, index) => {
          const want = engineColour(engine, probe);
          const got = seen[index]!;
          if (Math.abs(want[0] - got[0]) > 3 || Math.abs(want[1] - got[1]) > 3 || Math.abs(want[2] - got[2]) > 3) {
            wrong.push(`${label} at (${probe.x}, ${probe.y}) on top ${probe.top}: ${name} rgb(${got.join(",")}) vs engine rgb(${want.join(",")})`);
          }
        });
      };
      // Every shared case with a negative gap: the overlap is the point of the case.
      for (const entry of cases.filter((entry) => entry.gap < 0 || (entry.row_gap ?? 0) < 0)) {
        const doc = documentOf(entry);
        const { scene, probes } = engineProbes(renderer, doc, "frame", entry.children.map((_, i) => `c${i}`));
        if (probes.length === 0) wrong.push(`${entry.name}: no overlap probe found`);
        await check(entry.name, doc, "frame", probes, scene);
      }
      for (const scenario of overlapScenarios()) {
        const { scene, probes } = engineProbes(renderer, scenario.doc, scenario.parentId, scenario.childIds);
        if (probes.length === 0) wrong.push(`${scenario.name}: no overlap probe found`);
        await check(scenario.name, scenario.doc, "frame", probes, scene);
        if (scenario.hiddenId) {
          const display = await page.evaluate((id) => getComputedStyle(document.querySelector(`.lh-id-${id}`)!).display, scenario.hiddenId);
          if (display !== "none") wrong.push(`${scenario.name}: hidden ${scenario.hiddenId} has display ${display}, not none`);
        }
      }
      const nested = nestedDoc();
      const nestedScene = renderer.projectShapes(nested.doc, 900, 1200);
      await check("raised item inside a frame next to another frame", nested.doc, "root", nested.probes, nestedScene);
      expect(wrong).toEqual([]);
    }, 300_000);
  }
});

describe("layout.order.1: the click in an overlap", () => {
  for (const [name] of engines) {
    it(`${name}: elementFromPoint names the layer Play's hotspot order puts on top`, async (ctx) => {
      const page = pages.get(name);
      if (!page || !renderer) return ctx.skip(skipped.get(name) ?? "browser or engine unavailable");
      const wrong: string[] = [];
      const check = async (label: string, doc: Document, rootId: string, probes: Probe[]) => {
        const out = exportHtml(doc, { format: "html" });
        await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
        const toViewport = await worldToViewport(page, rootId);
        const hits = await page.evaluate(
          ([at]) =>
            at.map(([x, y]) => {
              const el = document.elementFromPoint(x, y);
              return Array.from(el?.classList ?? []).find((c) => c.startsWith("lh-id-"))?.slice(6) ?? null;
            }),
          [probes.map((probe) => toViewport(probe))] as const,
        );
        hits.forEach((hit, index) => {
          if (hit !== probes[index]!.top) wrong.push(`${label} at (${probes[index]!.x}, ${probes[index]!.y}): ${name} elementFromPoint names ${hit}, not ${probes[index]!.top}`);
        });
      };
      for (const entry of cases.filter((entry) => entry.gap < 0 || (entry.row_gap ?? 0) < 0)) {
        const doc = documentOf(entry);
        const { probes } = engineProbes(renderer, doc, "frame", entry.children.map((_, i) => `c${i}`));
        for (const probe of probes) {
          const engineHit = renderer.hitTest(probe.x, probe.y);
          if (engineHit !== probe.top) wrong.push(`${entry.name} at (${probe.x}, ${probe.y}): engine hitTest names ${engineHit}, not ${probe.top}`);
        }
        await check(entry.name, doc, "frame", probes);
      }
      for (const scenario of overlapScenarios()) {
        const { probes } = engineProbes(renderer, scenario.doc, scenario.parentId, scenario.childIds);
        for (const probe of probes) {
          const engineHit = renderer.hitTest(probe.x, probe.y);
          if (engineHit !== probe.top) wrong.push(`${scenario.name} at (${probe.x}, ${probe.y}): engine hitTest names ${engineHit}, not ${probe.top}`);
        }
        await check(scenario.name, scenario.doc, "frame", probes);
      }
      const nested = nestedDoc();
      renderer.projectShapes(nested.doc, 900, 1200);
      for (const probe of nested.probes) {
        const engineHit = renderer.hitTest(probe.x, probe.y);
        if (engineHit !== probe.top) wrong.push(`nested at (${probe.x}, ${probe.y}): engine hitTest names ${engineHit}, not ${probe.top}`);
      }
      await check("raised item inside a frame next to another frame", nested.doc, "root", nested.probes);
      expect(wrong).toEqual([]);
    }, 300_000);
  }
});

describe("layout.order.1: tab and reading order with reverse", () => {
  for (const [name] of engines) {
    it(`${name}: the exported order stays the layer order, not the visual order`, async (ctx) => {
      const page = pages.get(name);
      if (!page || !renderer) return ctx.skip(skipped.get(name) ?? "browser or engine unavailable");
      const wrong: string[] = [];
      for (const entry of cases.filter((entry) => entry.reverse)) {
        const doc = documentOf(entry);
        const out = exportHtml(doc, { format: "html" });
        await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
        const seen = await page.evaluate(() =>
          Array.from(document.querySelectorAll(".lh-node")).map(
            (el) => Array.from(el.classList).find((c) => c.startsWith("lh-id-"))!.slice(6),
          ),
        );
        const want = ["frame", ...entry.children.map((_, i) => `c${i}`)];
        if (JSON.stringify(seen) !== JSON.stringify(want)) wrong.push(`${entry.name}: DOM order ${JSON.stringify(seen)}, not layer order ${JSON.stringify(want)}`);
        const positive = await page.evaluate(() =>
          Array.from(document.querySelectorAll(".lh-node")).filter((el) => Number((el as HTMLElement).getAttribute("tabindex")) > 0).length,
        );
        if (positive > 0) wrong.push(`${entry.name}: ${positive} node(s) carry a positive tabindex, which reorders Tab`);
      }
      // Buttons are focusable, so Tab itself can be watched: with `reverse` the first
      // child stands at the far end, but Tab still reaches it first.
      const doc = rowDoc(
        { kind: "row", gap: 10, padding: pad0, align: "start", reverse: true },
        [
          { id: "c0", width: 40, height: 40, color: RED, semantic_role: "button" },
          { id: "c1", width: 40, height: 40, color: BLUE, semantic_role: "button" },
          { id: "c2", width: 40, height: 40, color: GREEN, semantic_role: "button" },
        ],
        300,
        120,
      );
      await page.setContent(exportHtml(doc, { format: "html" }).files.find((f) => f.path.endsWith(".html"))!.content);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const reached: string[] = [];
      for (let step = 0; step < 3; step++) {
        await page.keyboard.press(name === "webkit" ? "Alt+Tab" : "Tab");
        reached.push(
          await page.evaluate(() => {
            const active = document.activeElement;
            return active ? Array.from(active.classList).find((c) => c.startsWith("lh-id-"))?.slice(6) ?? "(none)" : "(none)";
          }),
        );
      }
      if (JSON.stringify(reached) !== JSON.stringify(["c0", "c1", "c2"])) wrong.push(`Tab reaches ${JSON.stringify(reached)}, not layer order ["c0","c1","c2"]`);
      expect(wrong).toEqual([]);
    }, 180_000);
  }
});

describe("layout.order.1: 1,000 items, stack_order on 100", () => {
  it("one projection and the display list cost no more than 1.3 times the same row without stack_order", async (ctx) => {
    if (!renderer) return ctx.skip(skipped.get("chromium") ?? "browser or engine unavailable");
    const build = (stacked: boolean): Document => {
      const children = Array.from({ length: 1000 }, (_, i) =>
        makeNode({
          id: `c${i}`,
          parent_id: parseId("frame"),
          geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
          paint: { kind: "solid", r: PALETTE[i % PALETTE.length]![0], g: PALETTE[i % PALETTE.length]![1], b: PALETTE[i % PALETTE.length]![2], a: 255 },
          ...(stacked && i < 100 ? { stack_order: 1 + (i % 9) } : {}),
        }),
      );
      const frame = makeNode({
        id: "frame",
        kind: "frame",
        children: children.map((child) => child.id),
        geometry: { x: AT[0], y: AT[1], width: 2000, height: 200, rotation: 0 },
        layout: { kind: "row", gap: 10, padding: pad0, align: "start" },
        paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
      });
      return makeDocument([frame, ...children], ["frame"]);
    };
    const plain = build(false);
    const stacked = build(true);
    const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    const timeProjection = (doc: Document): number => {
      const start = performance.now();
      renderer!.projectShapes(doc, 2100, 400);
      return performance.now() - start;
    };
    // Warm the engine on both documents before measuring.
    timeProjection(plain);
    timeProjection(stacked);
    const plainProjection: number[] = [];
    const stackedProjection: number[] = [];
    for (let run = 0; run < 11; run++) {
      plainProjection.push(timeProjection(plain));
      stackedProjection.push(timeProjection(stacked));
    }
    const projectionPlain = median(plainProjection);
    const projectionStacked = median(stackedProjection);
    console.log(
      `[order measurement] projection: plain ${projectionPlain.toFixed(1)}ms, stack_order ${projectionStacked.toFixed(1)}ms, ratio ${(projectionStacked / projectionPlain).toFixed(3)}`,
    );
    expect(projectionStacked / projectionPlain).toBeLessThanOrEqual(1.3);
    if (!renderer.projectFrame) return ctx.skip("renderer has no display-list-only projection");
    const timeDisplayList = (doc: Document): number => {
      const start = performance.now();
      renderer!.projectFrame!(doc, 2100, 400, { raster: false });
      return performance.now() - start;
    };
    timeDisplayList(plain);
    timeDisplayList(stacked);
    const plainList: number[] = [];
    const stackedList: number[] = [];
    for (let run = 0; run < 11; run++) {
      plainList.push(timeDisplayList(plain));
      stackedList.push(timeDisplayList(stacked));
    }
    const listPlain = median(plainList);
    const listStacked = median(stackedList);
    console.log(
      `[order measurement] display list: plain ${listPlain.toFixed(1)}ms, stack_order ${listStacked.toFixed(1)}ms, ratio ${(listStacked / listPlain).toFixed(3)}`,
    );
    expect(listStacked / listPlain).toBeLessThanOrEqual(1.3);
  }, 180_000);
});
