/**
 * @vitest-environment node
 * Release 0.5.1 "Space", compared with real browsers: every case of the shared
 * `layout-space-cases.json` (around and evenly, wrap `align_content`, overflow on
 * every value, one child, hidden and anchored children, negative gaps) is exported
 * as HTML and measured in Chromium, Firefox and WebKit. Each measured box must be
 * within 1px of the shared case and of the box the real Rust engine (lh_adapter.wasm)
 * projects for the same document. The plain `space-around` / `space-evenly` values
 * fall back to the start on overflow in all three browsers, which is what the
 * engine now does; `safe space-around` computes to `normal` (invalid) in all three.
 * Skips with a reason when the wasm artifact is missing (CI builds both).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseId, type Document, type Layout, type Node, type Placement, type SizeMode } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, firefox, webkit, type Browser, type LaunchOptions, type Page } from "playwright";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { RustRenderer } from "@layouthero/renderer";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const casesPath = path.join(repoDir, "packages/core/src/__fixtures__/layout-space-cases.json");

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
  children: [number, number][];
  child_modes?: [SizeMode, SizeMode][];
  child_min?: [number, number][];
  child_max?: [number, number][];
  child_visible?: boolean[];
  child_anchored?: (Placement | null)[];
  positions: [number, number][];
};

// Cases with a document of their own (strokes that take space) are compared in `strokeRoom.browser.test.ts`.
const cases = (JSON.parse(fs.readFileSync(casesPath, "utf8")) as Array<Case & { document?: unknown }>).filter((entry) => !entry.document);

const AT: [number, number] = [20, 30];

function documentOf(entry: Case): Document {
  const layout: Layout =
    entry.kind === "wrap"
      ? { kind: "wrap", gap: entry.gap, row_gap: entry.row_gap ?? 0, padding: entry.padding, align: entry.align, ...(entry.distribute ? { distribute: entry.distribute } : {}), ...(entry.align_content ? { align_content: entry.align_content } : {}) }
      : { kind: entry.kind, gap: entry.gap, padding: entry.padding, align: entry.align, ...(entry.distribute ? { distribute: entry.distribute } : {}) };
  const frame: Node = {
    id: parseId("frame"),
    kind: "frame",
    name: "frame",
    parent_id: null,
    children: entry.children.map((_, i) => parseId(`c${i}`)),
    visible: true,
    locked: false,
    geometry: { x: AT[0], y: AT[1], width: entry.width, height: entry.height, rotation: 0 },
    layout,
    size_mode: entry.size_mode,
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 120, g: 120, b: 220, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
  } as Node;
  const children: Node[] = entry.children.map(([width, height], i) => ({
    id: parseId(`c${i}`),
    kind: "rect",
    name: `c${i}`,
    parent_id: parseId("frame"),
    children: [],
    visible: entry.child_visible?.[i] ?? true,
    locked: false,
    geometry: { x: 0, y: 0, width, height, rotation: 0 },
    layout: { kind: "none" },
    size_mode: entry.child_modes?.[i] ?? ["fixed", "fixed"],
    min: entry.child_min?.[i] ?? [0, 0],
    max: entry.child_max?.[i] ?? [10000, 10000],
    paint: { kind: "solid", r: 120, g: 120, b: 220, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    ...(entry.child_anchored?.[i] ? { placement: entry.child_anchored[i] } : {}),
  } as Node));
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes: [frame, ...children], ordered_root_ids: [frame.id] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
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
      const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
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

describe("layout.space.1: every shared case in a real browser", () => {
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
          const boxes: Record<string, { x: number; y: number; width: number; height: number; display: string }> = {};
          for (const el of Array.from(document.querySelectorAll(".lh-node"))) {
            const id = Array.from(el.classList).find((c) => c.startsWith("lh-id-"))!.slice(6);
            const r = el.getBoundingClientRect();
            boxes[id] = { x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height, display: getComputedStyle(el).display };
          }
          return boxes;
        });
        const frame = measured.frame!;
        for (let i = 0; i < entry.children.length; i++) {
          const id = `c${i}`;
          const hidden = entry.child_visible?.[i] === false;
          if (hidden) {
            expect(measured[id]?.display, `${entry.name} ${id} is hidden`).toBe("none");
            continue;
          }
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
