// Sections, export areas and the grids of a frame: the file the native core has to keep byte for byte, and the
// rules both cores apply to these fields.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocumentJson, toJson } from "./index";
import table from "./__fixtures__/editor-field-cases.json";

const stored = readFileSync(new URL("./__fixtures__/editor-fields.json", import.meta.url), "utf8");

interface Case {
  name: string;
  ok: boolean;
  frame?: Record<string, unknown>;
  rect?: Record<string, unknown>;
  page?: Record<string, unknown>;
}

/** The small file of the table with the keys of one case on its frame, its rectangle or its page. */
function withKeys(entry: Case): string {
  const document = structuredClone(table.base) as unknown as { manifest: { pages: Record<string, unknown>[] } };
  const page = document.manifest.pages[0]!;
  const nodes = page.nodes as Record<string, unknown>[];
  Object.assign(nodes[0]!, entry.frame);
  Object.assign(nodes[2]!, entry.rect);
  Object.assign(page, entry.page);
  return JSON.stringify(document);
}

describe("sections, export areas and grids", () => {
  it("are written by this core as the stored file has them", () => {
    const parsed = parseDocumentJson(stored);
    expect(parsed.ok ? "ok" : parsed.error.message).toBe("ok");
    if (parsed.ok) expect(toJson(parsed.value)).toBe(stored);
  });

  it("are accepted and refused by the same table as in the native core", () => {
    const wrong = (table.cases as Case[]).filter((entry) => parseDocumentJson(withKeys(entry)).ok !== entry.ok);
    expect(wrong.map((entry) => entry.name)).toEqual([]);
  });
});
