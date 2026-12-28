// V5-E03: the emoji font an export carries, cut to its text, draws the same pixels as the whole font.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentStore, EMOJI_FONT_FILE, FORMAT_VERSION, parseId, PINNED_FONT_ID, type Document } from "@layouthero/core";
import { subsetEmojiFont } from "@layouthero/export";
import { openRustRenderer } from "../../renderer/src/index";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string): Uint8Array => new Uint8Array(readFileSync(path.join(ROOT, file)));
/** Fetched by scripts/fonts/fetch-emoji-font.mts and not in Git. */
const FETCHED = `apps/web/public/fonts/${EMOJI_FONT_FILE}`;
const FAMILY = "👩\u{200D}👧";

function document(characters: string): Document {
  const store = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "Test",
        created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
        pages: [{ id: parseId("page-1"), name: "Home", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  const applied = store.applyBatch({
    expected_revision: 1,
    operations: [
      {
        kind: "CreateNode", page_id: parseId("page-1"),
        node: {
          id: parseId("a"), kind: "text", name: "a", parent_id: null, children: [], visible: true, locked: false,
          geometry: { x: 0, y: 0, width: 800, height: 120, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
          min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
          text: { characters, font_size: 48, font_id: PINNED_FONT_ID },
        },
      },
      { kind: "SetFallbackFonts", emoji: true },
    ],
  });
  if (!applied.ok) throw new Error(applied.error.message);
  return store.getDocument();
}

/** The picture of `characters` in an engine that holds `font` and no other emoji font. */
async function picture(font: Uint8Array, characters: string): Promise<string> {
  const engine = await openRustRenderer(read("target/wasm32-unknown-unknown/release/lh_adapter.wasm"));
  try {
    const taken = engine.registerAsset!("emoji:test", font);
    if (!taken.ok) throw new Error(taken.error);
    return createHash("sha256").update(engine.projectShapes(document(characters), 800, 120).rgba).digest("hex");
  } finally {
    engine.dispose();
  }
}

describe("the emoji font of an export", () => {
  it("draws the text it was cut for as the whole font does, and no other", async () => {
    const whole = read("packages/core/src/__fixtures__/fonts/box-color.ttf");
    const text = `😀 👍\u{1F3FD} ${FAMILY} 1\u{FE0F}\u{20E3} 🇵🇱`;
    const cut = subsetEmojiFont(whole, text);
    expect(cut.length).toBeLessThan(whole.length);
    expect(await picture(cut, text)).toBe(await picture(whole, text));
    expect(await picture(cut, "✅ ❤\u{FE0F}")).not.toBe(await picture(whole, "✅ ❤\u{FE0F}"));
  });

  it("keeps a file it cannot read the way it expects", () => {
    const plain = read("packages/core/src/__fixtures__/fonts/box-regular.ttf");
    expect(subsetEmojiFont(plain, "a")).toBe(plain);
  });
});

describe.skipIf(!existsSync(path.join(ROOT, FETCHED)))("with the fetched emoji font (without it: node scripts/fonts/fetch-emoji-font.mts)", () => {
  it("cuts it to a few signs that look as before", async () => {
    const whole = read(FETCHED);
    const text = `😀 😍 👍\u{1F3FD} ❤\u{FE0F} 🇵🇱 🇩🇪 1\u{FE0F}\u{20E3} ✅ ${FAMILY}`;
    const cut = subsetEmojiFont(whole, text);
    console.log(`emoji font: ${whole.length} bytes, cut to ${cut.length}`);
    expect(cut.length).toBeLessThan(whole.length / 5);
    expect(await picture(cut, text)).toBe(await picture(whole, text));
  }, 60_000);
});
