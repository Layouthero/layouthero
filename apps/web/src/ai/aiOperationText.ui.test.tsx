// @vitest-environment jsdom
// V5-F08: a proposal that touches guides says which line it means, not only an id.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { parseId, type Node, type Operation } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { nameLookup } from "../routes/ExploreMerge.tsx";
import { AiOperationText } from "./AiOperationText.tsx";

const id = parseId;
const document_ = boxDocument([boxNode("card", null, [], { name: "Card", guides: [{ id: id("g1"), axis: "x", position: 40 }] } as Partial<Node>)]);
document_.manifest.pages[0]!.guides = [{ id: id("g2"), axis: "y", position: 10 }];

const inFrame = { page_id: id("pg"), node_id: id("card") };
const onPage = { page_id: id("pg") };

function words(operation: Operation): string {
  cleanup();
  const { container } = render(<AiOperationText operation={operation} names={nameLookup([document_])} before={document_} />);
  return container.textContent ?? "";
}

describe("V5-F08: guides in a proposal", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    resetLocaleCacheForTests();
  });

  it("says whose guide it is, which line, and what happens to it", () => {
    setLocale("en");
    expect(words({ kind: "AddGuide", ...inFrame, guide: { id: id("new"), axis: "x", position: 12 } })).toBe("New guide: Card vertical at 12");
    expect(words({ kind: "UpdateGuide", ...inFrame, id: id("g1"), position: 60 })).toBe("Change guide: Card vertical at 40 → 60");
    expect(words({ kind: "UpdateGuide", ...inFrame, id: id("g1"), to: null, position: 40, locked: true }))
      .toBe("Change guide: Card vertical at 40, moved to page “P”, locked");
    expect(words({ kind: "UpdateGuide", ...onPage, id: id("g2"), color: { r: 255, g: 0, b: 0, a: 255 } }))
      .toBe("Change guide: page “P” horizontal at 10, color #FF0000");
    expect(words({ kind: "RemoveGuide", ...onPage, id: id("g2") })).toBe("Delete guide: page “P” horizontal at 10");
  });

  it("says it in Polish", () => {
    setLocale("pl");
    expect(words({ kind: "RemoveGuide", ...inFrame, id: id("g1") })).toContain("Card pionowa na 40");
    expect(words({ kind: "UpdateGuide", ...onPage, id: id("g2"), axis: "x" })).toContain("strona „P” pozioma na 10, teraz pionowa");
  });
});
