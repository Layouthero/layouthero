/** Colours for the colour field: hexadecimal codes, and hue, saturation and brightness for the picker. */
import { parseColor } from "../canvas/colorSpaces.ts";
import { effectiveArtworkTheme, resolveToken, type Document, type Rgba } from "@layouthero/core";

export interface Hsv {
  /** 0–360 */
  h: number;
  /** 0–1 */
  s: number;
  v: number;
}

export function toHsv({ r, g, b }: Pick<Rgba, "r" | "g" | "b">): Hsv {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const v = Math.max(red, green, blue);
  const range = v - Math.min(red, green, blue);
  if (range === 0) return { h: 0, s: 0, v };
  const sector = v === red ? ((green - blue) / range + 6) % 6 : v === green ? (blue - red) / range + 2 : (red - green) / range + 4;
  return { h: sector * 60, s: range / v, v };
}

export function fromHsv({ h, s, v }: Hsv, a = 255): Rgba {
  const part = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return { r: part(5), g: part(3), b: part(1), a };
}

export const sameColour = (a: Rgba | null, b: Rgba | null): boolean => a === b || (a !== null && b !== null && a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a);

export function hexOf({ r, g, b }: Pick<Rgba, "r" | "g" | "b">): string {
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/**
 * What parseColour reads, and hsl(), oklch() and oklab().
 * `taken`: the value lies outside sRGB and the nearest color was taken.
 */
export function readColour(text: string, alpha: number): { colour: Rgba; taken: boolean } | null {
  // hsl(), oklch() and oklab(); an opacity may follow a slash.
  const named = /^\s*(hsl|oklch|oklab)a?\(([^)/]*)(?:\/([^)]*))?\)\s*$/i.exec(text);
  if (named) {
    const read = parseColor(`${named[1]!.toLowerCase()}(${named[2]!})`, "hex");
    const opacity = named[3] === undefined ? alpha / 255 : named[3].trim().endsWith("%") ? parseFloat(named[3]) / 100 : Number(named[3]);
    return read && opacity >= 0 && opacity <= 1 ? { colour: { ...read.rgb, a: Math.round(opacity * 255) }, taken: read.taken } : null;
  }
  const colour = parseColour(text, alpha);
  return colour && { colour, taken: false };
}

/**
 * Reads what people paste: `#1428C8`, `1428c8`, the short `#14c`, codes with opacity and `rgb(20, 40, 200)`.
 * A code without opacity keeps the opacity `alpha`.
 */
export function parseColour(text: string, alpha: number): Rgba | null {
  const code = /^#?([0-9a-f]{3,8})$/i.exec(text.trim())?.[1];
  if (code && code.length !== 5 && code.length !== 7) {
    const full = code.length < 6 ? [...code].map((digit) => digit + digit).join("") : code;
    const [r, g, b, a] = [0, 2, 4, 6].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number, number];
    return { r, g, b, a: Number.isNaN(a) ? alpha : a };
  }
  const parts = /^rgba?\(([^)]*)\)$/i.exec(text.trim())?.[1]?.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3 || parts.length > 4) return null;
  const [r, g, b] = parts.map(Number) as [number, number, number];
  if (![r, g, b].every((part) => part >= 0 && part <= 255)) return null;
  const opacity = parts[3] === undefined ? alpha / 255 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : Number(parts[3]);
  return opacity >= 0 && opacity <= 1 ? { r: Math.round(r), g: Math.round(g), b: Math.round(b), a: Math.round(opacity * 255) } : null;
}

export interface UsedColour {
  colour: Rgba;
  /** The name of a colour token. */
  name?: string;
}

const MAX_USED = 21;

/** The colour tokens of the project, and the colours its layers use, the most used first. */
export function coloursOf(document: Document): { tokens: UsedColour[]; used: UsedColour[] } {
  const seen = new Map<string, { colour: Rgba; count: number }>();
  const add = ({ r, g, b, a }: Rgba) => {
    if (a === 0) return;
    const key = `${r},${g},${b},${a}`;
    const entry = seen.get(key);
    if (entry) entry.count += 1;
    else seen.set(key, { colour: { r, g, b, a }, count: 1 });
  };
  for (const node of document.manifest.pages.flatMap((page) => page.nodes)) {
    if (node.paint.kind === "solid") add(node.paint);
    for (const fill of node.surface?.fills ?? []) {
      if (fill.paint.kind === "solid") add(fill.paint.color);
      else if (fill.paint.kind === "gradient") fill.paint.gradient.stops.forEach((stop) => add(stop.color));
    }
    for (const stroke of node.surface?.strokes ?? []) add(stroke.color);
    for (const shadow of node.surface?.shadows ?? []) add(shadow.color);
  }
  const theme = effectiveArtworkTheme(document);
  const tokens = document.tokens.flatMap((token): UsedColour[] => {
    const resolved = token.kind.kind === "color" ? resolveToken(document.tokens, token.id, theme) : null;
    const typed = resolved?.ok ? resolved.value.typed : null;
    return typed?.kind === "color" ? [{ colour: { ...typed.value }, name: token.name }] : [];
  });
  const used = [...seen.values()].sort((a, b) => b.count - a.count).slice(0, MAX_USED).map(({ colour }) => ({ colour }));
  return { tokens, used };
}
