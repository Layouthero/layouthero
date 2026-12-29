// V5-E03: the emoji font changes nothing in a file without `document.script_fonts.emoji`. Every stored
// set is drawn with a color font registered in the engine and compared with the picture kept beside it.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { openRustRenderer } from "../../renderer/src/index";
import { runDesignCheck } from "./check";
import { readValidDesign } from "./designFile";
import { decodePng } from "./png";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURES = path.join(ROOT, "packages/core/src/__fixtures__");

interface Stored { name: string; file: string; origin: string; pictures: string[] }

/** The sets whose one picture is the scene itself at the picture's size; the rest are drawn as `check` draws. */
const SCENE = new Set(["make-kinds-set.ts", "make-library-set.ts", "make-variables-set.ts", "make-modes-set.ts", "make-properties-set.ts", "make-sets-set.ts", "make-slots-set.ts", "make-own-size-set.ts", "make-description-set.ts", "make-styles-corners-set.ts", "make-grid-tracks-set.ts", "make-grid-place-set.ts"]);

const sets = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && readdirSync(path.join(FIXTURES, entry.name)).includes("set.json"))
  .flatMap((entry) =>
    (JSON.parse(readFileSync(path.join(FIXTURES, entry.name, "set.json"), "utf8")) as { files: Stored[] }).files
      .filter((stored) => stored.pictures.length > 0)
      .map((stored) => ({ ...stored, set: entry.name })),
  );

async function pictures(file: string, scene: { width: number; height: number } | null): Promise<string[]> {
  const out = mkdtempSync(path.join(os.tmpdir(), "lh-v5-e03-"));
  const result = path.join(out, "result");
  const engine = await openRustRenderer(new Uint8Array(readFileSync(path.join(ROOT, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
  try {
    expect(engine.registerAsset!("emoji:test", new Uint8Array(readFileSync(path.join(FIXTURES, "fonts/box-color.ttf")))).ok).toBe(true);
    // The CJK files too (V5-E03): a file without the switch is drawn as before, one with it as it was stored.
    const boxes = new Uint8Array(readFileSync(path.join(FIXTURES, "fonts/box-cjk.ttf")));
    for (const file of ["ja:400", "ja:700", "ko:400", "ko:700"]) expect(engine.registerAsset!(`cjk:${file}:test`, boxes).ok).toBe(true);
    const { document, assets = {} } = await readValidDesign(file);
    if (scene) {
      for (const [ref, bytes] of Object.entries(assets)) engine.registerAsset!(ref, bytes);
      return [digest(scene.width, scene.height, engine.projectShapes(document, scene.width, scene.height).rgba)];
    }
    vi.spyOn(console, "log").mockImplementation(() => {});
    runDesignCheck({ document, assets, engine }, ["--baseline", path.join(out, "none"), "--out", result], () => {});
    const found = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? found(path.join(dir, entry.name)) : entry.name.endsWith(".png") ? [path.join(dir, entry.name)] : [],
      );
    return found(result).sort().map((source) => pixels(readFileSync(source)));
  } finally {
    engine.dispose();
    vi.restoreAllMocks();
    rmSync(out, { recursive: true, force: true });
  }
}

const digest = (width: number, height: number, rgba: Uint8Array): string => `${width}x${height} ${createHash("sha256").update(rgba).digest("hex")}`;
const pixels = (png: Uint8Array): string => {
  const { width, height, rgba } = decodePng(png);
  return digest(width, height, rgba);
};

describe("old files with the emoji font in the engine", () => {
  it("covers the stored sets", () => {
    expect(sets.length).toBeGreaterThanOrEqual(20);
  });

  it.each(sets)("$set/$name keeps its pixels", async ({ set, file, origin, pictures: stored }) => {
    const files = stored.map((picture) => readFileSync(path.join(FIXTURES, set, picture)));
    const scene = SCENE.has(path.basename(origin)) ? decodePng(files[0]!) : null;
    expect(await pictures(path.join(ROOT, file), scene)).toEqual(files.map(pixels));
  }, 120_000);
});
