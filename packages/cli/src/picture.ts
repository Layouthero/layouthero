// V5-F14: `layouthero picture`: one picture of a layer, a selection or an export area, drawn by the engine with the
// same code as the editor. The MCP tool `export_picture` makes its pictures here too.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join } from "node:path";
import { PICTURE_FORMAT_NAMES, PICTURE_MIME_TYPES, pictureFileName, readPictureRequest, type Document, type LeftOutLayer, type PictureRequest, type PictureSource } from "@layouthero/core";
import { imageType } from "./images";
import { pictureFile, pictureHoldsLinks, picturePrivacy, withheldFromPictures, type ImageProblem } from "@layouthero/export";
import type { PictureLoss } from "@layouthero/export/src/picture";
import { pictureEncoder, type LoadEncoder } from "@layouthero/export/src/encoders";
import { McpImage, type McpTool } from "@layouthero/mcp";
import type { RustRenderer } from "@layouthero/renderer";
import { many, one } from "./args";
import { keepScriptFonts } from "./designFile";
import { writeNew } from "./writeFiles";

/** The page and the layers or the area a person means, by ID or by name. */
export function pictureSource(document: Document, wanted: { page?: string; layers?: readonly string[]; area?: string }): { page_id: string; source: PictureSource } {
  const pages = document.manifest.pages.filter((page) => wanted.page === undefined || page.id.value === wanted.page || page.name === wanted.page);
  if (pages.length === 0) throw new Error(`no page is named ${wanted.page}`);
  const find = (kind: string, ref: string, itemsOf: (page: Document["manifest"]["pages"][number]) => ReadonlyArray<{ id: { value: string }; name: string }>) => {
    const all = pages.flatMap((page) => itemsOf(page).map((item) => ({ page: page.id.value, id: item.id.value, name: item.name })));
    const byId = all.filter((item) => item.id === ref);
    const found = byId.length > 0 ? byId : all.filter((item) => item.name === ref);
    if (found.length === 0) throw new Error(`no ${kind} is named ${ref}`);
    if (found.length > 1) throw new Error(`${found.length} ${kind}s are named ${ref}; give one of the IDs: ${found.map((item) => item.id).join(", ")}`);
    return found[0]!;
  };
  if (wanted.area !== undefined && !wanted.layers?.length) {
    const area = find("export area", wanted.area, (page) => page.export_areas ?? []);
    return { page_id: area.page, source: { kind: "area", area_id: area.id } };
  }
  if (wanted.layers?.length && wanted.area !== undefined) throw new Error("give layers or an export area, not both");
  if (!wanted.layers?.length) throw new Error("name what to draw: give layers or an export area");
  const layers = wanted.layers.map((ref) => find("layer", ref, (page) => page.nodes));
  if (layers.some((layer) => layer.page !== layers[0]!.page)) throw new Error("the layers of one picture are on one page");
  return { page_id: layers[0]!.page, source: { kind: "layers", layer_ids: layers.map((layer) => layer.id) } };
}

/**
 * The encoders of JPG, WebP and AVIF: beside the engine, or in `encoders` next to its folder, as a build of this
 * checkout leaves them. The WebP one also comes with its package.
 */
export function encodersBeside(engine: string): LoadEncoder {
  return async (name) => {
    const file = name === "webp" ? "webp_enc.wasm" : `lh_encode_${name}.wasm`;
    const places = [join(dirname(engine), file), join(dirname(engine), "../encoders", file)];
    const found = places.find((place) => existsSync(place)) ?? (name === "webp" ? createRequire(import.meta.url).resolve(`@jsquash/webp/codec/enc/${file}`) : undefined);
    if (!found) throw new Error(`the ${PICTURE_FORMAT_NAMES[name]} encoder is not there: put ${file} beside the engine, or build it with cargo build --locked --profile encoders -p lh-encode-${name} --target wasm32-unknown-unknown`);
    return new Uint8Array(readFileSync(found));
  };
}

export interface PictureFrom {
  document: Document;
  assets: Record<string, Uint8Array>;
  engine: RustRenderer;
  encoders: LoadEncoder;
}

export interface MadePicture {
  name: string;
  width: number;
  height: number;
  bytes: Uint8Array;
  losses?: PictureLoss[];
  fontsNotInside?: true;
  textAsShapes?: true;
  greyed?: number;
  hidden?: string[];
  leftOut?: string[];
}

/** Gives the engine the images of the design; the answer says which of them a picture cannot use, and why. */
export function registerImages(engine: RustRenderer, assets: Record<string, Uint8Array>): ImageProblem {
  const unreadable = new Set<string>();
  for (const [ref, bytes] of Object.entries(assets)) if (engine.registerAsset?.(ref, bytes).ok === false) unreadable.add(ref);
  return (ref) => {
    if (!(ref in assets)) return "missing";
    if (!unreadable.has(ref)) return null;
    return imageType(assets[ref]!) === "image/svg+xml" ? "svg" : "unreadable";
  };
}

/** Draws and writes the file of a picture in memory. Throws with the reason in words. */
export async function makePicture(input: PictureFrom & { request: PictureRequest; maxPixels?: number; withhold?: boolean }): Promise<MadePicture> {
  const { document, assets, engine, encoders, request, maxPixels, withhold = false } = input;
  const imageProblem = registerImages(engine, assets);
  const picture = await pictureFile({ document, request, renderer: engine, imageProblem, originals: assets, encode: pictureEncoder(encoders), withhold, ...(maxPixels === undefined ? {} : { maxPixels }) });
  if (!picture.ok) throw new Error(picture.message);
  const { name, width, height, bytes, losses, fontsNotInside, textAsShapes, greyed, hidden, leftOut } = picture;
  return { name, width, height, bytes, ...(losses ? { losses } : {}), ...(fontsNotInside ? { fontsNotInside } : {}), ...(textAsShapes ? { textAsShapes } : {}), ...(greyed ? { greyed } : {}), ...(hidden ? { hidden } : {}), ...(leftOut ? { leftOut } : {}) };
}

const number = (args: string[], name: string): number | undefined => {
  const value = one(args, name);
  return value === undefined ? undefined : Number(value);
};

function color(text: string): "transparent" | { r: number; g: number; b: number } {
  if (text === "transparent") return text;
  const hex = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text);
  if (!hex) throw new Error("the background is transparent or a color as #rrggbb");
  return { r: parseInt(hex[1]!, 16), g: parseInt(hex[2]!, 16), b: parseInt(hex[3]!, 16) };
}

/** The request the arguments describe; checked by the same rules as a request of the editor. */
export function pictureArguments(document: Document, args: string[], out: string): PictureRequest {
  const sizes = (["scale", "width", "height"] as const).flatMap((by) => {
    const value = number(args, `--${by}`);
    return value === undefined ? [] : [{ by, value }];
  });
  if (sizes.length > 1) throw new Error("give one of --scale, --width and --height");
  const layers = many(args, "--layer");
  const area = one(args, "--area");
  const page = one(args, "--page");
  const background = one(args, "--background");
  const quality = number(args, "--quality");
  const resampling = one(args, "--resampling");
  const format = one(args, "--format") ?? (extname(out).slice(1).toLowerCase().replace("jpeg", "jpg") || "png");
  const pictureScale = number(args, "--picture-scale");
  // What a PDF and an SVG both have.
  const inside = {
    ...(args.includes("--no-pictures-inside") ? { pictures: false } : {}),
    ...(pictureScale === undefined ? {} : { picture_scale: pictureScale }),
  };
  const svg = {
    ...(args.includes("--layer-ids") ? { layer_ids: true } : {}),
    ...(args.includes("--text-as-text") ? { text: "text" } : {}),
    ...(format === "pdf" ? {} : inside),
  };
  const read = readPictureRequest({
    ...pictureSource(document, { ...(page === undefined ? {} : { page }), layers, ...(area === undefined ? {} : { area }) }),
    format,
    ...(sizes[0] ? { size: sizes[0] } : {}),
    ...(quality === undefined ? {} : { quality }),
    ...(resampling === undefined ? {} : { resampling }),
    ...(background === undefined ? {} : { background: color(background) }),
    lossless: args.includes("--lossless"),
    outside: !args.includes("--no-outside"),
    frame_fill: !args.includes("--no-frame-fill"),
    trim: args.includes("--trim"),
    ...(Object.keys(svg).length > 0 ? { svg } : {}),
    ...(format === "pdf" && Object.keys(inside).length > 0 ? { pdf: inside } : {}),
  });
  if (!read.ok) throw new Error(read.message);
  return read.request;
}

/** The design and the request without private and confidential layers, unless `--include-private`. */
function forPicture(document: Document, request: PictureRequest, args: string[], notice: (left: LeftOutLayer[]) => void): { document: Document; request: PictureRequest } {
  if (args.includes("--include-private")) return { document, request };
  const privacy = picturePrivacy(document, request.page_id, request.source);
  if (!privacy.source) {
    const nodes = document.manifest.pages.find((page) => page.id.value === request.page_id)?.nodes ?? [];
    const chosen = request.source.kind === "layers" ? request.source.layer_ids : [];
    const names = chosen.map((id) => nodes.find((node) => node.id.value === id)?.name ?? id);
    throw new Error(`${names.join(", ")} ${names.length === 1 ? "is" : "are"} marked private or confidential. Add --include-private to write ${names.length === 1 ? "it" : "them"}.`);
  }
  if (privacy.left.length > 0) notice(privacy.left);
  return { document: privacy.document, request: { ...request, source: privacy.source } };
}

/** Writes the picture file in one step, and never over a file that is there. */
export async function runPicture(input: PictureFrom, args: string[], out: string, print: (line: string) => void, notice: (left: LeftOutLayer[]) => void): Promise<void> {
  if (existsSync(out)) throw new Error(`${out} already exists; choose another name`);
  const shown = forPicture(input.document, pictureArguments(input.document, args, out), args, notice);
  const picture = await makePicture({ ...input, ...shown });
  writeNew(out, picture.bytes);
  print(`${out}: ${picture.width} × ${picture.height} pixels, ${picture.bytes.byteLength} bytes`);
  for (const name of picture.hidden ?? []) print(`  ${name}: hidden, left out`);
  for (const name of picture.leftOut ?? []) print(`  ${name}: could not be drawn, left out`);
  for (const loss of picture.losses ?? []) print(`  ${loss.name}: ${loss.what}, ${loss.shapes ? "kept as shapes" : loss.picture ? "as a picture inside" : "left out"}`);
  if (picture.fontsNotInside) print(`  ${FONTS_NOT_INSIDE}`);
  if (picture.textAsShapes) print(`  ${TEXT_AS_SHAPES}`);
  if ((shown.request.format === "svg" || shown.request.format === "pdf") && pictureHoldsLinks(shown.document, shown.request.page_id, shown.request.source)) {
    print("SVG and PDF have no links.");
  }
}

const FONTS_NOT_INSIDE = "Text is written as text, without its fonts: another computer may draw it differently.";
const TEXT_AS_SHAPES = "The text in this PDF is drawn as shapes: it cannot be selected, searched or copied.";

/** An answer to an agent stays small enough to be read. */
const ANSWER_PIXELS = 4096 * 4096;
const ANSWER_BYTES = 4 * 1024 * 1024;

/** The design as an agent may name it: without the layers it is told nothing of, which are then not found. */
function nameable(document: Document, includeHidden: boolean): Document {
  const withheld = withheldFromPictures(document, { includeHidden });
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.filter((node) => !withheld.has(node.id.value)) }));
  return { ...document, manifest: { ...document.manifest, pages } };
}

/**
 * `export_picture` of `mcp serve`: the picture comes back in the answer; no file is written. Private, confidential
 * and hidden layers cannot be chosen (`includeHidden` opens the hidden ones), and the private and confidential ones
 * that are in the picture are grey boxes.
 */
export function pictureTool(from: { document: () => Document; assets: () => Record<string, Uint8Array>; engine: () => Promise<RustRenderer | null>; encoders: LoadEncoder; includeHidden?: boolean }): McpTool {
  const text = { type: "string" };
  const number = { type: "number" };
  const flag = { type: "boolean" };
  return {
    name: "export_picture",
    version: "1.0.0",
    description:
      "One picture of layers (IDs or names, drawn alone) or of an export area, drawn by the engine. format png, jpg, webp, avif, svg or pdf (an avif, svg or pdf comes as a file); " +
      "for svg only: svg { layer_ids, pictures (false leaves out what SVG cannot express instead of embedding it), picture_scale 1-4, text 'outlines' (default) or 'text', which names fonts and holds none }, and the answer lists those parts; " +
      "for pdf only: pdf { pictures, picture_scale 1-4 }, one page with a px of the design 0.75 pt and text as outlines, which cannot be selected or searched (the answer warns of it), and the answer lists what is a picture inside or left out; " +
      "give scale, width or height; quality 1-100 for jpg, webp and avif; lossless for webp; background transparent or #rrggbb; " +
      "resampling smooth, sharp or pixels; outside keeps what reaches past the box (an export area: shadows only); frame_fill false leaves out an exported frame's fill; trim cuts the drawn picture to what is not fully transparent; " +
      "private and confidential layers are grey boxes, counted in greyed; hidden layers of a choice are left out and named in hidden; layers the engine cannot draw are named in leftOut (read-only)",
    inputSchema: {
      type: "object",
      properties: {
        page: text, layers: { type: "array" }, area: text, format: text, scale: number, width: number, height: number,
        quality: number, lossless: flag, background: text, resampling: text, outside: flag, frame_fill: flag, trim: flag, svg: { type: "object" }, pdf: { type: "object" },
      },
      required: [],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args) => {
      const { page, layers, area, scale, width, height, background, ...settings } = args as Record<string, unknown> & { page?: string; layers?: unknown[]; area?: string; background?: string };
      if (layers?.some((ref) => typeof ref !== "string")) throw new Error("layers is a list of IDs or names");
      const sizes = Object.entries({ scale, width, height }).filter(([, value]) => value !== undefined);
      if (sizes.length > 1) throw new Error("give one of scale, width and height");
      const document = from.document();
      const read = readPictureRequest({
        ...pictureSource(nameable(document, from.includeHidden ?? false), { ...(page === undefined ? {} : { page }), ...(layers ? { layers: layers as string[] } : {}), ...(area === undefined ? {} : { area }) }),
        ...settings,
        ...(sizes[0] ? { size: { by: sizes[0][0], value: sizes[0][1] } } : {}),
        ...(background === undefined ? {} : { background: color(background) }),
      });
      if (!read.ok) throw new Error(read.message);
      // The design may have turned its emoji or CJK fonts on after the server read the file.
      await keepScriptFonts(document);
      const engine = await from.engine();
      if (!engine) throw new Error("the engine is not there: set LAYOUTHERO_ENGINE_WASM to lh_adapter.wasm");
      try {
        const picture = await makePicture({ document, assets: from.assets(), engine, encoders: from.encoders, request: read.request, maxPixels: ANSWER_PIXELS, withhold: true });
        if (picture.bytes.byteLength > ANSWER_BYTES) throw new Error(`The file would be ${picture.bytes.byteLength} bytes. This tool gives at most ${ANSWER_BYTES}; ask for a smaller size.`);
        const { format } = read.request;
        const info = { name: picture.name, format, width: picture.width, height: picture.height, bytes: picture.bytes.byteLength, ...(picture.losses ? { losses: picture.losses } : {}), ...(picture.fontsNotInside ? { warning: FONTS_NOT_INSIDE } : {}), ...(picture.textAsShapes ? { warning: TEXT_AS_SHAPES } : {}), ...(picture.greyed ? { greyed: picture.greyed } : {}), ...(picture.hidden ? { hidden: picture.hidden } : {}), ...(picture.leftOut ? { leftOut: picture.leftOut } : {}) };
        return new McpImage(PICTURE_MIME_TYPES[format], Buffer.from(picture.bytes).toString("base64"), info, pictureFileName(picture.name, format, []));
      } finally {
        engine.dispose();
      }
    },
  };
}
