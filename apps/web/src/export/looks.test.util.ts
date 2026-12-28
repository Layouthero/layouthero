// V5-F14: the designs that the tests of SVG and PDF compare with the engine's picture: every acceptance set of the
// V4.1 features, so a feature that joins the sets is compared by itself, and after them what no set draws.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson, type Document } from "@layouthero/core";
import { readValidDesign } from "../../../../packages/cli/src/designFile.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import type { Feature } from "./svgLooks.fixtures.test.util.ts";
import { IMAGE } from "./svgPicture.fixtures.test.util.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const wasmPath = path.resolve(here, "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const fixtures = path.resolve(here, "../../../../packages/core/src/__fixtures__");

export const sets = fs
  .readdirSync(fixtures)
  .filter((name) => name.startsWith("v41-"))
  .flatMap((set) => {
    const files = fs.readdirSync(path.join(fixtures, set));
    const packed = files.filter((file) => file.endsWith(".lhproj"));
    // A set whose design is not packed is read as the document it stores; the file formats beside it hold no design.
    const stored = files.filter((file) => file.endsWith(".json") && "manifest" in JSON.parse(fs.readFileSync(path.join(fixtures, set, file), "utf8")));
    return (packed.length > 0 ? packed : stored).map((file) => `${set}/${file}`);
  });

/** The design of a set, with a renderer that has its images; `dir` is for a file that is not packed. */
export async function openSet(name: string, dir: string) {
  let file = path.join(fixtures, name);
  if (!name.endsWith(".lhproj")) {
    file = path.join(dir, "design.json");
    fs.writeFileSync(file, JSON.stringify(fromJson(fs.readFileSync(path.join(fixtures, name), "utf8"))));
  }
  const { document, assets = {} } = await readValidDesign(file);
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  for (const [ref, bytes] of Object.entries(assets)) renderer.registerAsset?.(ref, bytes);
  return { document, assets, renderer };
}

/** The design of a row of `FEATURES`, its picture under `sha`, with a renderer that has it. */
export async function openFeature(feature: Feature, sha: string, png: Uint8Array) {
  const document = JSON.parse(JSON.stringify(feature.document()).replaceAll(`"${IMAGE}"`, `"${sha}"`)) as Document;
  if (feature.emoji) {
    const { keepEmojiFont } = await import("@layouthero/renderer");
    const { EMOJI_FONT, EMOJI_FONT_FILE } = await import("@layouthero/core/src/emojiFont.ts");
    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(fs.readFileSync(path.resolve(here, "../../public/fonts", EMOJI_FONT_FILE))));
  }
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  renderer.registerAsset!(sha, png);
  return { document, assets: { [sha]: png }, renderer };
}

/** The roots of a page that a picture of the whole page holds. */
export const shownRoots = (page: Document["manifest"]["pages"][number]): string[] =>
  page.nodes.filter((node) => !node.parent_id && node.visible && node.semantic_role !== "private" && node.semantic_role !== "confidential").map((node) => node.id.value);
