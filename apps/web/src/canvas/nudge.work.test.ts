/** Moving thousands of chosen layers by a key reads the page once, not once for each layer. */
import { describe, expect, it } from "vitest";
import type { Node, Page } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { nudgeLayers } from "./nudge.ts";

function pageOf(count: number): Page {
  const nodes: Node[] = Array.from({ length: count }, (_, i) => boxNode(`n${i}`, null, [], { kind: "rect", name: `Box ${i}` }));
  const page = boxDocument(nodes).manifest.pages[0]!;
  page.ordered_root_ids = nodes.map((node) => node.id);
  return page;
}

describe("nudging a large selection", () => {
  it("reads the page's layers about once, not once for each chosen layer", () => {
    const count = 300;
    const page = pageOf(count);
    const selection = page.nodes.map((node) => node.id.value);
    let reads = 0;
    const nodes = new Proxy(page.nodes, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && /^\d+$/.test(prop)) reads += 1;
        return Reflect.get(target, prop, receiver);
      },
    });
    const document = boxDocument(page.nodes);
    document.manifest.pages = [{ ...page, nodes }];
    const result = nudgeLayers({ document, page: document.manifest.pages[0]!, selection, dx: 1, dy: 0, locale: "en" });
    expect(result.batch?.operations).toHaveLength(count);
    expect(reads).toBeLessThanOrEqual(count * 3);
  });
});
