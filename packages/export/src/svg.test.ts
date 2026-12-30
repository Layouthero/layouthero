// V5-F14: the SVG file of a list of shapes.
import type { ShapeNode, ShapePath, ShapeScene, ShapeText } from "@layouthero/renderer";
import { describe, expect, it } from "vitest";
import { expectSafeSvg } from "./svgAllowed.test.util";
import { SVG_LIMITS, writeSvg, xmlId, xmlText, type SvgInput } from "./svg";

const red = { k: "solid" as const, rgb: [255, 0, 0] as [number, number, number], a: 255 };
const path = (layer: string, d = "M0 0H10V10Z", extra: Partial<ShapePath> = {}): ShapePath => ({ t: "path", layer, d, fill: red, ...extra });
const scene = (nodes: ShapeNode[], pictures: string[] = []): ShapeScene => ({ nodes, losses: [], pictures });
const png = { bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]), mime: "image/png" as const };

function svg(input: Partial<SvgInput> & { scene: ShapeScene }): string {
  const made = writeSvg({ view: { x: 0, y: 0, width: 100, height: 50 }, width: 200, height: 100, asset: () => png, ...input });
  if (!made.ok) throw new Error(made.message);
  expectSafeSvg(made.svg);
  return made.svg;
}

const ids = (text: string) => [...text.matchAll(/ id="([^"]*)"/g)].map((match) => match[1]);

describe("an SVG of shapes", () => {
  it("names the layers whose pictures lie further into the file than sips and xmllint read", () => {
    // 5,000,000 characters each: every one is short enough, the two together are not.
    const large = { bytes: new Uint8Array(3_750_000), mime: "image/png" as const };
    const picture = (layer: string, tile?: true): ShapeNode => ({ t: "image", layer, src: { asset: "x" }, rect: [0, 0, 8, 8], ...(tile ? { tile } : {}) });
    const made = (nodes: ShapeNode[]) => writeSvg({ scene: scene(nodes), view: { x: 0, y: 0, width: 8, height: 8 }, width: 8, height: 8, asset: () => large });
    expect(made([picture("a")])).not.toHaveProperty("late");
    expect(made([picture("a"), picture("b")])).toMatchObject({ ok: true, late: ["b"] });
    expect(made([picture("a"), picture("a")])).toMatchObject({ late: ["a"] });
    // A tile stands among the definitions, before every shape.
    expect(made([picture("a"), picture("b", true)])).toMatchObject({ late: ["a"] });
    // 26 MB of pictures are written here, which takes seconds on a busy computer; nothing in this test is about speed.
  }, 30_000);

  it("says its size and the part of the page it shows", () => {
    const text = svg({ scene: scene([path("a")]), view: { x: -4, y: 2, width: 100, height: 50 } });
    expect(text.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="-4 2 100 50">\n')).toBe(true);
    expect(text.endsWith("</svg>\n")).toBe(true);
    expect(text).toContain('<path d="M0 0H10V10Z" fill="#ff0000"/>');
  });

  it("gives a path its opacity, rule and pen", () => {
    const text = svg({
      scene: scene([
        path("a", "M0 0H1", { fill: { k: "solid", rgb: [0, 128, 255], a: 51 }, evenodd: true }),
        path("a", "M0 0H2", { stroke: { width: 2.5, cap: "round", join: "bevel" } }),
        path("a", "M0 0H3", { stroke: { width: 1, cap: "butt", join: "miter" } }),
      ]),
    });
    expect(text).toContain('<path d="M0 0H1" fill="#0080ff" fill-opacity="0.2" fill-rule="evenodd"/>');
    expect(text).toContain('<path d="M0 0H2" fill="none" stroke="#ff0000" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="bevel"/>');
    expect(text).toContain('<path d="M0 0H3" fill="none" stroke="#ff0000" stroke-width="1"/>');
  });

  it("writes a gradient once, on the page where the engine has it", () => {
    const linear: ShapePath["fill"] = { k: "linear", points: [0, 0.5, 1, 0.5], matrix: [40, 0, 0, 20, 5, 6], stops: [[0, 255, 0, 0, 255], [1, 0, 0, 255, 0]] };
    const radial: ShapePath["fill"] = { k: "radial", centre: [0.5, 0.5], radius: 0.5, matrix: [40, 0, 0, 20, 5, 6], stops: [[0, 1, 2, 3, 255], [1, 4, 5, 6, 255]] };
    const text = svg({ scene: scene([path("a", "M0 0H1", { fill: linear }), path("a", "M0 0H2", { fill: linear }), path("a", "M0 0H3", { fill: radial })]) });
    expect(text.match(/<linearGradient /g)).toHaveLength(1);
    expect(text).toMatch(/<linearGradient id="([^"]+)" gradientUnits="userSpaceOnUse" x1="0" y1="0.5" x2="1" y2="0.5" gradientTransform="matrix\(40 0 0 20 5 6\)">/);
    expect(text).toContain('<stop offset="1" stop-color="#0000ff" stop-opacity="0"/>');
    expect(text).toMatch(/<radialGradient id="[^"]+" gradientUnits="userSpaceOnUse" cx="0.5" cy="0.5" r="0.5"/);
    const [first] = ids(text);
    expect(text.split(`fill="url(#${first})"`)).toHaveLength(3);
  });

  it("clips, fades, blends and blurs a group", () => {
    const text = svg({
      scene: scene([
        { t: "group", clip: "M0 0H9V9Z", clip_evenodd: true, c: [path("a")] },
        { t: "group", opacity: 0.5, blend: "screen", isolate: true, c: [path("b")] },
        { t: "group", blur: 2, c: [path("c")] },
      ]),
    });
    expect(text).toMatch(/<clipPath id="([^"]+)">\n<path d="M0 0H9V9Z" clip-rule="evenodd"\/>\n<\/clipPath>/);
    expect(text).toMatch(/<g clip-path="url\(#[^)]+\)">/);
    expect(text).toContain('<g opacity="0.5" style="mix-blend-mode:screen;isolation:isolate">');
    expect(text).toMatch(/<filter id="[^"]+" filterUnits="userSpaceOnUse" x="-7" y="-7" width="114" height="64" color-interpolation-filters="sRGB">\n<feGaussianBlur stdDeviation="2"\/>/);
  });

  it("keeps blends from reaching what is under the file, the background too", () => {
    const blended = scene([{ t: "group", blend: "multiply", c: [path("a")] }]);
    const text = svg({ scene: blended, background: { r: 0, g: 0, b: 0 } });
    expect(text).toContain('<rect x="0" y="0" width="100" height="50" fill="#000000"/>\n<g style="isolation:isolate">');
    expect(svg({ scene: scene([path("a")]) })).not.toContain("isolation");
  });

  it("clips each shape by itself where one inside blends, which a clipped group would shut in", () => {
    const text = svg({
      scene: scene([
        {
          t: "group",
          clip: "M0 0H9V9Z",
          c: [
            path("a", "M1 1H2"),
            { t: "group", blend: "screen", c: [path("b", "M2 2H3")] },
            { t: "group", clip: "M0 0H5V5Z", c: [{ t: "group", blend: "multiply", c: [path("c", "M3 3H4")] }] },
            { t: "image", layer: "d", src: { picture: 0 }, rect: [0, 0, 1, 1], turn: [1, 0, 0, 1, 5, 5] },
          ],
        },
      ], ["aGVsbG8="]),
    });
    const clips = [...text.matchAll(/<clipPath id="([^"]+)"( clip-path="url\(#([^)]+)\)")?>/g)];
    const [outer, inner] = [clips[0]![1], clips[1]!];
    // The inner clip cuts what the outer one leaves.
    expect(inner[3]).toBe(outer);
    expect(text).toContain(`<path d="M1 1H2" clip-path="url(#${outer})" fill="#ff0000"/>`);
    expect(text).toContain(`<g clip-path="url(#${outer})" style="mix-blend-mode:screen">`);
    expect(text).toContain(`<g clip-path="url(#${inner[1]})" style="mix-blend-mode:multiply">`);
    // A turned picture would turn its own clip with it.
    expect(text).toMatch(new RegExp(`<g clip-path="url\\(#${outer}\\)">\n<image `));
  });

  it("shows a group through the cover of shapes, or outside them", () => {
    const hole: ShapePath = path("m", "M1 1H5V5Z", { fill: { k: "solid", rgb: [200, 10, 10], a: 128 } });
    const text = svg({
      scene: scene([
        { t: "group", mask: { kind: "alpha", c: [hole] }, c: [path("a")] },
        { t: "group", mask: { kind: "alpha", c: [hole] }, c: [path("b")] },
        { t: "group", mask: { kind: "outside", c: [hole] }, c: [path("c")] },
      ]),
    });
    expect(text.match(/<mask /g)).toHaveLength(2);
    expect(text).toMatch(/<mask id="[^"]+" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="50" mask-type="alpha">\n<path d="M1 1H5V5Z" fill="#c80a0a" fill-opacity="0.502"\/>/);
    expect(text).toMatch(/<mask id="[^"]+" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="50">\n<rect x="0" y="0" width="100" height="50" fill="#ffffff"\/>\n<path d="M1 1H5V5Z" fill="#000000" fill-opacity="0.502"\/>/);
  });

  it("embeds pictures, turned and tiled", () => {
    const text = svg({
      scene: scene(
        [
          { t: "image", layer: "a", src: { picture: 0 }, rect: [1, 2, 30, 40], turn: [0, 1, -1, 0, 50, 0], opacity: 0.5 },
          { t: "image", layer: "b", src: { asset: "x" }, rect: [0, 0, 8, 8], tile: true },
        ],
        ["aGVsbG8="],
      ),
    });
    expect(text).toContain('<image x="1" y="2" width="30" height="40" preserveAspectRatio="none" transform="matrix(0 1 -1 0 50 0)" opacity="0.5" xlink:href="data:image/png;base64,aGVsbG8="/>');
    expect(text).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(text).toMatch(/<pattern id="[^"]+" patternUnits="userSpaceOnUse" x="0" y="0" width="8" height="8">\n<image width="8" height="8" preserveAspectRatio="none" xlink:href="data:image\/png;base64,iVBORwECAw=="\/>/);
    expect(text).toMatch(/<rect x="0" y="0" width="100" height="50" fill="url\(#[^)]+\)"\/>/);
  });

  it("keeps the hard edges of pixels when they are asked for", () => {
    const tiled = scene([{ t: "image", layer: "a", src: { picture: 0 }, rect: [0, 0, 8, 8] }, { t: "image", layer: "b", src: { picture: 0 }, rect: [0, 0, 8, 8], tile: true }], ["aGVsbG8="]);
    expect(svg({ scene: tiled, pixelated: true }).match(/<image [^>]*style="image-rendering:pixelated"/g)).toHaveLength(2);
    expect(svg({ scene: tiled })).not.toContain("image-rendering");
  });

  const run = (extra: Partial<ShapeText> = {}): ShapeText => ({ t: "text", layer: "a", text: "og go", x: 5, y: 20, width: 48.5, size: 20, face: "inter", fill: red, ...extra });
  const faces = (id: string) => (id === "inter" ? { family: "Inter", weight: 600 } : id === "slanted" ? { family: "It's \\ Italic", weight: 400 } : undefined);

  it("writes a run of text where the engine has it, with its family and length", () => {
    const text = svg({ scene: scene([run()]), face: faces });
    expect(text).toContain('<text x="5" y="20" font-family="&apos;Inter&apos;" font-weight="600" font-size="20" textLength="48.5" xml:space="preserve" fill="#ff0000">og go</text>');
  });

  it("starts a run that reads from the right at its left end, and turns one with its layer", () => {
    const text = svg({ scene: scene([run({ rtl: true }), run({ turn: [0, 1, -1, 0, 50, 0] })]), face: faces });
    expect(text).toContain('<text x="5" y="20" font-family=');
    expect(text).not.toContain("direction");
    // Firefox lays letters that read from the right on top of each other where only the spaces between them may stretch.
    expect(text).toContain('textLength="48.5" lengthAdjust="spacingAndGlyphs"');
    expect(svg({ scene: scene([run()]), face: faces })).not.toContain("lengthAdjust");
    expect(text).toContain('transform="matrix(0 1 -1 0 50 0)"');
    const cut = svg({ scene: scene([{ t: "group", blend: "screen", c: [{ t: "group", clip: "M0 0H9V9Z", c: [run({ turn: [0, 1, -1, 0, 50, 0] }), { t: "group", blend: "screen", c: [path("b")] }] }] }]), face: faces });
    // A clip of the element would turn with it.
    expect(cut).toMatch(/<g clip-path="url\(#[^)]+\)">\n<text /);
  });

  it("says which way a word reads where its ends do not", () => {
    const said = (value: string, rtl = true) => />([^<]*)<\/text>/.exec(svg({ scene: scene([run({ text: value, ...(rtl ? { rtl: true } : {}) })]), face: faces }))![1];
    const hebrew = "\u05e9\u05dc\u05d5\u05dd";
    const arabic = "\u0645\u0631\u062d\u0628\u0627";
    for (const word of [hebrew, arabic, `${hebrew} ${arabic}`]) expect(said(word)).toBe(word);
    for (const word of [`${hebrew}!`, `(${hebrew})`, `12${hebrew}`, `${arabic}\u060c`, `${hebrew} 2026.`, "("]) expect(said(word)).toBe(`\u202b${word}\u202c`);
    expect(said(`${hebrew}!`, false)).toBe(`${hebrew}!`);
  });

  it("writes characters and family names as text, whatever they hold", () => {
    const text = svg({ scene: scene([run({ text: ']]><script> & "q" 🙂 \ud800\u0001', face: "slanted" })]), face: faces });
    expect(text).toContain(']]&gt;&lt;script&gt; &amp; &quot;q&quot; 🙂 </text>');
    expect(text).toContain('font-family="&apos;It\\&apos;s \\\\&apos;" font-weight="400" font-style="italic"');
  });

  it("refuses an image it has no bytes for", () => {
    const made = writeSvg({ scene: scene([{ t: "image", layer: "a", src: { asset: "gone" }, rect: [0, 0, 1, 1] }]), view: { x: 0, y: 0, width: 1, height: 1 }, width: 1, height: 1, asset: () => null });
    expect(made.ok).toBe(false);
  });

  it("names layers as ids, the frame around what is in it", () => {
    const names = new Map([
      ["root", { name: "My card", parent: null }],
      ["a", { name: "1 Button", parent: "root" }],
      ["b", { name: "1 Button", parent: "root" }],
      ["g", { name: "Żółty ✨", parent: "root" }],
      ["c", { name: "", parent: "g" }],
    ]);
    const text = svg({
      names,
      scene: scene([path("root"), { t: "group", clip: "M0 0H9V9Z", c: [path("a"), path("a"), path("b"), path("c"), path("a")] }, path("root")]),
    });
    expect(ids(text).filter((id) => !id!.startsWith("lh"))).toEqual(["My-card", "_1-Button", "_1-Button-2", "Żółty", "layer"]);
    expect(text.indexOf('<g id="My-card">')).toBeLessThan(text.indexOf("<g clip-path"));
    expect(text.match(/<g id="My-card">/g)).toHaveLength(1);
    expect(svg({ scene: scene([path("a")]) })).not.toContain(" id=");
  });

  it("is the same text for the same input, with ids of its own", () => {
    const one = svg({ scene: scene([{ t: "group", clip: "M0 0H9V9Z", c: [path("a")] }]) });
    const two = svg({ scene: scene([{ t: "group", clip: "M0 0H8V8Z", c: [path("a")] }]) });
    expect(svg({ scene: scene([{ t: "group", clip: "M0 0H9V9Z", c: [path("a")] }]) })).toBe(one);
    expect(ids(one)).not.toEqual(ids(two));
  });

  it("shares no id between two exports that draw the same, so they can stand in one page", () => {
    const same = scene([{ t: "group", clip: "M0 0H9V9Z", c: [path("a")] }]);
    const [first, second] = [svg({ scene: same, key: "one layer" }), svg({ scene: same, key: "another" })];
    expect(svg({ scene: same, key: "one layer" })).toBe(first);
    expect(ids(first).filter((id) => ids(second).includes(id))).toEqual([]);
  });

  it("refuses with the number what is over a limit", () => {
    const refused = (input: Partial<SvgInput>) => {
      const made = writeSvg({ scene: scene([path("a")]), view: { x: 0, y: 0, width: 1, height: 1 }, width: 1, height: 1, asset: () => png, ...input });
      expect(made.ok).toBe(false);
      return made.ok ? "" : made.message;
    };
    expect(refused({ width: SVG_LIMITS.side + 1 })).toContain("32768 × 1");
    expect(refused({ scene: scene(Array.from({ length: SVG_LIMITS.paths + 1 }, () => path("a"))) })).toContain("200000");
    const big = "A".repeat(SVG_LIMITS.bytes);
    expect(refused({ scene: scene([{ t: "image", layer: "a", src: { picture: 0 }, rect: [0, 0, 1, 1] }], [big]) })).toContain("64 MiB");
  });
});

describe("text in a file", () => {
  it("escapes markup and drops what XML cannot hold", () => {
    expect(xmlText(`a"b'c<d>]]>&`)).toBe("a&quot;b&apos;c&lt;d&gt;]]&gt;&amp;");
    expect(xmlText("a\u0000b\u0007c\u001fd\ud800e\udc00f\ufffeg😀")).toBe("abcdefg😀");
    expect(xmlText("tab\there\nand\rthere")).toBe("tab here and there");
  });

  it("makes a layer name an XML id", () => {
    expect(xmlId('<a href="x">')).toBe("a-href-x");
    expect(xmlId("  spaced   out  ")).toBe("spaced-out");
    expect(xmlId("9 lives")).toBe("_9-lives");
    expect(xmlId("-dash.")).toBe("_-dash.");
    expect(xmlId("😀")).toBe("layer");
    expect(xmlId("x\ud800y")).toBe("x-y");
  });
});
