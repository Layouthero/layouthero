// A color of a copy that stands inside a component is the color of its main layer. Rust reads the same table in
// `nested_color.rs`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nestedValues, parseDocumentJson, type Node } from "./index";

interface Case { name: string; document: unknown; outer: Record<string, unknown>; accepted: string[]; placed: unknown; expected: Record<string, unknown> }
const { cases } = JSON.parse(readFileSync(new URL("./__fixtures__/nested-color.json", import.meta.url), "utf8")) as { cases: Case[] };
/** The table writes a color as the file format does; in memory it names its kind. */
const paint = (value: unknown): Node["paint"] => (value === "none" ? { kind: "none" } : { kind: "solid", ...(value as { solid: { r: number; g: number; b: number; a: number } }).solid });
const read = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, paint("solid" in (value as object) ? value : { solid: value })]));

describe("the values of a nested copy", () => {
  it.each(cases)("$name", (item) => {
    const parsed = parseDocumentJson(JSON.stringify(item.document));
    if (!parsed.ok) throw parsed.error;
    const owner = parsed.value.components.find((component) => component.id.value === "outer")!;
    const layer = owner.nodes.find((node) => node.id.value === "in")!;
    const values = nestedValues(owner, "in", "card", item.outer, item.accepted, parsed.value.tokens, parsed.value.components, { ...layer, paint: paint(item.placed) });
    expect(read(values)).toEqual(read(item.expected));
  });
});
