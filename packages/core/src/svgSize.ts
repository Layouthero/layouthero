// The size an SVG file asks for, by the rules a browser uses for a picture: its width and height, the
// missing one from the proportions of its viewBox, and 300×150 when the file says nothing.
import { MAX_COORDINATE } from "./index";

/** CSS px in one unit; font-relative units use the browser's default 16 px. */
const PX: Record<string, number> = { "": 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, em: 16, rem: 16, ex: 8 };

/** A length in CSS px; null for a percentage, a unit without a fixed size or anything else. */
export function svgLength(raw: string | undefined): number | null {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(raw ?? "");
  const unit = match && PX[match[2]!.toLowerCase()];
  return match && unit !== undefined && unit !== null ? Number(match[1]) * unit : null;
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return match ? (match[1] ?? match[2]) : undefined;
}

export interface SvgSize {
  width: number;
  height: number;
  /** The part of the drawing that is shown, when the file names it. */
  viewBox: { x: number; y: number; width: number; height: number } | null;
}

export function svgSize(svg: string): SvgSize {
  const tag = /<svg\b(?:"[^"]*"|'[^']*'|[^>"'])*>/i.exec(svg)?.[0] ?? "";
  const positive = (value: number | null) => (value !== null && Number.isFinite(value) && value > 0 ? value : null);
  const parts = (attribute(tag, "viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  const viewBox = parts.length === 4 && parts.every(Number.isFinite) && parts[2]! > 0 && parts[3]! > 0
    ? { x: parts[0]!, y: parts[1]!, width: parts[2]!, height: parts[3]! }
    : null;
  let width = positive(svgLength(attribute(tag, "width")));
  let height = positive(svgLength(attribute(tag, "height")));
  if (viewBox) {
    if (width === null && height === null) ({ width, height } = viewBox);
    width ??= (height! * viewBox.width) / viewBox.height;
    height ??= (width * viewBox.height) / viewBox.width;
  }
  width ??= 300;
  height ??= 150;
  // A size the canvas cannot hold is made smaller, never bent.
  const scale = Math.min(1, MAX_COORDINATE / Math.max(width, height));
  return { width: width * scale, height: height * scale, viewBox };
}
