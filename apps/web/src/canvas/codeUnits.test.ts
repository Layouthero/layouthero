// 0.5.2: values in your units. Pure helpers for the code view: a colour in seven
// ways, a length in px/rem/pt/dp (sp for text under dp), and the rewrite of one
// CSS declaration at a time. Downloads never use these.
import { describe, expect, it } from "vitest";
import {
  convertLength,
  cssSafeCodeUnits,
  DEFAULT_CODE_UNITS,
  formatCodeColor,
  rewriteCssText,
  rewriteDeclaration,
  rewriteHtmlText,
  rewriteTsxText,
  sanitizeCodeUnits,
  type CodeUnitsPreference,
} from "./codeUnits";

const hex: CodeUnitsPreference = { color: "hex", unit: "px", scale: 1 };
const rem: CodeUnitsPreference = { color: "rgb", unit: "rem", scale: 1 };
const dp: CodeUnitsPreference = { color: "android", unit: "dp", scale: 2 };

describe("formatCodeColor", () => {
  it("writes HEX, RGB, HSL and OKLCH from the design colour", () => {
    expect(formatCodeColor({ r: 255, g: 0, b: 128 }, "hex")).toBe("#ff0080");
    expect(formatCodeColor({ r: 255, g: 0, b: 128 }, "rgb")).toBe("rgb(255, 0, 128)");
    expect(formatCodeColor({ r: 255, g: 0, b: 0 }, "hsl")).toBe("hsl(0, 100%, 50%)");
    expect(formatCodeColor({ r: 255, g: 255, b: 255 }, "oklch")).toBe("oklch(1 0 0)");
    expect(formatCodeColor({ r: 0, g: 0, b: 0 }, "oklch")).toBe("oklch(0 0 0)");
  });

  it("keeps alpha in HEX, RGB, HSL and OKLCH", () => {
    const half = { r: 255, g: 0, b: 128, a: 0.5 };
    expect(formatCodeColor(half, "hex")).toBe("#ff008080");
    expect(formatCodeColor(half, "rgb")).toBe("rgba(255, 0, 128, 0.5)");
    expect(formatCodeColor(half, "hsl")).toBe("hsla(329.9, 100%, 50%, 0.5)");
    expect(formatCodeColor(half, "oklch")).toMatch(/^oklch\(.* \/ 0\.5\)$/);
    expect(formatCodeColor({ r: 255, g: 0, b: 128, a: 1 }, "rgb")).toBe("rgb(255, 0, 128)");
  });

  it("writes SwiftUI, Android and Flutter", () => {
    expect(formatCodeColor({ r: 255, g: 128, b: 0 }, "swiftui")).toBe("Color(red: 1, green: 0.502, blue: 0)");
    expect(formatCodeColor({ r: 255, g: 128, b: 0, a: 0.5 }, "swiftui")).toBe("Color(red: 1, green: 0.502, blue: 0, opacity: 0.5)");
    expect(formatCodeColor({ r: 255, g: 128, b: 0 }, "android")).toBe("0xFFFF8000");
    expect(formatCodeColor({ r: 255, g: 128, b: 0, a: 0.5 }, "android")).toBe("0x80FF8000");
    expect(formatCodeColor({ r: 255, g: 128, b: 0 }, "flutter")).toBe("Color(0xFFFF8000)");
    expect(formatCodeColor({ r: 255, g: 128, b: 0, a: 0.5 }, "flutter")).toBe("Color(0x80FF8000)");
  });
});

describe("convertLength", () => {
  it("divides by the design scale first, one design px is one pt or dp at 1x", () => {
    expect(convertLength(32, "pt", 1)).toBe("32pt");
    expect(convertLength(32, "dp", 1)).toBe("32dp");
    expect(convertLength(32, "dp", 2)).toBe("16dp");
    expect(convertLength(32, "pt", 3)).toBe("10.6667pt");
    expect(convertLength(16, "rem", 1)).toBe("1rem");
    expect(convertLength(24, "rem", 2)).toBe("0.75rem");
    expect(convertLength(16, "px", 2)).toBe("8px");
  });

  it("uses sp for a text size under dp and dp for other lengths", () => {
    expect(convertLength(20, "dp", 1, true)).toBe("20sp");
    expect(convertLength(20, "dp", 1, false)).toBe("20dp");
    expect(convertLength(20, "rem", 1, true)).toBe("1.25rem");
  });

  it("keeps negative and zero lengths and never writes -0", () => {
    expect(convertLength(-8, "rem", 1)).toBe("-0.5rem");
    expect(convertLength(-0.00001, "rem", 1)).toBe("0rem");
    expect(convertLength(0, "dp", 1)).toBe("0dp");
  });
});

describe("rewriteDeclaration", () => {
  it("converts colours and px lengths, leaving other units alone", () => {
    expect(rewriteDeclaration("background", "#ff0080", rem)).toBe("rgb(255, 0, 128)");
    expect(rewriteDeclaration("width", "120px", rem)).toBe("7.5rem");
    expect(rewriteDeclaration("width", "50%", rem)).toBe("50%");
    expect(rewriteDeclaration("width", "auto", rem)).toBe("auto");
    expect(rewriteDeclaration("padding", "8px 16px", rem)).toBe("0.5rem 1rem");
    expect(rewriteDeclaration("font-size", "20px", dp, true)).toBe("10sp");
    expect(rewriteDeclaration("color", "rgb(255, 0, 128)", dp)).toBe("0xFFFF0080");
  });

  it("keeps var(), calc(), strings, urls and unitless line height untouched", () => {
    expect(rewriteDeclaration("color", "var(--brand)", rem)).toBe("var(--brand)");
    expect(rewriteDeclaration("color", "var(--brand, #ff0080)", rem)).toBe("var(--brand, #ff0080)");
    expect(rewriteDeclaration("width", "calc(100% - 16px)", rem)).toBe("calc(100% - 16px)");
    expect(rewriteDeclaration("font-family", '"Inter Variable", sans-serif', rem)).toBe('"Inter Variable", sans-serif');
    expect(rewriteDeclaration("background", 'url("data:image/png;base64,AAA#x")', rem)).toBe('url("data:image/png;base64,AAA#x")');
    expect(rewriteDeclaration("line-height", "1.5", dp)).toBe("1.5");
    expect(rewriteDeclaration("line-height", "1.5", dp, true)).toBe("1.5");
  });

  it("keeps a shorthand with a colour and a length whole", () => {
    expect(rewriteDeclaration("box-shadow", "0px 2px 4px #00000080", rem)).toBe("0rem 0.125rem 0.25rem rgba(0, 0, 0, 0.502)");
  });
});

describe("rewriteCssText", () => {
  it("rewrites declarations line by line and leaves selectors, media queries and custom properties", () => {
    const css = [
      ".lh-node-1 {",
      "  width: 120px;",
      "  --brand: #ff0080;",
      "  color: var(--brand);",
      "}",
      "@media (max-width: 768px) {",
      "  .lh-node-1 {",
      "    width: 60px;",
      "  }",
      "}",
    ].join("\n");
    expect(rewriteCssText(css, rem)).toBe([
      ".lh-node-1 {",
      "  width: 7.5rem;",
      "  --brand: #ff0080;",
      "  color: var(--brand);",
      "}",
      "@media (max-width: 768px) {",
      "  .lh-node-1 {",
      "    width: 3.75rem;",
      "  }",
      "}",
    ].join("\n"));
  });

  it("rewrites a one-line rule declaration by declaration, and leaves a @font-face", () => {
    const css = [
      '.lh-document { position: relative; width: 800px; max-width: 100%; }',
      '@font-face { font-family: "Inter"; src: url("fonts/Inter-Regular.ttf"); }',
    ].join("\n");
    expect(rewriteCssText(css, rem)).toBe([
      ".lh-document { position: relative; width: 50rem; max-width: 100%; }",
      '@font-face { font-family: "Inter"; src: url("fonts/Inter-Regular.ttf"); }',
    ].join("\n"));
  });

  it("is the identity at the default choice", () => {
    const css = ".a {\n  width: 120px;\n  color: #ff0080;\n}";
    expect(rewriteCssText(css, hex)).toBe(css);
    expect(rewriteCssText(css, DEFAULT_CODE_UNITS)).toBe(css);
  });
});

describe("rewriteTsxText and rewriteHtmlText", () => {
  it("rewrites values inside a React style object and nothing else", () => {
    const tsx = 'const x = React.createElement("div", { className: "lh-node-1", style: {width: "120px", backgroundColor: "#ff0080", lineHeight: "1.5"} }, "Hello #ff0080");';
    expect(rewriteTsxText(tsx, rem)).toBe('const x = React.createElement("div", { className: "lh-node-1", style: {width: "7.5rem",backgroundColor: "rgb(255, 0, 128)",lineHeight: "1.5"} }, "Hello #ff0080");');
  });

  it("rewrites an inline style attribute and leaves text and class names", () => {
    expect(rewriteHtmlText('<div class="lh-node-1" style="width: 120px; color: #ff0080">120px</div>', rem))
      .toBe('<div class="lh-node-1" style="width: 7.5rem; color: rgb(255, 0, 128)">120px</div>');
  });
});

describe("sanitizeCodeUnits and cssSafeCodeUnits", () => {
  it("falls back to the default on a broken stored value", () => {
    expect(sanitizeCodeUnits(null)).toEqual(DEFAULT_CODE_UNITS);
    expect(sanitizeCodeUnits({ color: "swiftui" })).toEqual({ ...DEFAULT_CODE_UNITS, color: "swiftui" });
    expect(sanitizeCodeUnits({ color: "neon", unit: "furlong", scale: 9 })).toEqual(DEFAULT_CODE_UNITS);
    expect(sanitizeCodeUnits({ color: "flutter", unit: "dp", scale: 3 })).toEqual({ color: "flutter", unit: "dp", scale: 3 });
    // The scale counts for pt and dp only: px and rem are read as 1x.
    expect(sanitizeCodeUnits({ color: "hex", unit: "px", scale: 2 })).toEqual({ ...DEFAULT_CODE_UNITS });
    expect(sanitizeCodeUnits({ color: "rgb", unit: "rem", scale: 3 })).toEqual({ color: "rgb", unit: "rem", scale: 1 });
    expect(sanitizeCodeUnits({ color: "hex", unit: "pt", scale: 2 })).toEqual({ color: "hex", unit: "pt", scale: 2 });
    expect(sanitizeCodeUnits("hex")).toEqual(DEFAULT_CODE_UNITS);
  });

  it("clamps a CSS block to what CSS knows", () => {
    expect(cssSafeCodeUnits(dp)).toEqual({ color: "hex", unit: "px", scale: 1 });
    expect(cssSafeCodeUnits({ color: "oklch", unit: "rem", scale: 3 })).toEqual({ color: "oklch", unit: "rem", scale: 1 });
    expect(cssSafeCodeUnits({ color: "swiftui", unit: "pt", scale: 1 })).toEqual({ color: "hex", unit: "px", scale: 1 });
  });
});
