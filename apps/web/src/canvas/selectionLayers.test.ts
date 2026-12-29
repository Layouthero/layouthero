/** An inspector that lists the chosen layers must not compare each layer with the whole selection. */
import { describe, expect, it } from "vitest";
import type { Node, Page } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { layersOfSelection } from "./selection.ts";

describe("the chosen layers of a large page", () => {
  it("finds them without reading the selection once for every layer", () => {
    const count = 1_000;
    const nodes: Node[] = Array.from({ length: count }, (_, i) => boxNode(`n${i}`, null, [], { name: `Box ${i}` }));
    const page: Page = boxDocument(nodes).manifest.pages[0]!;
    // The selection has `count` entries and reading it is what a linear `includes` would repeat `count` times.
    const ids = nodes.map((node) => node.id.value);
    let checks = 0;
    const watched = new Proxy(ids, {
      get(target, prop, receiver) {
        if (prop === "includes") return (id: string) => (checks += 1, target.includes(id));
        return Reflect.get(target, prop, receiver);
      },
    });
    const found = layersOfSelection(page, watched);
    expect(found.map((node) => node.id.value)).toEqual(ids);
    // One Set over the selection and one pass over the page.
    expect(checks).toBe(0);
  });
});
