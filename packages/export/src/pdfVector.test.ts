// V5-F14: the PDF file of a list of shapes.
import { deflateSync, inflateSync } from "node:zlib";
import type { ShapeNode, ShapePath, ShapeScene } from "@layouthero/renderer";
import { describe, expect, it } from "vitest";
import { crc32 } from "./crc32";
import { PDF_LIMITS, pdfJpeg, writePdf, type PdfInput } from "./pdfVector";

const red = { k: "solid" as const, rgb: [255, 0, 0] as [number, number, number], a: 255 };
const path = (layer: string, d = "M0 0L10 0L10 10Z", extra: Partial<ShapePath> = {}): ShapePath => ({ t: "path", layer, d, fill: red, ...extra });
const scene = (nodes: ShapeNode[], pictures: string[] = []): ShapeScene => ({ nodes, losses: [], pictures });
const deflate = (bytes: Uint8Array) => new Uint8Array(deflateSync(bytes));
const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** A PNG of RGBA pixels, one row after another. */
function png(width: number, height: number, rgba: number[]): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    out.set(data, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) rows.set(rgba.slice(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]));
}
/** Two pixels: red, and half see-through blue. */
const picture = Buffer.from(png(2, 1, [255, 0, 0, 255, 0, 0, 255, 128])).toString("base64");

/** The head of a baseline JPEG of this size and these components, with a coded part that is not one. */
const jpeg = (width: number, height: number, components: number): Uint8Array => {
  const frame = [0xff, 0xc0, 0, 8 + 3 * components, 8, height >> 8, height & 255, width >> 8, width & 255, components];
  for (let at = 0; at < components; at += 1) frame.push(at + 1, 0x11, 0);
  return new Uint8Array([0xff, 0xd8, ...frame, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
};

interface Pdf {
  text: string;
  /** The dictionary of each object, and its stream unpacked. */
  objects: Map<number, { head: string; data: string | null; raw: Uint8Array | null }>;
  find: (part: string) => { head: string; data: string | null; raw: Uint8Array | null }[];
  page: string;
  /** What the form of the page draws. */
  body: string;
}

async function pdf(input: Partial<PdfInput> & { scene: ShapeScene }): Promise<Pdf> {
  const made = await writePdf({ view: { x: 0, y: 0, width: 100, height: 50 }, width: 200, height: 100, asset: () => null, deflate, ...input });
  if (!made.ok) throw new Error(made.message);
  const text = latin1(made.bytes);
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  const [, count] = /^xref\n0 (\d+)\n/.exec(text.slice(start))!;
  const rows = text.slice(start).split("\n").slice(2, Number(count) + 2);
  const objects: Pdf["objects"] = new Map();
  for (let id = 1; id < Number(count); id += 1) {
    const at = Number(rows[id]!.slice(0, 10));
    expect(text.slice(at, at + `${id} 0 obj\n`.length)).toBe(`${id} 0 obj\n`);
    const whole = text.slice(at + `${id} 0 obj\n`.length, text.indexOf("endobj", at));
    const stream = whole.indexOf("\nstream\n");
    const head = stream < 0 ? whole.trim() : whole.slice(0, stream);
    let raw: Uint8Array | null = null;
    if (stream >= 0) {
      const from = at + `${id} 0 obj\n`.length + stream + "\nstream\n".length;
      raw = made.bytes.slice(from, from + Number(/\/Length (\d+)/.exec(head)![1]));
    }
    const data = raw === null ? null : latin1(head.includes("/FlateDecode") ? new Uint8Array(inflateSync(raw)) : raw);
    objects.set(id, { head, data, raw });
  }
  const find = (part: string) => [...objects.values()].filter((object) => object.head.includes(part));
  const page = find("/Type /Page ")[0]!.head;
  const contents = objects.get(Number(/\/Contents (\d+) 0 R/.exec(page)![1]))!.data!;
  const root = Number([...contents.matchAll(/\/X(\d+) Do/g)].at(-1)![1]);
  return { text, objects, find, page: contents, body: objects.get(root)!.data! };
}

describe("a PDF of shapes", () => {
  it("is one page of the size in points, laid on the part of the page it shows, with no date", async () => {
    const made = await pdf({ scene: scene([path("a")]), view: { x: -4, y: 2, width: 100, height: 50 } });
    expect(made.text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(made.find("/Type /Page ")[0]!.head).toContain("/MediaBox [0 0 150 75]");
    expect(made.body).toContain("1.5 0 0 -1.5 6 78 cm");
    expect(made.find("/Type /Catalog")).toHaveLength(1);
    expect(made.text).not.toMatch(/\/Info|\/CreationDate|\/ModDate|\/Producer|\/ID/);
  });

  it("gives a path its color, opacity, rule and pen", async () => {
    const made = await pdf({
      scene: scene([
        path("a", "M0 0L10 0Q10 10 0 10Z", { fill: { k: "solid", rgb: [0, 128, 255], a: 51 }, evenodd: true }),
        path("a", "M0 0C1 2 3 4 5 6", { stroke: { width: 2.5, cap: "round", join: "bevel" } }),
      ]),
    });
    // A quadratic curve is the same curve with two points.
    expect(made.body).toContain("0 0 m\n10 0 l\n10 6.667 6.667 10 0 10 c\nh\nf*");
    expect(made.body).toContain("0 0.502 1 rg");
    expect(made.find("/ca 0.2 /CA 0.2")).toHaveLength(1);
    expect(made.body).toContain("2.5 w 1 J 2 j 4 M");
    expect(made.body).toContain("1 0 0 RG");
    expect(made.body).toContain("0 0 m\n1 2 3 4 5 6 c\nS");
  });

  it("reads the level and upright lines of the engine's boxes", async () => {
    // `Outline::bounds` writes the box around an outline this way: a hard inner shadow is painted through it.
    const made = await pdf({ scene: scene([path("a", "M1 2H11V12H1Z")]) });
    expect(made.body).toContain("1 2 m\n11 2 l\n11 12 l\n1 12 l\nh\nf");
  });

  it("writes a gradient once, where the engine has it", async () => {
    const linear: ShapePath["fill"] = { k: "linear", points: [0, 0.5, 1, 0.5], matrix: [40, 0, 0, 20, 5, 6], stops: [[0, 255, 0, 0, 255], [0.5, 0, 255, 0, 255], [1, 0, 0, 255, 255]] };
    const radial: ShapePath["fill"] = { k: "radial", centre: [0.5, 0.5], radius: 0.5, matrix: [40, 0, 0, 20, 5, 6], stops: [[0, 0, 0, 0, 255], [1, 255, 255, 255, 255]] };
    const made = await pdf({ scene: scene([path("a", "M0 0L1 1", { fill: linear }), path("a", "M0 0L2 2", { fill: linear }), path("a", "M0 0L3 3", { fill: radial })]) });
    const patterns = made.find("/PatternType 2");
    expect(patterns).toHaveLength(2);
    // The ends stand in points of the page, with no matrix (see the next test); a radial one keeps the matrix of the engine.
    expect(patterns[0]!.head).toContain("/ShadingType 2 /ColorSpace /DeviceRGB /Coords [7.5 51 67.5 51]");
    expect(patterns[0]!.head).not.toContain("/Matrix");
    expect(patterns[0]!.head).toContain("/FunctionType 3 /Domain [0 1] /Bounds [0.5]");
    // The matrix of the engine, [40 0 0 20 5 6] in px, as it is in points of the page.
    expect(patterns[1]!.head).toContain("/Matrix [60 0 0 -30 7.5 66]");
    expect(patterns[1]!.head).toContain("/ShadingType 3 /ColorSpace /DeviceRGB /Coords [0.5 0.5 0 0.5 0.5 0.5]");
    expect(patterns[1]!.head).toContain("/C0 [0 0 0] /C1 [1 1 1] /N 1");
    expect(made.text).not.toContain("/SMask");
  });

  it("puts a slanted gradient on the page so that no viewer has to stretch it", async () => {
    // pdf.js draws the lines of a gradient at a right angle to its ends after a matrix moved them: 9.9% of a wide box was wrong.
    const points: [number, number, number, number] = [0.1, 0, 0.9, 1];
    for (const matrix of [[240, 0, 0, 80, 12, 7], [200, 50, -30, 60, 4, 90]] as [number, number, number, number, number, number][]) {
      const fill: ShapePath["fill"] = { k: "linear", points, matrix, stops: [[0, 255, 0, 0, 255], [1, 0, 0, 255, 255]] };
      const made = await pdf({ scene: scene([path("a", "M0 0L1 1", { fill })]) });
      const head = made.find("/ShadingType 2")[0]!.head;
      expect(head).not.toContain("/Matrix");
      const [x0, y0, x1, y1] = /\/Coords \[([^\]]+)\]/.exec(head)![1]!.split(" ").map(Number) as [number, number, number, number];
      const [sx, sy, ty] = [1.5, -1.5, Number(/^1\.5 0 0 -1\.5 \S+ (\S+) cm/m.exec(made.body)![1])];
      const tx = Number(/^1\.5 0 0 -1\.5 (\S+) /m.exec(made.body)![1]);
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.3, 0.7]] as const) {
        const [dx, dy] = [points[2] - points[0], points[3] - points[1]];
        const wanted = ((u - points[0]) * dx + (v - points[1]) * dy) / (dx * dx + dy * dy);
        const [a, b, c, d, e, f] = matrix;
        const [px, py] = [(a * u + c * v + e) * sx + tx, (b * u + d * v + f) * sy + ty];
        expect(((px - x0) * (x1 - x0) + (py - y0) * (y1 - y0)) / ((x1 - x0) ** 2 + (y1 - y0) ** 2)).toBeCloseTo(wanted, 6);
      }
    }
  });

  it("shows the alpha of a gradient through a soft mask, and one alpha for all of it without", async () => {
    const fading: ShapePath["fill"] = { k: "linear", points: [0, 0, 1, 0], matrix: [1, 0, 0, 1, 0, 0], stops: [[0, 255, 0, 0, 255], [1, 255, 0, 0, 0]] };
    const made = await pdf({ scene: scene([path("a", "M0 0L1 1", { fill: fading })]) });
    const mask = made.find("/S /Luminosity")[0]!;
    const form = made.objects.get(Number(/\/G (\d+) 0 R/.exec(mask.head)![1]))!;
    expect(form.head).toContain("/CS /DeviceGray");
    expect(made.find("/ColorSpace /DeviceGray /Coords [0 75 1.5 75]")[0]!.head).toContain("/C0 [1] /C1 [0]");
    const even: ShapePath["fill"] = { ...fading, stops: [[0, 255, 0, 0, 102], [1, 0, 0, 255, 102]] };
    const flat = await pdf({ scene: scene([path("a", "M0 0L1 1", { fill: even })]) });
    expect(flat.text).not.toContain("/SMask");
    expect(flat.find("/ca 0.4")).toHaveLength(1);
  });

  it("takes a gradient with no length for its last color", async () => {
    const point: ShapePath["fill"] = { k: "radial", centre: [0, 0], radius: 0, matrix: [1, 0, 0, 1, 0, 0], stops: [[0, 0, 0, 0, 255], [1, 0, 255, 0, 255]] };
    const made = await pdf({ scene: scene([path("a", "M0 0L1 1", { fill: point })]) });
    expect(made.body).toContain("0 1 0 rg");
    expect(made.text).not.toContain("/PatternType");
  });

  it("clips a group, and draws one that fades or blends as a group of its own", async () => {
    const made = await pdf({
      scene: scene([
        { t: "group", clip: "M0 0L9 0L9 9Z", clip_evenodd: true, c: [path("a", "M1 1L2 2")] },
        { t: "group", opacity: 0.5, blend: "soft-light", isolate: true, c: [path("b", "M3 3L4 4")] },
      ]),
    });
    expect(made.body).toMatch(/q\n0 0 m\n9 0 l\n9 9 l\nh\nW\* n\n[^]*1 1 m\n2 2 l\nf[^]*Q\n/);
    expect(made.body).not.toContain("3 3 m");
    const state = made.find("/BM /SoftLight")[0]!;
    expect(state.head).toContain("/ca 0.5 /CA 0.5");
    const form = made.find("/Subtype /Form").find((object) => object.data!.includes("3 3 m"))!;
    expect(form.head).toContain("/S /Transparency /CS /DeviceRGB /I true");
    // What blends does not reach what the file is laid on.
    expect(made.find("/Subtype /Form").find((object) => object.data!.includes("W* n"))!.head).toContain("/I true");
  });

  it("shows a group through the cover of shapes, or outside them", async () => {
    const made = await pdf({
      scene: scene([
        { t: "group", mask: { kind: "alpha", c: [path("m", "M1 1L2 2")] }, c: [path("a")] },
        { t: "group", mask: { kind: "outside", c: [path("n", "M3 3L4 4")] }, c: [path("b")] },
      ]),
    });
    const of = (kind: string) => made.objects.get(Number(/\/G (\d+) 0 R/.exec(made.find(`/S /${kind}`)[0]!.head)![1]))!.data!;
    expect(of("Alpha")).toContain("1 0 0 rg");
    // White all around, the shapes black on it.
    expect(of("Luminosity")).toMatch(/1 1 1 rg\n0 0 100 50 re f\n[^]*0 0 0 rg[^]*3 3 m/);
  });

  it("embeds a picture of the engine with its alpha, and a photo as it is stored", async () => {
    const photo = jpeg(4, 3, 3);
    const made = await pdf({
      scene: scene(
        [
          { t: "image", layer: "a", src: { picture: 0 }, rect: [2, 3, 20, 10], opacity: 0.5 },
          { t: "image", layer: "b", src: { asset: "p" }, rect: [0, 0, 8, 6], turn: [0, 1, -1, 0, 30, 0] },
        ],
        [picture],
      ),
      asset: () => photo,
    });
    const images = made.find("/Subtype /Image");
    const own = images.find((object) => object.head.includes("/SMask"))!;
    expect(own.head).toContain("/Width 2 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate true");
    expect([...own.data!].map((c) => c.charCodeAt(0))).toEqual([255, 0, 0, 0, 0, 255]);
    const alpha = made.objects.get(Number(/\/SMask (\d+) 0 R/.exec(own.head)![1]))!;
    expect([...alpha.data!].map((c) => c.charCodeAt(0))).toEqual([255, 128]);
    const stored = images.find((object) => object.head.includes("/DCTDecode"))!;
    expect(stored.head).toContain("/Width 4 /Height 3 /ColorSpace /DeviceRGB");
    expect(stored.raw).toEqual(photo);
    expect(made.body).toContain("20 0 0 -10 2 13 cm");
    expect(made.body).toContain("0 1 -1 0 30 0 cm\nq\n8 0 0 -6 0 6 cm");
  });

  it("repeats a tile as a pattern, and keeps hard edges when they are asked for", async () => {
    const tile: ShapeNode = { t: "image", layer: "a", src: { picture: 0 }, rect: [1, 2, 4, 2], tile: true };
    const made = await pdf({ scene: scene([tile], [picture]), pixelated: true });
    const pattern = made.find("/PatternType 1")[0]!;
    expect(pattern.head).toContain("/BBox [1 2 5 4] /XStep 4 /YStep 2");
    expect(pattern.data).toContain("4 0 0 -2 1 4 cm");
    expect(made.body).toContain("0 0 100 50 re f");
    expect(made.text).not.toContain("/Interpolate");
  });

  it("paints a picture black, with its alpha, where it cuts something out", async () => {
    const made = await pdf({
      scene: scene([{ t: "group", mask: { kind: "outside", c: [{ t: "image", layer: "m", src: { picture: 0 }, rect: [0, 0, 2, 1] }] }, c: [path("a")] }], [picture]),
    });
    const black = made.find("/Width 1 /Height 1")[0]!;
    expect([...black.data!].map((c) => c.charCodeAt(0))).toEqual([0, 0, 0]);
    expect(black.head).toContain("/SMask");
  });

  it("lays a background under everything", async () => {
    const made = await pdf({ scene: scene([path("a")]), background: { r: 0, g: 0, b: 255 } });
    expect(made.page).toMatch(/0 0 1 rg\n0 0 100 50 re f\nQ\n\/X\d+ Do/);
  });

  it("uses every form under the page's own matrix, the covers of soft masks too", async () => {
    const fading: ShapePath["fill"] = { k: "linear", points: [0, 0, 1, 0], matrix: [1, 0, 0, 1, 0, 0], stops: [[0, 255, 0, 0, 255], [1, 255, 0, 0, 0]] };
    const made = await pdf({
      scene: scene([
        { t: "group", opacity: 0.5, c: [{ t: "group", mask: { kind: "alpha", c: [path("m")] }, c: [path("a", "M0 0L1 1", { fill: fading })] }] },
        { t: "group", blend: "multiply", c: [path("b")] },
      ]),
      view: { x: -4, y: 2, width: 100, height: 50 },
    });
    const covering = [...made.objects].filter(([, object]) => object.head.includes("/SMask << /Type /Mask")).map(([id]) => id);
    let used = 0;
    const streams = [made.page, ...made.find("/Subtype /Form").map((object) => object.data!)];
    for (const data of streams) {
      let now = [1, 0, 0, 1, 0, 0];
      const saved: number[][] = [];
      for (const line of data.split("\n")) {
        const cm = /^(\S+) (\S+) (\S+) (\S+) (\S+) (\S+) cm$/.exec(line);
        const use = /^\/(X|G)(\d+) (Do|gs)$/.exec(line);
        if (line === "q") saved.push(now);
        else if (line === "Q") now = saved.pop()!;
        else if (cm) {
          const [a, b, c, d, e, f] = cm.slice(1).map(Number) as [number, number, number, number, number, number];
          const [A, B, C, D, E, F] = now as [number, number, number, number, number, number];
          now = [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
        } else if (use && (use[1] === "X" || covering.includes(Number(use[2])))) {
          used += 1;
          [1, 0, 0, 1, 0, 0].forEach((value, index) => expect(now[index], line).toBeCloseTo(value, 6));
        }
      }
    }
    // The page's form, three groups, the soft masks of the gradient and of the group.
    expect(used).toBeGreaterThanOrEqual(6);
    for (const form of made.find("/Subtype /Form")) expect(form.head).toContain("/BBox [0 0 150 75]");
  });

  it("is the same file for the same input", async () => {
    const input = { view: { x: 0, y: 0, width: 100, height: 50 }, width: 200, height: 100, asset: () => null, deflate, scene: scene([path("a")]) };
    const [first, second] = [await writePdf(input), await writePdf(input)];
    expect(first).toEqual(second);
  });

  it("refuses with the reason, and writes nothing", async () => {
    const input = { view: { x: 0, y: 0, width: 100, height: 50 }, width: 100, height: 50, asset: () => null, deflate, scene: scene([path("a")]) };
    const said = async (more: Partial<PdfInput>) => {
      const made = await writePdf({ ...input, ...more });
      expect(made.ok).toBe(false);
      return made.ok ? null : made;
    };
    expect(await said({ width: 19_201 })).toEqual({ ok: false, tooLarge: true, message: "The PDF page would be 19201 × 50 pixels. The most for PDF is 19200 pixels (14400 pt) on a side." });
    expect(await said({ scene: scene(Array.from({ length: PDF_LIMITS.paths + 1 }, () => path("a"))) })).toMatchObject({ tooLarge: true, message: "The PDF would have more than 200000 paths, the most for a PDF." });
    expect(await said({ scene: scene([{ t: "image", layer: "a", src: { asset: "gone" }, rect: [0, 0, 1, 1] }]) })).toEqual({ ok: false, message: "An image of this design is not there, so the PDF cannot be made." });
    expect(await said({ scene: scene([{ t: "group", blur: 2, c: [path("a")] }]) })).toEqual({ ok: false, message: "A PDF has no blur, and this one was not made into a picture." });
  });
});

describe("a stored JPEG", () => {
  it("can stand in a PDF when it is gray or color, with 8 bits", () => {
    expect(pdfJpeg(jpeg(300, 2, 3))).toEqual({ width: 300, height: 2, components: 3 });
    expect(pdfJpeg(jpeg(1, 1, 1))).toEqual({ width: 1, height: 1, components: 1 });
    expect(pdfJpeg(jpeg(1, 1, 4))).toBeNull();
    expect(pdfJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(pdfJpeg(png(1, 1, [0, 0, 0, 0]))).toBeNull();
  });
});
