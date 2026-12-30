import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import { expandInstances } from "./index";

// The shared cases of `components.width-variant.1`; the engine reads the same file.
const cases = JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/width-variant-cases.json", import.meta.url), "utf8")) as {
  drawn: { name: string; document: Record<string, unknown>; range?: string; layers: Record<string, [number, number]> }[];
};

describe("width-variant-cases.json, expanded", () => {
  it.each(cases.drawn)("$name", ({ document, range, layers }) => {
    const expanded = expandInstances(fromJson(JSON.stringify(document)), range ? { range } : {});
    const found = new Map(expanded.document.manifest.pages[0]!.nodes.map((node) => [node.id.value, [node.geometry.width, node.geometry.height]]));
    // A frame that hugs, and a layer with a value of its own for a range, take their boxes from the engine.
    const instanceLayers = Object.entries(layers).filter(([id]) => found.has(id) && id !== "frame" && id !== "note");
    const missing = Object.keys(layers).filter((id) => !found.has(id));
    expect(missing).toEqual([]);
    expect(instanceLayers.map(([id]) => [id, found.get(id)])).toEqual(instanceLayers);
  });
});
