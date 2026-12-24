import { describe, expect, it } from "vitest";
import { sanitizeSvg, svgImportRejection } from "./index";

const svg = (body: string, prolog = "") =>
  `${prolog}<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4">${body}<rect width="4" height="4"/></svg>`;

describe("M2-02.01 SVG refused before import", () => {
  it.each([
    ["script", svg("<script>alert(1)</script>")],
    ["event handler", svg('<g onload="x()"/>')],
    ["javascript link", svg('<a href="javascript:x()"/>')],
    ["foreignObject", svg("<foreignObject><p>x</p></foreignObject>")],
    ["external image", svg('<image href="https://example.invalid/a.png"/>')],
    ["external CSS", svg('<style>@import "https://example.invalid/a.css";</style>')],
    ["external url()", svg('<rect style="fill:url(https://example.invalid/a)"/>')],
    ["entity", svg("", '<!DOCTYPE svg [<!ENTITY x "y">]>')],
    ["not an svg", "<html></html>"],
  ])("refuses %s", (_name, input) => {
    expect(svgImportRejection(sanitizeSvg(input))).toBeTruthy();
  });

  it("accepts a plain file, a local reference and an editor's DOCTYPE line", () => {
    const doctype = '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">';
    for (const input of [svg(""), svg('<use href="#a"/>'), svg("", doctype)]) {
      expect(svgImportRejection(sanitizeSvg(input))).toBeNull();
    }
  });
});
