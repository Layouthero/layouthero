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

  const adobe = "http://ns.adobe.com/AdobeIllustrator/10.0/";
  const illustrator = (list: string, body: string) =>
    `<?xml version="1.0" encoding="utf-8"?>\n<!-- Generator: Adobe Illustrator 19.2.1 -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [\n\t${list}\n]>\n<svg xmlns:x="http://ns.adobe.com/Extensibility/1.0/" xmlns:i="&ns_ai;" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="4" height="4">${body}</svg>`;
  const names = `<!ENTITY ns_ai "${adobe}">\n\t<!ENTITY ns_vars "http://ns.adobe.com/Variables/1.0/">`;
  const reference = (name = "pgfRef", inside = "") =>
    `<switch><foreignObject requiredExtensions="&ns_ai;" x="0" y="0" width="1" height="1"><i:${name} xlink:href="#adobe_illustrator_pgf">\n</i:${name}>${inside}</foreignObject><g i:extraneous="self"><rect width="4" height="4"/></g></switch>`;

  it("accepts a file as Illustrator writes it, and keeps its drawing", () => {
    for (const body of [reference(), reference("aipgfRef"), '<rect width="4" height="4"/>']) {
      const read = sanitizeSvg(illustrator(names, body));
      expect(svgImportRejection(read)).toBeNull();
      expect(read.svg).toContain(`xmlns:i="${adobe}"`);
      expect(read.svg).toContain('<rect width="4" height="4"/>');
      expect(read.svg).not.toMatch(/foreignObject|ENTITY|DOCTYPE|&ns_/i);
    }
  });

  it.each([
    ["an entity that is no namespace", illustrator(`${names}<!ENTITY st0 "fill:red">`, reference())],
    ["an entity from outside", illustrator(`${names}<!ENTITY a SYSTEM "file:///a">`, reference())],
    ["an entity made of others", illustrator(`${names}<!ENTITY a "&ns_ai;&ns_ai;">`, reference())],
    ["a parameter entity", illustrator(`${names}<!ENTITY % a "http://example.invalid/a">%a;`, reference())],
    ["an entity declared twice", illustrator(`${names}<!ENTITY ns_ai "http://example.invalid/a">`, reference())],
    ["an entity used in text", illustrator(names, `<text>&ns_ai;</text>`)],
    ["an entity as a link", illustrator(names, `<a xlink:href="&ns_ai;"><path/></a>`)],
    ["an entity as a picture", illustrator(names, `<image href="&ns_ai;"/>`)],
    ["more than a reference in the foreignObject", illustrator(names, reference("pgfRef", "<p>x</p>"))],
    ["a foreignObject for another program", illustrator(names, reference().replace("&ns_ai;", "http://www.w3.org/1999/xhtml"))],
  ])("still refuses %s", (_name, input) => {
    expect(svgImportRejection(sanitizeSvg(input))).toBeTruthy();
  });

  const cut = `<foreignObject requiredExtensions="${adobe}"><i:pgfRef/></foreignObject>`;

  it.each([
    ["a script joined when Illustrator's reference goes", svg(`<scr${cut}ipt>alert(1)</scr${cut}ipt>`)],
    ["a script joined when a foreignObject goes", svg("<scr<foreignObject/>ipt>alert(1)</scr<foreignObject/>ipt>")],
    ["a script joined when an event attribute goes", svg('<scr onload=""ipt>alert(1)</script>')],
    ["a script joined when a link goes", svg('<scr href="http://example.invalid/"ipt>alert(1)</script>')],
    ["a script with a prefix", svg('<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>')],
    ["a script with a prefix named by an entity", illustrator('<!ENTITY n "http://www.w3.org/2000/svg">', '<s:script xmlns:s="&n;">alert(1)</s:script>')],
    ["a script behind a comment that only seems to open", svg('<text><![CDATA[<!--]]></text><s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script><!-- -->')],
    ["a foreignObject with a prefix", svg('<s:foreignObject xmlns:s="http://www.w3.org/2000/svg"><p/></s:foreignObject>')],
    ["a style sheet with a prefix", svg('<s:style xmlns:s="http://www.w3.org/2000/svg">@import url(http://example.invalid/a.css);</s:style>')],
    ["a picture whose prefix begins with an underscore", svg('<_s:image xmlns:_s="http://www.w3.org/2000/svg" href="http://example.invalid/a.png"/>')],
    ["a link with another prefix", svg('<image xmlns:l="http://www.w3.org/1999/xlink" l:href="http://example.invalid/a.png"/>')],
    ["an animated link written in codes", svg('<image><animate attributeName="&#x68;ref" to="http://example.invalid/a.png"/></image>')],
    ["a page inside the drawing", svg('<iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"/>')],
  ])("refuses %s, and leaves nothing of it", (_name, input) => {
    const read = sanitizeSvg(input);
    expect(svgImportRejection(read)).toBeTruthy();
    expect(read.svg.replace(/xmlns(?::\w+)?="[^"]*"/g, "")).not.toMatch(/<(?:\w+:)?(?:script|foreignObject|iframe)|example\.invalid/i);
  });

  it("does not take words in a comment or a description for active content", () => {
    for (const body of ["<!-- no <script> here -->", '<desc><p xmlns="http://www.w3.org/1999/xhtml">A drawing</p></desc>', '<metadata><cc:link xmlns:cc="http://creativecommons.org/ns#"/></metadata>'])
      expect(svgImportRejection(sanitizeSvg(svg(`${body}<rect width="4" height="4"/>`)))).toBeNull();
  });

  it("reads a long hostile file in a moment", () => {
    for (const part of ["<!--", "<a:", "<![CDATA[", "&a", "<s:script>", "xmlns:s='", "<foreignObject requiredExtensions "]) {
      const started = performance.now();
      sanitizeSvg(`<!DOCTYPE svg [${"<!ENTITY a 'http://a'>"}]>${svg(part.repeat(Math.floor(500_000 / part.length)))}`);
      expect(performance.now() - started, part).toBeLessThan(1_000);
    }
  });
});
