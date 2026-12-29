// V5-F11 on the format of the release line: saved styles, token scopes, number tokens, a token for one side and
// the modes in force at a layer, seen by the check against the design system.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { apply, colorDocument, layer } from "../../core/src/colorChange.fixture";
import { designValues, planLinkValues } from "./designSystem";

const id = parseId;
const RED = { r: 200, g: 30, b: 40, a: 255 };
const BLUE = { r: 10, g: 60, b: 220, a: 255 };
const plain = { kind: "solid" as const, ...RED };
const create = (node: Node): Operation => ({ kind: "CreateNode", page_id: id("page-1"), node });
const token = (name: string, kind: string, value: unknown, extra: Record<string, unknown> = {}): Operation =>
  ({ kind: "CreateToken", token: { id: id(name), name, kind: { kind }, value, alias: null, ...extra } }) as Operation;

const base = (...operations: Operation[]): Document => {
  const colors = colorDocument();
  return apply({ ...colors, tokens: [], components: [], manifest: { ...colors.manifest, pages: [{ id: id("page-1"), name: "Main", nodes: [], ordered_root_ids: [] }] } }, ...operations);
};
const keys = (document: Document) => designValues(document).values.map((value) => `${value.key} ${value.places.map((place) => `${place.nodeName}.${place.property}${place.left ? `:${place.left}` : ""}`).sort().join(",")}`).sort();
const link = (document: Document, key: string, tokenId: string) => {
  const plan = planLinkValues(document, [{ key, tokenId }]);
  const store = new DocumentStore({ document });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  return { plan, error: result.ok ? null : result.error.message };
};
const layout = (gap: number, padding: number) => ({ kind: "row" as const, gap, padding: { top: padding, right: padding, bottom: padding, left: padding }, align: "start" as const });

describe("what a saved style gives is not written by hand", () => {
  it("lists no fill and no corners of a layer whose style holds them", () => {
    const fill = { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color: RED } };
    const document = base(
      token("brand", "color", RED),
      token("round", "radius", 8),
      { kind: "CreateStyle", style: { id: id("look"), name: "Card", kind: "appearance", fills: [fill], corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false } } },
      create(layer("styled", { style: "look", paint: plain, surface: { corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false } } })),
    );
    expect(keys(document)).toEqual([]);
  });
});

describe("the tokens a place may take", () => {
  it("offers a number token for gap, padding and corners", () => {
    const document = base(token("four", "number", 4), token("space", "number", 16), create(layer("box", { kind: "frame", layout: layout(16, 4) })));
    const gap = designValues(document).values.find((value) => value.key === "spacing:16")!;
    expect(gap?.matches.map((match) => match.name)).toEqual(["space"]);
    expect(link(document, "spacing:16", "space").error).toBeNull();
  });

  it("leaves a place outside the scopes of the token instead of writing a batch the core refuses", () => {
    const document = base(token("line", "color", RED, { scopes: ["stroke"] }), create(layer("box", { paint: plain })));
    const { plan, error } = link(document, "color:#c81e28", "line");
    expect(error).toBeNull();
    expect(plan.linked).toBe(0);
    expect(plan.left.map((place) => place.left)).toEqual(["scope"]);
  });
});

describe("a value that a token of one side or one property already gives", () => {
  it("lists neither a bound padding side, a bound row gap nor the face of a text with a bound size", () => {
    const document = base(
      token("space", "spacing", 16),
      token("size", "number", 16),
      token("body", "typography", { font_family: "Inter", font_size: 14, line_height: 20, font_weight: 400 }),
      create(layer("box", { kind: "frame", layout: { ...layout(0, 0), row_gap: 16, padding: { top: 16, right: 0, bottom: 0, left: 0 } } as never })),
      { kind: "BindToken", node_id: id("box"), property: "row_gap", token_id: id("space") },
      { kind: "BindToken", node_id: id("box"), property: "padding_top", token_id: id("space") },
      create(layer("words", { kind: "text", text: { characters: "a", font_size: 16, font_id: "inter-regular-4.0" } })),
      { kind: "BindToken", node_id: id("words"), property: "font_size", token_id: id("size") },
    );
    expect(keys(document)).toEqual([]);
  });
});

describe("the modes in force at a layer", () => {
  it("does not bind where the page shows the token with another value", () => {
    const document = base(
      { kind: "CreateTokenCollection", collection: { id: id("brands"), name: "Brands", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] } },
      token("accent", "color", RED, { collection: id("brands"), mode_values: { b: { value: BLUE } } }),
      create(layer("box", { paint: plain })),
      { kind: "SetPageModes", id: id("page-1"), modes: { brands: "b" } },
    );
    const { plan, error } = link(document, "color:#c81e28", "accent");
    expect(error).toBeNull();
    expect(plan.linked).toBe(0);
    expect(plan.left.map((place) => place.left)).toEqual(["mode"]);
  });
});
