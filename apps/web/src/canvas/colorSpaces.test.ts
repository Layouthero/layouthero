// A114 and A115: a color is typed and read as HEX, RGB, HSL, OKLCH or OKLab; the document keeps sRGB with 8 bits.
import { describe, expect, it } from "vitest";
import { COLOR_FORMATS, formatColor, parseColor, type ColorFormat, type Rgb } from "./colorSpaces.ts";

const color = (r: number, g: number, b: number): Rgb => ({ r, g, b });
const read = (text: string, format: ColorFormat) => parseColor(text, format);

describe("colors in five forms", () => {
  it("writes and reads known colors", () => {
    expect(formatColor(color(255, 0, 0), "hex")).toBe("#ff0000");
    expect(formatColor(color(255, 0, 0), "rgb")).toBe("255, 0, 0");
    expect(formatColor(color(255, 0, 0), "hsl")).toBe("0, 100%, 50%");
    expect(formatColor(color(255, 0, 0), "oklch")).toBe("0.62796 0.25768 29.234");
    expect(formatColor(color(255, 0, 0), "oklab")).toBe("0.62796 0.22486 0.12585");
    expect(formatColor(color(255, 255, 255), "oklch")).toBe("1 0 0");
    expect(formatColor(color(0, 0, 0), "hsl")).toBe("0, 0%, 0%");
    expect(read("#0a0B0c", "hex")).toEqual({ rgb: color(10, 11, 12), taken: false });
    expect(read("abc", "hex")).toEqual({ rgb: color(170, 187, 204), taken: false });
    expect(read("rgb(1 2 3)", "rgb")).toEqual({ rgb: color(1, 2, 3), taken: false });
    expect(read("hsl(120, 100%, 25%)", "hsl")).toEqual({ rgb: color(0, 128, 0), taken: false });
    expect(read("oklch(62.8% 0.2577 29.23)", "oklch")).toEqual({ rgb: color(255, 0, 0), taken: false });
    expect(read("0.628 0.2249 0.1258", "oklab")).toEqual({ rgb: color(255, 0, 0), taken: false });
  });

  it("reads a value written in another form, told by its name or its sign", () => {
    expect(read("#ff0000", "oklch")?.rgb).toEqual(color(255, 0, 0));
    expect(read("rgb(0, 0, 255)", "hex")?.rgb).toEqual(color(0, 0, 255));
    expect(read("oklab(1 0 0)", "rgb")?.rgb).toEqual(color(255, 255, 255));
  });

  it("refuses what is not a color or has a number out of range", () => {
    for (const [text, format] of [
      ["", "hex"], ["#12", "hex"], ["#12345g", "hex"],
      ["256, 0, 0", "rgb"], ["-1, 0, 0", "rgb"], ["1, 2", "rgb"], ["1, 2, 3, 4", "rgb"], ["a, b, c", "rgb"],
      ["0, 101%, 50%", "hsl"], ["0, 50%, -1%", "hsl"],
      ["1.1 0 0", "oklch"], ["-0.1 0 0", "oklch"], ["0.5 -0.1 0", "oklch"], ["0.5 0.6 0", "oklch"],
      ["0.5 0.6 0", "oklab"], ["0.5 0 -0.6", "oklab"],
    ] as const) {
      expect(read(text, format), `${format} ${text}`).toBeNull();
    }
  });

  it("takes the nearest color of sRGB, keeping lightness and hue, and says so", () => {
    const out = read("0.7 0.35 150", "oklch")!;
    expect(out.taken).toBe(true);
    const [lightness, chroma, hue] = formatColor(out.rgb, "oklch").split(" ").map(Number);
    expect(Math.abs(lightness! - 0.7)).toBeLessThan(0.01);
    expect(Math.abs(hue! - 150)).toBeLessThan(2);
    expect(chroma!).toBeLessThan(0.35);
    expect(chroma!).toBeGreaterThan(0.15);
    // What was taken reads back as itself.
    expect(read(formatColor(out.rgb, "oklch"), "oklch")).toEqual({ rgb: out.rgb, taken: false });
    expect(read("0.7 -0.3 0.1", "oklab")!.taken).toBe(true);
  });

  it("reads back every shown value as the same three bytes", () => {
    const steps = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 127, 128, 144, 200, 233, 250, 252, 253, 254, 255];
    const wrong: string[] = [];
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          for (const format of COLOR_FORMATS) {
            const text = formatColor(color(r, g, b), format);
            const back = parseColor(text, format);
            if (!back || back.taken || back.rgb.r !== r || back.rgb.g !== g || back.rgb.b !== b) wrong.push(`${format} ${r},${g},${b} -> ${text}`);
          }
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
