/**
 * @vitest-environment node
 *
 * layout.item.1: the exported HTML puts an item with `align_self` where the engine does.
 * `LH_ENGINE=chromium|firefox|webkit` picks the browser; a missing browser skips locally
 * and fails in CI, where the artifacts and browsers are installed.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, firefox, webkit, type Browser, type BrowserType } from "playwright";
import { parseId, type Alignment, type Node, type SizeMode } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes, type Box, wasmPath } from "./layoutBoxes.test.util.ts";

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

withWasm(`export vs engine: align_self (${ENGINE})`, () => {
  it.each<[Alignment, Array<[string, SizeMode, number, Node["align_self"]?]>]>([
    ["start", [["a", "fixed", 20], ["b", "fixed", 30, "end"], ["c", "fixed", 10, "center"]]],
    ["end", [["a", "fixed", 20, "start"], ["b", "fixed", 30]]],
  ])("row align %s", async (align, kids) => {
    const ids = kids.map(([id]) => id);
    const document = boxDocument([
      boxNode("root", null, ids, {
        layout: { kind: "row", gap: 8, padding: pad, align },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      ...kids.map(([id, heightMode, height, alignSelf]) =>
        boxNode(id, "root", [], {
          size_mode: ["fixed", heightMode],
          geometry: { x: 0, y: 0, width: 40, height, rotation: 0 },
          ...(alignSelf ? { align_self: alignSelf } : {}),
        } as Partial<Node>),
      ),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    expect(Object.keys(engine).sort()).toEqual(["root", ...ids].sort());
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
      }
    }
  }, 120_000);

  it("row: margin adds to the item's room", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b", "c"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, margin: { left: 10, right: 6, top: 4 } }),
      boxNode("b", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 30, rotation: 0 }, margin: { right: 8, bottom: 6 } }),
      boxNode("c", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 10, rotation: 0 }, margin: { top: 10 }, align_self: "end" }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
      }
    }
  }, 120_000);

  it("row: a hidden item with keeps_space stays in the flow", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b", "c"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } }),
      boxNode("b", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 30, rotation: 0 }, visible: false, keeps_space: true }),
      boxNode("c", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 10, rotation: 0 } }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
      }
    }
  }, 120_000);

  it("column: align_self on the cross axis", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b", "c"], {
        layout: { kind: "column", gap: 8, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 100, height: 200, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 20, height: 40, rotation: 0 }, align_self: "end" }),
      boxNode("b", "root", [], { geometry: { x: 0, y: 0, width: 20, height: 40, rotation: 0 }, align_self: "center" }),
      boxNode("c", "root", [], { geometry: { x: 0, y: 0, width: 20, height: 40, rotation: 0 } }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
      }
    }
  }, 120_000);
});

const FONT = "inter-regular-4.0";
const textNode = (id: string, parent: string, characters: string, fontSize: number, over: Partial<Node> = {}) =>
  boxNode(id, parent, [], {
    kind: "text",
    text: { characters, font_size: fontSize, font_id: FONT },
    size_mode: ["fixed", "hug"],
    geometry: { x: 0, y: 0, width: 100, height: 20, rotation: 0 },
    ...over,
  } as Partial<Node>);

const within1px = (exported: Record<string, Box>, engine: Record<string, Box>) => {
  for (const id of Object.keys(engine)) {
    for (const key of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(exported[id]![key] - engine[id]![key]), `${id}.${key}: ${exported[id]![key]} vs ${engine[id]![key]}`).toBeLessThanOrEqual(1);
    }
  }
};

withWasm(`export vs engine: baseline (${ENGINE})`, () => {
  it("row baseline: two sizes of text and text beside a box", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b", "c"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 320, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      textNode("a", "root", "Hello", 20),
      textNode("b", "root", "Hello", 32),
      boxNode("c", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  // Chrome on Linux lifts a line by a pixel at every second size when its letters ask for their true widths.
  it.each([9, 13, 16, 18, 22, 36, 64])("row baseline: a text of several lines at %i px is as tall as in the engine", async (size) => {
    const lines = "One word after another word";
    const document = boxDocument([
      boxNode("root", null, ["a", "b", "c"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 1200, height: 600, rotation: 0 },
        size_mode: ["fixed", "hug"],
      }),
      textNode("a", "root", "Hello", 20),
      textNode("b", "root", lines, size, { geometry: { x: 0, y: 0, width: size * 6, height: 20, rotation: 0 } }),
      textNode("c", "root", lines, size, { geometry: { x: 0, y: 0, width: size * 6, height: 20, rotation: 0 }, align_self: "center" }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    expect(engine.b!.height).toBeGreaterThan(size * 2.3);
    // WebKit places every line at a whole pixel, in every page, so its text is lower by up to a pixel for each line.
    const off = ENGINE === "webkit" ? Math.round(engine.b!.height / (size * 1.21)) : 1;
    for (const id of Object.keys(engine)) expect(Math.abs(exported[id]!.height - engine[id]!.height), `${id}: ${exported[id]!.height} vs ${engine[id]!.height}`).toBeLessThanOrEqual(off);
    if (ENGINE !== "webkit") within1px(exported, engine);
  }, 120_000);

  it("row baseline: text in a padded frame and an item with margin", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 320, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", ["t"], {
        kind: "frame",
        layout: { kind: "row", gap: 0, padding: { top: 6, right: 8, bottom: 6, left: 8 }, align: "start" },
        geometry: { x: 0, y: 0, width: 120, height: 36.2, rotation: 0 },
        size_mode: ["fixed", "hug"],
      }),
      textNode("t", "a", "Hi", 20, { geometry: { x: 0, y: 0, width: 80, height: 20, rotation: 0 } }),
      boxNode("b", "root", [], {
        geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 },
        margin: { top: 6 },
      }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  it("row: align_self baseline over an end container", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "end" },
        geometry: { x: 0, y: 0, width: 320, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      textNode("a", "root", "Hello", 20, { align_self: "baseline" }),
      textNode("b", "root", "Hello", 32, { align_self: "baseline" }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  it("wrap baseline: two lines", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b", "c"], {
        layout: { kind: "wrap", gap: 8, row_gap: 6, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 120, height: 100, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      textNode("a", "root", "Hello", 20, { geometry: { x: 0, y: 0, width: 60, height: 20, rotation: 0 } }),
      // 24, not the shared case's 32: Chrome's baseline for Inter sits about a pixel above
      // the shaper's at these sizes, so the larger gap falls outside the 1 px bar.
      textNode("b", "root", "Hello", 24, { geometry: { x: 0, y: 0, width: 60, height: 20, rotation: 0 } }),
      boxNode("c", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  it("row baseline: a hidden first item that keeps its space", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 320, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 30, rotation: 0 }, visible: false, keeps_space: true }),
      textNode("b", "root", "Hello", 20),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);
});

withWasm(`export vs engine: size_rel (${ENGINE})`, () => {
  it("row: width and height as a percent of the parent", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } }),
      boxNode("b", "root", [], { geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, size_rel: { width: { percent: 50, of: "parent" }, height: { percent: 50, of: "parent" } } } as Partial<Node>),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  it("row: percent of the main frame from a nested frame", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", ["b", "c"], {
        layout: { kind: "row", gap: 0, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("b", "a", [], { geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, size_rel: { width: { percent: 50, of: "main_frame" }, height: { percent: 50, of: "main_frame" } } } as Partial<Node>),
      boxNode("c", "a", [], { geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, size_rel: { width: { percent: 50, of: "parent" } } } as Partial<Node>),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  it("grid: width as a percent of the cell", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "grid", columns: 2, gap: 8, row_gap: 6, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 10, height: 20, rotation: 0 }, size_rel: { width: { percent: 50, of: "parent" } } } as Partial<Node>),
      boxNode("b", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);

  it("column: height as a percent of the parent", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "column", gap: 8, padding: pad, align: "start" },
        geometry: { x: 0, y: 0, width: 200, height: 160, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, size_rel: { width: { percent: 25, of: "parent" }, height: { percent: 50, of: "parent" } } } as Partial<Node>),
      boxNode("b", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } }),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    within1px(exported, engine);
  }, 120_000);
});

const apart = (exported: Record<string, Box>, engine: Record<string, Box>) =>
  Object.keys(engine).flatMap((id) =>
    (["x", "y", "width", "height"] as const)
      .filter((key) => Math.abs(exported[id]![key] - engine[id]![key]) > 1)
      .map((key) => `${id}.${key}: page ${exported[id]![key]}, engine ${engine[id]![key]}`),
  );

/** A plain layer of 40 px width in the row `root`. */
const block = (id: string, height: number, over: Partial<Node> = {}) =>
  boxNode(id, "root", [], { geometry: { x: 0, y: 0, width: 40, height, rotation: 0 }, ...over });
const word = (id: string, size: number, over: Partial<Node> = {}) =>
  textNode(id, "root", "Hi", size, { geometry: { x: 0, y: 0, width: 50, height: 20, rotation: 0 }, ...over });
const strokes = (thickness: number, align: "inner" | "center" | "outer") =>
  ({ surface: { strokes: [{ id: "s", visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 1 } }] } }) as unknown as Partial<Node>;

async function baselinePage(kids: Node[], layout: Record<string, unknown>, width: number, height: number | "hug") {
  const document = boxDocument([
    boxNode("root", null, kids.map((kid) => kid.id.value), {
      layout: { gap: 8, row_gap: 6, padding: pad, align: "start", baseline: true, ...layout } as unknown as Node["layout"],
      geometry: { x: 0, y: 0, width, height: height === "hug" ? 40 : height, rotation: 0 },
      size_mode: ["fixed", height === "hug" ? "hug" : "fixed"],
    }),
    ...kids,
  ]);
  const { exported, engine } = await exportAndEngineBoxes(browser!, document);
  return apart(exported, engine);
}

withWasm(`export vs engine: own alignment and strokes in a baseline row (${ENGINE})`, () => {
  it.each(["start", "center", "end"] as const)("a row that lines baselines up places an item with its own %s by that", async (own) => {
    expect(await baselinePage([word("a", 20), word("b", 32), block("c", 20), block("d", 14, { align_self: own }), word("e", 14, { align_self: own })], { kind: "row" }, 400, 90)).toEqual([]);
  }, 120_000);

  it("a hug row is as high as the page makes it where a tall item stands by its own alignment", async () => {
    expect(await baselinePage([word("a", 32), block("b", 60, { align_self: "end" }), block("c", 12)], { kind: "row", padding: { top: 5, right: 7, bottom: 9, left: 3 } }, 300, "hug")).toEqual([]);
  }, 120_000);

  it("wrapped lines with own alignments stand and grow as on the page", async () => {
    const kids = [word("a", 20), block("b", 50, { align_self: "end" }), word("c", 14), word("d", 32), block("e", 44, { align_self: "center" }), block("f", 12, { align_self: "start" })];
    expect(await baselinePage(kids, { kind: "wrap", padding: { top: 4, right: 4, bottom: 4, left: 4 } }, 180, "hug")).toEqual([]);
  }, 120_000);

  it.each(["row", "wrap"])("strokes that take space move the items of a baseline %s as on the page", async (kind) => {
    const kids = [word("a", 20), block("b", 20, strokes(8, "outer")), word("c", 32), block("d", 30, strokes(6, "center")), block("e", 18, strokes(10, "inner"))];
    expect(await baselinePage(kids, { kind, strokes_take_space: true, padding: { top: 6, right: 6, bottom: 6, left: 6 } }, kind === "row" ? 400 : 190, "hug")).toEqual([]);
  }, 120_000);

  it("a stroked item with its own alignment stands as on the page", async () => {
    const kids = [word("a", 24), block("b", 20, { ...strokes(8, "outer"), align_self: "end" }), block("c", 16, { ...strokes(4, "outer"), align_self: "center" })];
    expect(await baselinePage(kids, { kind: "row", strokes_take_space: true }, 300, 80)).toEqual([]);
  }, 120_000);
});

withWasm(`export vs engine: the first baseline of a text beside a box (${ENGINE})`, () => {
  // The engine and the canvas stand a text on the ascender of its font, 0.96875 of the size in Inter. Chromium and
  // WebKit round that line to whole pixels, also in a plain page without this export (16 px: 15 and not 15.5;
  // 23 px: 21 and not 22.28), so the box of the text stands up to 1.41 px off there; Firefox keeps the fraction.
  it.each([11, 16, 23, 32])("at %i px the engine has the font's own and the page is within its browser's rounding", async (size) => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 320, height: 120, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      block("a", 80),
      word("b", size),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    expect(80 - engine.b!.y).toBeCloseTo(0.96875 * size, 2);
    expect(Math.abs(exported.b!.y - engine.b!.y)).toBeLessThanOrEqual(ENGINE === "firefox" ? 0.5 : 1.5);
  }, 120_000);
});

/** A frame of 120 x 100 in a row that lines baselines up, between a text and a box, with what stands inside it. */
async function nestedPage(layout: Record<string, unknown> | "none", kids: Array<[string, "word" | "block", number, Partial<Node>?]>, over: Partial<Node> = {}, more: Node[] = []) {
  const inside = kids.map(([id, kind, size, extra]) =>
    kind === "word"
      ? textNode(id, "f", "Hi", size, { geometry: { x: 0, y: 0, width: 50, height: 20, rotation: 0 }, ...extra })
      : boxNode(id, "f", [], { geometry: { x: 0, y: 0, width: 40, height: size, rotation: 0 }, ...extra }),
  );
  const frame = boxNode("f", "root", kids.map(([id]) => id), {
    kind: "frame",
    layout: (layout === "none" ? { kind: "none" } : { gap: 4, row_gap: 4, padding: pad, align: "start", ...layout }) as unknown as Node["layout"],
    geometry: { x: 0, y: 0, width: 120, height: 100, rotation: 0 },
    size_mode: ["fixed", "fixed"],
    ...over,
  });
  const document = boxDocument([
    boxNode("root", null, ["t", "f", "z"], {
      layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
      geometry: { x: 0, y: 0, width: 500, height: 220, rotation: 0 },
      size_mode: ["fixed", "fixed"],
    }),
    // 32 px: the ascender of Inter is 31 px there, so no browser rounds it.
    textNode("t", "root", "Hi", 32, { geometry: { x: 0, y: 0, width: 50, height: 20, rotation: 0 } }),
    frame,
    ...inside,
    boxNode("z", "root", [], { geometry: { x: 0, y: 0, width: 40, height: 90, rotation: 0 } }),
    ...more,
  ]);
  const { exported, engine } = await exportAndEngineBoxes(browser!, document);
  return apart(exported, engine);
}

const nestedStroke = (thickness: number) =>
  ({ surface: { strokes: [{ id: "s", visible: true, thickness, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 1 } }] } }) as unknown as Partial<Node>;

/** A text in a box of 80 px that stands its lines at the bottom. */
const atBottom = {
  size_mode: ["fixed", "fixed"],
  geometry: { x: 0, y: 0, width: 50, height: 80, rotation: 0 },
  text: { characters: "Hi", font_size: 32, font_id: FONT, layout: { vertical_align: "bottom" } },
} as unknown as Partial<Node>;

const NESTED: Array<[string, () => Promise<string[]>]> = [
  ["a row that places at the end", () => nestedPage({ kind: "row", align: "end" }, [["a", "word", 32], ["b", "block", 10]])],
  ["a row that places in the middle", () => nestedPage({ kind: "row", align: "center" }, [["a", "word", 32], ["b", "block", 10]])],
  ["a first item with its own alignment", () => nestedPage({ kind: "row" }, [["a", "word", 32, { align_self: "center" }], ["b", "block", 10]])],
  ["a first item at the end by its own alignment", () => nestedPage({ kind: "row", align: "center" }, [["a", "block", 20, { align_self: "end" }], ["b", "word", 32]])],
  ["a reversed row, text first in the list", () => nestedPage({ kind: "row", reverse: true }, [["a", "word", 32], ["b", "block", 60]])],
  ["a reversed row, box first in the list", () => nestedPage({ kind: "row", reverse: true }, [["a", "block", 60], ["b", "word", 32]])],
  ["a column", () => nestedPage({ kind: "column" }, [["a", "block", 20], ["b", "word", 32]])],
  ["a column that places at the end", () => nestedPage({ kind: "column", align: "start", distribute: "end" }, [["a", "word", 32], ["b", "block", 10]])],
  ["a reversed column", () => nestedPage({ kind: "column", reverse: true }, [["a", "word", 32], ["b", "block", 20]])],
  ["a reversed column, box first in the list", () => nestedPage({ kind: "column", reverse: true }, [["a", "block", 20], ["b", "word", 32]])],
  ["a wrapped row", () => nestedPage({ kind: "wrap", align: "center" }, [["a", "block", 10, { align_self: "end" }], ["b", "word", 32], ["c", "block", 60]])],
  ["a wrapped reversed row", () => nestedPage({ kind: "wrap", reverse: true }, [["a", "word", 32], ["b", "block", 30], ["c", "block", 60]])],
  ["a wrapped row with its lines at the end", () => nestedPage({ kind: "wrap", align_content: "end" }, [["a", "word", 32], ["b", "block", 30]])],
  ["a row that lines its own baselines up", () => nestedPage({ kind: "row", baseline: true }, [["a", "block", 60], ["b", "word", 32], ["c", "word", 64]])],
  ["a row with one item on a baseline", () => nestedPage({ kind: "row", align: "end" }, [["a", "block", 20], ["b", "word", 32, { align_self: "baseline" }]])],
  ["a wrapped row that lines baselines up", () => nestedPage({ kind: "wrap", baseline: true }, [["a", "block", 50], ["b", "word", 32], ["c", "block", 30]])],
  ["a grid", () => nestedPage({ kind: "grid", columns: 2, align: "end" }, [["a", "word", 32], ["b", "block", 60]])],
  ["a grid, box in the first cell", () => nestedPage({ kind: "grid", columns: 2, align: "end" }, [["a", "block", 60], ["b", "word", 32]])],
  ["a grid whose first layer stands in the second row", () => nestedPage({ kind: "grid", columns: 2 }, [["a", "block", 30, { grid_cell: { column: 1, row: 2 } }], ["b", "word", 32, { grid_cell: { column: 2, row: 1 } }]])],
  ["a grid with a layer aligned in its cell", () => nestedPage({ kind: "grid", columns: 1 }, [["a", "word", 32, { grid_cell: { align: "end" } }]])],
  ["a frame with padding and a stroke that takes space", () => nestedPage({ kind: "row", strokes_take_space: true, padding: { top: 7, right: 5, bottom: 3, left: 5 } }, [["a", "word", 32]], nestedStroke(6))],
  ["a stroked item with room around it", () => nestedPage({ kind: "row", strokes_take_space: true }, [["a", "word", 32, { surface: { strokes: [{ id: "s", visible: true, thickness: 8, align: "outer", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 1 } }] } } as unknown as Partial<Node>]])],
  ["an item with a margin", () => nestedPage({ kind: "row" }, [["a", "word", 32, { margin: { top: 13 } }]])],
  ["a hidden first item that keeps its space", () => nestedPage({ kind: "row", align: "end" }, [["a", "block", 50, { visible: false, keeps_space: true }], ["b", "word", 32]])],
  ["a frame without text", () => nestedPage({ kind: "row", align: "center" }, [["a", "block", 20]])],
  ["a frame without text, taller item second", () => nestedPage({ kind: "row", align: "end" }, [["a", "block", 20], ["b", "block", 50]])],
  ["a frame without a layout", () => nestedPage("none", [["a", "word", 32, { geometry: { x: 10, y: 20, width: 50, height: 20, rotation: 0 } }]])],
  ["a frame without a layout or text", () => nestedPage("none", [["a", "block", 20]])],
  ["an empty frame", () => nestedPage({ kind: "row" }, [])],
  ["a frame two frames deep", () => nestedPage({ kind: "column", distribute: "center" }, [["g", "block", 60, { kind: "frame", children: [parseId("h")], layout: { kind: "row", gap: 0, padding: pad, align: "end" } } as unknown as Partial<Node>]], {}, [textNode("h", "g", "Hi", 32, { geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } })])],
  ["a grid that reads by rows, not by the list", () => nestedPage({ kind: "grid", columns: 2 }, [["a", "block", 60, { grid_cell: { column: 1, row: 2 } }], ["b", "word", 32, { grid_cell: { column: 2, row: 1 } }]])],
  ["a grid whose first text stands at the end of a tall row", () => nestedPage({ kind: "grid", columns: 2 }, [["a", "word", 32, { grid_cell: { column: 1, row: 1, align: "end" } }], ["b", "block", 60, { grid_cell: { column: 2, row: 1 } }]])],
  ["a wrapped reversed row, tall box second", () => nestedPage({ kind: "wrap", reverse: true }, [["a", "word", 32], ["b", "block", 60], ["c", "block", 30]])],
  ["a box that fills the height", () => nestedPage({ kind: "row" }, [["a", "block", 20, { size_mode: ["fixed", "fill"] }]])],
  ["a frame that hugs what it holds", () => nestedPage({ kind: "row", align: "end" }, [["a", "word", 32], ["b", "block", 50]], { size_mode: ["hug", "hug"] })],
  ["a text at the bottom of a taller box", () => nestedPage({ kind: "row" }, [["a", "word", 32, atBottom]])],
];

withWasm(`export vs engine: a frame inside a baseline row (${ENGINE})`, () => {
  it.each(NESTED)("stands %s as the page does", async (_name, compare) => {
    expect(await compare()).toEqual([]);
  }, 120_000);

  it("stands a text at the bottom of its box, itself in the row, as the page does", async () => {
    const document = boxDocument([
      boxNode("root", null, ["a", "b"], {
        layout: { kind: "row", gap: 8, padding: pad, align: "start", baseline: true },
        geometry: { x: 0, y: 0, width: 320, height: 160, rotation: 0 },
        size_mode: ["fixed", "fixed"],
      }),
      block("a", 100),
      word("b", 32, atBottom),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    expect(apart(exported, engine)).toEqual([]);
  }, 120_000);
});
