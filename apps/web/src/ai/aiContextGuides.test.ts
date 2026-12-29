// V5-F08: what is sent to an AI provider holds nothing of the guides and grids of a private frame.
import { describe, expect, it } from "vitest";
import { parseId, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { buildAiContext } from "./aiContext.ts";

const helps = (position: number) => ({
  guides: [{ id: parseId("g"), axis: "x" as const, position }],
  layout_grids: [{ id: parseId("s"), kind: "square" as const, size: position, visible: true }],
}) as Partial<Node>;

describe("Send to AI and guides", () => {
  it("says nothing of a private frame, its guides and its grids", async () => {
    const document = boxDocument([
      boxNode("card", null, [], { name: "Card", ...helps(41) } as Partial<Node>),
      boxNode("secret", null, [], { name: "Pricing", semantic_role: "private", ...helps(4093) } as Partial<Node>),
    ]);
    for (const selection of [[], ["card", "secret"], ["secret"]]) {
      const { text } = await buildAiContext(document, selection);
      expect(text).not.toContain("4093");
      expect(text).not.toContain("Pricing");
    }
    expect((await buildAiContext(document, [])).text).toContain("Card");
  });
});
