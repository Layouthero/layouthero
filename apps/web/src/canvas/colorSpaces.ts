// A color as a person types and reads it (A114, A115). The document keeps sRGB with 8 bits; these are five ways to
// write that value. The numbers shown read back as the same three bytes.

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export type ColorFormat = "hex" | "rgb" | "hsl" | "oklch" | "oklab";
export const COLOR_FORMATS: readonly ColorFormat[] = ["hex", "rgb", "hsl", "oklch", "oklab"];

export interface ReadColor {
  rgb: Rgb;
  /** The value lies outside sRGB, and the nearest color of the same lightness and hue was taken. */
  taken: boolean;
}

/** The largest chroma, and the largest a or b, a field takes; sRGB ends near 0.32. */
const MAX_CHROMA = 0.5;

const num = (value: number, digits: number): string => String(Number(value.toFixed(digits)) + 0);

const toLinear = (byte: number): number => {
  const v = byte / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255;

/** Oklab by Björn Ottosson, from and to sRGB. */
function toOklab({ r, g, b }: Rgb): [number, number, number] {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** The three channels in 0..255 before rounding; outside that range the color is not in sRGB. */
/** How far two colors look from each other: their distance in OKLab, times 100. White to black is 100. */
export function colorDistance(one: Rgb, other: Rgb): number {
  const [l1, a1, b1] = toOklab(one);
  const [l2, a2, b2] = toOklab(other);
  return 100 * Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function fromOklab(lightness: number, a: number, b: number): [number, number, number] {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * Inside sRGB, or so near that nobody needs telling: a value written with three or four digits, as color tools
 * write it, misses its own byte by up to about one.
 */
const fits = (channels: readonly number[]): boolean => channels.every((v) => v >= -1.5 && v <= 256.5);
const bytes = ([r, g, b]: readonly number[]): Rgb => {
  const byte = (v: number) => Math.min(255, Math.max(0, Math.round(v))) + 0;
  return { r: byte(r!), g: byte(g!), b: byte(b!) };
};

/** The color, or the one of the same lightness and hue with the most chroma sRGB has. */
function inGamut(lightness: number, a: number, b: number): ReadColor {
  const channels = fromOklab(lightness, a, b);
  if (fits(channels)) return { rgb: bytes(channels), taken: false };
  let inside = 0;
  let outside = 1;
  for (let step = 0; step < 24; step += 1) {
    const half = (inside + outside) / 2;
    if (fits(fromOklab(lightness, a * half, b * half))) inside = half;
    else outside = half;
  }
  return { rgb: bytes(fromOklab(lightness, a * inside, b * inside)), taken: true };
}

function toHsl({ r, g, b }: Rgb): [number, number, number] {
  const [x, y, z] = [r / 255, g / 255, b / 255];
  const max = Math.max(x, y, z);
  const min = Math.min(x, y, z);
  const lightness = (max + min) / 2;
  const span = max - min;
  if (span === 0) return [0, 0, lightness * 100];
  const saturation = span / (1 - Math.abs(2 * lightness - 1));
  const sixth = max === x ? ((y - z) / span + 6) % 6 : max === y ? (z - x) / span + 2 : (x - y) / span + 4;
  return [sixth * 60, saturation * 100, lightness * 100];
}

function fromHsl(hue: number, saturation: number, lightness: number): Rgb {
  const s = saturation / 100;
  const l = lightness / 100;
  const spread = s * Math.min(l, 1 - l);
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return (l - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
  };
  return bytes([channel(0), channel(8), channel(4)]);
}

export function formatColor(rgb: Rgb, format: ColorFormat): string {
  if (format === "hex") return `#${[rgb.r, rgb.g, rgb.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  if (format === "rgb") return `${rgb.r}, ${rgb.g}, ${rgb.b}`;
  if (format === "hsl") {
    const [h, s, l] = toHsl(rgb);
    return `${num(h, 1)}, ${num(s, 1)}%, ${num(l, 1)}%`;
  }
  const [lightness, a, b] = toOklab(rgb);
  // Five digits: with four, thousands of the 16.7 million colors would read back one step off.
  if (format === "oklab") return `${num(lightness, 5)} ${num(a, 5)} ${num(b, 5)}`;
  const chroma = Number(Math.hypot(a, b).toFixed(5));
  const hue = chroma === 0 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return `${num(lightness, 5)} ${num(chroma, 5)} ${num(hue, 3)}`;
}

/** Three numbers, each with whether it was written as a percent. */
function three(body: string): Array<{ value: number; percent: boolean }> | null {
  const parts = body.split(/[\s,/]+/).filter(Boolean);
  if (parts.length !== 3) return null;
  const read = parts.map((part) => {
    const found = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(%|deg|°)?$/.exec(part);
    return found ? { value: Number(found[1]), percent: found[2] === "%" } : null;
  });
  return read.every((part) => part !== null) ? (read as Array<{ value: number; percent: boolean }>) : null;
}

const between = (value: number, from: number, to: number): boolean => value >= from && value <= to;

/**
 * Reads a color typed in `format`. A value that names its form (`#…`, `rgb(…)`, `oklch(…)`) is read as that.
 * Null when it is no color or a number is out of its range.
 */
export function parseColor(text: string, format: ColorFormat): ReadColor | null {
  const trimmed = text.trim().toLowerCase();
  const named = /^(rgb|hsl|oklch|oklab)\((.*)\)$/.exec(trimmed);
  const form: ColorFormat = named ? (named[1] as ColorFormat) : trimmed.startsWith("#") ? "hex" : format;
  const body = named ? named[2]! : trimmed;
  if (form === "hex") {
    const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(body)?.[1];
    if (!digits) return null;
    const long = digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits;
    const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(long.slice(at, at + 2), 16));
    return { rgb: { r: r!, g: g!, b: b! }, taken: false };
  }
  const parts = three(body);
  if (!parts) return null;
  const [first, second, third] = parts as [(typeof parts)[number], (typeof parts)[number], (typeof parts)[number]];
  if (form === "rgb") {
    const values = parts.map((part) => (part.percent ? (part.value * 255) / 100 : part.value));
    return values.every((v) => between(v, 0, 255)) ? { rgb: bytes(values), taken: false } : null;
  }
  if (form === "hsl") {
    if (!between(second.value, 0, 100) || !between(third.value, 0, 100) || !between(first.value, -360, 360)) return null;
    return { rgb: fromHsl((first.value + 360) % 360, second.value, third.value), taken: false };
  }
  const lightness = first.percent ? first.value / 100 : first.value;
  if (!between(lightness, 0, 1)) return null;
  if (form === "oklab") {
    const a = second.percent ? (second.value * 0.4) / 100 : second.value;
    const b = third.percent ? (third.value * 0.4) / 100 : third.value;
    if (!between(a, -MAX_CHROMA, MAX_CHROMA) || !between(b, -MAX_CHROMA, MAX_CHROMA)) return null;
    return inGamut(lightness, a, b);
  }
  const chroma = second.percent ? (second.value * 0.4) / 100 : second.value;
  if (!between(chroma, 0, MAX_CHROMA) || !between(third.value, -360, 360)) return null;
  const hue = (third.value * Math.PI) / 180;
  return inGamut(lightness, chroma * Math.cos(hue), chroma * Math.sin(hue));
}
