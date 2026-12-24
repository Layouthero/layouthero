// V5-E02: every way the command line reads a .lhproj, also the one of `mcp serve`, gives the engine its fonts.
import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { keptFontFile, openRustRenderer } from "@layouthero/renderer";
import { sha256HexSync } from "@layouthero/core";
import { parseDesign } from "./designFile";
import { decodePng } from "./png";

it("keeps the font files of a project file for the renderers", async () => {
  const set = path.join(__dirname, "../../core/src/__fixtures__/v41-fonts/fonts.lhproj");
  const font = new Uint8Array(readFileSync(path.join(__dirname, "../../core/src/__fixtures__/fonts/box-polish.ttf")));
  const hash = sha256HexSync(font);
  expect(keptFontFile(hash)).toBeUndefined();
  const design = await parseDesign(new Uint8Array(readFileSync(set)), set);
  expect(keptFontFile(hash)).toEqual(font);

  // What `check` draws for an agent is the picture the set was recorded with: the same letters, from the file.
  const engine = await openRustRenderer(new Uint8Array(readFileSync(path.join(__dirname, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
  const drawn = engine.projectShapes(design.document as Parameters<typeof engine.projectShapes>[0], 360, 160);
  expect(drawn.diagnostics).toEqual([]);
  const recorded = decodePng(new Uint8Array(readFileSync(path.join(path.dirname(set), "fonts.png"))));
  expect(Buffer.from(drawn.rgba).equals(Buffer.from(recorded.rgba))).toBe(true);
});
