// V5-E03: an export from the command line carries the emoji of the design with the font fetched by script.
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EMOJI_FONT_FILE, parseId, type Document } from "@layouthero/core";
import { readEmojiFont } from "./emojiFont";
import { pageFiles } from "./pageFiles";

const ROOT = path.join(__dirname, "../../..");
const FETCHED = path.join(ROOT, "apps/web/public/fonts", EMOJI_FONT_FILE);

const document = {
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z",
    pages: [{
      id: parseId("p"), name: "P", ordered_root_ids: [parseId("t")],
      nodes: [{
        id: parseId("t"), kind: "text", name: "t", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
        asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: { characters: "Hi 😀", font_size: 20, font_id: "inter-regular-4.0" },
      }],
    }],
    active_branch: null, revision: 1, required_features: ["text.emoji.1"],
  },
  tokens: [], components: [], script_fonts: { emoji: true },
} as unknown as Document;

describe("the emoji font on the command line", () => {
  it("takes no other file for the pinned one, and says what to run", () => {
    const warned = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(readEmojiFont(path.join(ROOT, "packages/core/src/__fixtures__/fonts/box-color.ttf"))).toBeNull();
    expect(warned.mock.calls.join(" ")).toContain("scripts/fonts/fetch-emoji-font.mts");
    warned.mockRestore();
  });

  it.skipIf(!existsSync(FETCHED))("writes the font cut to the signs beside the page, with its license (needs the fetched emoji font)", async () => {
    const page = await pageFiles(document, {}, async () => null);
    expect(page.options.emojiFont).toBe(true);
    const files = page.with([]);
    const font = files.find((file) => file.path === `fonts/${EMOJI_FONT_FILE}`)!;
    expect(font.content.length).toBeGreaterThan(0);
    expect(font.content.length).toBeLessThan(500_000);
    expect(files.find((file) => file.path === "fonts/LICENSE.txt")!.content).toContain("Permission is hereby granted");
  });
});
