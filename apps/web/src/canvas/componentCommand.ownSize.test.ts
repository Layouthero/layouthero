/** An edit of thousands of layers must not scan the page once for each chosen layer. */
import { describe, expect, it } from "vitest";
import { parseId, type Node, type Page } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { ownSidesOfSelection } from "./componentCommand.ts";

function pageOf(count: number): Page {
  const nodes: Node[] = [];
  for (let i = 0; i < count; i += 1) {
    nodes.push(boxNode(`n${i}`, null, [], { kind: "instance", component_ref: parseId("card"), own_size: [i % 2 === 0, false] }));
  }
  return boxDocument(nodes).manifest.pages[0]!;
}

function counted(page: Page): { page: Page; reads: () => number } {
  let reads = 0;
  const nodes = new Proxy(page.nodes, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && /^\d+$/.test(prop)) reads += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  return { page: { ...page, nodes }, reads: () => reads };
}

describe("own size of a large selection", () => {
  it("reads the page's layers about once, not once for each chosen layer", () => {
    const count = 300;
    const page = pageOf(count);
    const ids = page.nodes.map((node) => node.id.value);
    const { page: countedPage, reads } = counted(page);
    const document = boxDocument(page.nodes);
    document.manifest.pages = [countedPage];
    expect(ownSidesOfSelection(document, countedPage.id.value, ids)).toEqual([true, false]);
    expect(reads()).toBeLessThanOrEqual(count * 2);
  });
});
