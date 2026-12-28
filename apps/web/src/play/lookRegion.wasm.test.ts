/**
 * @vitest-environment node
 *
 * A look redraws only the part that changed: the base picture with the region drawn for the look
 * laid over it must equal the whole frame drawn anew for the look, pixel for pixel. The frame has
 * a shadow on the look, a layer above the control, a background blur beside it, a state larger
 * than rest that moves its neighbour, and rounded corners.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Component, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng, type ExportAssetInput } from "../export/exportAreas.ts";
import { words } from "../test/realDoc.ts";
import { decodePng } from "../export/png.test.util.ts";
import { drawFrameAtWidth, drawLookRegion, lookMemory, rasterizeFrame, wholeCssStep, type LookPicture } from "./framePreview.ts";
import { syncRendererAssets } from "../canvas/rendererAssets.ts";
import { applyControlLooks, controlKey, controlsOfFrame } from "./controls.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const id = (value: string) => parseId(value);

const layer = (value: string, kind: Node["kind"], parent: string | null, children: string[], extra: Partial<Node> = {}): Node => ({
  id: id(value),
  kind,
  name: value,
  parent_id: parent === null ? null : id(parent),
  children: children.map(id),
  visible: true,
  locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [10000, 10000],
  paint: { kind: "none" },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
  ...extra,
});

const stroke = { id: "s1", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 23, g: 37, b: 84, a: 255 } };

const buttonMember = (key: string, width: number, fill: [number, number, number], hover: boolean): Component => ({
  id: id(key),
  name: key,
  root_node_id: id(`${key}-root`),
  nodes: [
    layer(`${key}-root`, "frame", null, [], {
      geometry: { x: 0, y: 0, width, height: 56, rotation: 0 },
      paint: {
        kind: "solid",
        r: fill[0],
        g: fill[1],
        b: fill[2],
        a: 255,
      },
      surface: {
        strokes: [stroke],
        ...(hover ? { shadows: [{ id: "sh1", visible: true, kind: "outer" as const, blur: 10, spread: 2, offset_x: 0, offset_y: 6, color: { r: 15, g: 23, b: 42, a: 90 } }] } : {}),
      },
    }),
  ],
  overrides_whitelist: [],
});

function fixture(): Document {
  const frame = layer("screen", "frame", null, ["ctl", "neighbour", "veil", "blurred"], {
    geometry: { x: 0, y: 0, width: 420, height: 300, rotation: 0 },
    layout: { kind: "row", gap: 8, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" },
    paint: { kind: "solid", r: 248, g: 250, b: 252, a: 255, corners: { radii: [12, 12, 12, 12] } },
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: id("doc"),
      project_id: id("project"),
      title: "Look region",
      created_at: "0",
      updated_at: "0",
      active_branch: null,
      revision: 1,
      pages: [
        {
          id: id("page"),
          name: "Page",
          nodes: [
            frame,
            layer("ctl", "instance", "screen", [], { component_ref: id("btn-default"), geometry: { x: 0, y: 0, width: 120, height: 56, rotation: 0 } }),
            layer("neighbour", "rect", "screen", [], { geometry: { x: 0, y: 0, width: 80, height: 56, rotation: 0 }, paint: { kind: "solid", r: 226, g: 232, b: 240, a: 255 } }),
            // A layer above the control, overlapping its top right: it does not move, the region draws it.
            layer("veil", "rect", "screen", [], { geometry: { x: 90, y: 10, width: 60, height: 30, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 128 } }),
            // A background blur beside the control, sampling the pixels behind it.
            layer("blurred", "rect", "screen", [], {
              geometry: { x: 150, y: 10, width: 50, height: 56, rotation: 0 },
              paint: { kind: "solid", r: 203, g: 213, b: 225, a: 255 },
              surface: { blur: { kind: "background", radius: 6 } },
            }),
          ],
          ordered_root_ids: [id("screen")],
        },
      ],
    },
    tokens: [],
    components: [buttonMember("btn-default", 120, [37, 99, 235], false), buttonMember("btn-hover", 160, [29, 78, 216], true)],
    component_sets: [
      {
        id: id("buttons"),
        name: "Button",
        axes: [{ name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }],
        members: [
          { component_id: id("btn-default"), values: ["Default"] },
          { component_id: id("btn-hover"), values: ["Hover"] },
        ],
      },
    ],
  };
}

async function drawFull(renderer: RustRenderer, document: Document, change?: (doc: Document) => Document): Promise<Uint8Array> {
  const doc = change ? change(document) : document;
  const withArea: Document = {
    ...doc,
    manifest: {
      ...doc.manifest,
      pages: doc.manifest.pages.map((entry) => ({ ...entry, export_areas: [{ id: id("area"), name: "Screen", rect: { x: 0, y: 0, width: 420, height: 300 } }] })),
    },
  };
  const result = await exportAreasToPng({ document: withArea, pageId: "page", scale: 1, renderer });
  if (!result.ok) throw new Error(result.error);
  return result.files[0]!.bytes;
}

withWasm("drawLookRegion equals a whole-frame draw of the look", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }, 120_000);
  afterAll(() => renderer?.dispose());

  it("composites the region over the rest picture", async () => {
    const document = fixture();
    const base = decodePng(await drawFull(renderer, document));
    const look = decodePng(
      await drawFull(renderer, document, (doc) => applyControlLooks(doc, [{ instanceId: "ctl", path: [], componentId: "btn-hover" }]).document),
    );
    const region = await drawLookRegion({
      document,
      frameId: "screen",
      renderer,
      looks: { "ctl/": "btn-hover" },
      variants: {},
      shownWidth: 420,
    });
    expect(region).not.toBeNull();
    expect(region!.width * region!.height).toBeLessThan(420 * 300);
    const regionPng = decodePng(new Uint8Array(Buffer.from(region!.src.split(",")[1]!, "base64")));
    expect(regionPng.width).toBe(region!.width);
    expect(regionPng.height).toBe(region!.height);
    const composited = new Uint8Array(base.rgba);
    for (let row = 0; row < regionPng.height; row += 1) {
      const source = row * regionPng.width * 4;
      const target = ((region!.y + row) * base.width + region!.x) * 4;
      composited.set(regionPng.rgba.subarray(source, source + regionPng.width * 4), target);
    }
    const mismatches: number[] = [];
    for (let at = 0; at < composited.length; at += 4) {
      if (composited[at] !== look.rgba[at] || composited[at + 1] !== look.rgba[at + 1] || composited[at + 2] !== look.rgba[at + 2] || composited[at + 3] !== look.rgba[at + 3]) {
        if (mismatches.length < 5) mismatches.push(at / 4);
      }
    }
    expect(mismatches, `first mismatched pixels at ${mismatches.join(", ")}`).toEqual([]);
  }, 180_000);

  it("returns nothing when there are no looks", async () => {
    await expect(drawLookRegion({ document: fixture(), frameId: "screen", renderer, looks: {}, variants: {}, shownWidth: 420 })).resolves.toBeNull();
  });

  /** A frame of `width` by `height` holding one button that fills `fraction` of it. */
  const bigFixture = (width: number, height: number, fraction: number): Document => {
    const button = layer("ctl", "instance", "screen", [], {
      component_ref: id("btn-default"),
      geometry: { x: 0, y: 0, width: Math.round(width * fraction), height: Math.round(height * fraction), rotation: 0 },
    });
    return {
      manifest: {
        format_version: FORMAT_VERSION,
        document_id: id("doc"),
        project_id: id("project"),
        title: "Big look",
        created_at: "0",
        updated_at: "0",
        active_branch: null,
        revision: 1,
        pages: [
          {
            id: id("page"),
            name: "Page",
            nodes: [
              layer("screen", "frame", null, ["ctl"], {
                geometry: { x: 0, y: 0, width, height, rotation: 0 },
                paint: { kind: "solid", r: 248, g: 250, b: 252, a: 255 },
              }),
              button,
            ],
            ordered_root_ids: [id("screen")],
          },
        ],
      },
      tokens: [],
      components: [buttonMember("btn-default", Math.round(width * fraction), [37, 99, 235], false), buttonMember("btn-hover", Math.round(width * fraction), [29, 78, 216], true)],
      component_sets: [
        {
          id: id("buttons"),
          name: "Button",
          axes: [{ name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }],
          members: [
            { component_id: id("btn-default"), values: ["Default"] },
            { component_id: id("btn-hover"), values: ["Hover"] },
          ],
        },
      ],
    };
  };

  const drawBigFull = async (document: Document, width: number, height: number, change?: (doc: Document) => Document): Promise<Uint8Array> => {
    const doc = change ? change(document) : document;
    const withArea: Document = {
      ...doc,
      manifest: {
        ...doc.manifest,
        pages: doc.manifest.pages.map((entry) => ({ ...entry, export_areas: [{ id: id("area"), name: "Screen", rect: { x: 0, y: 0, width, height } }] })),
      },
    };
    const result = await exportAreasToPng({ document: withArea, pageId: "page", scale: 1, renderer });
    if (!result.ok) throw new Error(result.error);
    return result.files[0]!.bytes;
  };

  it("draws a look on a button that fills 80% of a small frame", async () => {
    const document = bigFixture(200, 150, 0.8);
    const base = decodePng(await drawBigFull(document, 200, 150));
    const look = decodePng(await drawBigFull(document, 200, 150, (doc) => applyControlLooks(doc, [{ instanceId: "ctl", path: [], componentId: "btn-hover" }]).document));
    const region = await drawLookRegion({ document, frameId: "screen", renderer, looks: { "ctl/": "btn-hover" }, variants: {}, shownWidth: 200 });
    expect(region).not.toBeNull();
    const regionPng = decodePng(new Uint8Array(Buffer.from(region!.src.split(",")[1]!, "base64")));
    expect(regionPng.width).toBe(region!.width);
    expect(regionPng.height).toBe(region!.height);
    const composited = new Uint8Array(base.rgba);
    for (let row = 0; row < regionPng.height; row += 1) {
      const source = row * regionPng.width * 4;
      const target = ((region!.y + row) * base.width + region!.x) * 4;
      composited.set(regionPng.rgba.subarray(source, source + regionPng.width * 4), target);
    }
    const mismatches: number[] = [];
    for (let at = 0; at < composited.length; at += 4) {
      if (composited[at] !== look.rgba[at] || composited[at + 1] !== look.rgba[at + 1] || composited[at + 2] !== look.rgba[at + 2] || composited[at + 3] !== look.rgba[at + 3]) {
        if (mismatches.length < 5) mismatches.push(at / 4);
      }
    }
    expect(mismatches, `first mismatched pixels at ${mismatches.join(", ")}`).toEqual([]);
  }, 180_000);

  it("draws a look on a button as large as its frame", async () => {
    const document = bigFixture(200, 120, 1);
    const region = await drawLookRegion({ document, frameId: "screen", renderer, looks: { "ctl/": "btn-hover" }, variants: {}, shownWidth: 200 });
    expect(region).not.toBeNull();
    const draw = async (of: Document) => {
      const drawn = await drawFrameAtWidth({ document: of, frameId: "screen", renderer, width: 200 });
      return decodePng(new Uint8Array(Buffer.from(drawn!.src.split(",")[1]!, "base64")));
    };
    const base = await draw(document);
    const truth = await draw(applyControlLooks(document, [{ instanceId: "ctl", path: [], componentId: "btn-hover" }]).document);
    expect(differing(seenWith(base, region), truth.rgba)).toBe(0);
    // The centre of the frame is the hover fill, not the rest fill.
    const centre = (60 * 200 + 100) * 4;
    expect([...seenWith(base, region).subarray(centre, centre + 3)]).toEqual([29, 78, 216]);
  }, 180_000);

  it("draws a look on a very large frame by lowering the scale, never nothing", async () => {
    const document = bigFixture(3000, 3000, 1);
    // Shown at 9000 px across: one picture of the region would be 9000 by 9000, over the
    // picture limit, so the region must come back at a lower scale, not as nothing.
    const region = await drawLookRegion({ document, frameId: "screen", renderer, looks: { "ctl/": "btn-hover" }, variants: {}, shownWidth: 9000 });
    expect(region).not.toBeNull();
    // Nearly the whole frame (only the stroke is the same), in device px of the smaller picture it was drawn at.
    expect(region!.pictureWidth).toBeLessThan(9000);
    expect(region!.width).toBeGreaterThan(region!.pictureWidth * 0.99);
    expect(region!.height).toBeGreaterThan(region!.pictureHeight * 0.99);
    const regionPng = decodePng(new Uint8Array(Buffer.from(region!.src.split(",")[1]!, "base64")));
    expect(regionPng.width).toBeLessThanOrEqual(32767);
    expect(regionPng.height).toBeLessThanOrEqual(32767);
    expect(regionPng.width * regionPng.height).toBeLessThanOrEqual(8192 * 8192);
    // The centre of the region is the hover fill.
    const centre = ((Math.floor(regionPng.height / 2) * regionPng.width + Math.floor(regionPng.width / 2)) * 4);
    expect([regionPng.rgba[centre], regionPng.rgba[centre + 1], regionPng.rgba[centre + 2]]).toEqual([29, 78, 216]);
  }, 300_000);
});

/** What a person sees: the part laid over the rest picture, pixel on pixel. */
function seenWith(base: ReturnType<typeof decodePng>, part: LookPicture | null): Uint8Array {
  const out = new Uint8Array(base.rgba);
  if (!part) return out;
  const png = decodePng(new Uint8Array(Buffer.from(part.src.split(",")[1]!, "base64")));
  expect([part.pictureWidth, part.pictureHeight, png.width, png.height]).toEqual([base.width, base.height, part.width, part.height]);
  for (let row = 0; row < png.height; row += 1) out.set(png.rgba.subarray(row * png.width * 4, (row + 1) * png.width * 4), ((part.y + row) * base.width + part.x) * 4);
  return out;
}

const differing = (a: Uint8Array, b: Uint8Array): number => {
  let count = 0;
  for (let at = 0; at < a.length; at += 4) if (a[at] !== b[at] || a[at + 1] !== b[at + 1] || a[at + 2] !== b[at + 2] || a[at + 3] !== b[at + 3]) count += 1;
  return count;
};

const documentWith = (nodes: Node[], components: Component[], extra: Partial<Document> = {}): Document => ({
  manifest: {
    format_version: FORMAT_VERSION,
    document_id: id("doc"),
    project_id: id("project"),
    title: "Looks",
    created_at: "0",
    updated_at: "0",
    active_branch: null,
    revision: 1,
    pages: [{ id: id("page"), name: "Page", nodes, ordered_root_ids: [id("screen")] }],
  },
  tokens: [],
  components,
  ...extra,
});

const screen = (children: string[], width = 600, height = 500, extra: Partial<Node> = {}) =>
  layer("screen", "frame", null, children, { geometry: { x: 0, y: 0, width, height, rotation: 0 }, paint: { kind: "solid", r: 248, g: 250, b: 252, a: 255 }, ...extra });

const place = (name: string, component: string, box: [number, number, number, number], parent = "screen", extra: Partial<Node> = {}) =>
  layer(name, "instance", parent, [], { component_ref: id(component), geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, ...extra });

const states = (rest: string, hover: string): NonNullable<Document["component_sets"]> => [
  {
    id: id("buttons"),
    name: "Button",
    axes: [{ name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }],
    members: [
      { component_id: id(rest), values: ["Default"] },
      { component_id: id(hover), values: ["Hover"] },
    ],
  },
];

/** A member 120 by 56 with what `root` and `children` add. */
const member = (key: string, root: Partial<Node>, children: Node[] = []): Component => ({
  id: id(key),
  name: key,
  root_node_id: id(`${key}-root`),
  nodes: [
    layer(`${key}-root`, "frame", null, children.map((child) => child.id.value), {
      geometry: { x: 0, y: 0, width: 120, height: 56, rotation: 0 },
      paint: { kind: "solid", r: 37, g: 99, b: 235, a: 255 },
      ...root,
    }),
    ...children,
  ],
  overrides_whitelist: [],
});

/** A hover look whose ink reaches far out of the control: a wide soft shadow and a wide outside stroke. */
function reachFixture(): Document {
  const far = member("far-hover", {
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
    surface: {
      strokes: [{ ...stroke, thickness: 40, align: "outer" as const }],
      shadows: [{ id: "far", visible: true, kind: "outer" as const, blur: 80, spread: 0, offset_x: 60, offset_y: 60, color: { r: 15, g: 23, b: 42, a: 200 } }],
    },
  });
  return { ...documentWith([screen(["ctl"]), place("ctl", "far-default", [160, 150, 120, 56])], [member("far-default", {}), far]), component_sets: states("far-default", "far-hover") };
}

/** One card holding the same button twice; the button's mark sticks out of it on the right and below. */
function pairFixture(): Document {
  const mark = (key: string, rgb: number) =>
    layer(`${key}-mark`, "rect", `${key}-root`, [], { geometry: { x: 100, y: 40, width: 60, height: 50, rotation: 0 }, paint: { kind: "solid", r: rgb, g: 160, b: 11, a: 255 } });
  const card = member("card", { geometry: { x: 0, y: 0, width: 440, height: 160, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } }, [
    place("first", "pair-default", [20, 20, 120, 56], "card-root"),
    place("second", "pair-default", [220, 20, 120, 56], "card-root"),
  ]);
  const components = [member("pair-default", {}, [mark("pair-default", 245)]), member("pair-hover", {}, [mark("pair-hover", 20)]), card];
  return { ...documentWith([screen(["cards"]), place("cards", "card", [40, 40, 440, 160])], components), component_sets: states("pair-default", "pair-hover") };
}

/** A picture fill and a picture layer that only the hover look has. */
function picturesFixture(sha: string): Document {
  const image = layer("shown-image", "image", "shown-root", [], { geometry: { x: 70, y: 8, width: 40, height: 40, rotation: 0 }, asset_ref: sha });
  const filled = layer("shown-filled", "rect", "shown-root", [], {
    geometry: { x: 8, y: 8, width: 40, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 0 },
    surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha, status: "ok" } }] },
  } as Partial<Node>);
  const components = [member("plain", {}), member("shown", {}, [filled, image])];
  return { ...documentWith([screen(["ctl"]), place("ctl", "plain", [40, 40, 120, 56])], components), component_sets: states("plain", "shown") };
}

/** Variables give a button its words, a mark's visibility and, inside the component, its variant, in a second mode. */
function variablesFixture(): Document {
  const tone = (key: string, base: number): Component => {
    const label = layer(`${key}-label`, "text", `${key}-root`, [], { geometry: { x: 10, y: 10, width: 100, height: 20, rotation: 0 }, ...words("Stored", 16), token_bindings: { "text.characters": id("words") } } as Partial<Node>);
    const flag = layer(`${key}-flag`, "rect", `${key}-root`, [], { geometry: { x: 90, y: 36, width: 20, height: 12, rotation: 0 }, paint: { kind: "solid", r: 250, g: 204, b: 21, a: 255 }, visible: false, token_bindings: { visible: id("flag") } } as Partial<Node>);
    const solid = (r: number) => ({ solid: { r, g: base, b: 90, a: 255 } });
    return {
      ...member(key, {}, [label, flag]),
      variant_axes: [{ name: "tone", values: ["plain", "loud"], default_value: "plain" }],
      variants: [
        { combination: { tone: "plain" }, properties: { paint: solid(20) } },
        { combination: { tone: "loud" }, properties: { paint: solid(220) } },
      ],
    } as Component;
  };
  const second = (value: unknown) => ({ b: { value } });
  const token = (name: string, kind: "text" | "boolean", value: unknown, other: unknown) => ({ id: id(name), name, kind: { kind }, value, alias: null, collection: id("brand"), mode_values: second(other) });
  return {
    ...documentWith(
      [
        screen(["ctl", "late"], 600, 500, { modes: { brand: "b" } } as Partial<Node>),
        place("ctl", "tone-default", [40, 40, 120, 56], "screen", { variant_tokens: { tone: "tone" } }),
        place("late", "tone-default", [240, 40, 120, 56], "screen", { visible: false, token_bindings: { visible: id("flag") } } as Partial<Node>),
      ],
      [tone("tone-default", 60), tone("tone-hover", 140)],
    ),
    token_collections: [{ id: id("brand"), name: "brand", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
    tokens: [token("words", "text", "First", "Second mode"), token("flag", "boolean", false, true), token("tone", "text", "plain", "loud")],
    component_sets: states("tone-default", "tone-hover"),
  } as Document;
}

withWasm("the picture of a look is the whole frame drawn for the look", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }, 120_000);
  afterAll(() => renderer?.dispose());

  const png = async (document: Document, width: number) => {
    const drawn = await drawFrameAtWidth({ document, frameId: "screen", renderer, width });
    return decodePng(new Uint8Array(Buffer.from(drawn!.src.split(",")[1]!, "base64")));
  };

  const compare = async (document: Document, instanceId: string, path: string[], componentId: string, shownWidth: number, assets?: ExportAssetInput[]) => {
    const key = `${instanceId}/${path.join("/")}`;
    const part = await drawLookRegion({ document, frameId: "screen", renderer, looks: { [key]: componentId }, variants: {}, shownWidth, ...(assets ? { assets } : {}) });
    // The pictures are registered for the truth only now, so the part cannot lean on them.
    for (const asset of assets ?? []) renderer.registerAsset!(asset.sha256, asset.bytes);
    const base = await png(document, shownWidth);
    const truth = await png(applyControlLooks(document, [{ instanceId, path, componentId }]).document, shownWidth);
    expect(differing(base.rgba, truth.rgba), "the look changes the frame").toBeGreaterThan(0);
    return differing(seenWith(base, part), truth.rgba);
  };

  const widths = [600, 438, 1200] as const;

  it.each(widths)("meets the picture to the pixel at %i device px", async (width) => {
    expect(await compare(fixture(), "ctl", [], "btn-hover", Math.round((width * 420) / 600))).toBe(0);
  }, 180_000);

  it.each(widths)("draws a far shadow and a wide outside stroke whole at %i device px", async (width) => {
    expect(await compare(reachFixture(), "ctl", [], "far-hover", width)).toBe(0);
  }, 180_000);

  it.each(widths)("draws what sticks out of the second of two copies at %i device px", async (width) => {
    expect(await compare(pairFixture(), "cards", ["second"], "pair-hover", width)).toBe(0);
  }, 180_000);

  it.each(widths)("draws words, visibility and a variant from variables at %i device px", async (width) => {
    expect(await compare(variablesFixture(), "ctl", [], "tone-hover", width)).toBe(0);
  }, 180_000);

  it("draws a picture only the hover look has, on the first hover", async () => {
    const source = await png(documentWith([screen([], 600, 500, { paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 } })], []), 16);
    const bytes = new Uint8Array(Buffer.from((await drawFrameAtWidth({ document: documentWith([screen([], 600, 500, { paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 } })], []), frameId: "screen", renderer, width: 16 }))!.src.split(",")[1]!, "base64"));
    expect(source.width).toBe(16);
    const sha = createHash("sha256").update(bytes).digest("hex");
    expect(await compare(picturesFixture(sha), "ctl", [], "shown", 600, [{ sha256: sha, mimeType: "image/png", bytes }])).toBe(0);
  }, 180_000);

  it("lists the same controls from the stored document as it draws boxes for", async () => {
    const document = variablesFixture();
    const drawn = await rasterizeFrame({ document, frameId: "screen", renderer });
    if (!drawn.ok) throw new Error(drawn.error);
    expect(controlsOfFrame(document, "screen").map(controlKey).sort()).toEqual(Object.keys(drawn.raster.controlRects ?? {}).sort());
    expect(controlsOfFrame(document, "screen")).toHaveLength(2);
  }, 180_000);

  it("holds the pictures of the frame for its sharp picture after another page was drawn", async () => {
    const source = (await drawFrameAtWidth({ document: documentWith([screen([], 600, 500, { paint: { kind: "solid", r: 22, g: 163, b: 74, a: 255 } })], []), frameId: "screen", renderer, width: 16 }))!;
    const bytes = new Uint8Array(Buffer.from(source.src.split(",")[1]!, "base64"));
    const sha = createHash("sha256").update(bytes).digest("hex");
    const document = documentWith([screen(["shot"]), layer("shot", "image", "screen", [], { geometry: { x: 10, y: 10, width: 40, height: 40, rotation: 0 }, asset_ref: sha })], []);
    // What drawing a frame of another page leaves behind: none of this page's pictures.
    syncRendererAssets(renderer, {}, new Set());
    const drawn = (await drawFrameAtWidth({ document, frameId: "screen", renderer, width: 600, assets: [{ sha256: sha, mimeType: "image/png", bytes }] }))!;
    const picture = decodePng(new Uint8Array(Buffer.from(drawn.src.split(",")[1]!, "base64")));
    expect([...picture.rgba.subarray((30 * 600 + 30) * 4, (30 * 600 + 30) * 4 + 3)]).toEqual([22, 163, 74]);
  }, 180_000);

  it("draws the first picture and the sharp one alike, with and without a look, from variables too", async () => {
    const looked = (document: Document, instanceId: string, path: string[], componentId: string) => applyControlLooks(document, [{ instanceId, path, componentId }]).document;
    for (const document of [reachFixture(), looked(reachFixture(), "ctl", [], "far-hover"), variablesFixture(), looked(variablesFixture(), "ctl", [], "tone-hover")]) {
      const first = await rasterizeFrame({ document, frameId: "screen", renderer });
      if (!first.ok) throw new Error(first.error);
      const one = decodePng(new Uint8Array(Buffer.from(first.raster.src.split(",")[1]!, "base64")));
      const two = await png(document, one.width);
      expect(differing(one.rgba, two.rgba)).toBe(0);
    }
  }, 180_000);

  it("gives each of two copies of one button its own place", async () => {
    const drawn = await rasterizeFrame({ document: pairFixture(), frameId: "screen", renderer });
    if (!drawn.ok) throw new Error(drawn.error);
    expect(drawn.raster.controlRects).toEqual({
      "cards/first": { x: 60, y: 60, width: 120, height: 56 },
      "cards/second": { x: 260, y: 60, width: 120, height: 56 },
    });
  }, 180_000);

  it("cuts a part on whole CSS px, so no browser paints it elsewhere", async () => {
    expect([1, 2, 3, 1.25, 1.5, 1.75, 2.625].map(wholeCssStep)).toEqual([1, 2, 3, 5, 3, 7, 21]);
    for (const [ratio, width] of [[2, 1200], [1.25, 750], [1.5, 900]] as const) {
      const part = (await drawLookRegion({ document: reachFixture(), frameId: "screen", renderer, looks: { "ctl/": "far-hover" }, variants: {}, shownWidth: width, pixelRatio: ratio }))!;
      const step = wholeCssStep(ratio);
      for (const edge of [part.x, part.y]) expect(edge % step).toBe(0);
      expect((part.x + part.width) % step === 0 || part.x + part.width === part.pictureWidth).toBe(true);
      expect((part.y + part.height) % step === 0 || part.y + part.height === part.pictureHeight).toBe(true);
    }
  }, 180_000);

  it("draws a look seen before without drawing again, and anew after a change of the project", async () => {
    const memory = lookMemory();
    const ask = (document: Document) => drawLookRegion({ document, frameId: "screen", renderer, looks: { "ctl/": "far-hover" }, variants: {}, shownWidth: 600, memory });
    const first = await ask(reachFixture());
    expect(await ask(reachFixture())).toBe(first);
    const changed = reachFixture();
    changed.manifest.revision += 1;
    const again = await ask(changed);
    expect(again).not.toBe(first);
    expect(again).toEqual(first);
  }, 180_000);
});

/** The screen hugs its row, so a wider look makes it wider: as in an export, where nothing holds its width. */
function hugging(rest: number, over: number): Document {
  const document = fixture();
  const page = document.manifest.pages[0]!;
  const screen = page.nodes[0]!;
  screen.size_mode = ["hug", "hug"];
  screen.children = screen.children.slice(0, 2);
  screen.geometry = { x: 0, y: 0, width: rest + 128, height: 96, rotation: 0 };
  page.nodes = page.nodes.slice(0, 3);
  page.nodes[1]!.geometry.width = rest;
  document.components = [buttonMember("btn-default", rest, [37, 99, 235], false), buttonMember("btn-hover", over, [29, 78, 216], true)];
  return document;
}

withWasm("a frame that hugs its content follows its look", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }, 120_000);
  afterAll(() => renderer?.dispose());

  const looks = { "ctl/": "btn-hover" };
  const whole = async (document: Document, width: number) => {
    const doc = applyControlLooks(document, [{ instanceId: "ctl", path: [], componentId: "btn-hover" }]).document;
    const withArea: Document = {
      ...doc,
      manifest: { ...doc.manifest, pages: doc.manifest.pages.map((entry) => ({ ...entry, export_areas: [{ id: id("area"), name: "Screen", rect: { x: 0, y: 0, width, height: 96 } }] })) },
    };
    const result = await exportAreasToPng({ document: withArea, pageId: "page", scale: 1, renderer });
    if (!result.ok) throw new Error(result.error);
    return decodePng(result.files[0]!.bytes);
  };

  it.each([
    ["grows", 120, 160],
    ["shrinks", 160, 120],
  ])("is seen whole when it %s", async (_, rest, over) => {
    const document = hugging(rest, over);
    const part = (await drawLookRegion({ document, frameId: "screen", renderer, looks, variants: {}, shownWidth: rest + 128 }))!;
    expect([part.x, part.y, part.width, part.height, part.pictureWidth, part.pictureHeight]).toEqual([0, 0, over + 128, 96, over + 128, 96]);
    expect(decodePng(new Uint8Array(Buffer.from(part.src.split(",")[1]!, "base64"))).rgba).toEqual((await whole(document, over + 128)).rgba);
    expect(part.grown).toMatchObject({ width: over + 128, height: 96, controlRects: { "ctl/": { x: 20, y: 20, width: over, height: 56 } } });
  }, 180_000);

  it("draws a part as before when the frame keeps its size", async () => {
    const part = (await drawLookRegion({ document: fixture(), frameId: "screen", renderer, looks, variants: {}, shownWidth: 420 }))!;
    expect(part.grown).toBeUndefined();
  }, 180_000);
});
