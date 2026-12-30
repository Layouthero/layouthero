/**
 * @vitest-environment node
 * `components.width-variant.1` in real browsers: a page with a set whose variants differ in layers and words, one that
 * differs in looks only, a nested instance and content in a slot is exported and measured in Chromium, Firefox and
 * WebKit at three widths. Each box that is shown must be within 1px of the box the Rust engine (lh_adapter.wasm)
 * projects for the same document and width, and the hidden variant must not be shown. The renderer gives the boxes of
 * the layers of the page and of the instances; the sizes of the layers inside them are in
 * `width-variant-page.json`, which the engine's own test (`width_variant_drawn.rs`) holds to the engine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLED_FACES, parseId, toJson, type Component, type Document, type Node, type TextBody } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { openCanvasRenderer, type RustRenderer } from "../canvas/wasmArtifact.ts";
import { boxDocument, boxNode } from "./layoutBoxes.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WIDTHS = [390, 500, 900];
const fixturePath = path.join(repoDir, "packages/core/src/__fixtures__/width-variant-page.json");
const ROW = (side: number) => ({ kind: "row" as const, gap: 4, padding: { top: side, right: side * 2, bottom: side, left: side * 2 }, align: "start" as const });
const solid = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });

const words = (id: string, parent: string, characters: string, size: number, line: number) =>
  boxNode(id, parent, [], { kind: "text", name: "label", size_mode: ["hug", "hug"], paint: solid(0, 0, 0), text: { characters, font_id: "inter-regular-4.0", font_size: size, line_height: line } as TextBody });

const component = (id: string, nodes: Node[]): Component => ({ id: parseId(id), name: id, root_node_id: nodes[0]!.id, overrides_whitelist: [], nodes });
const root = (id: string, children: string[], over: Partial<Node>) => boxNode(id, null, children, { name: "root", size_mode: ["hug", "hug"], ...over });
const use = (id: string, parent: string, ref: string) =>
  boxNode(id, parent, [], { kind: "instance", component_ref: parseId(ref), size_mode: ["hug", "hug"], paint: { kind: "none" }, geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 } });

function page(): Document {
  const ids = ["plain", "chip", "card"];
  const document = boxDocument([
    boxNode("home", null, ids, { size_mode: ["fill", "hug"], paint: solid(255, 255, 255), layout: { kind: "column", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" } }),
    use("plain", "home", "desk"),
    use("chip", "home", "wide"),
    use("card", "home", "holder"),
  ]);
  document.manifest.breakpoints = [{ id: parseId("bp-phone"), name: "Phone", min_width: 0, max_width: 500 }];
  document.components = [
    component("desk", [root("desk-root", ["desk-label", "desk-mark"], { paint: solid(220, 230, 250), layout: ROW(8) }), words("desk-label", "desk-root", "Buy it now", 20, 28), boxNode("desk-mark", "desk-root", [], { name: "mark" })]),
    component("phone", [root("phone-root", ["phone-label"], { paint: solid(250, 230, 220), layout: ROW(4) }), words("phone-label", "phone-root", "Buy", 14, 20)]),
    component("wide", [root("wide-root", [], { size_mode: ["fixed", "fixed"], kind: "rect", paint: solid(200, 40, 40), geometry: { x: 0, y: 0, width: 160, height: 32, rotation: 0 } })]),
    component("narrow", [root("narrow-root", [], { size_mode: ["fixed", "fixed"], kind: "rect", paint: solid(40, 40, 200), geometry: { x: 0, y: 0, width: 96, height: 24, rotation: 0 } })]),
    component("holder", [root("holder-root", ["holder-title", "holder-use"], { paint: solid(235, 235, 235), layout: { kind: "column", gap: 4, padding: { top: 6, right: 6, bottom: 6, left: 6 }, align: "start" } }), words("holder-title", "holder-root", "Card", 16, 22), use("holder-use", "holder-root", "desk")]),
  ];
  const set = (id: string, name: string, desktop: string, phone: string) => ({
    id: parseId(id), name, width_axis: "Size", axes: [{ name: "Size", values: ["Desktop", "Phone"] }],
    members: [{ component_id: parseId(desktop), values: ["Desktop"] }, { component_id: parseId(phone), values: ["Phone"] }],
  });
  document.component_sets = [set("buttons", "Button", "desk", "phone"), set("chips", "Chip", "wide", "narrow")];
  return document;
}

// Chromium is always there; Firefox and WebKit only where somebody installed them.
const engines = ([["chromium", chromium], ["firefox", firefox], ["webkit", webkit]] as const).filter(([, type]) => type === chromium || fs.existsSync(type.executablePath()));
const pages = new Map<string, Page>();
let renderer: RustRenderer | null = null;
const fontCss = `<style>body{margin:0}${BUNDLED_FACES.map(({ family, weight, file }) => {
  const data = fs.readFileSync(path.join(repoDir, "benchmarks/native/text/fonts", file)).toString("base64");
  return `@font-face{font-family:"${family}";font-weight:${weight};src:url("data:font/ttf;base64,${data}") format("truetype")}`;
}).join("")}</style>`;

beforeAll(async () => {
  renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  for (const [name, launch] of engines) {
    const browser: Browser = await launch.launch({ headless: true });
    const opened = await browser.newPage();
    opened.on("close", () => void browser.close());
    pages.set(name, opened);
  }
}, 120_000);

afterAll(async () => {
  for (const opened of pages.values()) await opened.close().catch(() => undefined);
  renderer?.dispose();
});

describe("a set that follows the width, exported and measured next to the engine", () => {
  it.each(engines.map(([name]) => name))("matches in %s at 390, 500 and 900 px", async (name) => {
    const document = page();
    // WRITE_PAGE=1 writes the page; the engine test then writes the sizes into the same file.
    if (process.env.WRITE_PAGE) fs.writeFileSync(fixturePath, `${JSON.stringify({ document: JSON.parse(toJson(document)) }, null, 1)}\n`);
    const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as { document: unknown; sizes: Record<string, Record<string, [number, number]>> };
    expect(fixture.document).toEqual(JSON.parse(toJson(document)));
    const out = exportHtml(document, { format: "html" });
    const html = out.files.find((file) => file.path.endsWith(".html"))!.content.replace("</head>", `${fontCss}</head>`);
    const browser = pages.get(name)!;
    const wrong: string[] = [];
    let compared = 0;
    for (const width of WIDTHS) {
      await browser.setViewportSize({ width, height: 900 });
      await browser.setContent(html);
      await browser.evaluate(() => window.document.fonts.ready);
      const engine = renderer!.projectShapes(document, width, 900).nodes;
      const home = engine.find((node) => node.id === "home")!;
      const shown = await browser.evaluate(() => {
        const origin = window.document.querySelector(".lh-id-home")!.getBoundingClientRect();
        const boxes = [...window.document.querySelectorAll<HTMLElement>("[class*='lh-id-']")].flatMap((element) => {
          const box = element.getBoundingClientRect();
          const id = [...element.classList].find((value) => value.startsWith("lh-id-"))!.slice("lh-id-".length);
          return element.checkVisibility() ? [{ id, box: [box.x - origin.x, box.y - origin.y, box.width, box.height] }] : [];
        });
        const ids = [...window.document.querySelectorAll("[id]")].map((element) => element.id);
        return { boxes, twice: ids.filter((id, at) => ids.indexOf(id) !== at), words: window.document.body.innerText };
      });
      expect(shown.twice).toEqual([]);
      expect(shown.words.includes("Buy it now")).toBe(width >= 500);
      // Every box of the engine has one shown box of the page at its place, and the page shows no more than those.
      const left = [...shown.boxes];
      for (const node of engine) {
        const expected = [node.x - home.x, node.y - home.y, node.width, node.height];
        const at = left.findIndex((item) => item.box.every((value, axis) => Math.abs(value - expected[axis]!) <= 1));
        if (at < 0) wrong.push(`${width} engine ${node.id}: ${expected.map((value) => value.toFixed(2))} has no box`);
        else {
          left.splice(at, 1);
          compared += 1;
        }
      }
      // What is left are the layers inside instances. The copy for a range carries its name in its id.
      const inner = { ...fixture.sizes[width]! };
      for (const node of engine) delete inner[node.id];
      for (const item of left) {
        const id = item.id.replace("-at-bp-phone", "");
        const size = inner[id];
        if (size && Math.abs(item.box[2]! - size[0]) <= 1 && Math.abs(item.box[3]! - size[1]) <= 1) {
          delete inner[id];
          compared += 1;
        } else wrong.push(`${width} page ${item.id}: ${item.box.map((value) => value.toFixed(2))} vs engine ${size}`);
      }
      // A root of an instance is the instance's own box on the page.
      for (const [id, size] of Object.entries(inner)) if (size[0] > 0 && !id.endsWith("-root")) wrong.push(`${width} engine ${id}: ${size} has no box`);
    }
    if (process.env.DUMP) console.log(out.files.find((file) => file.path.endsWith(".html"))!.content);
    console.log(`${name}: ${compared} boxes compared`);
    expect(wrong).toEqual([]);
  }, 120_000);
});
