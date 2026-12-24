// Threat model tests — M5-03 (core: parser limits + SVG sanitization).
import {
  describe, it, expect,
} from "vitest";
import {
  validateImage,
  validateSvgXml,
  MAX_IMAGE_BYTES,
} from "../image";
import { sanitizeSvg } from "../svg";

describe("T-02 parser limits (image + SVG)", () => {
  it("rejects image exceeding 10 MB cap", () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big[0] = 0x89; big[1] = 0x50; big[2] = 0x4e; big[3] = 0x47; // PNG sig
    const r = validateImage(big);
    expect(r.ok).toBe(false);
    expect(r.errors.some((e) => e.toLowerCase().includes("exceeds"))).toBe(true);
  });

  it("rejects empty input", () => {
    expect(validateImage(new Uint8Array(0)).ok).toBe(false);
    expect(validateSvgXml("")).toBe(false);
    expect(validateSvgXml("not svg")).toBe(false);
  });

  it("rejects malformed SVG (unclosed tags)", () => {
    expect(validateSvgXml("<svg><rect></rect>")).toBe(false);
  });

  it("accepts valid minimal SVG", () => {
    expect(validateSvgXml('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>')).toBe(true);
  });
});

describe("T-01 SVG sanitization (XSS)", () => {
  it("strips script, event handlers, javascript:, data:, file:, foreignObject", () => {
    const input =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect onclick="evil()" width="10" height="10"/><a href="javascript:alert(1)"><rect/><image href="data:text/html,x"/><image src="file:///etc/passwd"/><foreignObject><div>x</div></foreignObject></a></svg>';
    const result = sanitizeSvg(input);
    expect(result.svg).not.toContain("<script>");
    expect(result.svg).not.toContain("onclick");
    expect(result.svg).not.toContain("javascript:");
    expect(result.svg).not.toContain("data:");
    expect(result.svg).not.toContain("file:");
    expect(result.svg).not.toContain("foreignObject");
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });
});
