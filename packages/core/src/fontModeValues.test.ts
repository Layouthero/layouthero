// A font that only a mode value of a variable draws is in use, in both cores; see `font_mode_values.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fontUses, parseDocumentJson, validate, type Document } from "./index";

const file = JSON.parse(readFileSync(new URL("./__fixtures__/font-mode-values.json", import.meta.url), "utf8")) as {
  document: { manifest: { pages: { nodes: unknown[]; ordered_root_ids: string[] }[] }; tokens: unknown[] };
  cases: { why: string; sha: string; tokens: unknown[]; nodes: { id: string }[]; uses: string[] }[];
};

describe("a font in the mode values of a variable", () => {
  it.each(file.cases)("$why", (entry) => {
    const raw = structuredClone(file.document);
    raw.tokens = entry.tokens;
    raw.manifest.pages[0]!.nodes = entry.nodes;
    raw.manifest.pages[0]!.ordered_root_ids = entry.nodes.map((node) => node.id);
    const parsed = parseDocumentJson(JSON.stringify(raw));
    if (!parsed.ok) throw parsed.error;
    const checked = validate(parsed.value);
    expect(checked.ok ? "" : checked.error.message).toBe("");
    const uses = fontUses(parsed.value as Document, entry.sha);
    expect([...uses.layers, ...uses.styles].map((use) => use.name)).toEqual(entry.uses);
  });
});
