// V5-F14 (export.settings.1): what to export, said once and kept in the design. A row is one file: the fields of a
// picture request (pictureExport.ts) with a text before and after the name. Rows stand on a layer
// (`Node.export_settings`) and on an export area; presets (`Document.export_presets`) are lists of rows that are
// copied onto them. A field with its default is not written. Mirrors `export_settings.rs`; the Rust core reads the
// same cases (`__fixtures__/export-settings-cases.json`).
import {
  DEFAULT_PDF_SETTINGS,
  DEFAULT_PICTURE_QUALITY,
  DEFAULT_SVG_SETTINGS,
  PICTURE_FORMATS,
  PICTURE_RESAMPLINGS,
  PICTURE_SCALE_RANGE,
  type PdfSettings,
  type PictureColor,
  type PictureFormat,
  type PictureResampling,
  type PictureSettings,
  type PictureSize,
  type SvgSettings,
} from "./pictureExport";
import { componentsInUse } from "./library";
import type { Document, Id, Node } from "./index";

export const EXPORT_SETTINGS_FEATURE = "export.settings.1";

/** The formats a row can name. A later format is one more name here, and one more required feature. */
export const EXPORT_ROW_FORMATS = PICTURE_FORMATS;

export const MAX_EXPORT_ROWS = 10;
export const MAX_EXPORT_PRESETS = 50;
export const MAX_EXPORT_PRESET_NAME_LENGTH = 80;
/** A prefix or suffix, in characters. */
export const MAX_EXPORT_AFFIX_LENGTH = 32;

export interface ExportRow {
  format?: PictureFormat;
  size?: PictureSize;
  quality?: number;
  lossless?: boolean;
  background?: PictureColor | "transparent";
  resampling?: PictureResampling;
  outside?: boolean;
  frame_fill?: boolean;
  /** Only on an SVG row: the settings of the export window (0.4.1) that differ from the usual ones. */
  svg?: Partial<SvgSettings>;
  /** Only on a PDF row (0.4.2), in the same way. */
  pdf?: Partial<PdfSettings>;
  prefix?: string;
  suffix?: string;
}

export interface ExportPreset {
  id: Id;
  name: string;
  rows: ExportRow[];
}

const ROW_KEYS = ["format", "size", "quality", "lossless", "background", "resampling", "outside", "frame_fill", "svg", "pdf", "prefix", "suffix"] as const;
const WHITE: PictureColor = { r: 255, g: 255, b: 255 };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const channel = (part: unknown): boolean => typeof part === "number" && Number.isInteger(part) && part >= 0 && part <= 255;
const onlyKeys = (value: Record<string, unknown>, keys: readonly string[]): string | undefined => Object.keys(value).find((key) => !keys.includes(key));

function sizeError(size: unknown): string | null {
  if (!isRecord(size) || onlyKeys(size, ["by", "value"]) !== undefined) return "a size is { by, value }";
  const { by, value } = size;
  if (by === "scale") {
    return typeof value === "number" && value >= PICTURE_SCALE_RANGE[0] && value <= PICTURE_SCALE_RANGE[1] ? null : "a scale is a number from 0.01 to 64";
  }
  if (by !== "width" && by !== "height") return "a size is by scale, width or height";
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1_000_000 ? null : "a width or height is a whole number of pixels from 1";
}

function backgroundError(background: unknown): string | null {
  if (background === "transparent") return null;
  const color = isRecord(background) && onlyKeys(background, ["r", "g", "b"]) === undefined;
  return color && channel(background.r) && channel(background.g) && channel(background.b) ? null : "a background is transparent or a color with r, g and b from 0 to 255";
}

/** The SVG or PDF settings of a row: only its own format has them. */
function settingsError(settings: unknown, format: unknown, kind: "svg" | "pdf"): string | null {
  const name = kind === "svg" ? "SVG" : "PDF";
  if (format !== kind) return `only ${kind === "svg" ? "an SVG" : "a PDF"} row has ${name} settings`;
  const keys = kind === "svg" ? ["layer_ids", "pictures", "picture_scale", "text"] : ["pictures", "picture_scale"];
  if (!isRecord(settings) || onlyKeys(settings, keys) !== undefined) return `the ${name} settings are { ${keys.join(", ")} }`;
  for (const key of ["layer_ids", "pictures"]) {
    if (settings[key] !== undefined && typeof settings[key] !== "boolean") return `${key} is true or false`;
  }
  const { picture_scale: scale, text } = settings;
  if (scale !== undefined && !(typeof scale === "number" && scale >= 1 && scale <= 4)) return "a picture scale is a number from 1 to 4";
  return text === undefined || text === "outlines" || text === "text" ? null : "the text of an SVG is outlines or text";
}

function rowError(row: unknown): string | null {
  if (!isRecord(row)) return "a row is an object";
  const unknown = onlyKeys(row, ROW_KEYS);
  if (unknown !== undefined) return `a row has no field ${unknown}`;
  const empty = Object.keys(row).find((key) => row[key] === null);
  if (empty !== undefined) return `${empty} must not be null`;
  const { format, size, quality, lossless, background, resampling, outside, frame_fill, prefix, suffix } = row;
  if (format !== undefined && !EXPORT_ROW_FORMATS.includes(format as PictureFormat)) {
    return `this version cannot write the format ${JSON.stringify(format)}; it writes ${EXPORT_ROW_FORMATS.join(", ")}`;
  }
  if (size !== undefined) {
    if (format === "svg") return "an SVG row has no size";
    const problem = sizeError(size);
    if (problem) return problem;
  }
  if (quality !== undefined && !(typeof quality === "number" && Number.isInteger(quality) && quality >= 1 && quality <= 100)) return "a quality is a whole number from 1 to 100";
  for (const [key, value] of Object.entries({ lossless, outside, frame_fill })) {
    if (value !== undefined && typeof value !== "boolean") return `${key} is true or false`;
  }
  for (const kind of ["svg", "pdf"] as const) {
    const problem = row[kind] === undefined ? null : settingsError(row[kind], format, kind);
    if (problem) return problem;
  }
  if (resampling !== undefined && !PICTURE_RESAMPLINGS.includes(resampling as PictureResampling)) return "a resampling is smooth, sharp or pixels";
  if (background !== undefined) {
    const problem = backgroundError(background);
    if (problem) return problem;
    if (background === "transparent" && format === "jpg") return "JPG cannot be transparent";
  }
  for (const [key, value] of Object.entries({ prefix, suffix })) {
    if (value !== undefined && !(typeof value === "string" && Array.from(value).length <= MAX_EXPORT_AFFIX_LENGTH)) {
      return `a ${key} is a text of at most ${MAX_EXPORT_AFFIX_LENGTH} characters`;
    }
  }
  return null;
}

/** Why `rows` is not a list a layer, an area or a preset can keep; null when it is. */
export function exportRowsError(rows: unknown, context = "export_settings"): string | null {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_EXPORT_ROWS) return `${context} is a list of 1 to ${MAX_EXPORT_ROWS} rows`;
  for (let at = 0; at < rows.length; at += 1) {
    const problem = rowError(rows[at]);
    if (problem) return `${context}[${at}]: ${problem}`;
  }
  return null;
}

export function exportPresetsError(presets: unknown, context = "export_presets"): string | null {
  if (!Array.isArray(presets) || presets.length > MAX_EXPORT_PRESETS) return `${context} is a list of at most ${MAX_EXPORT_PRESETS} presets`;
  const seen = new Set<string>();
  for (let at = 0; at < presets.length; at += 1) {
    const preset: unknown = presets[at];
    const where = `${context}[${at}]`;
    if (!isRecord(preset) || onlyKeys(preset, ["id", "name", "rows"]) !== undefined) return `${where} is { id, name, rows }`;
    // A file keeps the id as text, the model as { value }.
    const id = isRecord(preset.id) ? preset.id.value : preset.id;
    if (typeof id !== "string" || id.length === 0 || id.length > 128) return `${where}.id is not valid`;
    if (seen.has(id)) return `${where}.id ${id} is used twice`;
    seen.add(id);
    const { name } = preset;
    if (typeof name !== "string" || name.trim().length === 0 || Array.from(name).length > MAX_EXPORT_PRESET_NAME_LENGTH) {
      return `${where}.name is a text of 1 to ${MAX_EXPORT_PRESET_NAME_LENGTH} characters`;
    }
    const rows = exportRowsError(preset.rows, `${where}.rows`);
    if (rows) return rows;
  }
  return null;
}

/** What a row says, with everything it leaves out filled in. */
export function rowSettings(row: ExportRow): PictureSettings & { prefix: string; suffix: string } {
  const format = row.format ?? "png";
  return {
    format,
    size: row.size ? { by: row.size.by, value: row.size.value } : { by: "scale", value: 1 },
    quality: row.quality ?? DEFAULT_PICTURE_QUALITY,
    lossless: row.lossless ?? false,
    background: row.background ?? (format === "jpg" ? { ...WHITE } : "transparent"),
    resampling: row.resampling ?? "smooth",
    outside: row.outside ?? true,
    frame_fill: row.frame_fill ?? true,
    trim: false,
    ...(format === "svg" ? { svg: { ...DEFAULT_SVG_SETTINGS, ...row.svg } } : {}),
    ...(format === "pdf" ? { pdf: { ...DEFAULT_PDF_SETTINGS, ...row.pdf } } : {}),
    prefix: row.prefix ?? "",
    suffix: row.suffix ?? "",
  };
}

const isWhite = (color: PictureColor): boolean => color.r === 255 && color.g === 255 && color.b === 255;

/** The settings that differ from the usual ones, in the order of those; undefined when none does. */
function changed<T extends object>(settings: T | undefined, usual: Readonly<T>): Partial<T> | undefined {
  const found = (Object.keys(usual) as (keyof T)[]).filter((key) => settings !== undefined && settings[key] !== usual[key]);
  return found.length > 0 ? (Object.fromEntries(found.map((key) => [key, settings![key]])) as Partial<T>) : undefined;
}

/** The row as a file keeps it: only what differs from the default, in one order of keys. `row` is valid. */
export function normalizedExportRow(row: ExportRow): ExportRow {
  const all = rowSettings(row);
  const background = all.background === "transparent" ? all.background : { r: all.background.r, g: all.background.g, b: all.background.b };
  const usual = all.format === "jpg" ? background !== "transparent" && isWhite(background) : background === "transparent";
  const svg = changed(all.svg, DEFAULT_SVG_SETTINGS);
  const pdf = changed(all.pdf, DEFAULT_PDF_SETTINGS);
  return {
    ...(all.format !== "png" ? { format: all.format } : {}),
    ...(all.size.by !== "scale" || all.size.value !== 1 ? { size: all.size } : {}),
    ...(all.quality !== DEFAULT_PICTURE_QUALITY ? { quality: all.quality } : {}),
    ...(all.lossless ? { lossless: true } : {}),
    ...(usual ? {} : { background }),
    ...(all.resampling !== "smooth" ? { resampling: all.resampling } : {}),
    ...(all.outside ? {} : { outside: false }),
    ...(all.frame_fill ? {} : { frame_fill: false }),
    ...(svg ? { svg } : {}),
    ...(pdf ? { pdf } : {}),
    ...(all.prefix ? { prefix: all.prefix } : {}),
    ...(all.suffix ? { suffix: all.suffix } : {}),
  };
}

export const normalizedExportRows = (rows: readonly ExportRow[]): ExportRow[] => rows.map(normalizedExportRow);

export const normalizedExportPresets = (presets: readonly ExportPreset[]): ExportPreset[] =>
  presets.map((preset) => ({ id: { value: preset.id.value }, name: preset.name.trim(), rows: normalizedExportRows(preset.rows) }));

/**
 * The rows a layer is exported with: its own, or, for an instance without rows of its own, those of the root of its
 * component. A pinned library gives the component as it was published.
 */
export function exportRowsOf(document: Document, node: Node): readonly ExportRow[] {
  if (node.export_settings?.length) return node.export_settings;
  if (node.kind !== "instance") return [];
  const components = new Map(componentsInUse(document).map((component) => [component.id.value, component]));
  const seen = new Set<string>();
  for (let at = node.component_ref?.value; at && !seen.has(at); ) {
    seen.add(at);
    const component = components.get(at);
    const root = component?.nodes.find((item) => item.id.value === component.root_node_id.value);
    if (root?.export_settings?.length) return root.export_settings;
    // The root can be an instance itself.
    at = root?.component_ref?.value;
  }
  return [];
}

/** Whether a raw layer or area carries rows. */
export const nodeUsesExportSettings = (node: Record<string, unknown>): boolean => node.export_settings !== undefined && node.export_settings !== null;

/** Whether a raw document keeps presets, or rows on an export area. Layers are looked at with every other layer. */
export function documentUsesExportSettings(document: Record<string, unknown>): boolean {
  if (Array.isArray(document.export_presets) && document.export_presets.length > 0) return true;
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  const pages = Array.isArray(manifest.pages) ? manifest.pages : [];
  return pages.some((page) => isRecord(page) && Array.isArray(page.export_areas) && page.export_areas.some((area) => isRecord(area) && nodeUsesExportSettings(area)));
}
