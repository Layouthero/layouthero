// V5-F05 (0.3.2): both cores accept and refuse the same documents with modes; see `modes_parity.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDocumentJson, resolveNodePaint, toJson, validate, withBoundValues, type ArtworkTheme } from "./index";

interface Case {
  why: string;
  set: [(string | number)[], unknown][];
  said: string;
}
interface Resolved {
  theme: ArtworkTheme;
  layers: Record<string, [number[], number, number]>;
}
const file = JSON.parse(readFileSync(new URL("./__fixtures__/modes-parity.json", import.meta.url), "utf8")) as { document: Record<string, unknown>; refused: Case[]; seen: unknown; resolved: Resolved[] };

function changed(set: Case["set"]): string {
  const document = structuredClone(file.document);
  for (const [path, value] of set) {
    let at = document as Record<string | number, unknown>;
    for (const key of path.slice(0, -1)) at = at[key] as Record<string | number, unknown>;
    at[path.at(-1)!] = value;
  }
  return JSON.stringify(document);
}

describe("the documents of the modes fixture", () => {
  it("reads, holds and writes the whole one", () => {
    const read = parseDocumentJson(changed([]));
    if (!read.ok) throw read.error;
    expect(validate(read.value).ok).toBe(true);
    expect(parseDocumentJson(toJson(read.value))).toEqual(read);
  });

  it.each(file.refused)("refuses $why", ({ set, said }) => {
    const read = parseDocumentJson(changed(set));
    const held = read.ok ? validate(read.value) : read;
    expect(held.ok ? "accepted" : held.error.message.toLowerCase()).toContain(said.toLowerCase());
  });
});

describe("the values the layers of the modes fixture take", () => {
  it.each(file.resolved)("are those of the modes in force, $theme", ({ theme, layers }) => {
    const read = parseDocumentJson(JSON.stringify(file.seen));
    if (!read.ok) throw read.error;
    expect(validate(read.value).ok).toBe(true);
    const bound = withBoundValues(read.value, theme);
    const got = Object.fromEntries(bound.manifest.pages[0]!.nodes.map((node) => {
      const paint = resolveNodePaint(bound, node, theme);
      return [node.id.value, [paint.kind === "solid" ? [paint.r, paint.g, paint.b] : [], node.geometry.width, node.geometry.height]];
    }));
    expect(got).toEqual(layers);
  });
});
