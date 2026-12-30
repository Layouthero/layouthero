/**
 * @vitest-environment node
 *
 * 0.5.1: where the parts of precise layout meet, the exported HTML puts every layer where the
 * engine does. `LH_ENGINE=chromium|firefox|webkit` picks the browser; a missing browser skips
 * locally and fails in CI, where the artifacts and browsers are installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, firefox, webkit, type Browser, type BrowserType } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes, wasmPath } from "./layoutBoxes.test.util.ts";

const TYPES = { chromium, firefox, webkit } satisfies Record<string, BrowserType>;
const ENGINE = (process.env.LH_ENGINE as keyof typeof TYPES | undefined) ?? "chromium";
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await TYPES[ENGINE].launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

const pad = { top: 0, right: 0, bottom: 0, left: 0 };

const box = (id: string, width = 40, height = 20, over: Record<string, unknown> = {}, parent = "root", children: string[] = []) =>
  boxNode(id, parent, children, { geometry: { x: 0, y: 0, width, height, rotation: 0 }, ...over } as Partial<Node>);

const frame = (width: number, height: number, layout: Record<string, unknown>, ids: string[], over: Record<string, unknown> = {}) =>
  boxNode("root", null, ids, { layout, geometry: { x: 0, y: 0, width, height, rotation: 0 }, ...over } as Partial<Node>);

/** `gone` are layers the page does not draw at all: the engine still has a box for them. */
async function same(document: Document, width?: number, gone: string[] = []) {
  const { exported, engine } = await exportAndEngineBoxes(browser!, document, width);
  for (const id of gone) expect(exported[id]!.width, `${id} is not in the page`).toBe(0);
  for (const id of Object.keys(engine).filter((key) => !gone.includes(key))) {
    for (const key of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(exported[id]![key] - engine[id]![key]), `${id}.${key}: ${exported[id]![key]} in the page, ${engine[id]![key]} in the engine`).toBeLessThanOrEqual(1);
    }
  }
}

const margined = () => [
  box("a", 40, 20, { margin: { left: 10, right: 6, top: 4 } }),
  box("b", 40, 20, { margin: { right: 4, bottom: 6 } }),
  box("c"),
];

withWasm(`precise layout where its parts meet (${ENGINE})`, () => {
  const kinds = ["row", "column", "wrap"] as const;
  it.each(kinds.flatMap((kind) => [false, true].map((reverse) => [kind, reverse] as const)))(
    "%s: margins and a negative gap add up, reverse %s",
    async (kind, reverse) => {
      const [width, height] = kind === "row" ? [200, 100] : kind === "column" ? [100, 200] : [100, 120];
      await same(boxDocument([
        frame(width, height, { kind, gap: -8, padding: pad, align: "start", ...(kind === "wrap" ? { row_gap: -4 } : {}), ...(reverse ? { reverse: true } : {}) }, ["a", "b", "c"]),
        ...margined(),
      ]));
    },
    120_000,
  );

  it.each([false, true])("row: a common baseline with margins, reverse %s", async (reverse) => {
    const text = (id: string, size: number, over: Record<string, unknown> = {}) =>
      box(id, 100, 20, { kind: "text", text: { characters: "Hello", font_size: size, font_id: "inter-regular-4.0" }, size_mode: ["fixed", "hug"], ...over });
    await same(boxDocument([
      frame(320, 80, { kind: "row", gap: 8, padding: pad, align: "start", baseline: true, ...(reverse ? { reverse: true } : {}) }, ["a", "b", "c"]),
      text("a", 20, { margin: { top: 6, left: 4, bottom: 3 } }),
      text("b", 24),
      box("c", 40, 20, { margin: { right: 10 } }),
    ]));
  }, 120_000);

  it("width ranges replace margins, alignment and kept space", async () => {
    const document = boxDocument([
      frame(400, 100, { kind: "row", gap: 8, padding: pad, align: "start" }, ["a", "b", "c"], { size_mode: ["fill", "fixed"] }),
      box("a", 40, 20, { margin: { top: 4 } }),
      box("b"),
      box("c"),
    ]);
    const phone = parseId("phone");
    document.manifest.breakpoints = [{ id: phone, name: "Phone", min_width: 0, max_width: 500 }];
    const nodes = document.manifest.pages[0]!.nodes;
    const only = (id: string, set: Record<string, unknown>) => {
      nodes.find((n) => n.id.value === id)!.width_overrides = [{ range_ids: [phone], set }] as Node["width_overrides"];
    };
    only("a", { margin: { left: 10 } });
    only("b", { visible: false, keeps_space: true });
    only("c", { align_self: "end" });
    for (const width of [400, 800]) await same(document, width);
  }, 120_000);

  it("a width range takes item values away again", async () => {
    const document = boxDocument([
      frame(400, 100, { kind: "row", gap: 8, padding: pad, align: "start" }, ["a", "b", "c", "d"], { size_mode: ["fill", "fixed"] }),
      box("a", 40, 20, { margin: { left: 12, top: 5 }, align_self: "end" }),
      box("b", 40, 20, { visible: false, keeps_space: true }),
      box("c", 40, 20, { visible: false }),
      box("d", 40, 20, { visible: false, keeps_space: true }),
    ]);
    const phone = parseId("phone");
    document.manifest.breakpoints = [{ id: phone, name: "Phone", min_width: 0, max_width: 500 }];
    const nodes = document.manifest.pages[0]!.nodes;
    const only = (id: string, set: Record<string, unknown>) => {
      nodes.find((n) => n.id.value === id)!.width_overrides = [{ range_ids: [phone], set }] as Node["width_overrides"];
    };
    only("a", { margin: null, align_self: null });
    only("b", { keeps_space: null });
    only("c", { keeps_space: true });
    only("d", { visible: true });
    await same(document, 400, ["b"]);
    await same(document, 800, ["c"]);
  }, 120_000);

  /** A row with a component placed twice: `plain` as it comes, `own` as the case says. */
  const placedTwice = (root: Record<string, unknown>, own: Record<string, unknown>) => {
    const document = boxDocument([
      frame(400, 100, { kind: "row", gap: 8, padding: pad, align: "start" }, ["plain", "own"], { size_mode: ["fill", "fixed"] }),
      box("plain", 40, 20, { kind: "instance", component_ref: parseId("card") }),
      box("own", 40, 20, { kind: "instance", component_ref: parseId("card"), ...own }),
    ]);
    document.components = [{
      id: parseId("card"), name: "Card", group: "g", root_node_id: parseId("tpl"),
      nodes: [boxNode("tpl", null, [], root as Partial<Node>)],
      overrides_whitelist: [], variant_axes: [], variants: [],
    }] as unknown as Document["components"];
    return document;
  };

  const boxesAt = async (document: Document, width: number) => {
    await same(document, width);
    return (await exportAndEngineBoxes(browser!, document, width)).engine;
  };

  it("an instance takes its own percent size, over the component's", async () => {
    const half = { width: { percent: 50, of: "parent" } };
    const quarter = { width: { percent: 25, of: "parent" } };
    let engine = await boxesAt(placedTwice({}, { size_rel: half }), 400);
    expect([engine.plain!.width, engine.own!.width]).toEqual([40, 200]);
    engine = await boxesAt(placedTwice({ size_rel: quarter }, { size_rel: half }), 400);
    expect([engine.plain!.width, engine.own!.width]).toEqual([100, 200]);
    // A side the instance says itself is not replaced by a percent of the component.
    engine = await boxesAt(placedTwice({ size_rel: quarter }, { own_size: [true, false] }), 400);
    expect([engine.plain!.width, engine.own!.width]).toEqual([100, 40]);
  }, 120_000);

  it("a component's per-width item values reach its instances", async () => {
    const phone = parseId("phone");
    const document = placedTwice({
      margin: { left: 2 },
      width_overrides: [{ range_ids: [phone], set: { margin: { left: 10 }, align_self: "end" } }],
    }, {});
    document.manifest.breakpoints = [{ id: phone, name: "Phone", min_width: 0, max_width: 500 }];
    const narrow = await boxesAt(document, 400);
    expect([narrow.plain!.x, narrow.plain!.y, narrow.own!.x]).toEqual([10, 80, 68]);
    const wide = await boxesAt(document, 800);
    expect([wide.plain!.x, wide.plain!.y, wide.own!.x]).toEqual([2, 0, 52]);
  }, 120_000);

  it.each(["row", "wrap"] as const)("%s: kept space counts as an item with reverse, stack order and stacking", async (kind) => {
    await same(boxDocument([
      frame(200, 80, { kind, gap: 8, padding: pad, align: "start", reverse: true, stacking: "first_on_top", ...(kind === "wrap" ? { row_gap: 4 } : {}) }, ["a", "b", "c"]),
      box("a"),
      box("b", 40, 30, { visible: false, keeps_space: true, stack_order: 3 }),
      box("c", 40, 20, { margin: { right: 4 } }),
    ]));
  }, 120_000);

  it("row: a percent size with a stack order", async () => {
    await same(boxDocument([
      frame(200, 80, { kind: "row", gap: 8, padding: pad, align: "start" }, ["a", "b"]),
      box("a", 10, 20, { size_rel: { width: { percent: 50, of: "parent" } }, stack_order: 5 }),
      box("b", 40, 20, { stack_order: -1 }),
    ]));
  }, 120_000);

  it("grid: a percent of the cells a layer spans", async () => {
    await same(boxDocument([
      frame(200, 80, { kind: "grid", columns: 3, gap: 10, row_gap: 6, padding: pad, align: "start" }, ["a", "b"]),
      box("a", 10, 20, { size_rel: { width: { percent: 50, of: "parent" } }, grid_span: { columns: 2 } }),
      box("b"),
    ]));
  }, 120_000);

  it("grid: margins inset a layer, and a percent height is of its row", async () => {
    await same(boxDocument([
      frame(200, 120, { kind: "grid", columns: 2, gap: 8, row_gap: 6, padding: pad, align: "start" }, ["a", "b", "c", "d"]),
      box("a", 40, 20, { margin: { top: 4, right: 6, bottom: 2, left: 10 } }),
      box("b", 40, 50),
      box("c", 10, 10, { size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 50, of: "parent" } } }),
      box("d", 40, 30, { margin: { left: 8, top: 8 } }),
    ]));
  }, 120_000);

  it("grid with sizes of its own: margins and percents in the cells", async () => {
    await same(boxDocument([
      frame(300, 160, {
        kind: "grid", columns: 3, gap: 10, row_gap: 6, padding: pad, align: "start",
        column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 1 }, { kind: "hug" }],
        row_tracks: [{ kind: "px", value: 60 }],
      }, ["a", "b", "c", "d", "e"]),
      box("a", 40, 20, { margin: { top: 4, left: 6, right: 2, bottom: 8 } }),
      box("b", 10, 10, { size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 50, of: "parent" } } }),
      box("c", 40, 20, { margin: { left: 5, right: 5 } }),
      box("d", 10, 10, { size_rel: { width: { percent: 50, of: "parent" } }, grid_span: { columns: 2 }, grid_cell: { justify: "end" } }),
      box("e", 30, 30, { grid_cell: { justify: "stretch", align: "stretch" }, margin: { top: 3, right: 4, bottom: 5, left: 6 } }),
    ]));
  }, 120_000);

  it.each(["row", "column"] as const)("%s: a percent on the cross side still stands at its own alignment", async (kind) => {
    const [width, height] = kind === "row" ? [200, 100] : [100, 200];
    const cross = kind === "row" ? "height" : "width";
    const rel = { size_rel: { [cross]: { percent: 50, of: "parent" } } };
    await same(boxDocument([
      frame(width, height, { kind, gap: 8, padding: pad, align: "start" }, ["a", "b", "c"]),
      box("a", 40, 20, { ...rel, align_self: "end" }),
      // Fill on the cross side gives way to the percent, so the alignment places it as well.
      box("b", 40, 20, { ...rel, align_self: "center", size_mode: kind === "row" ? ["fixed", "fill"] : ["fill", "fixed"] }),
      box("c"),
    ]));
  }, 120_000);

  it("row: a fill that a percent replaces joins the baseline group it asks for", async () => {
    await same(boxDocument([
      frame(320, 100, { kind: "row", gap: 8, padding: pad, align: "end" }, ["a", "b"]),
      box("a", 100, 20, { kind: "text", text: { characters: "Hello", font_size: 24, font_id: "inter-regular-4.0" }, size_mode: ["fixed", "hug"], align_self: "baseline" }),
      box("b", 40, 20, { size_mode: ["fixed", "fill"], size_rel: { height: { percent: 30, of: "parent" } }, align_self: "baseline" }),
    ]));
  }, 120_000);
});

const pct = (percent: number, of: "parent" | "main_frame" = "parent") => ({ percent, of });

withWasm(`a percent with nothing definite to take it of (${ENGINE})`, () => {
  // The engine keeps the size mode of such an axis and reports `size_rel_cycle`; a page that
  // wrote the percent anyway would answer differently.
  it.each(["row", "column", "wrap", "grid", "none"] as const)("%s parent that hugs both sides", async (kind) => {
    const layout = kind === "none" ? { kind } : { kind, gap: 8, padding: pad, align: "start", ...(kind === "wrap" ? { row_gap: 4 } : {}), ...(kind === "grid" ? { columns: 2, row_gap: 4 } : {}) };
    await same(boxDocument([
      frame(400, 300, { kind: "none" }, ["p"]),
      box("p", 120, 90, { layout, size_mode: ["hug", "hug"] }, "root", ["a", "b"]),
      box("a", 30, 20, { size_rel: { width: pct(50), height: pct(50) } }, "p"),
      box("b", 40, 30, {}, "p"),
    ]));
  }, 120_000);

  it("row that hugs one side keeps the percent of the other", async () => {
    await same(boxDocument([
      frame(300, 100, { kind: "row", gap: 8, padding: pad, align: "start" }, ["a", "b"], { size_mode: ["hug", "fixed"] }),
      box("a", 30, 20, { size_rel: { width: pct(50), height: pct(50) } }),
      box("b"),
    ]));
  }, 120_000);

  it.each([["fixed", "hug"], ["hug", "fixed"], ["hug", "hug"]] as const)("main frame sized %s by %s", async (widthMode, heightMode) => {
    await same(boxDocument([
      frame(300, 200, { kind: "column", gap: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" }, ["p", "q"], { size_mode: [widthMode, heightMode] }),
      box("p", 160, 80, { layout: { kind: "row", gap: 0, padding: pad, align: "start" } }, "root", ["a"]),
      box("a", 30, 20, { size_rel: { width: pct(50, "main_frame"), height: pct(50, "main_frame") } }, "p"),
      box("q", 200, 30),
    ]));
  }, 120_000);

  it.each(["fixed", "hug", "fill"] as const)("main frame sized %s by fill: the percent is of the window", async (widthMode) => {
    await same(boxDocument([
      frame(300, 200, { kind: "column", gap: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" }, ["p"], { size_mode: [widthMode, "fill"] }),
      box("p", 160, 80, { layout: { kind: "row", gap: 0, padding: pad, align: "start" } }, "root", ["a"]),
      box("a", 30, 20, { size_rel: { height: pct(50, "main_frame") } }, "p"),
    ]));
  }, 120_000);

  it("main frame sized hug by fill with a Max H: the percent is of the clamped height", async () => {
    await same(boxDocument([
      frame(300, 200, { kind: "column", gap: 8, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" }, ["a"], { size_mode: ["hug", "fill"], max: [1000, 150] }),
      box("a", 30, 20, { size_rel: { height: pct(50, "main_frame") } }),
    ]));
  }, 120_000);

  it("a main frame has nothing above it", async () => {
    await same(boxDocument([
      frame(300, 200, { kind: "row", gap: 8, padding: pad, align: "start" }, ["a"], { size_rel: { width: pct(50), height: pct(50, "main_frame") } }),
      box("a"),
    ]));
  }, 120_000);
});

withWasm(`a percent under a negative gap (${ENGINE})`, () => {
  // CSS has no negative gap: the start padding grows by the overlap, which makes the box a
  // percent is taken of smaller. The export adds it back.
  const half = (of: "parent" | "main_frame", sides: ("width" | "height")[]) => ({ size_rel: Object.fromEntries(sides.map((side) => [side, pct(50, of)])) });

  it.each(["row", "column", "wrap"] as const)("%s: of the parent, both sides", async (kind) => {
    await same(boxDocument([
      frame(200, 200, { kind, gap: -8, padding: { top: 6, right: 6, bottom: 6, left: 6 }, align: "start", ...(kind === "wrap" ? { row_gap: -12 } : {}) }, ["a", "b"]),
      box("a", 30, 20, half("parent", ["width", "height"])),
      box("b", 40, 30),
    ]));
  }, 120_000);

  it.each(["row", "column", "wrap"] as const)("%s main frame: of the main frame, from a frame inside", async (kind) => {
    await same(boxDocument([
      frame(200, 200, { kind, gap: -8, padding: pad, align: "start", ...(kind === "wrap" ? { row_gap: -12 } : {}) }, ["p"]),
      box("p", 160, 160, { layout: { kind: "none" } }, "root", ["a"]),
      box("a", 30, 20, half("main_frame", ["width", "height"]), "p"),
    ]));
  }, 120_000);
});

withWasm(`a percent left on a pinned layer (${ENGINE})`, () => {
  // Pinning a layer keeps a percent it had. Neither the page nor the engine applies it: its
  // offsets and its stored size say where it stands.
  it("keeps the stored size", async () => {
    await same(boxDocument([
      frame(200, 100, { kind: "row", gap: 8, padding: pad, align: "start" }, ["a"]),
      box("a", 30, 20, { size_rel: { width: pct(50), height: pct(50) }, placement: { x: { kind: "end", offset: 4 }, y: { kind: "start", offset: 6 } } }),
    ]));
  }, 120_000);
});
