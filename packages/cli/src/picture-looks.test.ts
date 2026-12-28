// V5-F14: a picture looks as the canvas does, for what every later format feature draws. The designs are the
// acceptance sets of the V4.1 features, so a feature that joins the sets is compared here too.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi, type TestContext } from "vitest";
import { CJK_FONTS, EMOJI_FONT_FILE, cjkFontFile, fromJson, readPictureRequest, type Node } from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import { readValidDesign } from "./designFile";
import { main } from "./index";
import { encodersBeside, makePicture } from "./picture";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 120_000 });

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const fixtures = path.join(repoDir, "packages/core/src/__fixtures__");
const engineFile = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const designs = fs
  .readdirSync(fixtures)
  .filter((name) => name.startsWith("v41-"))
  .flatMap((set) => {
    const files = fs.readdirSync(path.join(fixtures, set));
    const packed = files.filter((file) => file.endsWith(".lhproj"));
    // A set whose design is not packed is read as the document it stores; the file formats beside it hold no design.
    const stored = files.filter((file) => file.endsWith(".json") && "manifest" in JSON.parse(fs.readFileSync(path.join(fixtures, set, file), "utf8")));
    return (packed.length > 0 ? packed : stored).map((file) => `${set}/${file}`);
  });

/** The sets with emoji or Chinese, Japanese or Korean letters: without the fetched fonts a picture of them is refused. */
const NEEDS_FETCHED = ["v41-cjk/", "v41-chinese/", "v41-emoji/"];
const absent = [EMOJI_FONT_FILE, ...CJK_FONTS.map(cjkFontFile)].some((file) => !fs.existsSync(path.join(repoDir, "apps/web/public/fonts", file)));
const skipWithoutFonts = (name: string, context: TestContext): void =>
  context.skip(absent && NEEDS_FETCHED.some((set) => name.startsWith(set)), "needs the fetched fonts: node scripts/fonts/fetch-emoji-font.mts");

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-looks-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** The design file of a set; one stored as a bare document is written as the command line reads it. */
function designOf(name: string): string {
  if (name.endsWith(".lhproj")) return path.join(fixtures, name);
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, JSON.stringify(fromJson(fs.readFileSync(path.join(fixtures, name), "utf8"))));
  return file;
}

describe("a picture and the canvas show the same", () => {
  it.for(designs)("%s", async (name, context) => {
    skipWithoutFonts(name, context);
    const file = designOf(name);
    const { document, assets = {} } = await readValidDesign(file);
    const canvas = await openRustRenderer(new Uint8Array(fs.readFileSync(engineFile)));
    const different: Record<string, number> = {};
    try {
      for (const [ref, bytes] of Object.entries(assets)) canvas.registerAsset?.(ref, bytes);
      for (const [index, page] of document.manifest.pages.entries()) {
        const roots = page.nodes.filter((node) => !node.parent_id && node.visible && node.semantic_role !== "private" && node.semantic_role !== "confidential").map((node) => node.id.value);
        if (roots.length === 0) continue;
        const onePage = { ...document, manifest: { ...document.manifest, pages: [page] } };
        const out = path.join(dir, `${index}.png`);
        const lines: string[] = [];
        vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
        vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
        const code = await main(["picture", file, "--page", page.id.value, ...roots.flatMap((id) => ["--layer", id]), "--no-outside", "--out", out]);
        // A page on which nothing paints has no picture; the canvas must then be empty too.
        if (lines.join("\n").includes("There is nothing to draw")) {
          const all = canvas.projectFrame!(onePage, 4096, 4096, { profile: "shapes", region: { x: 0, y: 0, width: 1024, height: 1024 } }).rgba;
          expect(all.some((value, at) => at % 4 === 3 && value !== 0)).toBe(false);
          continue;
        }
        expect(lines.join("\n")).not.toContain("Error");
        expect(code).toBe(0);
        const picture = decodePng(fs.readFileSync(out));
        const boxes = canvas
          .projectFrame!(onePage, 4096, 4096, { profile: "shapes", raster: false, region: { x: 0, y: 0, width: 1, height: 1 } })
          .nodes.filter((node) => roots.includes(node.id));
        const turned = boxes.map((node) => {
          const angle = ((node.rotation ?? 0) * Math.PI) / 180;
          const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))];
          const [w, h] = [node.width * cos + node.height * sin, node.width * sin + node.height * cos];
          return { x: node.x + (node.width - w) / 2, y: node.y + (node.height - h) / 2, right: node.x + (node.width + w) / 2, bottom: node.y + (node.height + h) / 2 };
        });
        const x = Math.floor(Math.min(...turned.map((box) => box.x)) + 1e-6);
        const y = Math.floor(Math.min(...turned.map((box) => box.y)) + 1e-6);
        const width = Math.ceil(Math.max(...turned.map((box) => box.right)) - 1e-6) - x;
        const height = Math.ceil(Math.max(...turned.map((box) => box.bottom)) - 1e-6) - y;
        expect([picture.width, picture.height]).toEqual([width, height]);
        const shown = canvas.projectFrame!(onePage, 4096, 4096, { profile: "shapes", region: { x, y, width, height } }).rgba;
        let count = 0;
        for (let at = 0; at < shown.length; at += 4) {
          if (shown[at + 3] === 0 && picture.rgba[at + 3] === 0) continue;
          if ([0, 1, 2, 3].some((channel) => Math.abs(shown[at + channel]! - picture.rgba[at + channel]!) > 3)) count += 1;
        }
        if (count > 0) different[page.name] = count;
      }
    } finally {
      canvas.dispose();
    }
    expect(different).toEqual({});
  });

  it.for(designs)("%s: each layer alone, with what reaches outside it", async (name, context) => {
    skipWithoutFonts(name, context);
    const { document, assets = {} } = await readValidDesign(designOf(name));
    const engine = await openRustRenderer(new Uint8Array(fs.readFileSync(engineFile)));
    const different: Record<string, unknown> = {};
    const nothing = { x: 0, y: 0, width: 1, height: 1 };
    try {
      for (const [ref, bytes] of Object.entries(assets)) engine.registerAsset?.(ref, bytes);
      for (const page of document.manifest.pages) {
        for (const root of page.nodes.filter((node) => !node.parent_id && node.visible)) {
          const read = readPictureRequest({ page_id: page.id.value, source: { kind: "layers", layer_ids: [root.id.value] } });
          if (!read.ok) throw new Error(read.message);
          // The canvas with this layer and what is in it, and nothing else on the page.
          const inside = new Set([root.id.value]);
          for (let size = 0; size !== inside.size; ) {
            size = inside.size;
            for (const node of page.nodes) if (node.parent_id && inside.has(node.parent_id.value)) inside.add(node.id.value);
          }
          const nodes: Node[] = page.nodes.filter((node) => inside.has(node.id.value));
          const alone = { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes, ordered_root_ids: [root.id] }] } };
          const own = engine.projectFrame!(alone, 4096, 4096, { profile: "shapes", raster: false, region: nothing }).nodes.find((node) => node.id === root.id.value)!;
          // Turned layers are compared as a whole page above.
          if (own.rotation) continue;
          const margin = 200;
          const region = { x: Math.floor(own.x) - margin, y: Math.floor(own.y) - margin, width: Math.ceil(own.width) + 2 * margin, height: Math.ceil(own.height) + 2 * margin };
          const shown = engine.projectFrame!(alone, 4096, 4096, { profile: "shapes", region }).rgba.slice();
          let [left, top] = [margin, margin];
          let [right, bottom] = [margin + Math.ceil(own.x + own.width - Math.floor(own.x)), margin + Math.ceil(own.y + own.height - Math.floor(own.y))];
          for (let y = 0; y < region.height; y += 1) {
            for (let x = 0; x < region.width; x += 1) {
              if (shown[(y * region.width + x) * 4 + 3] === 0) continue;
              [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
            }
          }
          const made = await makePicture({ document, assets, engine, encoders: encodersBeside(engineFile), request: read.request }).catch((cause: Error) => {
            if (cause.message.startsWith("There is nothing to draw") && shown.every((value, at) => at % 4 !== 3 || value === 0)) return null;
            throw cause;
          });
          if (!made) continue;
          const picture = decodePng(made.bytes);
          if (picture.width !== right - left || picture.height !== bottom - top) {
            different[root.id.value] = { picture: [picture.width, picture.height], canvas: [right - left, bottom - top] };
            continue;
          }
          let count = 0;
          for (let y = 0; y < picture.height; y += 1) {
            for (let x = 0; x < picture.width; x += 1) {
              const [at, from] = [(y * picture.width + x) * 4, ((y + top) * region.width + x + left) * 4];
              if (shown[from + 3] === 0 && picture.rgba[at + 3] === 0) continue;
              if ([0, 1, 2, 3].some((channel) => Math.abs(shown[from + channel]! - picture.rgba[at + channel]!) > 3)) count += 1;
            }
          }
          if (count > 0) different[root.id.value] = count;
        }
      }
    } finally {
      engine.dispose();
    }
    expect(different).toEqual({});
  });
});
