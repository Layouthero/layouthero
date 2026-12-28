import { describe, expect, it } from "vitest";
import { fontLoader, keepEmojiFont, keepFontFile, keptEmojiFont } from "./projectFontFiles.ts";

describe("the fetched fonts of the engines (V5-E03)", () => {
  it("gives an engine the emoji font once, and only for a document that asks for it", () => {
    const given: string[] = [];
    const load = fontLoader((asset) => void given.push(asset));
    keepEmojiFont("abc", new Uint8Array([1]));
    keepEmojiFont("def", new Uint8Array([2]));
    expect(keptEmojiFont()).toEqual(new Uint8Array([1]));
    // A layer text that says the words is escaped in JSON.
    load(JSON.stringify({ manifest: { pages: [{ nodes: [{ text: { characters: 'say "script_fonts": yes' } }] }] } }));
    expect(given).toEqual([]);
    load(JSON.stringify({ script_fonts: { emoji: true }, manifest: {} }));
    load(JSON.stringify({ script_fonts: { emoji: true }, manifest: {} }));
    expect(given).toEqual(["emoji:abc"]);
    keepFontFile("feed", new Uint8Array([3]));
    load(JSON.stringify({ fonts: [{ sha256: "feed" }], manifest: {} }));
    expect(given).toEqual(["emoji:abc", "feed"]);
  });
});
