import { describe, expect, it } from "vitest";
import { removedFields } from "./removedFields.ts";
import { instanceOf, makeDsDoc, textCard } from "./dsUi.fixture.tsx";

const card = (name: string) => textCard("comp", "Card", "Card", { properties: [{ id: "p-title", name, type: "text", default: "Card" }] });
const document = makeDsDoc({ components: [card("Title")], nodes: [instanceOf("one", "comp", { overrides: { "p-title": "Mine" } })] });

describe("fields a release takes away", () => {
  it("does not report a renamed property", () => {
    expect(removedFields(document, card("Title"), card("Heading"))).toEqual([]);
  });

  it("names a removed property and counts the instances that set it", () => {
    const after = textCard("comp", "Card", "Card");
    const [field, ...more] = removedFields(document, card("Title"), after);
    expect(more).toEqual([]);
    expect([field!.kind, field!.name, field!.instances.map((item) => item.nodeId)]).toEqual(["property", "Title", ["one"]]);
  });
});
