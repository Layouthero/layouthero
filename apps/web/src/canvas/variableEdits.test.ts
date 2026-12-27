// V5-F05: binding and detaching for one and many layers, and the hand edit that detaches.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DocumentStore, iconDrawingOf, iconLayer, lucideSet, parseId, withBoundValues, type Node, type Operation, type Token } from "@layouthero/core";
import { boundState, shownDocument } from "./boundValues.ts";
import { withHandDetach } from "./handDetach.ts";
import { bindFieldCommand, groupTokens, layersUsing, searchTokens, variableFields, COMMON_VARIABLE_FIELDS } from "./variableEdits.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

const token = (id: string, kind: Token["kind"]["kind"], value: unknown, name = id): Token => ({ id: parseId(id), name, kind: { kind }, value, alias: null }) as Token;
const TOKENS = [token("wide", "number", 200, "card.wide"), token("space", "spacing", 24, "card/space"), token("title", "text", "Tea", "copy.title"), token("on", "boolean", false)];

function store(): DocumentStore {
  const nodes = [
    layer("frame", "Card", [0, 0, 100, 100], { layout: { kind: "row", gap: 2, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" } } as Partial<Node>),
    layer("text", "Label", [0, 120, 100, 40], { ...words("Coffee", 16), size_mode: ["hug", "hug"] } as Partial<Node>),
  ];
  return new DocumentStore({ document: documentOf("Variables", [nodes], [], TOKENS) });
}

const nodeOf = (target: DocumentStore, name: string): Node => target.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === name)!;
const apply = (target: DocumentStore, operations: Operation[]) =>
  expect(target.applyBatch({ expected_revision: target.getRevision(), operations })).toMatchObject({ ok: true });

function bind(target: DocumentStore, names: string[], property: Parameters<typeof bindFieldCommand>[0]["property"], tokenId: string | null) {
  const built = bindFieldCommand({
    document: target.getDocument(),
    pageId: target.getDocument().manifest.pages[0]!.id.value,
    nodeIds: names.map((name) => nodeOf(target, name).id.value),
    property,
    tokenId,
  });
  if (!built.ok) throw new Error(built.message);
  apply(target, built.batch.operations);
}

/** An edit as the editor makes it: built from what is seen, and passed through the detaching rule. */
function byHand(target: DocumentStore, operations: (seen: (name: string) => Node) => Operation[]) {
  const document = target.getDocument();
  const seen = shownDocument(document).manifest.pages[0]!.nodes;
  const edit = withHandDetach(document, { expected_revision: target.getRevision(), operations: operations((name) => seen.find((node) => node.name === name)!) });
  apply(target, edit.batch.operations);
  return edit.detached;
}

describe("variables on the chosen layers", () => {
  it("offers the fields that every chosen layer takes, with the variables of a fitting kind", () => {
    const document = store().getDocument();
    const [card, label] = document.manifest.pages[0]!.nodes as [Node, Node];
    const both = variableFields(document, [card, label], COMMON_VARIABLE_FIELDS);
    expect(both.map((field) => field.property)).toEqual(["visible", "width", "height"]);
    expect(both[1]!.choices.map((choice) => choice.id.value)).toEqual(["wide", "space"]);
    expect(variableFields(document, [label], COMMON_VARIABLE_FIELDS).map((field) => field.property)).toEqual(["characters", "visible", "width", "height", "font_size"]);
  });

  it("binds many layers in one step, makes the side fixed, and says when they differ", () => {
    const target = store();
    bind(target, ["Card", "Label"], "width", "wide");
    expect(nodeOf(target, "Label").size_mode).toEqual(["fixed", "hug"]);
    expect(withBoundValues(target.getDocument()).manifest.pages[0]!.nodes.map((node) => node.geometry.width)).toEqual([200, 200]);
    bind(target, ["Card"], "width", null);
    const document = target.getDocument();
    expect(nodeOf(target, "Card").geometry.width).toBe(200);
    expect(variableFields(document, document.manifest.pages[0]!.nodes, COMMON_VARIABLE_FIELDS).find((field) => field.property === "width")).toMatchObject({ mixed: true, tokenId: null });
    target.undo();
    target.undo();
    expect(nodeOf(target, "Label").size_mode).toEqual(["hug", "hug"]);
    expect(nodeOf(target, "Card").token_bindings).toBeUndefined();
  });
});

describe("an edit by hand detaches the variable of the field", () => {
  it("a typed width detaches it; a move does not", () => {
    const target = store();
    bind(target, ["Card"], "width", "wide");
    expect(byHand(target, (seen) => [{ kind: "UpdateNode", id: seen("Card").id, patch: { geometry: { ...seen("Card").geometry, x: 9 } } }])).toEqual([]);
    expect(nodeOf(target, "Card").token_bindings?.width?.value).toBe("wide");
    // The token is never written into the layer: what was stored stays.
    expect(nodeOf(target, "Card").geometry).toMatchObject({ x: 9, width: 100 });
    expect(byHand(target, (seen) => [{ kind: "UpdateNode", id: seen("Card").id, patch: { geometry: { ...seen("Card").geometry, width: 120 } } }])).toEqual(["card.wide"]);
    expect(nodeOf(target, "Card")).toMatchObject({ geometry: { width: 120 } });
    expect(nodeOf(target, "Card").token_bindings?.width ?? null).toBeNull();
    target.undo();
    expect(nodeOf(target, "Card").token_bindings?.width?.value).toBe("wide");
  });

  it("a later change in the same batch keeps what the hand did in an earlier one", () => {
    const target = store();
    bind(target, ["Card"], "width", "wide");
    // Both are built from what is seen, so the second carries the width of the token although it only moves.
    const detached = byHand(target, (seen) => [
      { kind: "UpdateNode", id: seen("Card").id, patch: { geometry: { ...seen("Card").geometry, width: 150 } } },
      { kind: "UpdateNode", id: seen("Card").id, patch: { geometry: { ...seen("Card").geometry, x: 40 } } },
    ]);
    expect(detached).toEqual(["card.wide"]);
    expect(nodeOf(target, "Card").geometry).toMatchObject({ x: 40, width: 150 });
    expect(nodeOf(target, "Card").token_bindings?.width ?? null).toBeNull();
    target.undo();
    expect(nodeOf(target, "Card").token_bindings?.width?.value).toBe("wide");
    expect(nodeOf(target, "Card").geometry).toMatchObject({ x: 0, width: 100 });
  });

  it("another change of the layout leaves the stored gap and padding as they were", () => {
    const target = store();
    bind(target, ["Card"], "gap", "space");
    bind(target, ["Card"], "padding", "space");
    const layout = () => nodeOf(target, "Card").layout as Extract<Node["layout"], { kind: "row" }>;
    expect((shownDocument(target.getDocument()).manifest.pages[0]!.nodes[0]!.layout as typeof layout extends () => infer L ? L : never).gap).toBe(24);
    expect(byHand(target, (seen) => [{ kind: "SetLayout", id: seen("Card").id, layout: { ...(seen("Card").layout as ReturnType<typeof layout>), align: "center" } }])).toEqual([]);
    expect(layout()).toMatchObject({ align: "center", gap: 2, padding: { top: 1, right: 2, bottom: 3, left: 4 } });
  });

  it("one side of a bound padding keeps what the other sides show", () => {
    const target = store();
    bind(target, ["Card"], "padding", "space");
    const layout = (seen: Node) => seen.layout as Extract<Node["layout"], { kind: "row" }>;
    // The inspector types into what it shows, which is the padding of the token.
    const shown = { top: 24, right: 24, bottom: 24, left: 24 };
    expect(byHand(target, (seen) => [{ kind: "SetLayout", id: seen("Card").id, layout: { ...layout(seen("Card")), padding: { ...shown, top: 7 } } }])).toEqual(["card/space"]);
    expect(layout(nodeOf(target, "Card")).padding).toEqual({ top: 7, right: 24, bottom: 24, left: 24 });
  });

  it("other characters detach the text variable; the same ones keep it", () => {
    const target = store();
    bind(target, ["Label"], "characters", "title");
    const type = (characters: string) => byHand(target, (seen) => [{ kind: "UpdateNode", id: seen("Label").id, patch: { text: { ...seen("Label").text!, characters } } }]);
    expect(type("Tea")).toEqual([]);
    expect(nodeOf(target, "Label").text?.characters).toBe("Coffee");
    expect(type("Cocoa")).toEqual(["copy.title"]);
    expect(nodeOf(target, "Label").text?.characters).toBe("Cocoa");
    expect(target.getDocument().tokens.find((entry) => entry.id.value === "title")!.value).toBe("Tea");
  });

  it("showing a layer that a variable hides detaches it", () => {
    const target = store();
    bind(target, ["Label"], "visible", "on");
    expect(byHand(target, (seen) => [{ kind: "UpdateNode", id: seen("Label").id, patch: { visible: true } }])).toEqual(["on"]);
    expect(nodeOf(target, "Label").visible).toBe(true);
  });
});

describe("variables by name", () => {
  it("stand in groups and are found by any part of the name", () => {
    expect(groupTokens(TOKENS).map((group) => [group.group, group.tokens.map((entry) => entry.name)])).toEqual([
      ["", ["on"]],
      ["card", ["card.wide", "card/space"]],
      ["copy", ["copy.title"]],
    ]);
    expect(searchTokens(TOKENS, " SPA").map((entry) => entry.name)).toEqual(["card/space"]);
  });
});

describe("the layers a token shows on", () => {
  it("are named with their page, also through a token that takes its value from it", () => {
    const target = store();
    apply(target, [{ kind: "CreateToken", token: { ...token("narrow", "number", 0), alias: parseId("wide") } }]);
    bind(target, ["Card"], "width", "narrow");
    bind(target, ["Label"], "height", "wide");
    const page = target.getDocument().manifest.pages[0]!;
    expect(layersUsing(target.getDocument(), "wide").map((use) => [use.label, use.pageId])).toEqual([
      [`${page.name} / Label`, page.id.value],
      [`${page.name} / Card`, page.id.value],
    ]);
  });
});

describe("what a field says about its token", () => {
  it("gives the token, its value and the value that was brought into range", () => {
    const target = store();
    apply(target, [{ kind: "UpdateToken", id: parseId("wide"), patch: { value: -5 } }]);
    bind(target, ["Card"], "width", "wide");
    expect(boundState(target.getDocument(), nodeOf(target, "Card"), "width")).toEqual({ token: "card.wide", raw: -5, used: 0 });
    expect(boundState(target.getDocument(), nodeOf(target, "Card"), "height")).toBeNull();
  });

  it("finds every token by the word of the release", () => {
    expect(searchTokens(TOKENS, "Variable")).toHaveLength(TOKENS.length);
    expect(searchTokens(TOKENS, "zmienna")).toHaveLength(TOKENS.length);
  });
});

describe("an icon that a color token sets", () => {
  const made = iconDrawingOf(lucideSet(JSON.parse(readFileSync(resolve(process.cwd(), "../../packages/core/data/icons/lucide.json"), "utf8"))), "house");
  if (typeof made === "string") throw new Error(made);

  it("says that the token was let go when its color is chosen by hand, and not for its line width", () => {
    const icon = iconLayer({ drawing: made, x: 0, y: 0, id: parseId("mark") });
    const ink = token("ink", "color", { r: 1, g: 2, b: 3, a: 255 }, "brand.ink");
    const target = new DocumentStore({ document: documentOf("Icon", [[icon]], [], [ink]) });
    apply(target, [{ kind: "BindToken", node_id: icon.id, property: "fill", token_id: ink.id }]);
    expect(byHand(target, () => [{ kind: "SetIconStyle", id: icon.id, style: { line_width: 3 } }])).toEqual([]);
    expect(byHand(target, () => [{ kind: "SetIconStyle", id: icon.id, style: { color: { r: 9, g: 9, b: 9, a: 255 } } }])).toEqual(["brand.ink"]);
    expect(target.getDocument().manifest.pages[0]!.nodes[0]!.token_bindings?.fill).toBeUndefined();
    target.undo();
    expect(target.getDocument().manifest.pages[0]!.nodes[0]!.token_bindings?.fill?.value).toBe("ink");
  });
});
