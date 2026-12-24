// D12: external references in an imported SVG are blocked and reported. Hostile fixtures use
// example.invalid only (reserved TLD, never resolves).
import { describe, expect, it } from "vitest";
import { sanitizeSvg } from "./svg";

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const svg = (body: string, attrs = "") => `<svg ${NS} ${attrs}>${body}</svg>`;

function hasNoExternal(out: string): void {
  // The only http URLs allowed to remain are the XML namespace declarations.
  const stripped = out.replace(/xmlns(?::\w+)?="[^"]*"/g, "");
  expect(stripped).not.toMatch(/example\.invalid/i);
  expect(stripped).not.toMatch(/https?:/i);
  expect(stripped).not.toMatch(/@import/i);
}

describe("sanitizeSvg external references (D12)", () => {
  const cases: Array<[string, string]> = [
    ["image href https", svg('<image href="https://track.example.invalid/a.png"/>')],
    ["image xlink:href http", svg('<image xlink:href="http://track.example.invalid/p.gif"/>')],
    ["protocol-relative href", svg('<image href="//track.example.invalid/a.png"/>')],
    ["uppercase attribute name", svg('<image HREF="https://track.example.invalid/a.png"/>')],
    ["single quoted", svg("<image href='https://track.example.invalid/a.png'/>")],
    ["unquoted", svg("<image href=https://track.example.invalid/a.png />")],
    ["use pointing at external document", svg('<use href="https://track.example.invalid/s.svg#icon"/>')],
    ["anchor navigation", svg('<a href="https://track.example.invalid/"><rect width="1" height="1"/></a>')],
    ["relative path", svg('<image href="../tracker.png"/>')],
    ["entity-encoded scheme", svg('<image href="&#104;ttps://track.example.invalid/a.png"/>')],
    ["feImage", svg('<filter id="f"><feImage href="https://track.example.invalid/a.png"/></filter>')],
    ["style attribute url()", svg('<rect style="fill:url(https://track.example.invalid/p.svg#g)"/>')],
    ["style attribute url() quoted", svg('<rect style="background:url(\'//track.example.invalid/p.png\')"/>')],
    ["style attribute escaped url", svg('<rect style="fill:\\75 rl(https://track.example.invalid/p.svg#g)"/>')],
    ["style attribute @import", svg('<rect style="@import url(https://track.example.invalid/a.css)"/>')],
    ["presentation attribute url()", svg('<rect fill="url(https://track.example.invalid/p.svg#g)"/>')],
    ["filter attribute url()", svg('<rect filter="url(&#104;ttps://track.example.invalid/f.svg#f)"/>')],
    ["style element @import url", svg('<style>@import url("https://track.example.invalid/a.css"); rect{fill:red}</style><rect/>')],
    ["style element @import string", svg('<style>@import "https://track.example.invalid/a.css";rect{fill:red}</style><rect/>')],
    ["style element url()", svg("<style>rect{fill:url(//track.example.invalid/p.svg#g);cursor:url(https://track.example.invalid/c.png),auto}</style><rect/>")],
    ["style element image-set", svg('<style>rect{background:image-set("https://track.example.invalid/a.png" 1x)}</style><rect/>')],
    ["xml-stylesheet instruction", `<?xml-stylesheet href="https://track.example.invalid/a.css" type="text/css"?>${svg("<rect/>")}`],
    ["xml:base rebasing a fragment", svg('<use href="#a"/>', 'xml:base="https://track.example.invalid/"')],
    ["animated href", svg('<a><set attributeName="href" to="https://track.example.invalid/"/></a>')],
  ];

  it.each(cases)("blocks and reports: %s", (_name, input) => {
    const result = sanitizeSvg(input);
    hasNoExternal(result.svg);
    expect(result.diagnostics.some((d) => d.severity === "stripped")).toBe(true);
  });

  it("reports the exact sample from the audit instead of passing it silently", () => {
    const result = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://x.test/a.png"/></svg>');
    expect(result.svg).not.toContain("x.test");
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ severity: "stripped", location: "href" });
  });

  it("keeps same-document #fragment references working", () => {
    const input = svg(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient>' +
        '<clipPath id="c"><rect width="5" height="5"/></clipPath><filter id="f"/><rect id="r" width="4" height="4"/></defs>' +
        '<use href="#r"/><use xlink:href="#r"/><rect fill="url(#g)" clip-path="url(#c)" filter="url(\'#f\')" width="10" height="10"/>' +
        '<rect style="fill:url(#g);stroke:#00f"/><style>rect{fill:url(#g)}</style>',
    );
    const result = sanitizeSvg(input);
    expect(result.svg).toBe(input);
    expect(result.diagnostics).toEqual([]);
  });

  it("keeps ordinary styling and namespace declarations untouched", () => {
    const input = svg('<rect style="fill:#336699;opacity:.5" width="3" height="3"/><style>rect{stroke:#000}</style>');
    const result = sanitizeSvg(input);
    expect(result.svg).toBe(input);
    expect(result.diagnostics).toEqual([]);
  });

  it("removes only the offending declaration part of a style attribute", () => {
    const result = sanitizeSvg(svg('<rect style="stroke:#00f;fill:url(https://track.example.invalid/p.svg#g)"/>'));
    expect(result.svg).toContain('style="stroke:#00f;fill:none"');
    hasNoExternal(result.svg);
  });

  it("drops a whole <style> sheet whose external reference was hidden behind CSS escapes", () => {
    const result = sanitizeSvg(svg("<style>rect{fill:u\\72l(https://track.example.invalid/x#g)}</style><rect/>"));
    hasNoExternal(result.svg);
    expect(result.svg).toContain("<style></style>");
  });

  it("still strips active content with its own diagnostics", () => {
    const result = sanitizeSvg(svg('<image href="javascript:alert(1)"/><image href="data:text/html,x"/>'));
    expect(result.svg).not.toMatch(/javascript:|data:/);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(2);
  });
});
