// V5-F14: the last choices of the export window, remembered on this device only. Nothing of them is stored in a design.
import {
  DEFAULT_PICTURE_QUALITY,
  DEFAULT_SVG_SETTINGS,
  PICTURE_FORMATS,
  PICTURE_RESAMPLINGS,
  type PictureColor,
  type PictureFormat,
  type PictureResampling,
  type PictureSize,
  type SvgSettings,
} from "@layouthero/core";

export interface PictureChoices {
  format: PictureFormat;
  by: PictureSize["by"];
  /** The number of each way of giving a size, as typed. */
  numbers: Record<PictureSize["by"], number>;
  quality: number;
  lossless: boolean;
  /** For a format that can be transparent: lay `color` under the picture anyway. JPG always does. */
  opaque: boolean;
  color: PictureColor;
  resampling: PictureResampling;
  outside: boolean;
  frameFill: boolean;
  trim: boolean;
  /** For SVG: letters as shapes, or as text that names its fonts. */
  svgText: SvgSettings["text"];
  layerIds: boolean;
  /** For SVG and PDF: what they cannot draw goes in as pictures, at `pictureScale`; otherwise it is left out. */
  pictures: boolean;
  pictureScale: number;
}

export const DEFAULT_CHOICES: PictureChoices = {
  format: "png",
  by: "scale",
  numbers: { scale: 1, width: 1000, height: 1000 },
  quality: DEFAULT_PICTURE_QUALITY,
  lossless: false,
  opaque: false,
  color: { r: 255, g: 255, b: 255 },
  resampling: "smooth",
  outside: true,
  frameFill: true,
  trim: false,
  svgText: DEFAULT_SVG_SETTINGS.text,
  layerIds: DEFAULT_SVG_SETTINGS.layer_ids,
  pictures: DEFAULT_SVG_SETTINGS.pictures,
  pictureScale: DEFAULT_SVG_SETTINGS.picture_scale,
};

const KEY = "layouthero.pictureExport.v1";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export function readChoices(): PictureChoices {
  let kept: unknown = null;
  try {
    kept = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    // Storage that is closed or a broken entry: the defaults.
  }
  if (!isRecord(kept)) return DEFAULT_CHOICES;
  const flag = (name: "lossless" | "opaque" | "outside" | "frameFill" | "trim" | "layerIds" | "pictures"): boolean => (typeof kept[name] === "boolean" ? (kept[name] as boolean) : DEFAULT_CHOICES[name]);
  const number = (value: unknown, otherwise: number): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : otherwise);
  const numbers = isRecord(kept.numbers) ? kept.numbers : {};
  const color = isRecord(kept.color) ? kept.color : {};
  const channel = (value: unknown): number => (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255 ? value : 255);
  return {
    format: PICTURE_FORMATS.find((item) => item === kept.format) ?? DEFAULT_CHOICES.format,
    by: (["scale", "width", "height"] as const).find((item) => item === kept.by) ?? DEFAULT_CHOICES.by,
    numbers: {
      scale: number(numbers.scale, DEFAULT_CHOICES.numbers.scale),
      width: number(numbers.width, DEFAULT_CHOICES.numbers.width),
      height: number(numbers.height, DEFAULT_CHOICES.numbers.height),
    },
    quality: Math.min(100, Math.round(number(kept.quality, DEFAULT_CHOICES.quality))),
    lossless: flag("lossless"),
    opaque: flag("opaque"),
    color: { r: channel(color.r), g: channel(color.g), b: channel(color.b) },
    resampling: PICTURE_RESAMPLINGS.find((item) => item === kept.resampling) ?? DEFAULT_CHOICES.resampling,
    outside: flag("outside"),
    frameFill: flag("frameFill"),
    trim: flag("trim"),
    svgText: kept.svgText === "text" ? "text" : "outlines",
    layerIds: flag("layerIds"),
    pictures: flag("pictures"),
    pictureScale: [1, 2, 3, 4].find((item) => item === kept.pictureScale) ?? DEFAULT_CHOICES.pictureScale,
  };
}

export function keepChoices(choices: PictureChoices): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(choices));
  } catch {
    // Not remembered; the export works without it.
  }
}

/** The request these choices make for chosen layers; still to be checked by `readPictureRequest`. */
export function requestFields(choices: PictureChoices, value: number): Record<string, unknown> {
  const { format } = choices;
  return {
    format,
    size: { by: choices.by, value },
    quality: choices.quality,
    lossless: format === "webp" && choices.lossless,
    background: format === "jpg" || choices.opaque ? choices.color : "transparent",
    resampling: choices.resampling,
    outside: choices.outside,
    frame_fill: choices.frameFill,
    trim: choices.trim,
    ...(format === "svg" ? { svg: { layer_ids: choices.layerIds, pictures: choices.pictures, picture_scale: choices.pictureScale, text: choices.svgText } } : {}),
    ...(format === "pdf" ? { pdf: { pictures: choices.pictures, picture_scale: choices.pictureScale } } : {}),
  };
}
