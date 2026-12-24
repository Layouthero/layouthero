/**
 * @vitest-environment node
 * Layout fidelity of the HTML export: a document with nested auto-layout (row, column, wrap, grid,
 * Fill/Hug/Fixed, alignment, padding, gap, a hidden child, a `none` frame with absolute children)
 * is exported, opened in real Chromium, and every computed box is compared with the box the real
 * Rust engine (lh_adapter.wasm) projects for the same document. Tolerance: 1px.
 * Skips with a reason when Chromium or the wasm artifact is missing (CI builds both).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseId, type Document, type Layout, type Node, type SizeMode } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, type Browser, type Page } from "playwright";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let browser: Browser | null = null;
let page: Page | null = null;
let skipReason = "";

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "lh_adapter.wasm is not built";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

const pad = (top: number, right = top, bottom = top, left = right) => ({ top, right, bottom, left });
const none: Layout = { kind: "none" };
const row = (gap: number, align: "start" | "center" | "end" | "justify", padding = pad(0)): Layout => ({ kind: "row", gap, align, padding });
const column = (gap: number, align: "start" | "center" | "end" | "justify", padding = pad(0)): Layout => ({ kind: "column", gap, align, padding });

type Spec = {
  id: string;
  kind?: Node["kind"];
  at?: [number, number];
  size: [number, number];
  mode?: [SizeMode, SizeMode];
  min?: [number, number];
  layout?: Layout;
  visible?: boolean;
  kids?: Spec[];
};

function build(root: Spec, at: [number, number]): Node[] {
  const out: Node[] = [];
  const add = (spec: Spec, parent: string | null, origin: [number, number]) => {
    out.push({
      id: parseId(spec.id),
      kind: spec.kind ?? (spec.kids ? "frame" : "rect"),
      name: spec.id,
      parent_id: parent ? parseId(parent) : null,
      children: (spec.kids ?? []).map((k) => parseId(k.id)),
      visible: spec.visible ?? true,
      locked: false,
      geometry: { x: origin[0], y: origin[1], width: spec.size[0], height: spec.size[1], rotation: 0 },
      layout: spec.layout ?? none,
      size_mode: spec.mode ?? ["fixed", "fixed"],
      min: spec.min ?? [0, 0],
      max: [10000, 10000],
      paint: { kind: "solid", r: 120, g: 120, b: 220, a: 255 },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
      text: null,
    } as Node);
    for (const kid of spec.kids ?? []) add(kid, spec.id, kid.at ?? [0, 0]);
  };
  add(root, null, at);
  return out;
}

function documentOf(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: [nodes[0]!.id] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

const rect = (id: string, w: number, h: number, mode: [SizeMode, SizeMode] = ["fixed", "fixed"], min: [number, number] = [0, 0]): Spec => ({
  id,
  size: [w, h],
  mode,
  min,
});

/** Nested auto layout: every flow kind, every sizing mode and alignment the exporter writes as CSS. */
const tree: Spec = {
  id: "root",
  size: [600, 700], // authored extent; height is Hug, so the engine (and CSS) compute the real one
  mode: ["fixed", "hug"],
  layout: column(12, "start", pad(16)),
  kids: [
    {
      id: "header",
      size: [0, 48],
      mode: ["fill", "fixed"],
      layout: row(8, "center", pad(8)),
      kids: [rect("h1", 32, 32), rect("h2", 0, 24, ["fill", "fixed"], [20, 0]), rect("h3", 40, 0, ["fixed", "fill"])],
    },
    { ...rect("ghost", 100, 50), visible: false },
    {
      id: "body",
      size: [0, 0],
      mode: ["fill", "hug"],
      layout: row(10, "start"),
      kids: [
        {
          id: "side",
          size: [150, 0],
          mode: ["fixed", "hug"],
          layout: column(4, "start", pad(6, 6, 6, 6)),
          kids: [rect("s1", 0, 20, ["fill", "fixed"]), rect("s2", 0, 30, ["fill", "fixed"]), rect("s3", 50, 10)],
        },
        {
          id: "main",
          size: [0, 0],
          mode: ["fill", "hug"],
          layout: column(6, "start"),
          kids: [
            rect("m1", 0, 40, ["fill", "fixed"]),
            {
              id: "inner",
              size: [0, 0],
              mode: ["fill", "hug"],
              layout: row(4, "justify"),
              kids: [rect("i1", 30, 20), rect("i2", 50, 35), rect("i3", 20, 10)],
            },
            rect("m2", 80, 25),
          ],
        },
      ],
    },
    {
      id: "centered",
      size: [300, 60],
      layout: row(6, "center", pad(2, 4, 6, 8)),
      kids: [rect("c1", 40, 20), rect("c2", 60, 40)],
    },
    {
      id: "ended",
      size: [300, 60],
      layout: row(6, "end"),
      kids: [rect("e1", 40, 20), rect("e2", 60, 40)],
    },
    // The main axis on its own (layout.distribute.1), across another way.
    ...(["start", "center", "end", "between"] as const).flatMap((main) =>
      (["start", "center", "end"] as const).map((cross): Spec => ({
        id: `along-${main}-${cross}`,
        size: [300, 60],
        layout: { ...row(6, cross, pad(2, 4, 6, 8)), distribute: main } as Layout,
        kids: [rect(`r1-${main}-${cross}`, 40, 20), rect(`r2-${main}-${cross}`, 60, 40), rect(`r3-${main}-${cross}`, 30, 10)],
      })),
    ),
    {
      id: "stacked",
      size: [200, 160],
      layout: { ...column(6, "end"), distribute: "between" } as Layout,
      kids: [rect("k1", 40, 20), rect("k2", 60, 40), rect("k3", 30, 10)],
    },
    {
      id: "wrapped-apart",
      size: [230, 0],
      mode: ["fixed", "hug"],
      layout: { kind: "wrap", gap: 8, row_gap: 6, padding: pad(4), align: "center", distribute: "between" },
      kids: [rect("x1", 90, 30), rect("x2", 90, 20), rect("x3", 60, 30), rect("x4", 70, 14)],
    },
    {
      // Wider than the frame: the start stays in sight, as in the engine.
      id: "crowded",
      size: [80, 40],
      layout: { ...row(6, "center"), distribute: "end" } as Layout,
      kids: [rect("o1", 60, 20), rect("o2", 60, 20)],
    },
    {
      id: "wrapped",
      size: [0, 0],
      mode: ["fill", "hug"],
      layout: { kind: "wrap", gap: 8, row_gap: 6, padding: pad(4), align: "start" },
      kids: [rect("w1", 90, 30), rect("w2", 90, 30), rect("w3", 90, 30), rect("w4", 90, 30), rect("w5", 90, 30), rect("w6", 90, 30), rect("w7", 0, 20, ["fill", "fixed"], [40, 0])],
    },
    {
      id: "gridded",
      size: [0, 0],
      mode: ["fill", "hug"],
      layout: { kind: "grid", columns: 3, gap: 8, row_gap: 4, padding: pad(0), align: "start" },
      kids: [rect("g1", 0, 30, ["fill", "fixed"]), rect("g2", 0, 30, ["fill", "fixed"]), rect("g3", 0, 30, ["fill", "fixed"]), rect("g4", 0, 30, ["fill", "fixed"]), rect("g5", 50, 40)],
    },
    {
      id: "free",
      size: [568, 80],
      layout: none,
      kids: [{ ...rect("a1", 30, 30), at: [10, 5] }, { ...rect("a2", 50, 50), at: [100, 20] }],
    },
  ],
};

describe("auto-layout export matches the engine (Chromium + real wasm)", () => {
  it("computed boxes of a nested auto-layout document are within 1px of the engine's", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const doc = documentOf(build(tree, [20, 30]));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    let engine: Array<{ id: string; x: number; y: number; width: number; height: number }>;
    try {
      engine = renderer.projectShapes(doc, 700, 900).nodes;
    } finally {
      renderer.dispose();
    }
    const out = exportHtml(doc, { format: "html" });
    await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
    const measured = await page.evaluate(() => {
      const origin = document.querySelector(".lh-document")!.getBoundingClientRect();
      const boxes: Record<string, { x: number; y: number; width: number; height: number; display: string }> = {};
      for (const el of Array.from(document.querySelectorAll(".lh-node"))) {
        const id = Array.from(el.classList).find((c) => c.startsWith("lh-id-"))!.slice(6);
        const r = el.getBoundingClientRect();
        boxes[id] = { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height, display: getComputedStyle(el).display };
      }
      return boxes;
    });

    const compared: string[] = [];
    const wrong: string[] = [];
    expect(measured.ghost!.display).toBe("none");
    for (const box of engine) {
      if (box.id === "ghost") continue; // hidden: the engine keeps a box, the page draws nothing
      const got = measured[box.id];
      expect(got, `node ${box.id} is in the export`).toBeDefined();
      compared.push(box.id);
      for (const key of ["x", "y", "width", "height"] as const) {
        if (Math.abs(got![key] - box[key]) > 1) wrong.push(`${box.id}.${key}: engine ${box[key]} vs css ${got![key]}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(compared).toHaveLength(build(tree, [0, 0]).length - 1);
    // The ghost between header and body takes no space: body starts right after header + one gap.
    const byId = Object.fromEntries(engine.map((b) => [b.id, b]));
    expect(byId.body!.y).toBeCloseTo(byId.header!.y + byId.header!.height + 12, 1);
    expect(measured.body!.y).toBeCloseTo(measured.header!.y + measured.header!.height + 12, 1);
  }, 60_000);

  it("a document keeps the extent of its roots instead of collapsing to 0 height", async (ctx) => {
    if (!page) return ctx.skip(skipReason);
    const out = exportHtml(documentOf(build(tree, [20, 30])), { format: "html" });
    await page.setContent(out.files.find((f) => f.path.endsWith(".html"))!.content);
    const box = await page.locator(".lh-document").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height };
    });
    expect(box.width).toBe(620);
    expect(box.height).toBe(730);
  });
});
