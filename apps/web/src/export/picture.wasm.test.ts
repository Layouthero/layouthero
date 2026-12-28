/**
 * @vitest-environment node
 *
 * V5-F14: one picture of layers or of an export area, drawn by the real engine at any size.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EXPORT_AREA_SCALES, KNOWN_BLEND_MODES, PINNED_FONT_ID, fromJson, parseId, readPictureRequest, type Document, type Node, type PictureRequest } from "@layouthero/core";
import { drawPicture, pictureFile, picturePng, scaledDocument } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { decodePng, pixelAt } from "./png.test.util.ts";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..", "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const surface = (value: unknown) => ({ surface: value }) as unknown as Partial<Node>;
const shadow = (offset: number, blur = 0) => ({
  shadows: [{ id: "s", visible: true, kind: "outer", blur, spread: 0, offset_x: offset, offset_y: offset, color: { r: 0, g: 0, b: 0, a: 255 } }],
});

/** A page with a yellow frame; in it a red card and a blue square over the card's right half. */
const sample = (card: Partial<Node> = {}): Document =>
  documentOf("Picture", [[
    layer("frame", "Page", [100, 50, 400, 300], { rgb: [250, 220, 0] }),
    layer("rect", "Card", [20, 30, 100, 50], { inside: "Page", rgb: [200, 20, 30], ...card }),
    layer("rect", "Over", [70, 30, 100, 50], { inside: "Page", rgb: [0, 0, 200] }),
  ]]);

function request(more: Record<string, unknown> = {}, ids: string[] = ["Card"]): PictureRequest {
  const read = readPictureRequest({ page_id: "page-1", source: { kind: "layers", layer_ids: ids }, ...more });
  if (!read.ok) throw new Error(read.message);
  return read.request;
}

describeWasm("V5-F14 pictures on the real engine", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  const draw = async (document: Document, wanted: PictureRequest, signal?: AbortSignal) =>
    drawPicture({ document, request: wanted, renderer, imageProblem: () => null, ...(signal ? { signal } : {}) });
  const drawn = async (document: Document, wanted: PictureRequest) => {
    const result = await draw(document, wanted);
    if (!result.ok) throw new Error(result.message);
    return result;
  };
  const at = (picture: { width: number; rgba: Uint8Array }, x: number, y: number) => Array.from(picture.rgba.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4));

  it("a layer is drawn alone, without its parent's fill and without the layers over it", async () => {
    const picture = await drawn(sample(), request({ size: { by: "scale", value: 2 } }));
    expect([picture.name, picture.width, picture.height]).toEqual(["Card", 200, 100]);
    for (const [x, y] of [[0, 0], [199, 99], [150, 50]] as const) expect(at(picture, x, y)).toEqual([200, 20, 30, 255]);
  });

  it("what is around round corners stays transparent, or gets the background asked for", async () => {
    const round = surface({ corners: { radii: [20, 20, 20, 20], smooth: 0, proportion_lock: false } });
    const clear = await drawn(sample(round), request());
    expect(at(clear, 0, 0)[3]).toBe(0);
    const green = await drawn(sample(round), request({ background: { r: 0, g: 255, b: 0 } }));
    expect(at(green, 0, 0)).toEqual([0, 255, 0, 255]);
    expect(at(green, 50, 25)).toEqual([200, 20, 30, 255]);
    const jpg = await drawn(sample(round), request({ format: "jpg" }));
    expect(at(jpg, 0, 0)).toEqual([255, 255, 255, 255]);
  });

  it("names a layer the engine could not draw, as a chosen frame and as an export area", async () => {
    const document = documentOf("Picture", [[
      layer("frame", "Page", [100, 50, 400, 300], { rgb: [250, 220, 0] }),
      layer("text", "Title", [20, 30, 200, 40], { inside: "Page", rgb: [0, 0, 0], text: { characters: "Hi", font_size: 16, font_id: "no-such-font" } }),
    ]]);
    document.manifest.pages[0]!.export_areas = [{ id: parseId("top"), name: "Top", rect: { x: 100, y: 50, width: 400, height: 100 } }];
    expect((await drawn(document, request({}, ["Page"]))).leftOut).toEqual(["Title"]);
    for (const value of [1, 1.5]) {
      const read = readPictureRequest({ page_id: "page-1", source: { kind: "area", area_id: "top" }, size: { by: "scale", value } });
      if (!read.ok) throw new Error(read.message);
      expect((await drawn(document, read.request)).leftOut).toEqual(["Title"]);
    }
    expect((await drawn(sample(), request({}, ["Page"]))).leftOut).toBeUndefined();
  });

  it("draws a layer in a slot of an instance alone, as large as the canvas shows it", async () => {
    const fixture = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/core/src/__fixtures__/slot-cases.json"), "utf8")) as { document: unknown };
    const document = fromJson(JSON.stringify(fixture.document));
    const canvas = renderer.projectFrame!(document, 1024, 1024, { profile: "shapes", raster: false, region: { x: 0, y: 0, width: 1, height: 1 } }).nodes;
    for (const id of ["buy", "title"]) {
      const shown = canvas.find((node) => node.id === id || node.id.endsWith(`__${id}`))!;
      const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: [id] } });
      if (!read.ok) throw new Error(read.message);
      const picture = await drawn(document, read.request);
      expect([picture.width, picture.height]).toEqual([Math.round(shown.width), Math.round(shown.height)]);
      if (id === "buy") expect(at(picture, picture.width / 2, picture.height / 2)).toEqual([88, 73, 213, 255]);
    }
  });

  it("a given width or height is exact", async () => {
    const wide = await drawn(sample(), request({ size: { by: "width", value: 333 } }));
    expect([wide.width, wide.height]).toEqual([333, 167]);
    for (const x of [0, 332]) expect(at(wide, x, 80)).toEqual([200, 20, 30, 255]);
    const tall = await drawn(sample(), request({ size: { by: "height", value: 7 } }));
    expect([tall.width, tall.height]).toEqual([14, 7]);
  });

  it("a shadow is kept whole, and the given width is the width with it", async () => {
    const card = surface(shadow(30));
    const grown = await drawn(sample(card), request());
    expect([grown.width, grown.height]).toEqual([130, 80]);
    expect(at(grown, 129, 79)).toEqual([0, 0, 0, 255]);
    expect(at(grown, 129, 0)[3]).toBe(0);
    const double = await drawn(sample(card), request({ size: { by: "scale", value: 2 } }));
    expect([double.width, double.height]).toEqual([260, 160]);
    const wide = await drawn(sample(card), request({ size: { by: "width", value: 65 } }));
    expect([wide.width, wide.height]).toEqual([65, 40]);
    const cut = await drawn(sample(card), request({ outside: false }));
    expect([cut.width, cut.height]).toEqual([100, 50]);
  });

  it("several chosen layers are one picture of the box around them", async () => {
    const picture = await drawn(sample(), request({}, ["Over", "Card"]));
    expect([picture.width, picture.height]).toEqual([150, 50]);
    expect(at(picture, 10, 10)).toEqual([200, 20, 30, 255]);
    expect(at(picture, 140, 10)).toEqual([0, 0, 200, 255]);
    expect(picture.name).toBe("Card");
  });

  it("a turned layer is as wide as its turned box", async () => {
    const card = { geometry: { x: 20, y: 30, width: 100, height: 50, rotation: 90 } };
    const picture = await drawn(sample(card), request());
    expect([picture.width, picture.height]).toEqual([50, 100]);
    expect(at(picture, 25, 2)).toEqual([200, 20, 30, 255]);
  });

  it("an exported frame can leave its own fill out", async () => {
    const full = await drawn(sample(), request({}, ["Page"]));
    expect([full.width, full.height]).toEqual([400, 300]);
    expect(at(full, 5, 5)).toEqual([250, 220, 0, 255]);
    const bare = await drawn(sample(), request({ frame_fill: false }, ["Page"]));
    expect(at(bare, 5, 5)[3]).toBe(0);
    expect(at(bare, 30, 40)).toEqual([200, 20, 30, 255]);
  });

  it("an export area gives the pixels of today's area export", async () => {
    const document = sample({ ...words("Area żółw", 24), kind: "text" });
    document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Shot", rect: { x: 100, y: 50, width: 200, height: 120 } }];
    const old = await exportAreasToPng({ document, pageId: "page-1", scale: 2, renderer });
    if (!old.ok) throw new Error(old.error);
    const picture = await drawn(document, request({ source: { kind: "area", area_id: "a" }, size: { by: "scale", value: 2 } }));
    expect([picture.name, picture.width, picture.height]).toEqual(["Shot", 400, 240]);
    expect(Buffer.from(picture.rgba).equals(Buffer.from(decodePng(old.files[0]!.bytes).rgba))).toBe(true);
    expect(pixelAt(decodePng(old.files[0]!.bytes), 0, 0)).toEqual([250, 220, 0, 255]);
  });

  it("an export area is an exact crop, and takes the shadows with it when asked to keep what reaches outside", async () => {
    const document = sample(surface(shadow(30)));
    document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Shot", rect: { x: 120, y: 80, width: 100, height: 50 } }];
    const source = { kind: "area", area_id: "a" };
    expect((await drawn(document, request({ source, outside: false }))).width).toBe(100);
    expect((await drawn(document, request({ source }))).width).toBe(130);
  });

  it("a picture larger than one engine surface has the same colors to its last pixel", { timeout: 60_000 }, async () => {
    const picture = await drawn(sample(), request({ size: { by: "width", value: 6000 } }));
    expect([picture.width, picture.height]).toEqual([6000, 3000]);
    for (const x of [0, 4095, 4096, 5999]) expect(at(picture, x, 2999)).toEqual([200, 20, 30, 255]);
  });

  it("says the size and the limit before drawing a picture that is too large", async () => {
    let calls = 0;
    const counting = { ...renderer, projectFrame: (...args: Parameters<NonNullable<RustRenderer["projectFrame"]>>) => (calls += args[3]?.raster === false ? 0 : 1, renderer.projectFrame!(...args)) };
    const result = await drawPicture({ document: sample(), request: request({ format: "avif", size: { by: "width", value: 6000 } }), renderer: counting, imageProblem: () => null });
    expect(result).toMatchObject({ ok: false, tooLarge: true, message: "The picture would be 6000 × 3000 pixels. The most for AVIF is 16383 pixels on a side and 16.7 megapixels." });
    expect(calls).toBe(0);
  });

  it("says in the words of the other limits that a width asks for more than the engine can do", async () => {
    const small = documentOf("Small", [[layer("rect", "Card", [0, 0, 10, 10], { rgb: [200, 20, 30] })]]);
    expect(await draw(small, request({ size: { by: "width", value: 6000 } }))).toMatchObject({ ok: false, message: "The picture would be 6000 × 6000 pixels. The most is 512 times the size in the design." });
    const wide = documentOf("Wide", [[layer("rect", "Card", [0, 0, 1440, 900], { rgb: [200, 20, 30] })]]);
    expect(await draw(wide, request({ size: { by: "width", value: 1 } }))).toMatchObject({ ok: false, message: "The picture would be 1 × 1 pixels. The least is 1/256 of the size in the design." });
  });

  it("a cancelled picture gives nothing back", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await draw(sample(), request(), controller.signal)).toMatchObject({ ok: false, cancelled: true });
  });

  it("refuses a picture with a gap: a missing image, a missing layer, a missing area", async () => {
    const image = sample({ kind: "image", asset_ref: "a".repeat(64), paint: { kind: "none" } });
    expect(await draw(image, request())).toMatchObject({ ok: false, message: "The picture of Card needs an image that is not in this design." });
    // The same gap outside the picture does not matter.
    expect((await draw(image, request({}, ["Over"]))).ok).toBe(true);
    expect(await draw(sample(), request({}, ["gone"]))).toMatchObject({ ok: false, message: "Layer gone is not on this page." });
    expect(await draw(sample(), request({ source: { kind: "area", area_id: "gone" } }))).toMatchObject({ ok: false, message: "Export area gone was not found on page page-1." });
  });

  it("refuses a picture without the font file of a text inside a component instance", async () => {
    const own = { characters: "Hg", font_size: 16, font_id: `font:${"c".repeat(64)}@400` };
    const root = layer("frame", "stamp-root", [0, 0, 60, 40], { rgb: [10, 120, 60] });
    const text = layer("text", "letters", [4, 4, 50, 30], { inside: "stamp-root", rgb: [0, 0, 0], text: own } as unknown as Partial<Node>);
    root.children.push(text.id);
    const instance = layer("instance", "Stamp", [20, 20, 60, 40], { component_ref: parseId("stamp") });
    const document = documentOf("Stamp", [[instance]], [{ ...component("stamp", {}), nodes: [root, text] }]);
    document.fonts = [{ sha256: "c".repeat(64), family: "Own", name: "own.ttf", weight: 400, license: "not stated", source: { kind: "file" } }] as unknown as NonNullable<Document["fonts"]>;
    document.manifest.pages[0]!.export_areas = [{ id: parseId("all"), name: "All", rect: { x: 0, y: 0, width: 200, height: 100 } }];
    const message = (name: string) => `The picture of ${name} needs a font file that is not in this design.`;
    expect(await draw(document, request({}, ["Stamp"]))).toMatchObject({ ok: false, message: message("Stamp") });
    // An area at one of today's scales and at another one, and the export of areas itself.
    for (const value of [1, 1.5]) {
      expect(await draw(document, request({ source: { kind: "area", area_id: "all" }, size: { by: "scale", value } }))).toMatchObject({ ok: false, message: message("All") });
    }
    expect(await exportAreasToPng({ document, pageId: "page-1", scale: 1, renderer })).toMatchObject({ ok: false, error: expect.stringContaining("All") });
  });

  it("refuses a picture whose fill or stroke needs an image that is not there or cannot be read", async () => {
    const sha = "a".repeat(64);
    const paint = { kind: "image", asset_ref: sha, status: "ok", scale_mode: "fill" };
    const uses = [
      surface({ fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint }] }),
      surface({ strokes: [{ id: "s", visible: true, thickness: 4, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, paint }] }),
    ];
    for (const card of uses) {
      const document = sample(card);
      document.manifest.pages[0]!.export_areas = [{ id: parseId("all"), name: "All", rect: { x: 100, y: 50, width: 400, height: 300 } }];
      const wanted = { document, renderer };
      expect(await drawPicture({ ...wanted, request: request(), imageProblem: () => "missing" })).toMatchObject({ ok: false, message: "The picture of Card needs an image that is not in this design." });
      expect(await drawPicture({ ...wanted, request: request(), imageProblem: () => "unreadable" })).toMatchObject({ ok: false, message: "The picture of Card needs an image that cannot be read." });
      // An area at one of today's scales and at another one: both ways of drawing it.
      for (const value of [1, 1.5]) {
        const area = request({ source: { kind: "area", area_id: "all" }, size: { by: "scale", value } });
        expect(await drawPicture({ ...wanted, request: area, imageProblem: () => "missing" })).toMatchObject({ ok: false, message: "The picture of All needs an image that is not in this design." });
      }
      // The same gap outside the picture does not matter.
      expect((await drawPicture({ ...wanted, request: request({}, ["Over"]), imageProblem: () => "missing" })).ok).toBe(true);
    }
  });

  it("brings the images of a design to size as asked: smooth, sharp or with hard pixels", async () => {
    // Two texels, dark and light, as an image layer and as an image fill.
    const sha = "b".repeat(64);
    expect(renderer.registerAssetRgba!(sha, 2, 1, new Uint8Array([40, 40, 40, 255, 200, 200, 200, 255])).ok).toBe(true);
    const fill = surface({ fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha, status: "ok", scale_mode: "fill" } }] });
    for (const card of [{ kind: "image", asset_ref: sha, paint: { kind: "none" } } as Partial<Node>, fill]) {
      const reds = async (resampling: string) => {
        const picture = await drawn(sample(card), request({ resampling, size: { by: "scale", value: 4 } }));
        return Array.from({ length: picture.width }, (_, x) => at(picture, x, 100)[0]!);
      };
      const smooth = await reds("smooth");
      const sharp = await reds("sharp");
      const pixels = await reds("pixels");
      expect(new Set(pixels)).toEqual(new Set([40, 200]));
      expect(smooth.some((red) => red > 40 && red < 200)).toBe(true);
      expect(sharp).not.toEqual(smooth);
      expect(sharp.some((red) => red < 40 || red > 200)).toBe(true);
      // The next picture, and the canvas, are smooth again.
      expect(await reds("smooth")).toEqual(smooth);
    }
  });

  it("is written as a PNG with the same pixels", async () => {
    const picture = await drawn(sample(surface({ corners: { radii: [20, 20, 20, 20], smooth: 0, proportion_lock: false } })), request({ size: { by: "scale", value: 3 } }));
    const read = decodePng(await picturePng(picture));
    expect([read.width, read.height]).toEqual([300, 150]);
    expect(Buffer.from(read.rgba).equals(Buffer.from(picture.rgba))).toBe(true);
  });

  const blurred = (radius: number) => surface({ blur: { kind: "layer", radius } });
  const component = (id: string, more: Partial<Node>) => ({
    id: parseId(id),
    name: id,
    root_node_id: parseId(`${id}-root`),
    nodes: [layer("rect", `${id}-root`, [0, 0, 20, 20], { rgb: [10, 120, 60], ...more })],
    overrides_whitelist: [],
  });

  it("blurs of components that are not used do not make a small picture too large", async () => {
    const document = sample(surface(shadow(4)));
    document.components = Array.from({ length: 100 }, (_, index) => component(`unused-${index}`, blurred(50)));
    const picture = await drawn(document, request());
    expect([picture.width, picture.height]).toEqual([104, 54]);
  });

  it("blurred layers beside each other do not add their blurs up", { timeout: 60_000 }, async () => {
    const cards = Array.from({ length: 100 }, (_, index) => layer("rect", `Card ${index}`, [index * 22, 10, 20, 20], { inside: "Row", rgb: [200, 20, 30], ...blurred(50) }));
    const document = documentOf("Row", [[layer("frame", "Row", [0, 0, 2200, 40], { clip_content: false }), ...cards]]);
    const picture = await drawn(document, request({}, ["Row"]));
    expect(picture.width).toBeGreaterThan(2200);
    expect(picture.width).toBeLessThan(2400);
  });

  it("the blur of a component reaches outside its instance", async () => {
    const stamp = layer("instance", "Stamp", [20, 20, 20, 20], { component_ref: parseId("stamp") });
    const document = documentOf("Stamp", [[stamp]], [component("stamp", blurred(10))]);
    const picture = await drawn(document, request({}, ["Stamp"]));
    expect(picture.width).toBeGreaterThan(28);
    expect(picture.width).toBeLessThanOrEqual(60);
  });

  it("what a layer of a component sticks out of it is in the picture of the instance", async () => {
    const stamp = component("stamp", {});
    const root = layer("frame", "stamp-root", [0, 0, 20, 20], { rgb: [10, 120, 60], clip_content: false });
    const badge = layer("rect", "badge", [14, -6, 12, 12], { inside: "stamp-root", rgb: [200, 20, 30] });
    root.children.push(badge.id);
    const instance = layer("instance", "Stamp", [20, 20, 20, 20], { component_ref: parseId("stamp") });
    const picture = await drawn(documentOf("Stamp", [[instance]], [{ ...stamp, nodes: [root, badge] }]), request({}, ["Stamp"]));
    expect([picture.width, picture.height]).toEqual([26, 26]);
    expect(at(picture, 25, 0)).toEqual([200, 20, 30, 255]);
    expect(at(picture, 0, 25)).toEqual([10, 120, 60, 255]);
  });

  it("a large frame with a shadow fits at a small scale: only the size of the picture counts", { timeout: 60_000 }, async () => {
    const wall = layer("frame", "Wall", [0, 0, 10_000, 8000], { rgb: [250, 220, 0], ...surface(shadow(30)) });
    const picture = await drawn(documentOf("Large", [[wall]]), request({ size: { by: "scale", value: 0.1 } }, ["Wall"]));
    expect([picture.width, picture.height]).toEqual([1003, 803]);
    expect(at(picture, 500, 400)).toEqual([250, 220, 0, 255]);
    expect(at(picture, 1001, 801)).toEqual([0, 0, 0, 255]);
  });

  it("a layer that another one uses as its mask or in a boolean shape shows its own shape", async () => {
    for (const use of [{ mask: { kind: "vector", mask_id: "Card" } }, { boolean: { op: "union", argument_ids: ["Card"] } }]) {
      const document = sample();
      // "Over" uses the card, beside it in the same frame.
      Object.assign(document.manifest.pages[0]!.nodes.find((node) => node.id.value === "Over")!, surface(use));
      const picture = await drawn(document, request());
      expect([picture.width, picture.height]).toEqual([100, 50]);
      expect(at(picture, 50, 25)).toEqual([200, 20, 30, 255]);
    }
  });

  it("refuses a layer that shows nothing instead of giving an empty picture", async () => {
    const nothing = { ok: false, message: "There is nothing to draw in Card." };
    expect(await draw(sample({ paint: { kind: "none" } }), request())).toMatchObject(nothing);
    expect(await draw(sample({ opacity: 0 }), request({ format: "jpg" }))).toMatchObject(nothing);
    const empty = documentOf("Empty", [[layer("frame", "Card", [0, 0, 40, 30], { rgb: [1, 2, 3] })]]);
    expect(await draw(empty, request({ frame_fill: false }))).toMatchObject(nothing);
  });

  it("a PNG of an area with today's settings has the bytes of today's area export", { timeout: 120_000 }, async () => {
    const document = sample(surface(shadow(30, 6)));
    document.manifest.pages[0]!.export_areas = [
      { id: parseId("a"), name: "Shot", rect: { x: 120, y: 80, width: 100, height: 50 } },
      // From 4x on this one is wider than one engine surface.
      { id: parseId("wide"), name: "Wide", rect: { x: 100, y: 50, width: 1200, height: 40 } },
    ];
    for (const scale of EXPORT_AREA_SCALES) {
      for (const includeShadows of [false, true]) {
        for (const id of ["a", "wide"]) {
          const today = await exportAreasToPng({ document, pageId: "page-1", scale, renderer, areaIds: [id], includeShadows });
          const wanted = request({ source: { kind: "area", area_id: id }, size: { by: "scale", value: scale }, outside: includeShadows });
          const file = await pictureFile({ document, request: wanted, renderer, imageProblem: () => null });
          if (!today.ok || !file.ok) throw new Error("an export failed");
          const what = `${id} at ${scale}${includeShadows ? " with shadows" : ""}`;
          expect([what, file.width, file.height]).toEqual([what, today.files[0]!.width, today.files[0]!.height]);
          expect(Buffer.from(file.bytes).equals(Buffer.from(today.files[0]!.bytes)), what).toBe(true);
          const picture = await drawn(document, wanted);
          expect(Buffer.from(decodePng(file.bytes).rgba).equals(Buffer.from(picture.rgba)), what).toBe(true);
        }
      }
    }
  });

  // 0.2.6: what reaches past a box with its new shadows and blurs. The same layer alone on a page, drawn as an area
  // with room around it, shows all the ink there is; a picture of the layer has to be that large.
  const black = { r: 0, g: 0, b: 0, a: 255 };
  const drop = (more: Record<string, unknown>) => ({ id: "s", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 0, offset_y: 0, color: black, ...more });
  const soft = (radius: number) => ({ kind: "layer", radius });
  const lettering = (value: Record<string, unknown>) => ({ ...words("Hg", 40), surface: { on_content: true, ...value } }) as unknown as Partial<Node>;
  const EFFECTS: [string, Node["kind"], Partial<Node>][] = [
    ["a shadow with spread", "rect", surface({ shadows: [drop({ blur: 10, spread: 15 })] })],
    ["a shadow behind", "rect", surface({ fills: [{ id: "f", visible: true, opacity: 0.4, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 20, b: 30, a: 255 } } }], shadows: [drop({ offset_x: 30, offset_y: 30, behind: true })] })],
    ["several layer blurs", "rect", surface({ blur: soft(12), more_blur: [soft(12), soft(12), soft(12)] })],
    ["a progressive blur", "rect", surface({ blur: { kind: "layer", radius: 0, progressive: { x0: 0, y0: 0, x1: 1, y1: 0, start: 24 } } })],
    ["a shadow of letters", "text", lettering({ shadows: [drop({ blur: 16, offset_x: 24, offset_y: 24 })] })],
    ["several blurs of letters", "text", lettering({ blur: soft(10), more_blur: [soft(10), soft(10)] })],
  ];
  const alone = (kind: Node["kind"], extra: Partial<Node>): Document => {
    const document = documentOf("Effects", [[layer(kind, "Card", [200, 200, 100, 50], { rgb: [200, 20, 30], ...extra })]]);
    document.manifest.pages[0]!.export_areas = [{ id: parseId("room"), name: "Room", rect: { x: 0, y: 0, width: 500, height: 450 } }];
    return document;
  };
  /** The box of the layer together with every pixel of the area that shows something. */
  const inkOfArea = async (document: Document, scale: number) => {
    const area = await drawn(document, request({ source: { kind: "area", area_id: "room" }, size: { by: "scale", value: scale }, outside: false }));
    let [left, top, right, bottom] = [200 * scale, 200 * scale, 300 * scale, 250 * scale];
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        if (area.rgba[(y * area.width + x) * 4 + 3] === 0) continue;
        [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
      }
    }
    return { left, top, width: right - left, height: bottom - top };
  };

  const line = (thickness: number, align: string) => ({ id: "l", visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: black });
  /** A closed outline through these points, drawn with a fill and, if asked, a stroke. */
  const outline = (points: [number, number][], stroke?: ReturnType<typeof line>) =>
    surface({
      curves: points.map(([x, y], index) => {
        const [toX, toY] = points[(index + 1) % points.length]!;
        const [p0, p1] = [{ x, y }, { x: toX, y: toY }];
        return { id: `c${index}`, p0, c1: p0, c2: p1, p1 };
      }),
      ...(stroke ? { strokes: [stroke] } : {}),
    });
  /** A tip of about 37 degrees at the top edge of the box. */
  const spike: [number, number][] = [[50, 0], [66, 48], [34, 48]];
  const OUTSIDE: [string, Node["kind"], Partial<Node>][] = [
    ["the point of a sharp corner with a stroke", "rect", outline(spike, line(20, "center"))],
    ["the point of a sharp corner with an outer stroke", "rect", outline(spike, line(20, "outer"))],
    ["a turned rectangle with an outer stroke", "rect", { ...surface({ strokes: [line(20, "outer")] }), geometry: { x: 200, y: 200, width: 100, height: 50, rotation: 45 } }],
    ["a path whose box was made smaller than its points", "rect", outline([[0, 0], [190, 0], [190, 130], [0, 130]])],
  ];

  it.each([...EFFECTS, ...OUTSIDE])("a layer keeps the whole of %s", async (_what, kind, extra) => {
    const document = alone(kind, extra);
    for (const scale of [1, 2]) {
      const wanted = await inkOfArea(document, scale);
      const picture = await drawn(document, request({ size: { by: "scale", value: scale } }));
      // A layer picture is cut at whole pixels of 1x, so it may be a pixel of 1x wider on each side.
      expect([scale, picture.width - wanted.width >= 0, picture.width - wanted.width <= 2 * scale]).toEqual([scale, true, true]);
      expect([scale, picture.height - wanted.height >= 0, picture.height - wanted.height <= 2 * scale]).toEqual([scale, true, true]);
    }
  });

  it("at another scale every length of the new blurs is scaled", () => {
    const progressive = { x0: 0, y0: 0, x1: 1, y1: 0, start: 6 };
    const document = alone("rect", surface({ blur: { kind: "layer", radius: 4, progressive }, more_blur: [soft(3), { kind: "background", radius: 0, progressive }] }));
    const card = scaledDocument(document, 2).manifest.pages[0]!.nodes[0] as unknown as { surface: unknown };
    expect(card.surface).toEqual({
      blur: { kind: "layer", radius: 8, progressive: { ...progressive, start: 12 } },
      more_blur: [soft(6), { kind: "background", radius: 0, progressive: { ...progressive, start: 12 } }],
    });
  });

  // Alone, a layer has nothing behind it: its blend mode, and a blur of what is behind, have nothing to work on.
  it("a layer drawn alone looks as with the blend mode Normal, whatever its mode, and a background color does not mix with it", async () => {
    const half = { fills: [{ id: "f", visible: true, opacity: 0.6, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 20, b: 30, a: 255 } } }] };
    for (const background of ["transparent", { r: 0, g: 255, b: 0 }]) {
      const normal = await drawn(sample(surface(half)), request({ background }));
      for (const mode of KNOWN_BLEND_MODES) {
        const mixed = await drawn(sample(surface({ ...half, blend: { mode, isolated: true }, blur: { kind: "background", radius: 8 } })), request({ background }));
        expect([mode, mixed.width, mixed.height]).toEqual([mode, normal.width, normal.height]);
        expect(Buffer.from(mixed.rgba).equals(Buffer.from(normal.rgba)), mode).toBe(true);
      }
    }
  });

  /** The box of every pixel that shows something. */
  const inkBox = ({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }) => {
    let [left, top, right, bottom] = [width, height, 0, 0];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (rgba[(y * width + x) * 4 + 3] === 0) continue;
        [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
      }
    }
    return [left, top, right, bottom];
  };

  it("an area at 2x shows the sizes of parts of a text and the space between paragraphs twice as large", async () => {
    const text = { characters: "Hg\nHg", font_size: 16, font_id: PINNED_FONT_ID, paragraph_spacing: 30, runs: [{ start: 3, end: 5, font_size: 48, underline: true, underline_thickness: 3, underline_offset: 6 }] };
    const document = documentOf("Runs", [[layer("text", "Card", [10, 10, 200, 150], { rgb: [0, 0, 0], text } as unknown as Partial<Node>)]]);
    document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Shot", rect: { x: 0, y: 0, width: 220, height: 170 } }];
    const source = { kind: "area", area_id: "a" };
    // At a set width the engine enlarges the page; at 2x the area export draws a scaled copy of it. Both are one picture.
    const zoomed = await drawn(document, request({ source, outside: false, size: { by: "width", value: 440 } }));
    const doubled = await drawn(document, request({ source, outside: false, size: { by: "scale", value: 2 } }));
    const [wanted, got] = [inkBox(zoomed), inkBox(doubled)];
    wanted.forEach((edge, index) => expect(Math.abs(got[index]! - edge), `${got} against ${wanted}`).toBeLessThanOrEqual(2));
  });

  it("at another scale every length of a text is scaled, also where one is set by name", () => {
    const body = { characters: "ab", font_size: 10, font_id: PINNED_FONT_ID, paragraph_spacing: 8, paragraph_indent: 4, list_spacing: 2, runs: [{ start: 0, end: 1, font_size: 20, underline_thickness: 1.5, underline_offset: -2 }] };
    const twice = { ...body, font_size: 20, paragraph_spacing: 16, paragraph_indent: 8, list_spacing: 4, runs: [{ start: 0, end: 1, font_size: 40, underline_thickness: 3, underline_offset: -4 }] };
    const card = layer("text", "Card", [0, 0, 100, 20], { text: body, overrides: { "Card.text.paragraph_spacing": 8, "Card.text": body } } as unknown as Partial<Node>);
    const scaled = scaledDocument(documentOf("Lengths", [[card]]), 2).manifest.pages[0]!.nodes[0] as unknown as { text: unknown; overrides: unknown };
    expect(scaled.text).toEqual(twice);
    expect(scaled.overrides).toEqual({ "Card.text.paragraph_spacing": 16, "Card.text": twice });
  });

  it("a long space between paragraphs does not fall away at a large scale, and an unread one does not come into use", () => {
    const at = (value: number, scale: number) => {
      const card = layer("text", "Card", [0, 0, 100, 20], { ...words("ab"), text: { ...words("ab").text, paragraph_spacing: value } } as unknown as Partial<Node>);
      return (scaledDocument(documentOf("Limit", [[card]]), scale).manifest.pages[0]!.nodes[0] as unknown as { text: { paragraph_spacing: number } }).text.paragraph_spacing;
    };
    // Both cores read at most 1000 px.
    expect([at(600, 4), at(1500, 0.5)]).toEqual([1000, 1500]);
  });

  it("a blurred layer cut at its box has the soft edges it has on the page", async () => {
    const document = alone("rect", surface({ blur: soft(24) }));
    for (const scale of [1, 1.5]) {
      const page = await drawn(document, request({ source: { kind: "area", area_id: "room" }, size: { by: "scale", value: scale }, outside: false }));
      const picture = await drawn(document, request({ size: { by: "scale", value: scale }, outside: false }));
      expect([picture.width, picture.height]).toEqual([100 * scale, 50 * scale]);
      // Even places, so that they are whole pixels at 1.5 too.
      for (const [x, y] of [[0, 0], [0, 24], [50, 0], [98, 48]] as const) {
        const [there, here] = [at(page, (200 + x) * scale, (200 + y) * scale), at(picture, x * scale, y * scale)];
        here.forEach((value, channel) => expect(Math.abs(value - there[channel]!), `${x},${y} at ${scale}: ${here} against ${there}`).toBeLessThanOrEqual(2));
        expect(here[3]).toBeLessThan(200);
      }
    }
  });

  it("does not change the document", async () => {
    const document = sample(surface(shadow(10, 4)));
    const before = JSON.stringify(document);
    await drawn(document, request({ frame_fill: false, size: { by: "scale", value: 3 } }, ["Page"]));
    expect(JSON.stringify(document)).toBe(before);
  });

  it("a trimmed SVG is cut to what is in it, not to the pixels of a small size", async () => {
    const document = sample();
    const before = JSON.stringify(document);
    for (const size of [{ by: "width", value: 7 }, { by: "width", value: 333 }, { by: "scale", value: 0.25 }]) {
      const file = await pictureFile({ document, request: request({ format: "svg", size, trim: true }), renderer, imageProblem: () => null });
      if (!file.ok) throw new Error(file.message);
      const svg = new TextDecoder().decode(file.bytes);
      expect(/viewBox="([^"]*)"/.exec(svg)?.[1], `${size.by} ${size.value}`).toBe("0 0 100 50");
    }
    expect(JSON.stringify(document)).toBe(before);
  });
});
