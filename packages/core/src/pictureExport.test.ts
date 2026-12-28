import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  isolateLayers,
  parseId,
  PICTURE_MIME_TYPES,
  pictureFileName,
  pictureLimitProblem,
  pictureSize,
  readPictureRequest,
  type Document,
  type Node,
  type PictureRequest,
} from "./index";

function node(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

/** `[id, parent, extra]`; children are filled in from the parents. */
function documentWith(entries: ReadonlyArray<readonly [string, string | null, Partial<Node>?]>): Document {
  const nodes = entries.map(([id, parent, extra]) => node(id, { parent_id: parent ? parseId(parent) : null, ...extra }));
  for (const item of nodes) item.children = nodes.filter((child) => child.parent_id?.value === item.id.value).map((child) => child.id);
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "P", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id) }],
    },
    tokens: [],
    components: [],
  };
}

const read = (raw: unknown): PictureRequest => {
  const result = readPictureRequest(raw);
  if (!result.ok) throw new Error(result.message);
  return result.request;
};
const refused = (raw: unknown): string => {
  const result = readPictureRequest(raw);
  if (result.ok) throw new Error("accepted");
  return result.message;
};
const layers = { page_id: "page", source: { kind: "layers", layer_ids: ["a"] } };

describe("a picture request", () => {
  it("takes PNG at 1x over transparency, with everything that reaches outside, unless it says otherwise", () => {
    expect(read(layers)).toEqual({
      page_id: "page",
      source: { kind: "layers", layer_ids: ["a"] },
      format: "png",
      size: { by: "scale", value: 1 },
      quality: 90,
      lossless: false,
      background: "transparent",
      resampling: "smooth",
      outside: true,
      frame_fill: true,
      trim: false,
    });
  });

  it("lays white under a JPG, or the chosen color, and never nothing", () => {
    expect(read({ ...layers, format: "jpg" }).background).toEqual({ r: 255, g: 255, b: 255 });
    expect(read({ ...layers, format: "jpg", background: { r: 1, g: 2, b: 3 } }).background).toEqual({ r: 1, g: 2, b: 3 });
    expect(refused({ ...layers, format: "jpg", background: "transparent" })).toBe("JPG cannot be transparent. Choose a background color.");
    expect(read({ ...layers, format: "webp" }).background).toBe("transparent");
  });

  it("refuses what it does not know, by name", () => {
    expect(refused(null)).toBe("The picture request is not valid.");
    expect(refused({ ...layers, format: "gif" })).toBe("The format of a picture is png, jpg, webp, avif, svg or pdf.");
    expect(refused({ ...layers, size: { by: "scale", value: 0 } })).toBe("The scale of a picture is a number from 0.01 to 64.");
    expect(refused({ ...layers, size: { by: "scale", value: Number.NaN } })).toBe("The scale of a picture is a number from 0.01 to 64.");
    expect(refused({ ...layers, size: { by: "width", value: 10.5 } })).toBe("The width or height of a picture is a whole number of pixels from 1.");
    expect(refused({ ...layers, quality: 0 })).toBe("The quality of a picture is a whole number from 1 to 100.");
    expect(refused({ ...layers, resampling: "cubic" })).toBe("The resampling of a picture is smooth, sharp or pixels.");
    expect(refused({ ...layers, background: { r: 0, g: 0, b: 256 } })).toBe("The background of a picture is transparent or a color with r, g and b from 0 to 255.");
    expect(refused({ ...layers, source: { kind: "layers", layer_ids: [] } })).toBe("A picture needs an export area or at least one layer.");
    expect(refused({ ...layers, outside: "yes" })).toBe("The field outside of a picture is true or false.");
    expect(refused({ ...layers, trim: 1 })).toBe("The field trim of a picture is true or false.");
    expect(refused({ ...layers, colour: 1 })).toBe("A picture request has no field colour.");
  });
});

describe("the size of a picture", () => {
  it("multiplies the whole pixels at 1x and rounds half up", () => {
    expect(pictureSize({ width: 33, height: 25 }, { by: "scale", value: 0.5 })).toEqual({ width: 17, height: 13, scale: 0.5 });
    expect(pictureSize({ width: 1440, height: 900 }, { by: "scale", value: 2 })).toEqual({ width: 2880, height: 1800, scale: 2 });
  });

  it("keeps a given width or height exact and takes the other side from the same scale", () => {
    expect(pictureSize({ width: 300, height: 200 }, { by: "width", value: 1000 })).toEqual({ width: 1000, height: 667, scale: 1000 / 300 });
    expect(pictureSize({ width: 300, height: 200 }, { by: "height", value: 99 })).toEqual({ width: 149, height: 99, scale: 99 / 200 });
    expect(pictureSize({ width: 4000, height: 1 }, { by: "width", value: 10 })).toEqual({ width: 10, height: 1, scale: 10 / 4000 });
  });

  it("names the size and the limit when a picture is too large", () => {
    expect(pictureLimitProblem("png", 8192, 8192)).toBeNull();
    expect(pictureLimitProblem("png", 8193, 8192)).toBe("The picture would be 8193 × 8192 pixels. The most for PNG is 32767 pixels on a side and 67.1 megapixels.");
    expect(pictureLimitProblem("webp", 16384, 10)).toBe("The picture would be 16384 × 10 pixels. The most for WebP is 16383 pixels on a side and 67.1 megapixels.");
  });

  it("names a file after the layer, with the ending of the format, and never twice", () => {
    expect(pictureFileName("Hero / big", "jpg", [])).toBe("Hero_big.jpg");
    expect(pictureFileName("Hero", "png", ["hero.png"])).toBe("Hero-2.png");
    expect(pictureFileName("***", "webp", [])).toBe("picture.webp");
  });
});

describe("a layer alone", () => {
  const tree = () =>
    documentWith([
      ["outer", null, { layout: { kind: "row", gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", justify: "start" } as Node["layout"], opacity: 0.5 }],
      ["other", "outer"],
      ["card", "outer", { surface: { strokes: [], fills: [] } as unknown as Node["surface"] }],
      ["inner", "card"],
      ["apart", null],
    ]);
  const byId = (document: Document) => new Map(document.manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));

  it("keeps the layout of the page: parents lose their paint and effects, the others are see-through", () => {
    const source = tree();
    const before = JSON.stringify(source);
    const result = isolateLayers(source, "page", ["card"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const nodes = byId(result.document);
    expect([...nodes.keys()]).toEqual(["outer", "other", "card", "inner"]);
    expect(nodes.get("outer")).toMatchObject({ paint: { kind: "none" }, clip_content: false, layout: source.manifest.pages[0]!.nodes[0]!.layout });
    expect(nodes.get("outer")!.opacity).toBeUndefined();
    expect(nodes.get("outer")!.surface).toBeUndefined();
    expect(nodes.get("other")!.opacity).toBe(0);
    expect(nodes.get("card")).toEqual(source.manifest.pages[0]!.nodes[2]);
    expect(nodes.get("inner")).toEqual(source.manifest.pages[0]!.nodes[3]);
    expect(result.document.manifest.pages[0]!.ordered_root_ids.map((id) => id.value)).toEqual(["outer"]);
    expect(result.layerIds).toEqual(["card"]);
    expect(JSON.stringify(source)).toBe(before);
  });

  it("takes the uses of a chosen layer away from the layers that are not drawn", () => {
    const uses = { mask: { kind: "vector", mask_id: "card" }, boolean: { op: "union", argument_ids: ["card"] }, corners: { radii: [4, 4, 4, 4], smooth: 0, proportion_lock: false } } as const;
    const source = documentWith([
      ["outer", null],
      ["user", "outer", { surface: uses as unknown as Node["surface"] }],
      ["card", "outer"],
    ]);
    const result = isolateLayers(source, "page", ["card"]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const user = result.document.manifest.pages[0]!.nodes.find((item) => item.id.value === "user")!;
    expect(user.surface).toEqual({ corners: uses.corners });
  });

  it("counts a layer inside a chosen layer once", () => {
    const result = isolateLayers(tree(), "page", ["inner", "card", "apart"]);
    expect(result.ok && result.layerIds).toEqual(["card", "apart"]);
    expect(result.ok && result.document.manifest.pages[0]!.ordered_root_ids.map((id) => id.value)).toEqual(["outer", "apart"]);
  });

  it("keeps a mask of the chosen layer as it is, though it is no part of it", () => {
    const source = documentWith([
      ["outer", null],
      ["masked", "outer", { surface: { mask: { kind: "alpha", mask_id: "shape" } } as unknown as Node["surface"] }],
      ["shape", "outer"],
    ]);
    const result = isolateLayers(source, "page", ["masked"]);
    expect(result.ok && byId(result.document).get("shape")!.opacity).toBeUndefined();
  });

  it("leaves out the fill of an exported frame and of nothing inside it", () => {
    const source = documentWith([
      ["frame", null, { surface: { fills: [{ id: "f" }], shadows: [] } as unknown as Node["surface"] }],
      ["nested", "frame"],
    ]);
    const result = isolateLayers(source, "page", ["frame"], { frameFill: false });
    if (!result.ok) throw new Error(result.message);
    const nodes = byId(result.document);
    expect(nodes.get("frame")!.paint).toEqual({ kind: "none" });
    expect(nodes.get("frame")!.surface).toEqual({ fills: [], shadows: [] });
    expect(nodes.get("nested")!.paint).toEqual({ kind: "solid", r: 10, g: 20, b: 30, a: 255 });
  });

  it("leaves out the hidden layers of a choice and names them", () => {
    const source = documentWith([["outer", null], ["shown", "outer"], ["off", "outer", { visible: false }], ["under", "off"]]);
    const result = isolateLayers(source, "page", ["under", "off", "shown"]);
    if (!result.ok) throw new Error(result.message);
    expect(result.layerIds).toEqual(["shown"]);
    expect(result.drawnIds).toEqual(["shown"]);
    expect(result.hidden).toEqual(["off", "under"]);
    expect(isolateLayers(source, "page", ["under", "off"])).toEqual({ ok: false, message: "The layer under is hidden." });
  });

  it("takes a layer as a person sees it: an on/off variable decides over what the layer stores", () => {
    const source = documentWith([["outer", null], ["shown", "outer", { visible: false }], ["off", "outer"]]);
    source.tokens = [
      { id: parseId("yes"), name: "Yes", kind: { kind: "boolean" }, value: true, alias: null },
      { id: parseId("no"), name: "No", kind: { kind: "boolean" }, value: false, alias: null },
    ];
    const nodes = source.manifest.pages[0]!.nodes;
    nodes.find((node) => node.id.value === "shown")!.token_bindings = { visible: parseId("yes") };
    nodes.find((node) => node.id.value === "off")!.token_bindings = { visible: parseId("no") };
    const result = isolateLayers(source, "page", ["shown", "off"]);
    if (!result.ok) throw new Error(result.message);
    expect(result.layerIds).toEqual(["shown"]);
    expect(result.hidden).toEqual(["off"]);
  });

  it("refuses a layer that is not there or not shown", () => {
    expect(isolateLayers(tree(), "page", ["gone"])).toEqual({ ok: false, message: "Layer gone is not on this page." });
    const hidden = documentWith([["outer", null, { visible: false }], ["inner", "outer"]]);
    expect(isolateLayers(hidden, "page", ["inner"])).toEqual({ ok: false, message: "The layer inner is hidden." });
  });
});

describe("an SVG request", () => {
  const svg = { page_id: "p", source: { kind: "layers", layer_ids: ["a"] }, format: "svg" };

  it("has its own settings, filled in when they are left out", () => {
    expect(readPictureRequest(svg)).toMatchObject({ ok: true, request: { format: "svg", svg: { layer_ids: false, pictures: true, picture_scale: 2, text: "outlines" } } });
    expect(readPictureRequest({ ...svg, svg: { layer_ids: true, pictures: false, picture_scale: 4, text: "text" } })).toMatchObject({
      ok: true,
      request: { svg: { layer_ids: true, pictures: false, picture_scale: 4, text: "text" } },
    });
  });

  it("refuses settings it does not know, and SVG settings for another format", () => {
    const refused = (raw: unknown) => {
      const read = readPictureRequest(raw);
      return read.ok ? "" : read.message;
    };
    expect(refused({ ...svg, svg: { picture_scale: 5 } })).toBe("The scale of the pictures inside an SVG is a number from 1 to 4.");
    expect(refused({ ...svg, svg: { pictures: "yes" } })).toBe("The field pictures of the SVG settings is true or false.");
    expect(refused({ ...svg, svg: { text: "curves" } })).toBe("The text of an SVG is outlines or text.");
    expect(refused({ ...svg, svg: { ids: true } })).toBe("The SVG settings have no field ids.");
    expect(refused({ ...svg, format: "png", svg: {} })).toBe("Only an SVG picture has SVG settings.");
    expect(readPictureRequest({ ...svg, format: "png" })).not.toHaveProperty("request.svg");
  });

  it("is limited by its sides only, and named .svg", () => {
    expect(pictureLimitProblem("svg", 32_767, 32_767)).toBeNull();
    expect(pictureLimitProblem("svg", 32_768, 10)).toBe("The SVG would be 32768 × 10 pixels. The most for SVG is 32767 pixels on a side.");
    expect(pictureFileName("Card", "svg", [])).toBe("Card.svg");
    expect(PICTURE_MIME_TYPES.svg).toBe("image/svg+xml");
  });
});

describe("a PDF request", () => {
  const pdf = { page_id: "p", source: { kind: "layers", layer_ids: ["a"] }, format: "pdf" };
  const refused = (raw: unknown) => {
    const read = readPictureRequest(raw);
    return read.ok ? null : read.message;
  };

  it("has pictures at twice the size unless it says otherwise", () => {
    expect(readPictureRequest(pdf)).toMatchObject({ ok: true, request: { format: "pdf", background: "transparent", pdf: { pictures: true, picture_scale: 2 } } });
    expect(readPictureRequest({ ...pdf, pdf: { pictures: false, picture_scale: 4 } })).toMatchObject({ request: { pdf: { pictures: false, picture_scale: 4 } } });
    expect(readPictureRequest(pdf)).not.toHaveProperty("request.svg");
  });

  it("refuses settings it does not know, and PDF settings for another format", () => {
    expect(refused({ ...pdf, pdf: { picture_scale: 0 } })).toBe("The scale of the pictures inside a PDF is a number from 1 to 4.");
    expect(refused({ ...pdf, pdf: { pictures: 1 } })).toBe("The field pictures of the PDF settings is true or false.");
    expect(refused({ ...pdf, pdf: { text: "text" } })).toBe("The PDF settings have no field text.");
    expect(refused({ ...pdf, pdf: [] })).toBe("The PDF settings are not valid.");
    expect(refused({ ...pdf, format: "png", pdf: {} })).toBe("Only a PDF picture has PDF settings.");
    expect(refused({ ...pdf, svg: {} })).toBe("Only an SVG picture has SVG settings.");
  });

  it("is limited to a page of 14 400 pt, and named .pdf", () => {
    expect(pictureLimitProblem("pdf", 19_200, 19_200)).toBeNull();
    expect(pictureLimitProblem("pdf", 10, 19_201)).toBe("The PDF page would be 10 × 19201 pixels. The most for PDF is 19200 pixels (14400 pt) on a side.");
    expect(pictureFileName("Card", "pdf", [])).toBe("Card.pdf");
    expect(PICTURE_MIME_TYPES.pdf).toBe("application/pdf");
  });
});
