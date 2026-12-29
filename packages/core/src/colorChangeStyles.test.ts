// V5-F11 on the format of the release line: a color also stands in saved styles, in the values of a token's modes
// and in shadow tokens, and what a style or an item's token covers is not drawn, so it is no place.
import { describe, expect, it } from "vitest";
import { BLUE, RED, apply, colorDocument, layer } from "./colorChange.fixture";
import { DocumentStore, documentColors, parseId, planColorChange, styledNode, type Document, type Node, type Operation } from "./index";

const GREY = { r: 128, g: 128, b: 128, a: 255 };
const id = parseId;
const solid = { kind: "solid" as const, color: RED };
/** The plain paint of a layer. */
const plain = { kind: "solid" as const, ...RED };
const fill = { id: "f", visible: true, opacity: 1, blend: "normal", paint: solid };
const stroke = { id: "s", visible: true, thickness: 2, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: RED };
const shadow = { id: "h", visible: true, kind: "outer" as const, blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: RED };

const base = (...operations: Operation[]): Document => apply({ ...colorDocument(), tokens: [], components: [], manifest: { ...colorDocument().manifest, pages: [{ id: id("page-1"), name: "Main", nodes: [], ordered_root_ids: [] }] } }, ...operations);
const create = (node: Node): Operation => ({ kind: "CreateNode", page_id: id("page-1"), node });

function change(document: Document, variables: string[] = []) {
  const plan = planColorChange(document, { from: RED, to: BLUE, variables });
  const store = new DocumentStore({ document });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!result.ok) throw new Error(result.error.message);
  return { plan, changed: store.getDocument() };
}
const node = (document: Document, name: string) => document.manifest.pages[0]!.nodes.find((item) => item.name === name)!;

describe("a color in the saved styles", () => {
  const document = () => base(
    { kind: "CreateStyle", style: { id: id("look"), name: "Card", kind: "appearance", fills: [fill], strokes: [stroke] } },
    { kind: "CreateStyle", style: { id: id("glow"), name: "Glow", kind: "effects", shadows: [shadow] } },
    create(layer("styled", { style: "look", effect_style: "glow", paint: plain, surface: { fills: [fill], shadows: [shadow] } })),
  );

  it("is changed in the styles, and a layer that has them shows the new color", () => {
    const { plan, changed } = change(document());
    expect(plan.places.map((place) => `${place.where} ${place.holderName} ${place.kind}`).sort()).toEqual([
      "style Card fill", "style Card stroke", "style Glow shadow",
    ]);
    const seen = styledNode(changed, node(changed, "styled"));
    expect(seen.surface!.fills![0]!.paint).toMatchObject({ color: BLUE });
    expect(seen.surface!.strokes![0]!.color).toMatchObject(BLUE);
    expect(seen.surface!.shadows![0]!.color).toMatchObject(BLUE);
  });

  it("is listed among the colors of the file", () => {
    expect(documentColors(document())).toEqual([{ color: RED, places: 3 }]);
  });
});

describe("a stored color that a token covers", () => {
  it("is no place: a fill, a stop, a stroke or a shadow that takes its color from a token", () => {
    const document = base(
      { kind: "CreateToken", token: { id: id("brand"), name: "Brand", kind: { kind: "color" }, value: GREY, alias: null } },
      create(layer("bound", { surface: { fills: [{ ...fill, paint: { ...solid, color_token: "brand" } }], strokes: [{ ...stroke, color_token: "brand" }], shadows: [{ ...shadow, color_token: "brand" }] } })),
    );
    expect(planColorChange(document, { from: RED, to: BLUE }).places).toEqual([]);
  });
});

describe("a color in the values of a token", () => {
  it("is offered for the value of a mode, and only that value changes when the token is chosen", () => {
    const document = base(
      { kind: "CreateTokenCollection", collection: { id: id("brands"), name: "Brands", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] } },
      { kind: "CreateToken", token: { id: id("accent"), name: "Accent", kind: { kind: "color" }, value: GREY, alias: null, collection: id("brands"), mode_values: { b: { value: RED } } } },
    );
    expect(planColorChange(document, { from: RED, to: BLUE }).variables.map((variable) => variable.name)).toEqual(["Accent"]);
    const { changed, plan } = change(document, ["accent"]);
    expect(plan.places).toHaveLength(1);
    expect(changed.tokens[0]!.value).toEqual(GREY);
    expect(changed.tokens[0]!.mode_values!.b!.value).toEqual(BLUE);
  });

  it("is offered for a shadow token, and the shadows it covers are no places", () => {
    const value = [{ kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: "#c81e28" }];
    const document = base(
      { kind: "CreateToken", token: { id: id("lift"), name: "Lift", kind: { kind: "shadow" }, value, alias: null } },
      create(layer("raised", { surface: { shadows: [shadow] } })),
      { kind: "BindToken", node_id: id("raised"), property: "shadow", token_id: id("lift") },
    );
    const plan = planColorChange(document, { from: RED, to: BLUE });
    expect(plan.places).toEqual([]);
    expect(plan.variables.map((variable) => variable.name)).toEqual(["Lift"]);
    const { changed } = change(document, ["lift"]);
    expect(changed.tokens[0]!.value).toEqual([{ ...value[0], color: "#0a3cdc" }]);
  });
});
