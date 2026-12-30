/**
 * @vitest-environment node
 * `layout.width-text.1` in real browsers: the shared `width-text-cases.json` and a second page with what
 * walks a text size (hug boxes, a superscript, a run of its own size, a trim, a line limit, a component)
 * are exported and measured in Chromium, Firefox and WebKit at three widths. Each box must be within 1px of
 * the box the Rust engine (lh_adapter.wasm) projects for the same document and width.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLED_FACES, fromJson, parseId, type Component, type Document, type Node, type TextBody } from "@layouthero/core";
import { cutTextOptions, exportHtml } from "@layouthero/export";
import { chromium, firefox, webkit, type Browser, type LaunchOptions, type Page } from "playwright";
import { openCanvasRenderer, type RustRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode } from "./layoutBoxes.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const cases = JSON.parse(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/width-text-cases.json"), "utf8")) as {
  layout: { document: Record<string, unknown> };
};

const WIDTHS = [390, 500, 900];
const narrow = (set: object) => [{ range_ids: [parseId("narrow")], set }];

const text = (id: string, parent: string, characters: string, body: Partial<TextBody>, over: Partial<Node> = {}) =>
  boxNode(id, parent, [], {
    kind: "text",
    size_mode: ["hug", "hug"],
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    text: { characters, font_id: "inter-regular-4.0", font_size: 32, ...body } as TextBody,
    ...over,
  });

// Every text states its line height: WebKit rounds the line of a font's own metrics to whole px.
function walked(): Document {
  const long = "The quick brown fox jumps over the lazy dog and runs on and on until the page ends.";
  const ids = ["hug", "raised", "own", "trimmed", "limited", "card"];
  const document = boxDocument([
    boxNode("root", null, ids, {
      size_mode: ["fill", "hug"],
      paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
      layout: { kind: "column", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" },
    }),
    text("hug", "root", "Hugging words", { line_height: 40 }, { width_overrides: narrow({ text: { font_size: 18, letter_spacing: 1.5, line_height: 24 } }) }),
    text("raised", "root", "E = mc2 and more", { line_height: 40, runs: [{ start: 6, end: 7, position: "super" }] as never }, { width_overrides: narrow({ text: { font_size: 16, line_height: 22 } }) }),
    text("own", "root", "Big and small", { line_height: 40, runs: [{ start: 0, end: 3, font_size: 32 }] as never }, { width_overrides: narrow({ text: { font_size: 14 } }) }),
    text("trimmed", "root", "Trimmed", { trim: "cap", line_height: 48 } as never, { width_overrides: narrow({ text: { font_size: 20, line_height: 28 } }) }),
    text("limited", "root", long, { line_limit: 2, line_height: 40 } as never, { size_mode: ["fill", "hug"], width_overrides: narrow({ text: { font_size: 16, line_height: 22 } }) }),
    boxNode("card", "root", [], { kind: "instance", component_ref: parseId("cmp"), size_mode: ["hug", "hug"], paint: { kind: "none" }, geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 } }),
  ]);
  document.manifest.breakpoints = [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }];
  document.components = [
    {
      id: parseId("cmp"),
      name: "Card",
      root_node_id: parseId("card-root"),
      overrides_whitelist: [],
      nodes: [
        boxNode("card-root", null, ["card-label"], {
          size_mode: ["hug", "hug"],
          paint: { kind: "solid", r: 220, g: 230, b: 250, a: 255 },
          layout: { kind: "row", gap: 0, padding: { top: 4, right: 6, bottom: 4, left: 6 }, align: "start" },
        }),
        text("card-label", "card-root", "In a component", { font_size: 24, line_height: 30 }, { width_overrides: narrow({ text: { font_size: 12, line_height: 16 } }) }),
      ],
    } as unknown as Component,
  ];
  return document;
}

const engines = [
  ["chromium", chromium],
  ["firefox", firefox],
  ["webkit", webkit],
] as const;
const pages = new Map<string, Page>();
const skipped = new Map<string, string>();
let renderer: RustRenderer | null = null;
const fontCss = `<style>body{margin:0}${BUNDLED_FACES.map(({ family, weight, file }) => {
  const data = fs.readFileSync(path.join(repoDir, "benchmarks/native/text/fonts", file)).toString("base64");
  return `@font-face{font-family:"${family}";font-weight:${weight};src:url("data:font/ttf;base64,${data}") format("truetype")}`;
}).join("")}</style>`;

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    for (const [name] of engines) skipped.set(name, "lh_adapter.wasm is not built");
    return;
  }
  renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  for (const [name, launch] of engines) {
    try {
      const browser: Browser = await launch.launch({ headless: true } as LaunchOptions);
      const page = await browser.newPage();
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

async function compare(page: Page, document: Document, label: string, name: string): Promise<string[]> {
  const out = exportHtml(document, { format: "html", ...cutTextOptions(document, renderer!) });
  const html = out.files.find((f) => f.path.endsWith(".html"))!.content.replace("</head>", `${fontCss}</head>`);
  const wrong: string[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.setContent(html);
    await page.evaluate(() => window.document.fonts.ready);
    const engine = renderer!.projectShapes(document, width, 900).nodes;
    const root = engine.find((node) => node.id === "root")!;
    const ids = engine.map((node) => node.id).filter((id) => !id.includes("__"));
    const measured = await page.evaluate((list: string[]) => {
      const rect = (id: string) => window.document.querySelector(`.lh-id-${id}`)!.getBoundingClientRect();
      const origin = rect("root");
      return Object.fromEntries(list.map((id) => {
        const r = rect(id);
        return [id, [r.x - origin.x, r.y - origin.y, r.width, r.height]];
      }));
    }, ids);
    for (const id of ids) {
      const want = engine.find((node) => node.id === id)!;
      const expected = [want.x - root.x, want.y - root.y, want.width, want.height];
      const got = measured[id]!;
      if (expected.some((value, axis) => Math.abs(got[axis]! - value) > 1)) {
        wrong.push(`${label} ${name} ${width} ${id}: ${got.map((v) => v.toFixed(2))} vs engine ${expected.map((v) => v.toFixed(2))}`);
      }
    }
  }
  return wrong;
}

describe("layout.width-text.1 in a real browser", () => {
  for (const [name] of engines) {
    it(`${name}: exported boxes are within 1px of the engine at three widths`, async (ctx) => {
      const page = pages.get(name);
      if (!page || !renderer) return ctx.skip(skipped.get(name) ?? "browser or engine unavailable");
      const wrong = [
        ...(await compare(page, fromJson(JSON.stringify(cases.layout.document)), "shared", name)),
        ...(await compare(page, walked(), "walked", name)),
      ];
      expect(wrong).toEqual([]);
    }, 180_000);
  }
});

// Only a centred (or block, or justified) text is judged per window.
// What the export is told about cut texts is judged at the sizes of the range each window is in.
describe("cut texts at a width that resizes the text", () => {
  it("leaves nothing out at the small size and cuts at the large one", (ctx) => {
    if (!renderer) return ctx.skip("lh_adapter.wasm is not built");
    const words = "Eleven short words that need three lines at the large size here, and a few more of them after that.";
    const document = boxDocument([
      boxNode("root", null, ["limited"], { size_mode: ["fill", "hug"], layout: { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
      text("limited", "root", words, { line_limit: 2, line_height: 40, align: "center" } as never, { size_mode: ["fill", "hug"], width_overrides: narrow({ text: { font_size: 12, line_height: 16 } }) }),
    ]);
    document.manifest.breakpoints = [{ id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 500 }];
    const windows = cutTextOptions(document, renderer).cutWindows?.limited;
    const at = (width: number) => windows?.find(([window]) => window === width)?.[1];
    expect(at(390)).toBe(false);
    expect(at(600)).toBe(true);
  });
});
