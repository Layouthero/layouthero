// V5-E03 (0.3.10): an export from the command line carries the Japanese file cut to the letters, with its license.
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CJK_FONTS, cjkFontFile, parseId, type Document } from "@layouthero/core";
import { pageFiles } from "./pageFiles";

const [JA] = CJK_FONTS;
const FETCHED = path.join(__dirname, "../../../apps/web/public/fonts", cjkFontFile(JA!));

const document = {
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
    pages: [{
      id: parseId("p"), name: "P", ordered_root_ids: [parseId("t")],
      nodes: [{
        id: parseId("t"), kind: "text", name: "t", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
        asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: { characters: "日本語のテキスト", font_size: 20, font_id: "inter-regular-4.0" },
      }],
    }],
    active_branch: null, revision: 1, required_features: ["text.cjk.1"],
  },
  tokens: [], components: [], script_fonts: { cjk: "ja" },
} as unknown as Document;

describe.skipIf(!existsSync(FETCHED))("Japanese on the command line (needs the fetched files)", () => {
  it("writes the file cut to the letters beside the page, with its license", async () => {
    const page = await pageFiles(document, {}, async () => null);
    expect(page.options.cjkFonts).toEqual([JA]);
    const files = page.with([]);
    const font = files.find((file) => file.path === `fonts/${cjkFontFile(JA!)}`)!;
    expect(font.content.length).toBeGreaterThan(0);
    expect(font.content.length).toBeLessThan(600_000);
    expect(files.find((file) => file.path === "fonts/LICENSE.txt")!.content).toContain("SIL OPEN FONT LICENSE");
  }, 60_000);
});
