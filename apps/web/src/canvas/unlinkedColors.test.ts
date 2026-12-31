import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { linkColorCommand, unlinkedColors } from "./unlinkedColors.ts";

const RED: [number, number, number] = [200, 40, 40];
const BLUE: [number, number, number] = [40, 80, 200];
const NONE = { paint: { kind: "none" as const } };

function sample(tokens: Document["tokens"] = []): Document {
  const document = documentOf("Colours", [
    [
      layer("rect", "A", [0, 0, 40, 40], { rgb: RED }),
      layer("rect", "Locked", [0, 50, 40, 40], { rgb: RED, locked: true }),
      layer("rect", "Linked", [0, 100, 40, 40], { rgb: RED, token_bindings: { fill: parseId("tok") } }),
      layer("rect", "Empty", [0, 150, 40, 40], NONE),
      layer("rect", "Clear", [0, 200, 40, 40], { paint: { kind: "solid", r: 1, g: 2, b: 3, a: 0 } }),
    ],
    [layer("rect", "B", [0, 0, 40, 40], { rgb: RED }), layer("rect", "Blue", [0, 50, 40, 40], { rgb: BLUE })],
  ]);
  document.tokens = tokens;
  return document;
}
const token = (name: string, [r, g, b]: number[]): Document["tokens"][number] =>
  ({ id: parseId("tok"), name, kind: { kind: "color" }, value: { r: r!, g: g!, b: b!, a: 255 }, alias: null }) as Document["tokens"][number];

describe("unlinkedColors", () => {
  it("groups the layers of all pages by colour and leaves out linked, empty and invisible ones", () => {
    const found = unlinkedColors(sample([token("brand", RED)]));
    expect(found.map((entry) => [entry.hex, entry.token?.name ?? null, entry.layers.map((item) => item.name)])).toEqual([
      ["#C82828", "brand", ["A", "Locked", "B"]],
      ["#2850C8", null, ["Blue"]],
    ]);
    expect(found[0]!.layers.map((item) => item.linkable)).toEqual([true, false, true]);
  });

  it("links to the token with this colour in one step, leaves the locked layer, and one undo brings all back", () => {
    const store = new DocumentStore({ document: sample([token("brand", RED)]) });
    const command = linkColorCommand(store.getDocument(), unlinkedColors(store.getDocument())[0]!)!;
    expect([command.tokenName, command.count]).toEqual(["brand", 2]);
    expect(store.applyBatch(command.batch).ok).toBe(true);
    expect(unlinkedColors(store.getDocument()).map((entry) => entry.layers.map((item) => item.name))).toEqual([["Blue"], ["Locked"]]);
    expect(store.undo().ok).toBe(true);
    expect(unlinkedColors(store.getDocument())[0]!.layers).toHaveLength(3);
  });

  it("makes a token when none has the colour, with a name that is free", () => {
    const store = new DocumentStore({ document: sample([token("color.2850c8", RED)]) });
    const blue = unlinkedColors(store.getDocument()).find((entry) => entry.hex === "#2850C8")!;
    const command = linkColorCommand(store.getDocument(), blue)!;
    expect(command.tokenName).toBe("color.2850c8-2");
    expect(store.applyBatch(command.batch).ok).toBe(true);
    const after = store.getDocument();
    expect(after.tokens.at(-1)).toMatchObject({ name: "color.2850c8-2", value: { r: 40, g: 80, b: 200, a: 255 } });
    expect(unlinkedColors(after).some((entry) => entry.hex === "#2850C8")).toBe(false);
  });

  it("leaves out a layer whose fill a saved style gives: its own color is not drawn, and a token would take the style off", () => {
    const document = sample([token("brand", RED)]);
    const fill = { id: "base", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: { r: 200, g: 40, b: 40, a: 128 } } };
    document.styles = [
      { id: parseId("panel"), name: "Panel", kind: "appearance", fills: [fill] },
      { id: parseId("lift"), name: "Lift", kind: "effects", shadows: [] },
    ] as unknown as NonNullable<Document["styles"]>;
    const [a] = document.manifest.pages[0]!.nodes;
    const [b] = document.manifest.pages[1]!.nodes;
    a!.style = "panel";
    b!.effect_style = "lift";
    expect(unlinkedColors(document)[0]!.layers.map((item) => item.name)).toEqual(["Locked", "B"]);
  });

  it("gives no command when every layer of the colour is locked", () => {
    const document = sample();
    for (const page of document.manifest.pages) for (const node of page.nodes) node.locked = true;
    expect(linkColorCommand(document, unlinkedColors(document)[0]!)).toBeNull();
  });
});
