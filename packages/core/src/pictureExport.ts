// V5-F14: the one description of a picture export: what is exported and how. The editor, the worker, the command
// line and the MCP tool all read it from here. Nothing of it is stored in a document.
import type { Document, Id, Node } from "./index";
import { sanitizeExportAreaFileBase } from "./exportAreas";
import { hiddenLayers } from "./withheld";

export const PICTURE_FORMATS = ["png", "jpg", "webp", "avif", "svg", "pdf"] as const;
export type PictureFormat = (typeof PICTURE_FORMATS)[number];

/** How the pictures inside a design are drawn at another size: smooth, sharp or with hard pixel edges. */
export const PICTURE_RESAMPLINGS = ["smooth", "sharp", "pixels"] as const;
export type PictureResampling = (typeof PICTURE_RESAMPLINGS)[number];

export interface PictureColor {
  r: number;
  g: number;
  b: number;
}

/** `layers` is one layer, one frame or a selection; the chosen layers are one picture. */
export type PictureSource = { kind: "area"; area_id: string } | { kind: "layers"; layer_ids: string[] };

export interface PictureSize {
  by: "scale" | "width" | "height";
  value: number;
}

/** What only an SVG has (0.4.1). */
export interface SvgSettings {
  /** Layers get ids made from their names. */
  layer_ids: boolean;
  /** What SVG cannot express is embedded as a picture; otherwise it is left out. */
  pictures: boolean;
  /** Pixels of such a picture to a px of the design, 1 to 4. */
  picture_scale: number;
  /** Letters as their outlines, or as text that names the font and holds none of it. */
  text: "outlines" | "text";
}

export const DEFAULT_SVG_SETTINGS: Readonly<SvgSettings> = { layer_ids: false, pictures: true, picture_scale: 2, text: "outlines" };

/** What only a PDF has (0.4.2). Its letters are always their outlines. */
export interface PdfSettings {
  /** What a PDF cannot express is embedded as a picture; otherwise it is left out. */
  pictures: boolean;
  /** Pixels of such a picture to a px of the design, 1 to 4. */
  picture_scale: number;
}

export const DEFAULT_PDF_SETTINGS: Readonly<PdfSettings> = { pictures: true, picture_scale: 2 };

export interface PictureSettings {
  format: PictureFormat;
  /** Set for a PDF only. */
  pdf?: PdfSettings;
  /** Set for an SVG only. */
  svg?: SvgSettings;
  size: PictureSize;
  /** 1 to 100; PNG and lossless WebP have none. */
  quality: number;
  lossless: boolean;
  background: PictureColor | "transparent";
  resampling: PictureResampling;
  /** Include what reaches outside the box: shadows, blur, outside strokes. */
  outside: boolean;
  /** Draw the fill of an exported frame. */
  frame_fill: boolean;
  /** Cut the drawn picture to the pixels that are not fully transparent. */
  trim: boolean;
}

export interface PictureRequest extends PictureSettings {
  page_id: string;
  source: PictureSource;
}

export const PICTURE_SCALE_RANGE = [0.01, 64] as const;
export const DEFAULT_PICTURE_QUALITY = 90;
const WHITE: PictureColor = { r: 255, g: 255, b: 255 };

/** The most a picture of each format may have. */
export const PICTURE_LIMITS: Readonly<Record<PictureFormat, { side: number; pixels: number }>> = {
  png: { side: 32_767, pixels: 8192 * 8192 },
  jpg: { side: 32_767, pixels: 8192 * 8192 },
  webp: { side: 16_383, pixels: 8192 * 8192 },
  avif: { side: 16_383, pixels: 4096 * 4096 },
  // An SVG holds shapes: only its sides are limited. The writer limits the file and its paths.
  svg: { side: 32_767, pixels: 32_767 * 32_767 },
  // A page of a PDF is at most 14 400 pt on a side, which is what readers accept; a px is 0.75 pt.
  pdf: { side: 19_200, pixels: 19_200 * 19_200 },
};

/** The formats as a person reads them. */
export const PICTURE_FORMAT_NAMES: Readonly<Record<PictureFormat, string>> = { png: "PNG", jpg: "JPG", webp: "WebP", avif: "AVIF", svg: "SVG", pdf: "PDF" };

/** The media type of the file. */
export const PICTURE_MIME_TYPES: Readonly<Record<PictureFormat, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
};

export type PictureRequestResult = { ok: true; request: PictureRequest } | { ok: false; message: string };

const REQUEST_FIELDS = new Set(["page_id", "source", "format", "size", "quality", "lossless", "background", "resampling", "outside", "frame_fill", "trim", "svg", "pdf"]);
const SVG_FIELDS = new Set(["layer_ids", "pictures", "picture_scale", "text"]);
const PDF_FIELDS = new Set(["pictures", "picture_scale"]);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;

function readSource(raw: unknown): PictureSource | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "area") return isText(raw.area_id) ? { kind: "area", area_id: raw.area_id } : null;
  const ids = raw.kind === "layers" ? raw.layer_ids : null;
  return Array.isArray(ids) && ids.length > 0 && ids.length <= 10_000 && ids.every(isText) ? { kind: "layers", layer_ids: [...ids] } : null;
}

function readSvgSettings(raw: unknown): SvgSettings | string {
  if (!isRecord(raw)) return "The SVG settings are not valid.";
  const unknown = Object.keys(raw).find((key) => !SVG_FIELDS.has(key));
  if (unknown !== undefined) return `The SVG settings have no field ${unknown}.`;
  for (const field of ["layer_ids", "pictures"] as const) {
    if (raw[field] !== undefined && typeof raw[field] !== "boolean") return `The field ${field} of the SVG settings is true or false.`;
  }
  const scale = raw.picture_scale ?? DEFAULT_SVG_SETTINGS.picture_scale;
  if (typeof scale !== "number" || !(scale >= 1 && scale <= 4)) return "The scale of the pictures inside an SVG is a number from 1 to 4.";
  const text = raw.text ?? DEFAULT_SVG_SETTINGS.text;
  if (text !== "outlines" && text !== "text") return "The text of an SVG is outlines or text.";
  return { layer_ids: raw.layer_ids === true, pictures: raw.pictures !== false, picture_scale: scale, text };
}

function readPdfSettings(raw: unknown): PdfSettings | string {
  if (!isRecord(raw)) return "The PDF settings are not valid.";
  const unknown = Object.keys(raw).find((key) => !PDF_FIELDS.has(key));
  if (unknown !== undefined) return `The PDF settings have no field ${unknown}.`;
  if (raw.pictures !== undefined && typeof raw.pictures !== "boolean") return "The field pictures of the PDF settings is true or false.";
  const scale = raw.picture_scale ?? DEFAULT_PDF_SETTINGS.picture_scale;
  if (typeof scale !== "number" || !(scale >= 1 && scale <= 4)) return "The scale of the pictures inside a PDF is a number from 1 to 4.";
  return { pictures: raw.pictures !== false, picture_scale: scale };
}

/** Reads a request from outside the app (a command line, an agent) and fills in what it leaves out. */
export function readPictureRequest(raw: unknown): PictureRequestResult {
  const no = (message: string): PictureRequestResult => ({ ok: false, message });
  if (!isRecord(raw) || !isText(raw.page_id)) return no("The picture request is not valid.");
  const unknown = Object.keys(raw).find((key) => !REQUEST_FIELDS.has(key));
  if (unknown !== undefined) return no(`A picture request has no field ${unknown}.`);
  const source = readSource(raw.source);
  if (!source) return no("A picture needs an export area or at least one layer.");

  const format = PICTURE_FORMATS.find((item) => item === (raw.format ?? "png"));
  if (!format) return no("The format of a picture is png, jpg, webp, avif, svg or pdf.");

  const size = raw.size ?? { by: "scale", value: 1 };
  if (!isRecord(size) || (size.by !== "scale" && size.by !== "width" && size.by !== "height")) return no("The picture request is not valid.");
  const value = size.value;
  if (size.by === "scale") {
    if (typeof value !== "number" || !(value >= PICTURE_SCALE_RANGE[0] && value <= PICTURE_SCALE_RANGE[1])) return no("The scale of a picture is a number from 0.01 to 64.");
  } else if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1_000_000) {
    return no("The width or height of a picture is a whole number of pixels from 1.");
  }

  const quality = raw.quality ?? DEFAULT_PICTURE_QUALITY;
  if (typeof quality !== "number" || !Number.isInteger(quality) || quality < 1 || quality > 100) return no("The quality of a picture is a whole number from 1 to 100.");

  for (const field of ["lossless", "outside", "frame_fill", "trim"] as const) {
    if (raw[field] !== undefined && typeof raw[field] !== "boolean") return no(`The field ${field} of a picture is true or false.`);
  }

  const resampling = PICTURE_RESAMPLINGS.find((item) => item === (raw.resampling ?? "smooth"));
  if (!resampling) return no("The resampling of a picture is smooth, sharp or pixels.");

  let background: PictureSettings["background"] = format === "jpg" ? WHITE : "transparent";
  if (raw.background !== undefined) {
    const given = raw.background;
    const channel = (part: unknown): part is number => typeof part === "number" && Number.isInteger(part) && part >= 0 && part <= 255;
    if (given === "transparent") {
      if (format === "jpg") return no("JPG cannot be transparent. Choose a background color.");
      background = "transparent";
    } else if (isRecord(given) && channel(given.r) && channel(given.g) && channel(given.b)) {
      background = { r: given.r, g: given.g, b: given.b };
    } else {
      return no("The background of a picture is transparent or a color with r, g and b from 0 to 255.");
    }
  }

  if (format !== "svg" && raw.svg !== undefined) return no("Only an SVG picture has SVG settings.");
  const svg = format === "svg" ? readSvgSettings(raw.svg ?? {}) : undefined;
  if (typeof svg === "string") return no(svg);
  if (format !== "pdf" && raw.pdf !== undefined) return no("Only a PDF picture has PDF settings.");
  const pdf = format === "pdf" ? readPdfSettings(raw.pdf ?? {}) : undefined;
  if (typeof pdf === "string") return no(pdf);

  return {
    ok: true,
    request: {
      page_id: raw.page_id,
      source,
      format,
      size: { by: size.by, value },
      quality,
      lossless: raw.lossless === true,
      background,
      resampling,
      outside: raw.outside !== false,
      frame_fill: raw.frame_fill !== false,
      trim: raw.trim === true,
      ...(svg ? { svg } : {}),
      ...(pdf ? { pdf } : {}),
    },
  };
}

/**
 * The pixels of a picture whose size at 1x is `oneX` (whole pixels). A given width or height is exact; the other
 * side is taken from the same scale and rounded half up.
 */
export function pictureSize(oneX: { width: number; height: number }, size: PictureSize): { width: number; height: number; scale: number } {
  const side = (length: number, scale: number) => Math.max(1, Math.round(length * scale));
  if (size.by === "width") {
    const scale = size.value / oneX.width;
    return { width: size.value, height: side(oneX.height, scale), scale };
  }
  if (size.by === "height") {
    const scale = size.value / oneX.height;
    return { width: side(oneX.width, scale), height: size.value, scale };
  }
  return { width: side(oneX.width, size.value), height: side(oneX.height, size.value), scale: size.value };
}

/** A limit in millions of pixels, with one decimal where it has one: 16.7, 67.1. */
export const megapixels = (pixels: number): number => Math.floor(pixels / 100_000) / 10;

/** Why a picture of this size cannot be made, with the size and the limit; null when it can. */
export function pictureLimitProblem(format: PictureFormat, width: number, height: number): string | null {
  const limit = PICTURE_LIMITS[format];
  if (width <= limit.side && height <= limit.side && width * height <= limit.pixels) return null;
  if (format === "svg") return `The SVG would be ${width} × ${height} pixels. The most for SVG is ${limit.side} pixels on a side.`;
  if (format === "pdf") return `The PDF page would be ${width} × ${height} pixels. The most for PDF is ${limit.side} pixels (${limit.side * 0.75} pt) on a side.`;
  return `The picture would be ${width} × ${height} pixels. The most for ${PICTURE_FORMAT_NAMES[format]} is ${limit.side} pixels on a side and ${megapixels(limit.pixels)} megapixels.`;
}

/** How far the engine shrinks and enlarges what it draws (`REGION_SCALES` of the adapter). */
export const PICTURE_ENGINE_SCALES = [1 / 256, 512] as const;

/** Why a picture cannot be drawn at this scale, which a given width or height can ask for; null when it can. */
export function pictureScaleProblem(scale: number, width: number, height: number): string | null {
  const [least, most] = PICTURE_ENGINE_SCALES;
  if (scale >= least && scale <= most) return null;
  const limit = scale > most ? `The most is ${most} times the size in the design.` : `The least is 1/${1 / least} of the size in the design.`;
  return `The picture would be ${width} × ${height} pixels. ${limit}`;
}

/** A file name from the name of a layer or area, different from those already `used` (in any letter case). */
export function pictureFileName(name: string, format: PictureFormat, used: Iterable<string>): string {
  const taken = new Set(Array.from(used, (item) => item.toLowerCase()));
  const cleaned = sanitizeExportAreaFileBase(name);
  const base = cleaned === "area" && sanitizeExportAreaFileBase(`x${name}`) === "x" ? "picture" : cleaned;
  let candidate = `${base}.${format}`;
  for (let index = 2; taken.has(candidate.toLowerCase()); index += 1) candidate = `${base}-${index}.${format}`;
  return candidate;
}

export type IsolateResult =
  | {
      ok: true;
      document: Document;
      /** The chosen layers, without those inside other chosen ones, in page order. */
      layerIds: string[];
      /** Every layer that is drawn: the chosen ones, what is in them and the effect sources they use. */
      drawnIds: string[];
      /** The names of the chosen layers that are hidden and so are not in the picture, in page order. */
      hidden: string[];
    }
  | { ok: false; message: string };

/**
 * A copy of the document in which only the chosen layers (and what is in them) are drawn, at the place the page
 * gives them. The tree stays, so auto layout and grids come out as on the page: the layers around become
 * see-through and lose nothing of their size, the parents lose their paint, effects, opacity and clipping. Masks
 * and boolean shapes that the chosen layers use stay as they are; a layer that is not drawn uses none, so that a
 * chosen mask or part of a boolean shape shows its own shape. A hidden layer of the choice is left out and named;
 * a choice with nothing shown in it is refused. The document itself is not changed.
 */
export function isolateLayers(document: Document, pageId: string, layerIds: readonly string[], options: { frameFill?: boolean } = {}): IsolateResult {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return { ok: false, message: `Page ${pageId} is not part of this document.` };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const ancestorsOf = (node: Node): Node[] => {
    const out: Node[] = [];
    for (let at = node.parent_id && byId.get(node.parent_id.value); at && out.length < page.nodes.length; at = at.parent_id && byId.get(at.parent_id.value)) out.push(at);
    return out;
  };
  // As the canvas shows it: an on/off variable decides over what the layer stores.
  const isHidden = hiddenLayers(document);
  const chosen = new Set<string>();
  const hidden = new Set<string>();
  for (const id of layerIds) {
    const node = byId.get(id);
    if (!node) return { ok: false, message: `Layer ${id} is not on this page.` };
    const above = ancestorsOf(node);
    if (isHidden(node) || above.some(isHidden)) {
      hidden.add(id);
      continue;
    }
    if (above.some((item) => item.kind === "instance")) return { ok: false, message: `The layer ${node.name} is inside a component instance. Export the instance.` };
    chosen.add(id);
  }
  if (chosen.size === 0 && hidden.size > 0) return { ok: false, message: `The layer ${byId.get([...hidden][0]!)!.name} is hidden.` };

  /** The chosen layers, the effect sources they use, and everything in both. */
  const kept = new Set<string>();
  const queue = [...chosen];
  while (queue.length > 0) {
    const id = queue.pop()!;
    const node = byId.get(id);
    if (!node || kept.has(id)) continue;
    kept.add(id);
    for (const child of node.children) queue.push(child.value);
    const mask = node.surface?.mask?.mask_id;
    if (mask) queue.push(mask);
    for (const argument of node.surface?.boolean?.argument_ids ?? []) queue.push(argument);
  }

  const above = new Set<string>();
  const roots = new Set<string>();
  for (const id of kept) {
    const chain = ancestorsOf(byId.get(id)!);
    for (const item of chain) if (!kept.has(item.id.value)) above.add(item.id.value);
    roots.add((chain.at(-1) ?? byId.get(id)!).id.value);
  }

  const order: string[] = [];
  const present = new Set<string>();
  const walk = (id: string): void => {
    const node = byId.get(id);
    if (!node || present.has(id)) return;
    present.add(id);
    if (chosen.has(id) && !ancestorsOf(node).some((item) => chosen.has(item.id.value))) order.push(id);
    for (const child of node.children) walk(child.value);
  };
  for (const root of page.ordered_root_ids) if (roots.has(root.value)) walk(root.value);

  const nodes = page.nodes.flatMap((node): Node[] => {
    const id = node.id.value;
    if (!present.has(id)) return [];
    if (above.has(id)) return [bare(node)];
    if (!kept.has(id)) return [{ ...withoutUses(node), opacity: 0 }];
    return [options.frameFill === false && order.includes(id) && node.kind === "frame" ? withoutFill(node) : node];
  });
  const { sections: _sections, export_areas: _areas, prototype: _prototype, ...rest } = page;
  const ordered_root_ids: Id[] = page.ordered_root_ids.filter((id) => roots.has(id.value));
  return {
    ok: true,
    layerIds: order,
    drawnIds: nodes.flatMap((node) => (kept.has(node.id.value) ? [node.id.value] : [])),
    document: { ...document, manifest: { ...document.manifest, pages: [{ ...rest, nodes, ordered_root_ids }] } },
    hidden: page.nodes.filter((node) => hidden.has(node.id.value)).map((node) => node.name),
  };
}

/** A layer a mask or a boolean shape uses is painted only through it; a layer that is not drawn must not hold one. */
function withoutUses(node: Node): Node {
  if (!node.surface?.mask && !node.surface?.boolean) return node;
  const { mask: _mask, boolean: _boolean, ...surface } = node.surface;
  return { ...node, surface };
}

/** A parent of a chosen layer: its box and its layout, and nothing that paints, fades or cuts. */
function bare(node: Node): Node {
  const { surface: _surface, opacity: _opacity, token_bindings, ...rest } = node;
  const { fill: _fill, ...bindings } = token_bindings ?? {};
  return { ...rest, paint: { kind: "none" }, clip_content: false, ...(token_bindings ? { token_bindings: bindings } : {}) };
}

function withoutFill(node: Node): Node {
  const { fill: _fill, ...bindings } = node.token_bindings ?? {};
  return {
    ...node,
    paint: { kind: "none" },
    ...(node.surface ? { surface: { ...node.surface, fills: [] } } : {}),
    ...(node.token_bindings ? { token_bindings: bindings } : {}),
  };
}
