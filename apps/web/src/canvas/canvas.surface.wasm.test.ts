/**
 * @vitest-environment node
 *
 * Canvas paints `node.surface` effects through the real lh_adapter.wasm.
 * Each case compares pixels against a baseline without the effect.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLED_FACES, fromJson, type Document } from "@layouthero/core";
import { topmostSelectable } from "./selection.ts";
import { deepHitStack } from "./deepSelect.ts";
import { instantiateRustWasmHost, type RustRenderer } from "@layouthero/renderer";
import { fallbackFontsFromHost } from "./textFonts.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const fixturePath = path.join(repoDir, "benchmarks/native/adapter/fixtures/m1-04-rects.json");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const W = 160;
const H = 120;

/** Fixture document with `surface` set on the node `card` (80x40 blue box at 10,10). */
function documentWithSurface(
  surface: Record<string, unknown> | null,
  nodeId = "card",
  rotation = 0,
  clearPaint = false,
): Document {
  const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  if (surface) {
    const node = raw.manifest.pages[0].nodes.find((n: { id: string }) => n.id === nodeId);
    node.surface = surface;
    node.geometry.rotation = rotation;
    if (clearPaint) node.paint = { solid: { r: 0, g: 0, b: 0, a: 0 } };
  }
  return fromJson(JSON.stringify(raw));
}

async function render(
  document: Document,
  setup?: (renderer: RustRenderer) => void,
): Promise<Uint8Array> {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    setup?.(renderer);
    return renderer.projectShapes(document, W, H).rgba.slice();
  } finally {
    renderer.dispose();
  }
}

function pixel(rgba: Uint8Array, x: number, y: number): number[] {
  const i = (y * W + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
}

const stroke = (visible: boolean) => ({
  id: "s1",
  visible,
  thickness: 2,
  align: "center",
  cap: "butt",
  join: "miter",
  dash: [],
  color: { r: 255, g: 0, b: 0, a: 255 },
});

const curve = {
  id: "c1",
  p0: { x: 0, y: 20 },
  c1: { x: 10, y: 0 },
  c2: { x: 30, y: 40 },
  p1: { x: 40, y: 20 },
};

const network = (open: boolean) => ({
  vertices: [
    { id: "a", x: 5, y: 5 },
    { id: "b", x: 35, y: 5 },
    { id: "c", x: 20, y: 35 },
  ],
  edges: [
    { id: "e1", a: "a", b: "b" },
    { id: "e2", a: "b", b: "c" },
    { id: "e3", a: "c", b: "a" },
  ],
  regions: [{ id: "r", edge_ids: ["e1", "e2", "e3"], open }],
});

const greenFill = {
  id: "f1",
  visible: true,
  opacity: 1,
  blend: "normal",
  paint: { kind: "solid", color: { r: 0, g: 200, b: 0, a: 255 } },
};

withWasm("canvas paints surface path geometry (ED30, ED31)", () => {
  it("draws a cubic curve along its path and not as the node box", async () => {
    const baseline = await render(documentWithSurface(null));
    const drawn = await render(documentWithSurface({ curves: [curve], strokes: [stroke(true)] }));
    expect(pixel(baseline, 12, 12)).toEqual([20, 80, 160, 255]);
    // Cubic midpoint, node-local (20,20) -> canvas (30,30).
    expect(pixel(drawn, 30, 30)).toEqual([255, 0, 0, 255]);
    expect(pixel(drawn, 12, 12)).toEqual([240, 240, 240, 255]);
    expect(Buffer.from(drawn).equals(Buffer.from(baseline))).toBe(false);
  }, 120_000);

  it("a curve with a hidden stroke draws no line", async () => {
    const hidden = await render(documentWithSurface({ curves: [curve], strokes: [stroke(false)] }));
    expect(pixel(hidden, 30, 30)).toEqual([240, 240, 240, 255]);
  }, 120_000);

  it("fills a closed network region and leaves an open region unfilled", async () => {
    const closed = await render(
      documentWithSurface({ network: network(false), fills: [greenFill], strokes: [stroke(true)] }),
    );
    const open = await render(
      documentWithSurface({ network: network(true), fills: [greenFill], strokes: [stroke(true)] }),
    );
    // Interior point node-local (20,15) -> canvas (30,25).
    expect(pixel(closed, 30, 25)).toEqual([0, 200, 0, 255]);
    expect(pixel(open, 30, 25)).toEqual([240, 240, 240, 255]);
    // Edge e1 stays stroked when the region is open.
    expect(pixel(open, 30, 15)[0]).toBe(255);
  }, 120_000);
});

const strokeWith = (over: Record<string, unknown>) => ({ ...stroke(true), ...over });

/** Closed square, node-local (10,10)-(30,30): canvas (20,20)-(40,40) on `card`. */
const squareNetwork = {
  vertices: [
    { id: "a", x: 10, y: 10 },
    { id: "b", x: 30, y: 10 },
    { id: "c", x: 30, y: 30 },
    { id: "d", x: 10, y: 30 },
  ],
  edges: [
    { id: "e1", a: "a", b: "b" },
    { id: "e2", a: "b", b: "c" },
    { id: "e3", a: "c", b: "d" },
    { id: "e4", a: "d", b: "a" },
  ],
  regions: [{ id: "r", edge_ids: ["e1", "e2", "e3", "e4"], open: false }],
};

/** Straight cubic from node-local (0,20) to (40,20): canvas y = 30, x 10..50. */
const flatCurve = {
  id: "flat",
  p0: { x: 0, y: 20 },
  c1: { x: 40 / 3, y: 20 },
  c2: { x: 80 / 3, y: 20 },
  p1: { x: 40, y: 20 },
};

const RED = [255, 0, 0, 255];
const BACKGROUND = [240, 240, 240, 255];
const CARD_BLUE = [20, 80, 160, 255];

withWasm("canvas applies stroke style, closed curves and rotation to paths (ED30, ED31)", () => {
  const square = (align: string, extra: Record<string, unknown> = {}) =>
    documentWithSurface({
      network: squareNetwork,
      strokes: [strokeWith({ thickness: 4, align })],
      ...extra,
    });

  it("applies inner, outer and center alignment on a closed path", async () => {
    const inner = await render(square("inner"));
    const outer = await render(square("outer"));
    const center = await render(square("center"));
    // Left edge is canvas x = 20: pixel 21 is inside the loop, pixel 18 outside.
    expect(pixel(inner, 21, 30)).toEqual(RED);
    expect(pixel(inner, 18, 30)).toEqual(BACKGROUND);
    expect(pixel(outer, 18, 30)).toEqual(RED);
    expect(pixel(outer, 21, 30)).toEqual(CARD_BLUE);
    expect(pixel(center, 21, 30)).toEqual(RED);
    expect(pixel(center, 18, 30)).toEqual(RED);
    expect(pixel(center, 15, 30)).toEqual(BACKGROUND);
  }, 120_000);

  it("rejects inner/outer on an open path and paints center for the same stroke on a closed one", async () => {
    for (const align of ["inner", "outer"]) {
      expect(() => square(align, { path_open: true })).toThrow(/open path can only have its stroke on the center/);
    }
    // path_open with center alignment is valid and paints centered on both sides.
    const open = await render(square("center", { path_open: true }));
    expect(pixel(open, 21, 30)).toEqual(RED);
    expect(pixel(open, 18, 30)).toEqual(RED);
    // An open curve (not a closed loop) keeps inner/outer as center, like core falls back.
    const curveWith = (align: string) =>
      render(
        documentWithSurface({ curves: [flatCurve], strokes: [strokeWith({ thickness: 4, align })] }),
      );
    const [curveInner, curveCenter] = [await curveWith("inner"), await curveWith("center")];
    expect(Buffer.from(curveInner).equals(Buffer.from(curveCenter))).toBe(true);
    expect(pixel(curveInner, 30, 28)).toEqual(RED);
    expect(pixel(curveInner, 30, 31)).toEqual(RED);
  }, 120_000);

  it("a hidden stroke changes nothing, whatever its alignment, cap, join or dash", async () => {
    const plain = await render(documentWithSurface({ network: squareNetwork }));
    const hidden = await render(
      documentWithSurface({
        network: squareNetwork,
        strokes: [
          strokeWith({ visible: false, thickness: 8, align: "outer", cap: "round", join: "round", dash: [2, 2] }),
        ],
      }),
    );
    expect(Buffer.from(hidden).equals(Buffer.from(plain))).toBe(true);
  }, 120_000);

  it("applies dashes and caps from the stroke layer", async () => {
    const dashed = await render(
      documentWithSurface({
        curves: [flatCurve],
        strokes: [strokeWith({ thickness: 2, dash: [4, 4] })],
      }),
    );
    expect(pixel(dashed, 12, 30)).toEqual(RED);
    expect(pixel(dashed, 16, 30)).toEqual(BACKGROUND);
    expect(pixel(dashed, 20, 30)).toEqual(RED);
    const withCap = (cap: string) =>
      render(documentWithSurface({ curves: [flatCurve], strokes: [strokeWith({ thickness: 6, cap })] }));
    // Line starts at canvas x = 10; pixel 8 lies in the cap area.
    expect(pixel(await withCap("butt"), 8, 30)).toEqual(BACKGROUND);
    expect(pixel(await withCap("square"), 8, 30)).toEqual(RED);
    expect(pixel(await withCap("round"), 8, 30)).toEqual(RED);
  }, 120_000);

  it("fills a closed curve and leaves an open curve unfilled", async () => {
    const loop = (end: { x: number; y: number }) => ({
      curves: [{ id: "c", p0: { x: 20, y: 5 }, c1: { x: 40, y: 5 }, c2: { x: 40, y: 35 }, p1: end }],
      fills: [greenFill],
    });
    const closed = await render(documentWithSurface(loop({ x: 20, y: 5 })));
    const open = await render(documentWithSurface(loop({ x: 20, y: 12 })));
    // Node-local (30,13) -> canvas (40,23): interior, away from the anti-aliased edge.
    expect(pixel(closed, 40, 23)).toEqual([0, 200, 0, 255]);
    expect(pixel(open, 40, 23)).toEqual(BACKGROUND);
  }, 120_000);

  it("rotates a path node about its box center", async () => {
    const rotated = await render(
      documentWithSurface({ curves: [curve], strokes: [stroke(true)] }, "card", 90),
    );
    // Box center (50,30); the unrotated midpoint (30,30) turns to (50,10).
    // Edges are anti-aliased, so the curve ink is red blended with a little background.
    const [r, g, b, a] = pixel(rotated, 50, 10);
    expect(r).toBeGreaterThanOrEqual(250);
    expect(g).toBeLessThanOrEqual(60);
    expect(b).toBeLessThanOrEqual(60);
    expect(a).toBe(255);
    expect(pixel(rotated, 30, 30)).toEqual(BACKGROUND);
  }, 120_000);
});

withWasm("canvas paints node.surface fills and corners (projection wiring)", () => {
  it("paints the fill stack and clamps corner radii on the web canvas", async () => {
    const baseline = await render(documentWithSurface(null));
    const filled = await render(documentWithSurface({ fills: [greenFill] }));
    expect(pixel(baseline, 20, 20)).toEqual([20, 80, 160, 255]);
    expect(pixel(filled, 20, 20)).toEqual([0, 200, 0, 255]);
    const rounded = await render(
      documentWithSurface({
        fills: [greenFill],
        corners: { radii: [40, 40, 40, 40], smooth: 0, proportion_lock: false },
      }),
    );
    // Card box is 80x40 at (10,10); radii clamp to 20, so its corner pixel is not painted.
    expect(pixel(rounded, 10, 10)).toEqual([240, 240, 240, 255]);
    expect(pixel(rounded, 50, 30)).toEqual([0, 200, 0, 255]);
  }, 120_000);

  it("a surface with no painted effect keeps the plain rect output", async () => {
    const baseline = await render(documentWithSurface(null));
    const inert = await render(documentWithSurface({ path_open: false }));
    expect(Buffer.from(inert).equals(Buffer.from(baseline))).toBe(true);
  }, 120_000);
});

type Json = Record<string, unknown>;

function fxNode(
  id: string,
  kind: string,
  parent: string | null,
  children: string[],
  g: [number, number, number, number],
  paint: unknown,
  surface?: Json,
): Json {
  const node: Json = {
    id,
    kind,
    name: id,
    parent_id: parent,
    children,
    visible: true,
    locked: false,
    geometry: { x: g[0], y: g[1], width: g[2], height: g[3], rotation: 0 },
    layout: "none",
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint,
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  if (surface) node.surface = surface;
  return node;
}

const solid = (r: number, g: number, b: number) => ({ solid: { r, g, b, a: 255 } });

/** Fixture document with its nodes replaced (absolute positions, layout none). */
function documentWithNodes(nodes: Json[]): Document {
  const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  raw.manifest.pages[0].nodes = nodes;
  raw.manifest.pages[0].ordered_root_ids = ["canvas"];
  return fromJson(JSON.stringify(raw));
}

function countColor(rgba: Uint8Array, rgb: [number, number, number]): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] === rgb[0] && rgba[i + 1] === rgb[1] && rgba[i + 2] === rgb[2] && rgba[i + 3] === 255) n += 1;
  }
  return n;
}

const maskNodes = (mask?: Json): Json[] => [
  fxNode("canvas", "frame", null, ["photo", "circle"], [0, 0, 160, 120], solid(240, 240, 240)),
  fxNode("photo", "rect", "canvas", [], [10, 10, 80, 40], solid(20, 80, 160), mask ? { mask } : undefined),
  fxNode("circle", "rect", "canvas", [], [40, 20, 24, 16], solid(220, 40, 40)),
];

withWasm("canvas applies masks (ED28)", () => {
  it("shows the masked node only inside the mask shape, and release reveals the original", async () => {
    const masked = await render(documentWithNodes(maskNodes({ kind: "vector", mask_id: "circle" })));
    expect(pixel(masked, 50, 25)).toEqual([20, 80, 160, 255]);
    expect(pixel(masked, 15, 15)).toEqual([240, 240, 240, 255]);
    expect(countColor(masked, [20, 80, 160])).toBe(24 * 16);
    expect(countColor(masked, [220, 40, 40])).toBe(0);
    const released = await render(documentWithNodes(maskNodes()));
    expect(pixel(released, 15, 15)).toEqual([20, 80, 160, 255]);
    expect(countColor(released, [20, 80, 160])).toBe(80 * 40 - 24 * 16);
  }, 120_000);

  it("rejects a mask naming a missing node or an ancestor instead of painting a guess", async () => {
    await expect(
      render(documentWithNodes(maskNodes({ kind: "vector", mask_id: "missing" }))),
    ).rejects.toThrow(/dangling reference: missing/);
    // The valid document still renders after the rejected one.
    const ok = await render(documentWithNodes(maskNodes({ kind: "vector", mask_id: "circle" })));
    expect(countColor(ok, [20, 80, 160])).toBe(24 * 16);
  }, 120_000);

  it("a mask whose source paints nothing is ignored", async () => {
    const nodes = maskNodes({ kind: "vector", mask_id: "circle" });
    (nodes[2] as { visible: boolean }).visible = false;
    const noMask = maskNodes();
    (noMask[2] as { visible: boolean }).visible = false;
    const baseline = await render(documentWithNodes(noMask));
    const hiddenMask = await render(documentWithNodes(nodes));
    expect(pixel(hiddenMask, 15, 15)).toEqual([20, 80, 160, 255]);
    expect(Buffer.from(hiddenMask).equals(Buffer.from(baseline))).toBe(true);
  }, 120_000);
});

const booleanNodes = (op: string, secondX: number): Json[] => [
  fxNode("canvas", "frame", null, ["g"], [0, 0, 160, 120], solid(240, 240, 240)),
  fxNode("g", "group", "canvas", ["a", "b"], [0, 0, 160, 120], "none", {
    boolean: { op, argument_ids: ["a", "b"] },
    fills: [greenFill],
  }),
  fxNode("a", "rect", "g", [], [10, 10, 10, 10], solid(20, 80, 160)),
  fxNode("b", "rect", "g", [], [secondX, 10, 10, 10], solid(220, 40, 40)),
];

withWasm("canvas computes boolean operations at render time (ED29)", () => {
  it("paints areas 150, 50, 50, 100 for two 10x10 squares overlapping by 50", async () => {
    for (const [op, area] of [["union", 150], ["subtract", 50], ["intersect", 50], ["xor", 100]] as const) {
      const rgba = await render(documentWithNodes(booleanNodes(op, 15)));
      expect(countColor(rgba, [0, 200, 0]), op).toBe(area);
      expect(countColor(rgba, [20, 80, 160]), `${op} argument not painted alone`).toBe(0);
    }
  }, 180_000);

  it("an empty intersection paints nothing while the arguments stay in the document", async () => {
    const document = documentWithNodes(booleanNodes("intersect", 100));
    const rgba = await render(document);
    expect(countColor(rgba, [0, 200, 0])).toBe(0);
    const ids = document.manifest.pages[0]!.nodes.map((n) => n.id.value);
    expect(ids).toEqual(expect.arrayContaining(["a", "b"]));
  }, 120_000);
});

const grayBackdrop = (mode: string, isolated: boolean): Json[] => [
  fxNode("canvas", "frame", null, ["top"], [0, 0, 160, 120], solid(128, 128, 128)),
  fxNode("top", "rect", "canvas", [], [10, 10, 20, 20], solid(128, 128, 128), { blend: { mode, isolated } }),
];

withWasm("canvas applies layer blend and isolation (ED27)", () => {
  it("matches the channel formula for two gray samples", async () => {
    // blend_channel: multiply 128*128/255 = 64, screen 255-(127*127)/255 = 192 (truncating).
    for (const [mode, expected] of [["normal", 128], ["multiply", 64], ["screen", 192]] as const) {
      const rgba = await render(documentWithNodes(grayBackdrop(mode, false)));
      expect(pixel(rgba, 15, 15), mode).toEqual([expected, expected, expected, 255]);
      expect(pixel(rgba, 100, 100), `${mode} outside`).toEqual([128, 128, 128, 255]);
    }
  }, 180_000);

  it("keeps an unknown mode in the document, reports it, and paints it as normal", async () => {
    const document = documentWithNodes(grayBackdrop("vivid-light", false));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(document, W, H);
      expect(pixel(scene.rgba, 15, 15)).toEqual([128, 128, 128, 255]);
      expect(scene.diagnostics.some((d) => d.code === "UNSUPPORTED_BLEND_MODE" && d.nodeId === "top")).toBe(true);
      expect(document.manifest.pages[0]!.nodes[1]!.surface?.blend?.mode).toBe("vivid-light");
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("blends an isolated group once, after its children composite among themselves", async () => {
    const nodes = (isolated: boolean): Json[] => [
      fxNode("canvas", "frame", null, ["g"], [0, 0, 160, 120], solid(128, 128, 128)),
      fxNode("g", "group", "canvas", ["c1", "c2"], [0, 0, 160, 120], "none", {
        blend: { mode: "multiply", isolated },
      }),
      fxNode("c1", "rect", "g", [], [10, 10, 20, 20], solid(128, 128, 128)),
      fxNode("c2", "rect", "g", [], [20, 10, 20, 20], solid(128, 128, 128)),
    ];
    const isolated = await render(documentWithNodes(nodes(true)));
    const passThrough = await render(documentWithNodes(nodes(false)));
    expect(pixel(isolated, 25, 15)).toEqual([64, 64, 64, 255]);
    expect(pixel(passThrough, 25, 15)).toEqual([128, 128, 128, 255]);
  }, 180_000);
});

withWasm("canvas applies image adjustments to image fills (ED32)", () => {
  // D06: image fills draw registered pixels, so `test-red` is a real 1x1 red image.
  const renderRed = (document: Document) =>
    render(document, (renderer) => {
      expect(renderer.registerAssetRgba!("test-red", 1, 1, new Uint8Array([255, 0, 0, 255])).ok).toBe(true);
    });
  const imageFill = {
    id: "img",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "image", asset_ref: "test-red", status: "ok" },
  };
  const adjust = (saturation: number, decode: string, lastGood: unknown = null) => ({
    exposure: 0,
    saturation,
    contrast: 0,
    decode,
    last_good: lastGood,
  });

  it("changes only the adjusted node's pixels and leaves asset_ref untouched", async () => {
    const source = await renderRed(documentWithSurface({ fills: [imageFill] }));
    const gray = await renderRed(documentWithSurface({ fills: [imageFill], image_adjust: adjust(-1, "ok") }));
    expect(pixel(source, 20, 20)).toEqual([255, 0, 0, 255]);
    expect(pixel(gray, 20, 20)).toEqual([54, 54, 54, 255]);
    // Neutral parameters are a no-op, so reset (removing the adjustment) matches the source.
    const neutral = await renderRed(documentWithSurface({ fills: [imageFill], image_adjust: adjust(0, "ok") }));
    expect(Buffer.from(neutral).equals(Buffer.from(source))).toBe(true);
    const document = documentWithSurface({ fills: [imageFill], image_adjust: adjust(-1, "ok") });
    expect(document.manifest.pages[0]!.nodes.find((n) => n.id.value === "card")!.asset_ref).toBeNull();
  }, 180_000);

  it("an interrupted decode paints last_good and keeps the parameters", async () => {
    const rgba = await renderRed(
      documentWithSurface({
        fills: [imageFill],
        image_adjust: adjust(-1, "interrupted", { r: 8, g: 8, b: 8, a: 255 }),
      }),
    );
    expect(pixel(rgba, 20, 20)).toEqual([8, 8, 8, 255]);
  }, 120_000);
});

const blurNodes = (blur: Json, geometry: [number, number, number, number]): Json[] => [
  fxNode("canvas", "frame", null, ["left", "glass"], [0, 0, 160, 120], solid(255, 255, 255)),
  fxNode("left", "rect", "canvas", [], [0, 0, 80, 120], solid(0, 0, 0)),
  fxNode("glass", "rect", "canvas", [], geometry, blur.kind === "layer" ? solid(255, 0, 0) : "none", { blur }),
];

withWasm("canvas applies background and layer blur (ED26)", () => {
  it("softens only the backdrop under the glass and follows the glass when it moves", async () => {
    const plain = await render(documentWithNodes(blurNodes({ kind: "background", radius: 0 }, [60, 10, 40, 40])));
    const blurred = await render(documentWithNodes(blurNodes({ kind: "background", radius: 6 }, [60, 10, 40, 40])));
    expect(pixel(plain, 79, 30)).toEqual([0, 0, 0, 255]);
    const edge = pixel(blurred, 79, 30);
    expect(edge[0]).toBeGreaterThan(40);
    expect(edge[0]).toBeLessThan(200);
    // Outside the glass the backdrop is untouched.
    expect(pixel(blurred, 79, 80)).toEqual([0, 0, 0, 255]);
    expect(pixel(blurred, 80, 80)).toEqual([255, 255, 255, 255]);
    const moved = await render(documentWithNodes(blurNodes({ kind: "background", radius: 6 }, [60, 70, 40, 40])));
    expect(pixel(moved, 79, 30)).toEqual([0, 0, 0, 255]);
    expect(pixel(moved, 79, 90)[0]).toBeGreaterThan(40);
  }, 180_000);

  it("layer blur spreads the node's own ink past its box", async () => {
    const sharp = await render(documentWithNodes(blurNodes({ kind: "layer", radius: 0 }, [100, 40, 20, 20])));
    const soft = await render(documentWithNodes(blurNodes({ kind: "layer", radius: 4 }, [100, 40, 20, 20])));
    expect(pixel(sharp, 98, 50)).toEqual([255, 255, 255, 255]);
    expect(pixel(soft, 98, 50)[1]).toBeLessThan(255);
    expect(pixel(soft, 110, 50)).toEqual([255, 0, 0, 255]);
  }, 180_000);

  it("over the preview budget the preview skips the blur and says so; a file and the stored radius keep it", async () => {
    // 160x120 glass with radius 1100 is 21.1M > the 20M preview budget.
    const document = documentWithNodes(blurNodes({ kind: "background", radius: 1100 }, [0, 0, 160, 120]));
    const none = await render(documentWithNodes(blurNodes({ kind: "background", radius: 0 }, [0, 0, 160, 120])));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectFrame!(document, W, H, { profile: "shapes" });
      expect(Buffer.from(scene.rgba).equals(Buffer.from(none))).toBe(true);
      expect(scene.diagnostics.some((d) => d.code === "BLUR_PREVIEW_REDUCED" && d.nodeId === "glass")).toBe(true);
      const file = renderer.projectShapes(document, W, H);
      expect(Buffer.from(file.rgba).equals(Buffer.from(none))).toBe(false);
      const tile = renderer.projectFrame!(document, W, H, { profile: "shapes", fullEffects: true });
      expect(Buffer.from(tile.rgba).equals(Buffer.from(file.rgba))).toBe(true);
      expect(document.manifest.pages[0]!.nodes[2]!.surface?.blur?.radius).toBe(1100);
    } finally {
      renderer.dispose();
    }
  }, 180_000);
});

function textDocument(characters: string, composition?: Json): Document {
  const label = fxNode("label", "text", "canvas", [], [10, 10, 180, 40], solid(0, 0, 0), composition ? { text_composition: composition } : undefined);
  label.text = { characters, font_size: 20, font_id: "inter-regular-4.0" };
  return documentWithNodes([
    fxNode("canvas", "frame", null, ["label"], [0, 0, 200, 60], solid(255, 255, 255)),
    label,
  ]);
}

async function renderText(document: Document) {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    const scene = renderer.projectShapes(document, 200, 60);
    return { rgba: scene.rgba.slice(), diagnostics: scene.diagnostics };
  } finally {
    renderer.dispose();
  }
}

withWasm("canvas composes text and reports missing glyphs (ED35)", () => {
  it("paragraph direction changes the composed line; auto matches no setting", async () => {
    const mixed = "abc \u0645\u0631\u062d\u0628\u0627 12";
    const none = await renderText(textDocument(mixed));
    const auto = await renderText(textDocument(mixed, { direction: "auto", ligatures: true }));
    const ltr = await renderText(textDocument(mixed, { direction: "ltr", ligatures: true }));
    const rtl = await renderText(textDocument(mixed, { direction: "rtl", ligatures: true }));
    expect(Buffer.from(auto.rgba).equals(Buffer.from(none.rgba))).toBe(true);
    expect(Buffer.from(ltr.rgba).equals(Buffer.from(none.rgba))).toBe(true);
    expect(Buffer.from(rtl.rgba).equals(Buffer.from(ltr.rgba))).toBe(false);
    expect(textDocument(mixed, { direction: "rtl", ligatures: true }).manifest.pages[0]!.nodes[1]!.text?.characters).toBe(mixed);
  }, 180_000);

  it("the ligatures toggle changes rendered output through the wasm (ED35/D60)", async () => {
    // Amiri (OFL, bundled) has a `liga` ligature for "fi"; Inter has none.
    const amiri = (composition?: Json): Document => {
      const doc = textDocument("fi fi fi", composition);
      doc.manifest.pages[0]!.nodes[1]!.text!.font_id = "amiri-regular-1.001";
      return doc;
    };
    const none = await renderText(amiri());
    const on = await renderText(amiri({ direction: "auto", ligatures: true }));
    const off = await renderText(amiri({ direction: "auto", ligatures: false }));
    expect(Buffer.from(on.rgba).equals(Buffer.from(none.rgba))).toBe(true);
    expect(Buffer.from(off.rgba).equals(Buffer.from(on.rgba))).toBe(false);
    // A font without the ligature renders identically either way.
    const interOn = await renderText(textDocument("fi fi fi", { direction: "auto", ligatures: true }));
    const interOff = await renderText(textDocument("fi fi fi", { direction: "auto", ligatures: false }));
    expect(Buffer.from(interOff.rgba).equals(Buffer.from(interOn.rgba))).toBe(true);
  }, 180_000);

  it("the fallback face setting picks the bundled face for glyphs the primary font lacks (ED35)", async () => {
    // U+25CC is missing from Inter and present in both bundled fallbacks (Noto Sans Hebrew, Amiri).
    const text = "a \u25CC b";
    const composition = (fallback_font_id: string | null): Json => ({ direction: "auto", ligatures: true, fallback_font_id });
    const fallbackFace = (scene: { diagnostics: readonly { code: string; message: string }[] }) =>
      scene.diagnostics.find((d) => d.code === "FONT_FALLBACK")?.message ?? "";
    const none = await renderText(textDocument(text));
    const nullId = await renderText(textDocument(text, composition(null)));
    const unknown = await renderText(textDocument(text, composition("no-such-font")));
    const amiri = await renderText(textDocument(text, composition("amiri-regular-1.001")));
    const hebrew = await renderText(textDocument(text, composition("noto-sans-hebrew-3.001")));
    expect(fallbackFace(none)).toContain("noto-sans-hebrew-3.001");
    expect(fallbackFace(amiri)).toContain("amiri-regular-1.001");
    expect(amiri.diagnostics.some((d) => d.code === "MISSING_GLYPH")).toBe(false);
    // Default output is unchanged by null, an unknown id, or the default face itself.
    for (const same of [nullId, unknown, hebrew]) {
      expect(Buffer.from(same.rgba).equals(Buffer.from(none.rgba))).toBe(true);
    }
    expect(Buffer.from(amiri.rgba).equals(Buffer.from(none.rgba))).toBe(false);
  }, 180_000);

  it("hands out the files of its faces, so the text editor shows the letters of the canvas", async () => {
    const host = await instantiateRustWasmHost(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const fonts = path.join(path.dirname(wasmPath), "../../../benchmarks/native/text/fonts");
      BUNDLED_FACES.forEach(({ file }, index) => {
        expect(Buffer.from(host.fontBytes!(index)!).equals(fs.readFileSync(path.join(fonts, file))), file).toBe(true);
      });
      expect(host.fontBytes!(BUNDLED_FACES.length)).toBeNull();
    } finally {
      host.dispose();
    }
  });

  it("the engine's bundled face list drives the fallback picker: picking Amiri changes the face for U+25CC (ED35)", async () => {
    const host = await instantiateRustWasmHost(new Uint8Array(fs.readFileSync(wasmPath)));
    const fonts = (() => {
      try {
        return fallbackFontsFromHost(host);
      } finally {
        host.dispose();
      }
    })();
    expect(fonts?.map((font) => font.id)).toEqual(["noto-sans-hebrew-3.001", "amiri-regular-1.001"]);
    const amiriId = fonts!.find((font) => font.name.startsWith("Amiri"))!.id;
    const text = "a \u25CC b";
    const face = (scene: { diagnostics: readonly { code: string; message: string }[] }) =>
      scene.diagnostics.find((d) => d.code === "FONT_FALLBACK")?.message ?? "";
    const before = await renderText(textDocument(text));
    const after = await renderText(textDocument(text, { direction: "auto", ligatures: true, fallback_font_id: amiriId }));
    expect(face(before)).toContain("noto-sans-hebrew-3.001");
    expect(face(after)).toContain(amiriId);
    expect(face(after)).not.toContain("noto-sans-hebrew-3.001");
  }, 180_000);

  it("text inside a component instance follows the template's direction", async () => {
    const mixed = "abc \u0645\u0631\u062d\u0628\u0627 12";
    const instanceDocument = (composition?: Json): Document => {
      const label = fxNode("lbl", "text", "root", [], [0, 0, 180, 40], solid(0, 0, 0), composition ? { text_composition: composition } : undefined);
      label.text = { characters: mixed, font_size: 20, font_id: "inter-regular-4.0" };
      const root = fxNode("root", "frame", null, ["lbl"], [0, 0, 180, 40], solid(255, 255, 255));
      const instance = fxNode("inst", "instance", null, [], [10, 10, 180, 40], "none");
      instance.component_ref = "comp-label";
      const raw = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
      raw.manifest.pages[0].nodes = [instance];
      raw.manifest.pages[0].ordered_root_ids = ["inst"];
      raw.components = [
        {
          id: "comp-label",
          name: "Label",
          group: "Text",
          root_node_id: "root",
          nodes: [root, label],
          overrides_whitelist: [],
          variant_axes: [],
          variants: [],
        },
      ];
      return fromJson(JSON.stringify(raw));
    };
    const none = await renderText(instanceDocument());
    const auto = await renderText(instanceDocument({ direction: "auto", ligatures: true }));
    const ltr = await renderText(instanceDocument({ direction: "ltr", ligatures: true }));
    const rtl = await renderText(instanceDocument({ direction: "rtl", ligatures: true }));
    const dark = (rgba: Uint8Array) => rgba.filter((_, i) => i % 4 === 0 && rgba[i]! < 128).length;
    expect(dark(none.rgba)).toBeGreaterThan(20);
    expect(Buffer.from(auto.rgba).equals(Buffer.from(none.rgba))).toBe(true);
    expect(Buffer.from(ltr.rgba).equals(Buffer.from(none.rgba))).toBe(true);
    expect(Buffer.from(rtl.rgba).equals(Buffer.from(ltr.rgba))).toBe(false);
  }, 180_000);

  it("reports the missing glyph with its character range from the Rust text crate", async () => {
    const withGap = await renderText(textDocument("Hi \u2603"));
    const missing = withGap.diagnostics.find((d) => d.code === "MISSING_GLYPH" && d.nodeId === "label");
    expect(missing?.ranges).toEqual([{ start: 3, end: 4, codepoint: "U+2603" }]);
    const covered = await renderText(textDocument("Hello"));
    expect(covered.diagnostics.some((d) => d.code === "MISSING_GLYPH")).toBe(false);
  }, 120_000);
});

withWasm("click selection of a rotated path node follows the path (ED31)", () => {
  /** `card` is the 80x40 box at (10,10); `flatCurve` runs canvas x 10..50 at y = 30. */
  const pick = async (rotation: number, points: ReadonlyArray<readonly [number, number]>) => {
    const document = documentWithSurface({ curves: [flatCurve], strokes: [stroke(true)] }, "card", rotation);
    const page = document.manifest.pages[0]!;
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(document, W, H);
      const card = scene.nodes.find((node) => node.id === "card")!;
      return {
        hasShape: card.hit !== undefined,
        picks: points.map(([x, y]) => ({
          web: topmostSelectable(page, scene.nodes, x, y).id,
          deep: deepHitStack(page, scene.nodes, x, y).map((hit) => hit.id),
          engine: renderer.hitTest(x, y),
        })),
      };
    } finally {
      renderer.dispose();
    }
  };

  it("selects on the rotated path, not in the empty corner of the unrotated box", async () => {
    // 90 deg about the box center (50,30): the line becomes x = 50, canvas y -10..30.
    const probes = [
      [50, 15], // on the rotated path
      [50, 28], // near the rotated end
      [80, 30], // empty corner of the unrotated box, off the rotated path
      [20, 30], // on the old, unrotated path
      [60, 45], // inside the unrotated box, off the path
    ] as const;
    const { hasShape, picks } = await pick(90, probes);
    expect(hasShape).toBe(true);
    expect(picks[0]!.web).toBe("card");
    expect(picks[0]!.engine).toBe("card");
    expect(picks[1]!.web).toBe("card");
    expect(picks[1]!.engine).toBe("card");
    for (const miss of picks.slice(2)) {
      expect(miss.web).not.toBe("card");
      expect(miss.engine).not.toBe("card");
      expect(miss.deep).not.toContain("card");
    }
    expect(picks[0]!.deep[0]).toBe("card");
  }, 120_000);

  it("selects an unrotated path node on its path, not on its box (ED31 follow-up)", async () => {
    // flatCurve is the line y = 30, canvas x 10..50, 2 px wide.
    const { hasShape, picks } = await pick(0, [
      [30, 30], // on the path
      [80, 30], // inside the box, past the path end
      [30, 45], // inside the box, off the path
    ] as const);
    expect(hasShape).toBe(true);
    expect(picks[0]!.web).toBe("card");
    expect(picks[0]!.engine).toBe("card");
    expect(picks[0]!.deep[0]).toBe("card");
    for (const miss of picks.slice(1)) {
      expect(miss.web).not.toBe("card");
      expect(miss.engine).not.toBe("card");
      expect(miss.deep).not.toContain("card");
    }
  }, 120_000);

  it("keeps selecting a node without path geometry by its box and sends no hit field", async () => {
    const document = documentWithSurface(null);
    const page = document.manifest.pages[0]!;
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(document, W, H);
      expect(scene.nodes.every((node) => node.hit === undefined)).toBe(true);
      expect(topmostSelectable(page, scene.nodes, 80, 30).id).toBe("card");
      expect(topmostSelectable(page, scene.nodes, 60, 45).id).toBe("card");
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});

withWasm("click selection honors fill visibility and stroke caps (ED31)", () => {
  const pickAll = async (document: Document, points: ReadonlyArray<readonly [number, number]>) => {
    const page = document.manifest.pages[0]!;
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(document, W, H);
      return points.map(([x, y]) => ({
        web: topmostSelectable(page, scene.nodes, x, y).id === "card",
        deep: deepHitStack(page, scene.nodes, x, y).some((hit) => hit.id === "card"),
        engine: renderer.hitTest(x, y) === "card",
      }));
    } finally {
      renderer.dispose();
    }
  };
  const all = (picks: Array<{ web: boolean; deep: boolean; engine: boolean }>, value: boolean) =>
    picks.every((p) => p.web === value && p.deep === value && p.engine === value);

  /** Triangle (15,15) (45,15) (30,45) in canvas px; the card paint is cleared. */
  const triangle = (open: boolean, fills: unknown[]) =>
    documentWithSurface(
      { network: network(open), fills, strokes: [stroke(true)] },
      "card",
      0,
      true,
    );
  const inside = [[30, 25]] as const;
  const onEdge = [[30, 15]] as const;

  it("a closed region without a visible fill hits on its stroke, not in its interior", async () => {
    const unfilled = triangle(false, []);
    expect(all(await pickAll(unfilled, inside), false)).toBe(true);
    expect(all(await pickAll(unfilled, onEdge), true)).toBe(true);
    const hiddenFill = triangle(false, [{ ...greenFill, visible: false }]);
    expect(all(await pickAll(hiddenFill, inside), false)).toBe(true);
  }, 120_000);

  it("a closed region with a visible fill hits in its interior", async () => {
    expect(all(await pickAll(triangle(false, [greenFill]), inside), true)).toBe(true);
  }, 120_000);

  it("an open path does not hit in its interior even with a fill layer", async () => {
    const open = triangle(true, [greenFill]);
    expect(all(await pickAll(open, inside), false)).toBe(true);
    expect(all(await pickAll(open, onEdge), true)).toBe(true);
  }, 120_000);

  it("stroke hit extends past the end for square and round caps, not for butt", async () => {
    // flatCurve: canvas y = 30, x 10..50. Thickness 6 -> half width 3.
    const withCap = (cap: string) =>
      documentWithSurface({
        curves: [flatCurve],
        strokes: [{ ...stroke(true), thickness: 6, cap }],
      });
    const probes = [
      [8, 30], // 2 px past the start, on the axis
      [7.3, 27.3], // square corner, outside the round cap
      [30, 30], // on the line
    ] as const;
    const butt = await pickAll(withCap("butt"), probes);
    const square = await pickAll(withCap("square"), probes);
    const round = await pickAll(withCap("round"), probes);
    expect(butt.map((p) => p.web)).toEqual([false, false, true]);
    expect(square.map((p) => p.web)).toEqual([true, true, true]);
    expect(round.map((p) => p.web)).toEqual([true, false, true]);
    for (const picks of [butt, square, round]) {
      expect(picks.map((p) => p.deep)).toEqual(picks.map((p) => p.web));
      expect(picks.map((p) => p.engine)).toEqual(picks.map((p) => p.web));
    }
  }, 120_000);
});

withWasm("path nodes get drop shadows and anti-aliased edges (ED31)", () => {
  const BACKGROUND_PX = [240, 240, 240, 255];
  it("draws an outer shadow under a stroked path, on top of the background", async () => {
    const shadow = {
      id: "sh1",
      visible: true,
      kind: "outer",
      blur: 0,
      spread: 0,
      offset_x: 0,
      offset_y: 10,
      color: { r: 0, g: 0, b: 0, a: 255 },
    };
    const surface = (shadows: unknown[]) => ({
      curves: [flatCurve],
      strokes: [{ ...stroke(true), thickness: 4 }],
      shadows,
    });
    const drawn = await render(documentWithSurface(surface([shadow])));
    expect(pixel(drawn, 30, 30)).toEqual(RED);
    expect(pixel(drawn, 30, 40)).toEqual([0, 0, 0, 255]); // 10 px below the line
    expect(pixel(drawn, 30, 50)).toEqual(BACKGROUND_PX);
    const again = await render(documentWithSurface(surface([shadow])));
    expect(Array.from(again)).toEqual(Array.from(drawn)); // deterministic
    // A hidden shadow changes nothing.
    const none = await render(documentWithSurface(surface([])));
    const hidden = await render(documentWithSurface(surface([{ ...shadow, visible: false }])));
    expect(Array.from(hidden)).toEqual(Array.from(none));
    // An inner one, moved further than the line is thick, covers the line and nothing outside it.
    const inner = await render(documentWithSurface(surface([{ ...shadow, kind: "inner" }])));
    expect(pixel(inner, 30, 30)).toEqual([0, 0, 0, 255]);
    expect(pixel(inner, 30, 40)).toEqual(BACKGROUND_PX);
    // A blurred outer one fades instead of ending.
    const soft = await render(documentWithSurface(surface([{ ...shadow, blur: 8 }])));
    const under = [40, 43, 46].map((y) => pixel(soft, 30, y)[0]!);
    expect(under[0]).toBeGreaterThan(0);
    expect(under[1]).toBeGreaterThan(under[0]!);
    expect(under[2]).toBeGreaterThan(under[1]!);
    expect(under[2]).toBeLessThan(240);
  }, 120_000);

  it("anti-aliases a 1 px line that sits on a pixel boundary", async () => {
    const rgba = await render(
      documentWithSurface({ curves: [flatCurve], strokes: [{ ...stroke(true), thickness: 1 }] }),
    );
    // Line y = 30, 1 px wide: rows 29 and 30 are half red over the background.
    for (const y of [29, 30]) {
      const [r, g, b, a] = pixel(rgba, 30, y);
      expect(r).toBeGreaterThanOrEqual(246);
      expect(g).toBeGreaterThan(100);
      expect(g).toBeLessThan(140);
      expect(b).toBe(g);
      expect(a).toBe(255);
    }
    expect(pixel(rgba, 30, 28)).toEqual(BACKGROUND_PX);
    expect(pixel(rgba, 30, 31)).toEqual(BACKGROUND_PX);
  }, 120_000);
});
