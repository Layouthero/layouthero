// What a file chosen for the site must be, told by its bytes and not by its name.
import { isSvgText, sanitizeSvg, svgImportRejection, validateImage } from "@layouthero/core";
import { formatBytes } from "../components/formatBytes.ts";
import type { LocaleId } from "../i18n/format.ts";
import { translateNow } from "../i18n/index.ts";
import { drawSvg } from "./drawSvg.ts";
import type { ChosenFile } from "./siteFields.ts";

export const MAX_ICON_BYTES = 1024 * 1024;
export const MAX_SOCIAL_BYTES = 5 * 1024 * 1024;

export type Picked = { ok: true; file: ChosenFile } | { ok: false; message: string };

const refuse = (message: string): Picked => ({ ok: false, message });
const tooLarge = (size: number, max: number, locale: LocaleId) => refuse(translateNow("import.tooLarge", { size: formatBytes(size, locale), max: formatBytes(max, locale) }));

function raster(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  const read = validateImage(bytes);
  const type = read.ok ? read.info?.mime_type : undefined;
  return type === "image/png" || type === "image/jpeg" ? type : null;
}

export async function pickSocialPicture(file: File, locale: LocaleId): Promise<Picked> {
  if (file.size > MAX_SOCIAL_BYTES) return tooLarge(file.size, MAX_SOCIAL_BYTES, locale);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = raster(bytes);
  return mimeType ? { ok: true, file: { name: file.name, mimeType, bytes } } : refuse(translateNow("siteFields.picture.type"));
}

export async function pickIcon(file: File, locale: LocaleId): Promise<Picked> {
  if (file.size > MAX_ICON_BYTES) return tooLarge(file.size, MAX_ICON_BYTES, locale);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (raster(bytes) === "image/png") return { ok: true, file: { name: file.name, mimeType: "image/png", bytes } };
  const text = new TextDecoder().decode(bytes);
  if (!isSvgText(text)) return refuse(translateNow("siteFields.icon.type"));
  const sanitized = sanitizeSvg(text);
  if (svgImportRejection(sanitized)) return refuse(translateNow("import.svgRejected"));
  const drawn = await drawSvg(sanitized.svg);
  if (!drawn) return refuse(translateNow("siteFields.unreadable"));
  if (drawn.length > MAX_ICON_BYTES) return tooLarge(drawn.length, MAX_ICON_BYTES, locale);
  return { ok: true, file: { name: file.name, mimeType: "image/png", bytes: drawn } };
}
