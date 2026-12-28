import { describe, expect, it } from "vitest";
import { isSvg, svgDrawing } from "./svgBytes";
import { withoutPhotoData } from "./photoBytes";

const bytes = (text: string) => new TextEncoder().encode(text);
const drawn = (text: string) => {
  const result = svgDrawing(bytes(text));
  return result && new TextDecoder().decode(result);
};

describe("an SVG image that is handed over", () => {
  it("leaves behind who made it, with what, and where the file lay", () => {
    const stored =
      '<?xml version="1.0"?>\n<!-- Created with Inkscape by Jan -->\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="20" inkscape:export-filename="/home/jan/a > b.png"><metadata><r:RDF xmlns:r="r"><creator>Jan</creator></r:RDF></metadata><sodipodi:namedview xmlns:sodipodi="s" id="v"/><title>Star</title><defs><path id="p" d="M0 0h4"/></defs><use xlink:href="#p" inkscape:label="Jan\'s"/></svg>';
    expect(drawn(stored)).toBe(
      '<?xml version="1.0"?>\n\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="20"><title>Star</title><defs><path id="p" d="M0 0h4"/></defs><use xlink:href="#p"/></svg>',
    );
    // The one way every file goes out by.
    expect(new TextDecoder().decode(withoutPhotoData(bytes(stored))!)).not.toMatch(/Jan|jan|inkscape|metadata/);
  });

  it("keeps a drawing with nothing beside it to the byte", () => {
    const plain = bytes('<svg xmlns="http://www.w3.org/2000/svg"  viewBox="0 0 4 4" ><style><![CDATA[a > b { fill: red } /* <!-- */]]></style><text xml:space="preserve"> a &lt; b </text></svg>\n');
    expect(svgDrawing(plain)).toBe(plain);
  });

  it("knows the drawing's vocabularies under any name", () => {
    const named = '<ns0:svg xmlns:ns0="http://www.w3.org/2000/svg" xmlns:ns1="http://www.w3.org/1999/xlink"><ns0:use ns1:href="#a"/></ns0:svg>';
    expect(drawn(named)).toBe(named);
    expect(drawn(named.replace("<ns0:use", '<ns0:metadata>x<a>y</a></ns0:metadata><i:pgf xmlns:i="ai">z</i:pgf><ns0:use'))).toBe(named);
  });

  it("keeps the names a declaration gives, and drops instructions to other programs", () => {
    const declared = '<!DOCTYPE svg [ <!ENTITY red "<g>#f00"> ]><svg xmlns="http://www.w3.org/2000/svg"><rect fill="&red;"/></svg>';
    expect(drawn(declared)).toBe(declared);
    expect(drawn(`<?xpacket begin?>${declared}`)).toBe(declared);
    // A comment between the declarations goes too, also one with an apostrophe in it.
    expect(drawn(declared.replace("[ ", "[ <!-- Jan's file, /home/jan/star.svg -->"))).toBe(declared);
    expect(drawn(declared.replace("[ ", "[ <!-- Jan"))).toBeNull();
  });

  it("does not guess at a file that ends too early", () => {
    for (const cut of ["<svg><metadata>", "<svg><!-- a", '<svg a="b', "<svg><![CDATA[ a", "<svg a=b></svg>"]) expect(drawn(cut), cut).toBeNull();
    expect(svgDrawing(new Uint8Array([0x3c, 0xff, 0xfe]))).toBeNull();
  });

  it("is told from other files", () => {
    for (const yes of ["<svg/>", " \n<?xml version='1.0'?><!-- a --><!DOCTYPE svg [ <!ENTITY a \"b\"> ]><svg >", "\ufeff<svg>", "<ns0:svg x='1'>"]) expect(isSvg(bytes(yes)), yes).toBe(true);
    for (const no of ["", "<html><svg/></html>", "\x89PNG<svg>", "<svgs>"]) expect(isSvg(bytes(no)), no).toBe(false);
  });

  it("refuses many comments before something else as fast as it reads them", () => {
    const from = performance.now();
    expect(isSvg(bytes(`${"<!-- a -->\n".repeat(20_000)}<html>`))).toBe(false);
    expect(isSvg(bytes(`${"<!-- a -->\n".repeat(20_000)}<svg>`))).toBe(true);
    expect(performance.now() - from).toBeLessThan(1000);
  });

  it("reads a large drawing quickly", () => {
    const large = `<svg xmlns="http://www.w3.org/2000/svg">${'<path d="M0 0h4" data-a="b"/><!-- c -->'.repeat(100_000)}</svg>`;
    const from = performance.now();
    expect(drawn(large)!.length).toBeLessThan(large.length);
    expect(performance.now() - from).toBeLessThan(2000);
  });
});
