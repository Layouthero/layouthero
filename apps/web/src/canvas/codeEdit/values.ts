// E075: the values of CSS the editor takes, read into what a layer stores. Null: not a value it takes.
import type { Paint } from "@layouthero/core";
import { parseColor } from "../colorSpaces.ts";

const NUMBER = "-?(?:\\d+(?:\\.\\d*)?|\\.\\d+)";
const PX = new RegExp(`^(${NUMBER})px$`, "i");
const PLAIN = new RegExp(`^${NUMBER}$`);

/** A length in px; `0` needs no unit. */
export function px(value: string): number | null {
  const found = PX.exec(value)?.[1];
  if (found !== undefined) return Number(found);
  return PLAIN.test(value) && Number(value) === 0 ? 0 : null;
}

export const plain = (value: string): number | null => (PLAIN.test(value) ? Number(value) : null);

const byte = (value: number): number => Math.max(0, Math.min(255, Math.round(value)));

/** `#rgb[a]`, `#rrggbb[aa]`, `rgb[a]()`, `hsl[a]()`, `oklch()`, `oklab()`, `transparent`, `none`, black and white. */
export function paint(value: string): Paint | null {
  const text = value.trim().toLowerCase();
  if (text === "transparent" || text === "none") return { kind: "none" };
  const solid = (rgb: { r: number; g: number; b: number }, a: number): Paint => ({ kind: "solid", r: rgb.r, g: rgb.g, b: rgb.b, a });
  if (text === "white" || text === "black") return solid(text === "white" ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 }, 255);
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const long = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const channel = (at: number) => Number.parseInt(long.slice(at, at + 2), 16);
    return solid({ r: channel(0), g: channel(2), b: channel(4) }, long.length === 8 ? channel(6) : 255);
  }
  const call = /^(rgba?|hsla?|oklch|oklab)\(([^()]*)\)$/.exec(text);
  if (!call) return null;
  const form = call[1]!.replace(/a$/, "");
  let body = call[2]!.trim();
  let alpha = 255;
  // The fourth value stands after a slash, or is the fourth of a list with commas.
  const parts = body.includes("/") ? body.split("/") : body.split(",");
  if ((body.includes("/") && parts.length === 2) || parts.length === 4) {
    const last = parts.pop()!.trim();
    const part = last.endsWith("%") ? plain(last.slice(0, -1)) : plain(last);
    if (part === null || part < 0 || part > (last.endsWith("%") ? 100 : 1)) return null;
    alpha = byte((last.endsWith("%") ? part / 100 : part) * 255);
    body = parts.join(",").trim();
  }
  const read = parseColor(`${form}(${body})`, "rgb");
  return read ? solid(read.rgb, alpha) : null;
}
