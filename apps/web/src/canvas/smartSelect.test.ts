// V5-F11: which layers each command of "smart selection" chooses.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type NodeKind, type Page, type Token, type TokenKind } from "@layouthero/core";
import { splitChangeable } from "./changeable.ts";
import { countSame, findSame, hasInstances, moveSelection, pageColors, sameValues, type SameKind } from "./smartSelect.ts";

const RED = { r: 200, g: 0, b: 0, a: 255 };
const BLUE = { r: 0, g: 0, b: 200, a: 255 };
const WHITE = { r: 255, g: 255, b: 255, a: 255 };

function node(id: string, kind: NodeKind, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}
const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });
const rect = (id: string, over: Partial<Node> = {}) => node(id, "rect", over);
const text = (id: string, over: Partial<Node> = {}, body: Record<string, unknown> = {}) =>
  node(id, "text", { paint: solid(BLUE), text: { characters: "abcd", font_size: 16, font_id: "inter-regular-4.0", ...body }, ...over });
const fills = (...list: { color: typeof RED; opacity?: number; visible?: boolean }[]) => ({
  fills: list.map((item, index) => ({ id: `f${index}`, visible: item.visible ?? true, opacity: item.opacity ?? 1, blend: "normal", paint: { kind: "solid" as const, color: item.color } })),
});
const stroke = (color: typeof RED, thickness = 1) => ({ id: "s", visible: true, thickness, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color });

const gradient = (from: typeof RED, to: typeof RED) => ({
  kind: "gradient" as const,
  gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: from }, { id: "b", offset: 1, color: to }] },
});
/** A page from layers given in order; a layer's children are those that name it as parent. */
function pageOf(id: string, ...nodes: Node[]): Page {
  const full = nodes.map((item) => ({ ...item, children: nodes.filter((other) => other.parent_id?.value === item.id.value).map((other) => other.id) }));
  return { id: parseId(id), name: id, nodes: full, ordered_root_ids: full.filter((item) => !item.parent_id).map((item) => item.id) };
}
function documentOf(pages: Page[], tokens: Token[] = []): Document {
  return {
    manifest: { format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", pages, active_branch: null, revision: 1 },
    tokens, components: [],
  };
}
const inside = (parent: string) => ({ parent_id: parseId(parent) });
const chosenBy = (document: Document, page: Page, id: string, kind: SameKind) => {
  const [value] = sameValues(document, page, [id]).filter((item) => item.kind === kind);
  return value ? findSame(document, page, value) : null;
};

describe("layers that use a color", () => {
  const page = pageOf(
    "page-1",
    rect("plain", { paint: solid(RED) }),
    rect("listed", { surface: fills({ color: RED }) }),
    rect("faded", { surface: fills({ color: { ...RED, a: 128 } }) }),
    rect("hiddenFill", { surface: fills({ color: RED, visible: false }) }),
    rect("outlined", { surface: { strokes: [stroke(RED)] } }),
    rect("shaded", { surface: { shadows: [{ id: "sh", visible: true, kind: "drop", x: 0, y: 1, blur: 2, spread: 0, color: RED } as never] } }),
    rect("gradient", { surface: { fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: gradient(BLUE, RED) }] } }),
    rect("gradientLine", { paint: solid(BLUE), surface: { strokes: [{ ...stroke(BLUE), paint: gradient(BLUE, RED) }] } }),
    text("redLetters", {}, { runs: [{ start: 0, end: 2, color: RED }] }),
    text("covered", { paint: solid(RED) }, { runs: [{ start: 0, end: 4, color: BLUE }] }),
    rect("blue", { paint: solid(BLUE) }),
  );
  const document = documentOf([page]);

  it("shows it as a fill, a stroke, letters, a shadow or a gradient stop, with any opacity", () => {
    const found = chosenBy(document, page, "plain", "color")!;
    expect(found.ids).toEqual(["plain", "listed", "faded", "outlined", "shaded", "gradient", "gradientLine", "redLetters"]);
    expect(found.opacitiesDiffer).toBe(true);
  });

  it("is not told from a plain color by the token that gives it", () => {
    const token: Token = { id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: RED, alias: null };
    const bound = pageOf("page-1", rect("a", { paint: solid(RED) }), rect("b", { paint: solid(BLUE), token_bindings: { fill: parseId("brand") } }));
    expect(chosenBy(documentOf([bound], [token]), bound, "a", "color")!.ids).toEqual(["a", "b"]);
  });

  it("is offered once for each color that all chosen layers show, and for the page with nothing chosen", () => {
    expect(sameValues(document, page, ["gradient", "plain"]).filter((item) => item.kind === "color").map((item) => item.label)).toEqual(["#C80000"]);
    expect(sameValues(document, page, ["plain", "blue"]).filter((item) => item.kind === "color")).toEqual([]);
    expect(pageColors(document, page).map((item) => item.label)).toEqual(["#C80000", "#0000C8"]);
  });
});

describe("layers with the same fill, stroke, font or component", () => {
  const page = pageOf(
    "page-1",
    node("screen", "frame"),
    rect("a", { ...inside("screen"), surface: { ...fills({ color: RED }), strokes: [stroke(BLUE, 2)] } }),
    rect("b", { ...inside("screen"), paint: solid(RED), surface: { strokes: [{ ...stroke(BLUE, 2), id: "other" }] } }),
    rect("faded", { ...inside("screen"), surface: fills({ color: RED, opacity: 0.5 }) }),
    rect("thin", { ...inside("screen"), surface: { strokes: [stroke(BLUE, 1)] } }),
    text("t1", inside("screen")),
    text("t2", inside("screen"), { characters: "other words" }),
    text("big", inside("screen"), { font_size: 20 }),
    text("mixed", inside("screen"), { runs: [{ start: 0, end: 1, font_size: 20 }] }),
    text("mixedToo", inside("screen"), { runs: [{ start: 2, end: 3, font_size: 20 }] }),
    node("i1", "instance", { ...inside("screen"), component_ref: parseId("button") }),
    node("i2", "instance", { ...inside("screen"), component_ref: parseId("button") }),
    node("i3", "instance", { ...inside("screen"), component_ref: parseId("badge") }),
  );
  const document = documentOf([page]);
  const ids = (id: string, kind: SameKind) => chosenBy(document, page, id, kind)?.ids ?? null;

  it("compares the whole visible fill, its opacity included", () => {
    expect(ids("a", "fill")).toEqual(["a", "b"]);
    expect(ids("faded", "fill")).toEqual(["faded"]);
    expect(ids("thin", "fill")).toBeNull();
  });

  it("compares strokes by paint and width", () => {
    expect(ids("a", "stroke")).toEqual(["a", "b"]);
    expect(ids("thin", "stroke")).toEqual(["thin"]);
    expect(ids("faded", "stroke")).toBeNull();
  });

  it("compares the typeface, weight and size, and a text with several the same set", () => {
    expect(ids("t1", "font")).toEqual(["t1", "t2"]);
    expect(ids("big", "font")).toEqual(["big"]);
    expect(ids("mixed", "font")).toEqual(["mixed", "mixedToo"]);
    expect(ids("a", "font")).toBeNull();
  });

  it("finds instances of one component, which have no paint of their own here", () => {
    expect(ids("i1", "component")).toEqual(["i1", "i2"]);
    expect(sameValues(document, page, ["i1"]).map((item) => item.kind)).toEqual(["component"]);
    expect(hasInstances(page)).toBe(true);
  });

  it("offers nothing that the chosen layers do not share", () => {
    expect(sameValues(document, page, ["a", "faded"]).filter((item) => item.kind === "fill")).toEqual([]);
    expect(sameValues(document, page, ["a", "b"]).filter((item) => item.kind === "fill")).toHaveLength(1);
  });
});

describe("layers that use a token", () => {
  const tokens: Token[] = [
    { id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: RED, alias: null },
    { id: parseId("button"), name: "button", kind: { kind: "color" }, value: null, alias: parseId("brand") },
  ];
  const page = pageOf(
    "page-1",
    rect("direct", { token_bindings: { fill: parseId("brand") } }),
    rect("through", { token_bindings: { fill: parseId("button") } }),
    rect("item", { surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: RED, color_token: "brand" } as never }] } }),
    rect("plain", { paint: solid(RED) }),
  );
  const document = documentOf([page], tokens);

  it("names it on the layer or an item, directly or through another token", () => {
    expect(chosenBy(document, page, "direct", "token")!.ids).toEqual(["direct", "through", "item"]);
    expect(findSame(document, page, { kind: "token", key: "button" }).ids).toEqual(["through"]);
  });
});

describe("layers that draw a variant by a variable", () => {
  const tokens: Token[] = [
    { id: parseId("size"), name: "size", kind: { kind: "text" }, value: "large", alias: null },
    { id: parseId("cta"), name: "cta", kind: { kind: "text" }, value: null, alias: parseId("size") },
  ];
  const instance = (id: string, over: Partial<Node> = {}) => node(id, "instance", { component_ref: parseId("button"), ...over });
  const page = pageOf(
    "page-1",
    instance("direct", { variant_tokens: { size: "size" } }),
    instance("through", { variant_tokens: { size: "cta" } }),
    instance("picked", { variant: { size: "large" } }),
  );
  const document = documentOf([page], tokens);

  it("finds them by the variable, directly or through another one, and no other", () => {
    expect(findSame(document, page, { kind: "token", key: "size" }).ids).toEqual(["direct", "through"]);
    expect(findSame(document, page, { kind: "token", key: "cta" }).ids).toEqual(["through"]);
    expect(sameValues(document, page, ["direct"]).filter((item) => item.kind === "token").map((item) => item.label)).toEqual(["size"]);
  });
});

describe("what a search leaves out and counts", () => {
  const first = pageOf(
    "page-1",
    node("locked", "frame", { locked: true }),
    rect("underLock", { ...inside("locked"), paint: solid(RED) }),
    rect("open", { paint: solid(RED) }),
    rect("off", { paint: solid(RED), visible: false }),
  );
  const second = pageOf("page-2", rect("elsewhere", { paint: solid(RED) }), rect("elsewhere2", { paint: solid(RED), locked: true }));
  const document = documentOf([first, second]);
  const red = { kind: "color" as const, key: "200,0,0" };

  it("chooses only layers that can be changed and counts the others", () => {
    expect(findSame(document, first, red)).toMatchObject({ ids: ["open"], leftOut: 2 });
    expect(countSame(document, [second], red)).toBe(2);
  });

  it("splits a selection into what an edit changes and what it leaves out", () => {
    expect(splitChangeable(first, ["open", "underLock", "off"])).toEqual({ ids: ["open"], leftOut: ["underLock", "off"] });
  });
});

describe("moving the selection", () => {
  const page = pageOf(
    "page-1",
    node("s1", "frame"),
    node("s2", "frame"),
    rect("a", inside("s1")),
    rect("b", inside("s1")),
    rect("c", { ...inside("s1"), locked: true }),
    rect("d", inside("s1")),
    rect("e", inside("s2")),
  );

  it("goes to the parent, to all inside and to all beside", () => {
    expect(moveSelection(page, ["a", "b"], "parent").ids).toEqual(["s1"]);
    expect(moveSelection(page, ["s1"], "children")).toEqual({ ids: ["a", "b", "d"], leftOut: 1 });
    expect(moveSelection(page, ["a"], "siblings")).toEqual({ ids: ["a", "b", "d"], leftOut: 1 });
    expect(moveSelection(page, ["s1"], "parent").ids).toEqual([]);
  });

  // The list shows what lies in front first: d, c, b, a.
  it("goes to the next and previous row of the layer list, around the end, past locked rows", () => {
    expect(moveSelection(page, ["d"], "next").ids).toEqual(["b"]);
    expect(moveSelection(page, ["a"], "next").ids).toEqual(["d"]);
    expect(moveSelection(page, ["d"], "previous").ids).toEqual(["a"]);
    expect(moveSelection(page, ["e"], "next").ids).toEqual([]);
  });

  it("inverts among the siblings, and takes all top layers with nothing chosen", () => {
    expect(moveSelection(page, ["b"], "invert")).toEqual({ ids: ["a", "d"], leftOut: 1 });
    expect(moveSelection(page, [], "invert").ids).toEqual(["s1", "s2"]);
    expect(moveSelection(page, ["s1"], "invert").ids).toEqual(["s2"]);
  });
});

describe("speed in a page of 10,000 layers", () => {
  const layers = Array.from({ length: 9_990 }, (_, i) =>
    text(`n${i}`, { ...inside(`s${i % 10}`), ...(i % 3 === 0 ? { paint: solid(WHITE), token_bindings: { fill: parseId("brand") } } : {}) }),
  );
  const page = pageOf("page-1", ...Array.from({ length: 10 }, (_, i) => node(`s${i}`, "frame")), ...layers);
  const document = documentOf([page], [{ id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: WHITE, alias: null }]);
  /** The best of three: the first run also compiles, and a busy machine takes the processor away. */
  const timed = (work: () => unknown): number =>
    Math.min(...[1, 2, 3].map(() => {
      const start = performance.now();
      work();
      return performance.now() - start;
    }));

  it.each(["color", "fill", "font", "token"] as const)("finds the same %s within 100 ms", (kind) => {
    expect(timed(() => chosenBy(document, page, "n0", kind))).toBeLessThan(100);
  });

  it("moves and splits within 100 ms, with thousands chosen", () => {
    const many = layers.map((item) => item.id.value);
    expect(timed(() => moveSelection(page, many, "invert"))).toBeLessThan(100);
    expect(timed(() => splitChangeable(page, many))).toBeLessThan(100);
    expect(timed(() => sameValues(document, page, many))).toBeLessThan(100);
    expect(timed(() => moveSelection(page, ["n5"], "next"))).toBeLessThan(100);
  });
});
