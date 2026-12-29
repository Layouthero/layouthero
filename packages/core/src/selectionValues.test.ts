// V5-F11 0.4.10 part A: values seen in a selection, and changing them.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, selectionValues, type Document, type Node } from "./index";

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const fill = (id: string, color: ReturnType<typeof rgb>, extra: Record<string, unknown> = {}) => ({
  id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" as const, color, ...extra },
});
const stroke = (id: string, color: ReturnType<typeof rgb>) => ({
  id, visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color,
});
const shadow = (id: string, color: ReturnType<typeof rgb>, blur = 4) => ({
  id, visible: true, kind: "outer" as const, blur, spread: 0, offset_x: 0, offset_y: 1, color,
});
const gradientFill = (id: string, stops: Array<[string, number, ReturnType<typeof rgb>]>) => ({
  id, visible: true, opacity: 1, blend: "normal",
  paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: stops.map(([sid, offset, color]) => ({ id: sid, offset, color })) } },
});

function layer(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function docWith(nodes: Node[], extra: Partial<Document> = {}): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [], ...extra,
  };
}

describe("selectionValues", () => {
  it("walks chosen layers and what is inside, each once, even when a parent and a child are both chosen", () => {
    const child = layer("child", { parent_id: parseId("parent"), paint: { kind: "solid", ...rgb(10, 20, 30) } });
    const parent = layer("parent", { children: [parseId("child")] });
    const doc = docWith([parent, child]);
    const result = selectionValues(doc, parseId("page-1"), [parseId("parent"), parseId("child")]);
    const colors = result.rows.filter((row) => row.kind === "color");
    const childUses = colors.flatMap((row) => row.uses).filter((use) => use.layer === "child");
    expect(childUses).toHaveLength(1);
    expect(childUses[0]).toMatchObject({ property: "paint" });
  });

  it("groups colors by value, alpha and link, from paint, fills, gradient stops, strokes, shadows and text", () => {
    const box = layer("box", {
      paint: { kind: "solid", ...rgb(200, 0, 0) },
      surface: {
        fills: [fill("f1", rgb(200, 0, 0)), gradientFill("g1", [["s1", 0, rgb(0, 0, 200)], ["s2", 1, rgb(200, 0, 0)]])],
        strokes: [stroke("st1", rgb(200, 0, 0))],
        shadows: [shadow("sh1", rgb(200, 0, 0))],
      },
    });
    const words = layer("words", {
      kind: "text", paint: { kind: "solid", ...rgb(9, 9, 9) },
      text: { characters: "Hello", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, color: rgb(200, 0, 0) }, { start: 2, end: 5, color: rgb(200, 0, 0), underline: true, underline_color: rgb(1, 2, 3) }] },
    });
    const doc = docWith([box, words]);
    const rows = selectionValues(doc, parseId("page-1"), [parseId("box"), parseId("words")]).rows;
    const red = rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(200, 0, 0)));
    expect(red).toBeDefined();
    expect(red!.uses).toHaveLength(7);
    expect(red!.uses.map((use) => use.property).sort()).toEqual(["fill", "fill", "paint", "shadow", "stroke", "text", "text"]);
    expect(red!.uses).toContainEqual(expect.objectContaining({ property: "fill", item: "g1", stop: "s2" }));
    expect(red!.uses).toContainEqual(expect.objectContaining({ property: "text", range: { start: 0, end: 2 } }));
    const blue = rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(0, 0, 200)));
    expect(blue!.uses).toEqual([expect.objectContaining({ item: "g1", stop: "s1" })]);
    const underline = rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(1, 2, 3)));
    expect(underline!.uses).toEqual([expect.objectContaining({ property: "text", range: { start: 2, end: 5 }, field: "underline_color" })]);
  });

  it("names the variable or style that gives a value", () => {
    const doc = docWith(
      [layer("bound", { token_bindings: { fill: parseId("brand") } }), layer("styled", { style: "card" })],
      {
        tokens: [{ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: rgb(12, 34, 56), alias: null }],
        styles: [{ id: parseId("card"), name: "Card", kind: "appearance", fills: [fill("f", rgb(9, 8, 7))] }],
      },
    );
    const rows = selectionValues(doc, parseId("page-1"), [parseId("bound"), parseId("styled")]).rows;
    const bound = rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(12, 34, 56)));
    expect(bound!.source).toEqual({ kind: "token", id: "brand", name: "Brand" });
    const styled = rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(9, 8, 7)));
    expect(styled!.source).toEqual({ kind: "style", id: "card", name: "Card" });
  });

  it("reads fonts, text sizes, corners, gaps and padding, one value or four", () => {
    const words = layer("words", {
      kind: "text",
      text: {
        characters: "Hi there", font_size: 16, font_id: "inter-bold-4.0",
        runs: [{ start: 0, end: 2, font_family: "Amiri", font_weight: 400, italic: true, font_size: 24 }],
      },
    });
    const row = layer("row", {
      layout: { kind: "row", gap: 8, padding: { top: 4, right: 4, bottom: 4, left: 4 }, align: "start" },
      surface: { corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: false } },
    });
    const grid = layer("grid", {
      layout: { kind: "grid", columns: 2, gap: 8, row_gap: 12, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" },
      surface: { corners: { radii: [1, 2, 3, 4], smooth: 0, proportion_lock: false } },
    });
    const rows = selectionValues(docWith([words, row, grid]), parseId("page-1"), [parseId("words"), parseId("row"), parseId("grid")]).rows;
    const fonts = rows.filter((r) => r.kind === "font");
    expect(fonts.map((r) => r.value)).toEqual(expect.arrayContaining([
      { family: "Inter", weight: 700, italic: false },
      { family: "Amiri", weight: 400, italic: true },
    ]));
    expect(rows.filter((r) => r.kind === "text_size").map((r) => r.value).sort()).toEqual([16, 24]);
    expect(rows.filter((r) => r.kind === "corner").map((r) => r.value).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
      .toEqual(expect.arrayContaining([6, [1, 2, 3, 4]]));
    const gaps = rows.filter((r) => r.kind === "gap");
    expect(gaps.map((r) => r.value).sort((a, b) => (a as number) - (b as number))).toEqual([8, 12]);
    expect(gaps.find((r) => r.value === 8)!.uses.map((u) => u.field).sort()).toEqual(["gap", "gap"]);
    expect(gaps.find((r) => r.value === 12)!.uses).toEqual([expect.objectContaining({ field: "row_gap" })]);
    expect(rows.filter((r) => r.kind === "padding").map((r) => r.value)).toEqual(expect.arrayContaining([4, [1, 2, 3, 4]]));
  });

  it("counts locked, hidden and instance layers apart, with their ids", () => {
    const same = { kind: "solid" as const, ...rgb(5, 5, 5) };
    const doc = docWith([
      layer("open", { paint: same }),
      layer("locked", { paint: same, locked: true }),
      layer("hidden", { paint: same, visible: false }),
      layer("inst", { kind: "instance", component_ref: parseId("comp"), paint: same, children: [parseId("inside")] }),
      layer("inside", { kind: "rect", parent_id: parseId("inst"), paint: same }),
    ]);
    const rows = selectionValues(doc, parseId("page-1"), [parseId("open"), parseId("locked"), parseId("hidden"), parseId("inst")]).rows;
    const row = rows.find((r) => r.kind === "color" && JSON.stringify(r.value) === JSON.stringify(rgb(5, 5, 5)))!;
    expect(row.uses.map((u) => u.layer)).toEqual(["open"]);
    expect(row.excluded).toEqual({ locked: ["locked"], hidden: ["hidden"], inInstances: ["inst", "inside"] });
  });

  it("does not list a paint an appearance style with fills covers", () => {
    const doc = docWith(
      [layer("textStyled", { kind: "text", paint: { kind: "solid", ...rgb(200, 0, 0) }, text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, style: "fillsOnly" })],
      { styles: [{ id: parseId("fillsOnly"), name: "Fills only", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(9, 8, 7) } }] }] },
    );
    const rows = selectionValues(doc, parseId("page-1"), [parseId("textStyled")]).rows;
    expect(rows.flatMap((row) => row.uses)).not.toContainEqual(expect.objectContaining({ property: "paint" }));
    expect(rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(9, 8, 7)))!.source)
      .toEqual({ kind: "style", id: "fillsOnly", name: "Fills only" });
  });

  it("keeps a linked and an unlinked value of the same size in separate rows", () => {
    const doc = docWith(
      [
        layer("bound", { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, token_bindings: { font_size: parseId("size16") } }),
        layer("plain", { kind: "text", text: { characters: "Yo", font_size: 16, font_id: "inter-regular-4.0" } }),
        layer("boundGap", { layout: { kind: "row", gap: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" }, token_bindings: { gap: parseId("space") } }),
        layer("plainGap", { layout: { kind: "row", gap: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" } }),
      ],
      { tokens: [
        { id: parseId("size16"), name: "Size 16", kind: { kind: "number" }, value: 16, alias: null },
        { id: parseId("space"), name: "Space", kind: { kind: "spacing" }, value: 8, alias: null },
      ] },
    );
    const rows = selectionValues(doc, parseId("page-1"), [parseId("bound"), parseId("plain"), parseId("boundGap"), parseId("plainGap")]).rows;
    const sizes = rows.filter((row) => row.kind === "text_size" && row.value === 16);
    expect(sizes).toHaveLength(2);
    expect(sizes.map((row) => row.source?.id ?? null).sort()).toEqual([null, "size16"]);
    const gaps = rows.filter((row) => row.kind === "gap" && row.value === 8);
    expect(gaps).toHaveLength(2);
    expect(gaps.map((row) => row.source?.id ?? null).sort()).toEqual([null, "space"]);
  });

  it("counts what stands above a chosen layer, whatever is chosen and in whatever order", () => {
    const same = { kind: "solid" as const, ...rgb(5, 5, 5) };
    const child = layer("child", { parent_id: parseId("parent"), paint: same });
    const parent = layer("parent", { locked: true, children: [parseId("child")] });
    const doc = docWith([parent, child]);
    const greyRow = (ids: string[]) => selectionValues(doc, parseId("page-1"), ids.map((id) => parseId(id))).rows
      .find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(5, 5, 5)))!;
    for (const ids of [["child"], ["parent"], ["parent", "child"], ["child", "parent"]]) {
      const row = greyRow(ids);
      expect(row.uses).toEqual([]);
      expect(row.excluded.locked).toEqual(expect.arrayContaining(["child"]));
    }
    const hiddenChild = layer("hiddenChild", { parent_id: parseId("hiddenParent"), paint: same });
    const hiddenParent = layer("hiddenParent", { visible: false, children: [parseId("hiddenChild")] });
    const hiddenDoc = docWith([hiddenParent, hiddenChild]);
    const hiddenRow = selectionValues(hiddenDoc, parseId("page-1"), [parseId("hiddenChild")]).rows
      .find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(rgb(5, 5, 5)))!;
    expect(hiddenRow.uses).toEqual([]);
    expect(hiddenRow.excluded.hidden).toEqual(expect.arrayContaining(["hiddenChild"]));
  });

  it("does not list a fill, stroke or shadow that is not visible", () => {
    const box = layer("box", {
      surface: {
        fills: [
          { id: "hiddenFill", visible: false, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } },
          { id: "seenFill", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(0, 0, 200) } },
        ],
        strokes: [{ id: "hiddenStroke", visible: false, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(200, 0, 0) }],
        shadows: [{ id: "hiddenShadow", visible: false, kind: "outer" as const, blur: 4, spread: 0, offset_x: 0, offset_y: 1, color: rgb(200, 0, 0) }],
      },
    });
    const rows = selectionValues(docWith([box]), parseId("page-1"), [parseId("box")]).rows;
    expect(rows.flatMap((row) => row.uses)).not.toContainEqual(expect.objectContaining({ item: "hiddenFill" }));
    expect(rows.flatMap((row) => row.uses)).not.toContainEqual(expect.objectContaining({ item: "hiddenStroke" }));
    expect(rows.flatMap((row) => row.uses)).not.toContainEqual(expect.objectContaining({ item: "hiddenShadow" }));
    expect(rows.flatMap((row) => row.uses)).toContainEqual(expect.objectContaining({ item: "seenFill" }));
  });

  it("keeps a gap that the layout as it stands does not use", () => {
    const oneChild = layer("oneChild", { layout: { kind: "row", gap: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" }, children: [parseId("only")] });
    const only = layer("only", { parent_id: parseId("oneChild") });
    const spaced = layer("spaced", { layout: { kind: "row", gap: 8, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start", distribute: "between" } });
    const rows = selectionValues(docWith([oneChild, only, spaced]), parseId("page-1"), [parseId("oneChild"), parseId("spaced")]).rows;
    const gaps = rows.filter((row) => row.kind === "gap" && row.value === 8);
    expect(gaps.flatMap((row) => row.uses).map((use) => use.layer).sort()).toEqual(["oneChild", "spaced"]);
  });

  it("orders by most places first, then by value, the same every time", () => {
    const doc = docWith([
      layer("a", { paint: { kind: "solid", ...rgb(9, 9, 9) } }),
      layer("b", { paint: { kind: "solid", ...rgb(1, 1, 1) } }),
      layer("c", { paint: { kind: "solid", ...rgb(9, 9, 9) } }),
    ]);
    const first = selectionValues(doc, parseId("page-1"), [parseId("a"), parseId("b"), parseId("c")]).rows;
    const second = selectionValues(doc, parseId("page-1"), [parseId("c"), parseId("b"), parseId("a")]).rows;
    expect(first.map((r) => JSON.stringify(r.value))).toEqual([JSON.stringify(rgb(9, 9, 9)), JSON.stringify(rgb(1, 1, 1))]);
    expect(first.map((r) => JSON.stringify(r.value))).toEqual(second.map((r) => JSON.stringify(r.value)));
  });
});
