// V5-F14: the PDF file of the shapes the engine gives (vector.rs), one page. Everything is drawn in px of the
// design with y down; one matrix lays that on the page in points. The same shapes give the same bytes
// everywhere: the engine packs the streams, and no date, name or id of a run is written. A file holds what it
// shows: no text that a person wrote, no layer name, no address, no script.
//
// PDFKit (Preview, iOS) does not place everything as PDF says while a form is used under a matrix: a soft mask
// set in a form that is no group gets the matrix twice, and a pattern in a group form is laid in the space of
// the page. So every form, the covers of soft masks too, is used under the page's own matrix, each form lays
// the design out itself, and patterns are given in points. Then every reader agrees.
import { PICTURE_LIMITS, pictureLimitProblem, type PictureColor } from "@layouthero/core";
import type { ShapeFill, ShapeGroup, ShapeImage, ShapeNode, ShapePath, ShapeScene, ShapeStop } from "@layouthero/renderer";
import { pngPixels, type PngPixels } from "./pngPixels";

export const PDF_LIMITS = { side: PICTURE_LIMITS.pdf.side, bytes: 64 * 1024 * 1024, paths: 200_000 } as const;

const PT_PER_PX = 0.75;

export interface PdfInput {
  scene: ShapeScene;
  /** The part of the page the file shows, in px of the page. */
  view: { x: number; y: number; width: number; height: number };
  /** The size of the page of the file in px; a px is 0.75 pt. */
  width: number;
  height: number;
  /** Laid under everything; absent is transparent. */
  background?: PictureColor;
  /** Images are enlarged with hard pixel edges, not smoothed. */
  pixelated?: boolean;
  /** The stored bytes of a JPEG the shapes name (`pdfJpeg`). */
  asset: (ref: string) => Uint8Array | null;
  /** A zlib stream of the bytes. */
  deflate: (bytes: Uint8Array) => Uint8Array;
}

export type PdfResult = { ok: true; bytes: Uint8Array } | { ok: false; message: string; tooLarge?: true };

export interface PdfJpeg {
  width: number;
  height: number;
  components: 1 | 3;
  /** The color profile it carries, when it is one of its colors. */
  profile?: Uint8Array;
}

const says = (bytes: Uint8Array, at: number, value: string): boolean => [...value].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** What a PDF needs to know of a JPEG to hold it as it is; null when it cannot: CMYK, 12 bits, a rare coding. */
export function pdfJpeg(bytes: Uint8Array): PdfJpeg | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const profile: Uint8Array[] = [];
  let frame: { width: number; height: number; components: 1 | 3 } | null = null;
  for (let at = 2; at + 4 <= bytes.length && bytes[at] === 0xff; ) {
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xda) break;
    const end = at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
    if (end < at + 4 || end > bytes.length) return null;
    // Baseline, extended and progressive frames; the others are not for every reader.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const components = bytes[at + 9];
      if (marker > 0xc2 || bytes[at + 4] !== 8 || (components !== 1 && components !== 3)) return null;
      frame = { height: (bytes[at + 5]! << 8) | bytes[at + 6]!, width: (bytes[at + 7]! << 8) | bytes[at + 8]!, components };
    }
    if (marker === 0xe2 && says(bytes, at + 4, "ICC_PROFILE\0")) profile[(bytes[at + 16] ?? 1) - 1] = bytes.subarray(at + 18, end);
    at = end;
  }
  if (!frame || frame.width < 1 || frame.height < 1) return null;
  const length = profile.reduce((sum, part) => sum + part.length, 0);
  if (length < 20) return { width: frame.width, height: frame.height, components: frame.components };
  const joined = new Uint8Array(length);
  let at = 0;
  for (const part of profile) {
    if (part) joined.set(part, at);
    at += part?.length ?? 0;
  }
  const colors = says(joined, 16, frame.components === 1 ? "GRAY" : "RGB ");
  return { width: frame.width, height: frame.height, components: frame.components, ...(colors ? { profile: joined } : {}) };
}

/** The message of a limit or a fault; thrown inside the writer, so that nothing more is made. */
class Refused extends Error {
  readonly tooLarge: boolean;
  constructor(message: string, tooLarge = false) {
    super(message);
    this.tooLarge = tooLarge;
  }
}

/** At most three decimals and no `-0`, as the engine writes. */
const number = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
const numbers = (values: readonly number[]): string => values.map(number).join(" ");
/** A part of a color or of an alpha, 0 to 255, as PDF has it. */
const part = (value: number): string => number(value / 255);

/** A matrix of PDF: a point goes to `(a x + c y + e, b x + d y + f)`. */
type Matrix = readonly [number, number, number, number, number, number];

/** `second` after `first`. */
const after = ([a, b, c, d, e, f]: Matrix, [A, B, C, D, E, F]: Matrix): Matrix => [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];

/** A matrix as written: it scales, so three decimals are not enough. */
const exact = (values: readonly number[]): string => values.map((value) => String(Math.round(value * 1e9) / 1e9 || 0)).join(" ");

/** A content stream and what it uses. */
class Content {
  readonly ops: string[] = [];
  private readonly used = { XObject: new Set<number>(), Pattern: new Set<number>(), ExtGState: new Set<number>() };

  push(...ops: string[]): void {
    this.ops.push(...ops);
  }

  private name(kind: keyof Content["used"], id: number): string {
    this.used[kind].add(id);
    return `/${kind[0] === "E" ? "G" : kind[0]}${id}`;
  }

  draw(id: number): void {
    this.push(`${this.name("XObject", id)} Do`);
  }

  state(id: number): void {
    this.push(`${this.name("ExtGState", id)} gs`);
  }

  pattern(id: number, stroke: boolean): void {
    this.push(`/Pattern ${stroke ? "CS" : "cs"} ${this.name("Pattern", id)} ${stroke ? "SCN" : "scn"}`);
  }

  resources(): string {
    const lists = (Object.keys(this.used) as (keyof Content["used"])[]).flatMap((kind) => {
      const ids = [...this.used[kind]];
      const letter = kind[0] === "E" ? "G" : kind[0];
      return ids.length ? [`/${kind} << ${ids.map((id) => `/${letter}${id} ${id} 0 R`).join(" ")} >>`] : [];
    });
    return `<< ${lists.join(" ")}${lists.length ? " " : ""}>>`;
  }
}

const BLENDS: Readonly<Record<string, string>> = {
  darken: "Darken",
  multiply: "Multiply",
  "color-burn": "ColorBurn",
  lighten: "Lighten",
  screen: "Screen",
  "color-dodge": "ColorDodge",
  overlay: "Overlay",
  "soft-light": "SoftLight",
  "hard-light": "HardLight",
  difference: "Difference",
  exclusion: "Exclusion",
  hue: "Hue",
  saturation: "Saturation",
  color: "Color",
  luminosity: "Luminosity",
};

const CAPS = { butt: 0, round: 1, square: 2 } as const;
const JOINS = { miter: 0, round: 1, bevel: 2 } as const;

/** The path data of the engine (M, L, H, V, Q, C, Z) as PDF operators. */
function pathOps(d: string): string[] {
  const tokens = d.match(/[MLHVQCZ]|-?[0-9.]+(?:e-?[0-9]+)?/g) ?? [];
  const out: string[] = [];
  let at = 0;
  let now: [number, number] = [0, 0];
  let start = now;
  const take = (): number => Number(tokens[at++]);
  const point = (): [number, number] => [take(), take()];
  while (at < tokens.length) {
    const command = tokens[at++]!;
    if (command === "M") {
      now = start = point();
      out.push(`${numbers(now)} m`);
    } else if (command === "L") {
      now = point();
      out.push(`${numbers(now)} l`);
    } else if (command === "H" || command === "V") {
      now = command === "H" ? [take(), now[1]] : [now[0], take()];
      out.push(`${numbers(now)} l`);
    } else if (command === "C") {
      const [a, b, to] = [point(), point(), point()];
      now = to;
      out.push(`${numbers([...a, ...b, ...to])} c`);
    } else if (command === "Q") {
      // The same curve with two points, each two thirds of the way to the one.
      const [one, to] = [point(), point()];
      const towards = (from: [number, number]): number[] => [from[0] + ((one[0] - from[0]) * 2) / 3, from[1] + ((one[1] - from[1]) * 2) / 3];
      out.push(`${numbers([...towards(now), ...towards(to), ...to])} c`);
      now = to;
    } else if (command === "Z") {
      out.push("h");
      now = start;
    }
  }
  return out;
}

/** The stops of a gradient as a function of 0 to 1. `value` gives the numbers of one stop. */
function ramp(stops: readonly ShapeStop[], value: (stop: ShapeStop) => number[]): string {
  // As SVG has it: no stop lies before the one before it, and the ends hold to 0 and 1.
  const at: { offset: number; color: number[] }[] = [];
  for (const stop of stops) {
    const offset = Math.min(1, Math.max(at.at(-1)?.offset ?? 0, stop[0]));
    at.push({ offset, color: value(stop) });
  }
  if (at[0]!.offset > 0) at.unshift({ offset: 0, color: at[0]!.color });
  if (at.at(-1)!.offset < 1) at.push({ offset: 1, color: at.at(-1)!.color });
  const step = (from: number[], to: number[]): string => `<< /FunctionType 2 /Domain [0 1] /C0 [${numbers(from)}] /C1 [${numbers(to)}] /N 1 >>`;
  const parts: string[] = [];
  const bounds: number[] = [];
  for (let index = 1; index < at.length; index += 1) {
    const [from, to] = [at[index - 1]!, at[index]!];
    // Two stops at one place are a hard edge: nothing lies between them.
    if (to.offset - from.offset <= 0) continue;
    if (parts.length) bounds.push(from.offset);
    parts.push(step(from.color, to.color));
  }
  if (parts.length === 1) return parts[0]!;
  // Bounds keep their decimals: rounded to three, two of them could fall together.
  return `<< /FunctionType 3 /Domain [0 1] /Bounds [${bounds.join(" ")}] /Functions [${parts.join(" ")}] /Encode [${parts.map(() => "0 1").join(" ")}] >>`;
}

interface Placed {
  id: number;
  opaque: boolean;
  /** The image of its soft mask. */
  mask?: number;
}

function writer(input: PdfInput, pictures: ReadonlyMap<number, PngPixels>) {
  const { scene, view, deflate } = input;
  const encoder = new TextEncoder();
  /** The bytes of each object; the object at index 0 is object 1. */
  const objects: (Uint8Array[] | null)[] = [null, null, null];
  const made = new Map<string, number>();
  let paths = 0;
  let size = 0;

  const fill = (id: number, head: string, stream?: Uint8Array): void => {
    const parts = stream === undefined ? [encoder.encode(head)] : [encoder.encode(`${head}\nstream\n`), stream, encoder.encode("\nendstream")];
    size += parts.reduce((sum, item) => sum + item.length, 0);
    if (size > PDF_LIMITS.bytes) throw new Refused("The PDF would be larger than 64 MiB, the most for a PDF.", true);
    objects[id - 1] = parts;
  };
  const add = (head: string, stream?: Uint8Array): number => {
    const id = objects.push(null);
    fill(id, head, stream);
    return id;
  };
  /** An object written once however often it is used. */
  const once = (key: string, make: () => number): number => {
    let id = made.get(key);
    if (id === undefined) made.set(key, (id = make()));
    return id;
  };
  const dictionary = (text: string): number => once(text, () => add(text));
  const packed = (dict: string, data: Uint8Array): number => {
    const bytes = deflate(data);
    return add(`<< ${dict} /Filter /FlateDecode /Length ${bytes.length} >>`, bytes);
  };

  const [wide, high] = [input.width * PT_PER_PX, input.height * PT_PER_PX];
  const [sx, sy] = [wide / view.width, high / view.height];
  /** The one matrix of the page: px of the design with y down to points with y up, and back. */
  const laid: Matrix = [sx, 0, 0, -sy, -view.x * sx, high + view.y * sy];
  const back: Matrix = [1 / sx, 0, 0, -1 / sy, view.x, view.y + high / sy];

  const everywhere = `${numbers([view.x, view.y, view.width, view.height])} re f`;
  /** The stream of a form: it starts as the page does, and draws in px of the design. */
  const inPx = (): Content => {
    const content = new Content();
    content.push(`${exact(laid)} cm`);
    return content;
  };
  /** What uses a form stands under the page's own matrix (see the top of this file). */
  const asThePage = (content: Content, use: () => void): void => {
    content.push(`${exact(back)} cm`);
    use();
    content.push(`${exact(laid)} cm`);
  };
  /** A matrix of the design as a pattern takes it: to the points of the page. */
  const onPage = (matrix: readonly number[]): string => exact(after(matrix as unknown as Matrix, laid));

  /** `group`: the color space of a transparency group of its own. */
  const form = (content: Content, group?: "DeviceRGB" | "DeviceGray"): number => {
    const head = `/Type /XObject /Subtype /Form /BBox [0 0 ${numbers([wide, high])}]${group ? ` /Group << /Type /Group /S /Transparency /CS /${group} /I true >>` : ""} /Resources ${content.resources()}`;
    const data = content.ops.join("\n");
    return once(`${head}\n${data}`, () => packed(head, encoder.encode(`${data}\n`)));
  };

  const alpha = (value: number): number => dictionary(`<< /Type /ExtGState /ca ${part(value)} /CA ${part(value)} >>`);

  const softMask = (kind: "Alpha" | "Luminosity", group: number): string => `/SMask << /Type /Mask /S /${kind} /G ${group} 0 R >>`;

  /**
   * The ends of a linear gradient in points of the page. Its lines stand at a right angle to it in its own space; a
   * matrix that stretches one side turns them, and pdf.js moves the ends and then draws the lines at a right angle
   * again. So the ends are chosen on the page, where nothing stretches them. Null: the gradient has no length there.
   */
  const pageAxis = (gradient: Extract<ShapeFill, { k: "linear" }>): number[] | null => {
    const [a, b, c, d, e, f] = after(gradient.matrix as unknown as Matrix, laid);
    const [x0, y0, x1, y1] = gradient.points;
    const [dx, dy] = [x1 - x0, y1 - y0];
    const [det, length] = [a * d - b * c, dx * dx + dy * dy];
    if (!(Math.abs(det) > 0) || !(length > 0)) return null;
    // How fast the gradient runs along each side of the page.
    const [gx, gy] = [(d * dx - b * dy) / (det * length), (a * dy - c * dx) / (det * length)];
    const speed = gx * gx + gy * gy;
    const [px, py] = [a * x0 + c * y0 + e, b * x0 + d * y0 + f];
    const out = [px, py, px + gx / speed, py + gy / speed];
    return out.every(Number.isFinite) ? out : null;
  };

  const shading = (gradient: Exclude<ShapeFill, { k: "solid" }>, space: "DeviceRGB" | "DeviceGray", value: (stop: ShapeStop) => number[]): number => {
    const { k } = gradient;
    const coords = k === "linear" ? pageAxis(gradient)! : [...gradient.centre, 0, ...gradient.centre, gradient.radius];
    return dictionary(
      `<< /Type /Pattern /PatternType 2 /Shading << /ShadingType ${k === "linear" ? 2 : 3} /ColorSpace /${space} /Coords [${k === "linear" ? exact(coords) : numbers(coords)}] /Function ${ramp(gradient.stops, value)} /Extend [true true] >>${k === "linear" ? "" : ` /Matrix [${onPage(gradient.matrix)}]`} >>`,
    );
  };

  /** Sets what a shape is painted with, inside the `q` of that shape. */
  const paint = (content: Content, given: ShapeFill, black: boolean, stroke: boolean): void => {
    const solid = (r: number, g: number, b: number, a: number) => {
      content.push(`${black ? "0 0 0" : `${part(r)} ${part(g)} ${part(b)}`} ${stroke ? "RG" : "rg"}`);
      if (a < 255) content.state(alpha(a));
    };
    if (given.k === "solid") return solid(...given.rgb, given.a);
    // A gradient with no length shows its last color, as in SVG.
    const long = given.k === "linear" ? pageAxis(given) !== null : given.radius > 0;
    if (!long || given.stops.length < 2) {
      const [, r, g, b, a] = given.stops.at(-1) ?? [0, 0, 0, 0, 0];
      return solid(r, g, b, a);
    }
    if (black) content.push(`0 0 0 ${stroke ? "RG" : "rg"}`);
    else content.pattern(shading(given, "DeviceRGB", ([, r, g, b]) => [r / 255, g / 255, b / 255].map((v) => Math.round(v * 1000) / 1000)), stroke);
    const first = given.stops[0]![4];
    if (given.stops.every((stop) => stop[4] === first)) {
      if (first < 255) content.state(alpha(first));
      return;
    }
    const gray = inPx();
    gray.pattern(shading(given, "DeviceGray", (stop) => [Math.round((stop[4] / 255) * 1000) / 1000]), false);
    gray.push(everywhere);
    const covered = dictionary(`<< /Type /ExtGState ${softMask("Luminosity", form(gray, "DeviceGray"))} >>`);
    asThePage(content, () => content.state(covered));
  };

  const path = (content: Content, node: ShapePath, black: boolean): void => {
    paths += 1;
    if (paths > PDF_LIMITS.paths) throw new Refused(`The PDF would have more than ${PDF_LIMITS.paths} paths, the most for a PDF.`, true);
    const pen = node.stroke;
    content.push("q");
    paint(content, node.fill, black, pen !== undefined);
    if (pen) content.push(`${number(pen.width)} w ${CAPS[pen.cap]} J ${JOINS[pen.join]} j 4 M`);
    content.push(...pathOps(node.d), pen ? "S" : node.evenodd ? "f*" : "f", "Q");
  };

  const smooth = input.pixelated ? "" : " /Interpolate true";
  const imageHead = (width: number, height: number, space: string): string =>
    `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${space} /BitsPerComponent 8${smooth}`;

  const source = (node: ShapeImage): Placed => {
    if ("picture" in node.src) {
      const index = node.src.picture;
      const made = once(`picture ${index}`, () => {
        const { width, height, rgb, alpha } = pictures.get(index)!;
        const mask = alpha ? packed(imageHead(width, height, "/DeviceGray"), alpha) : undefined;
        if (mask !== undefined) masks.set(`picture ${index}`, mask);
        return packed(`${imageHead(width, height, "/DeviceRGB")}${mask === undefined ? "" : ` /SMask ${mask} 0 R`}`, rgb);
      });
      const mask = masks.get(`picture ${index}`);
      return { id: made, opaque: mask === undefined, ...(mask === undefined ? {} : { mask }) };
    }
    const { asset } = node.src;
    const id = once(`asset ${asset}`, () => {
      const bytes = input.asset(asset);
      const jpeg = bytes && pdfJpeg(bytes);
      if (!jpeg) throw new Refused("An image of this design is not there, so the PDF cannot be made.");
      const device = jpeg.components === 1 ? "/DeviceGray" : "/DeviceRGB";
      const space = jpeg.profile ? `[/ICCBased ${packed(`/N ${jpeg.components} /Alternate ${device}`, jpeg.profile)} 0 R]` : device;
      return add(`<< ${imageHead(jpeg.width, jpeg.height, space)} /Filter /DCTDecode /Length ${bytes!.length} >>`, bytes!);
    });
    return { id, opaque: true };
  };
  const masks = new Map<string, number>();

  /** `black`: the picture as a shape that cuts out, with all the alpha it has. */
  const image = (content: Content, node: ShapeImage, black: boolean): void => {
    const [x, y, width, height] = node.rect;
    const found = source(node);
    const unit = `${numbers([width, 0, 0, -height, x, y + height])} cm`;
    /** The picture, or what stands for it, in the rect. */
    const draw = (into: Content): void => {
      if (black && found.opaque) {
        into.push("0 0 0 rg", `${numbers(node.rect)} re f`);
        return;
      }
      const id = black ? once(`black ${found.mask}`, () => packed(`${imageHead(1, 1, "/DeviceRGB")} /SMask ${found.mask} 0 R`, new Uint8Array(3))) : found.id;
      into.push("q", unit);
      into.draw(id);
      into.push("Q");
    };
    content.push("q");
    if (node.opacity !== undefined) content.state(alpha(node.opacity * 255));
    if (node.tile) {
      const cell = new Content();
      draw(cell);
      const data = cell.ops.join("\n");
      const head = `/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [${numbers([x, y, x + width, y + height])}] /XStep ${number(width)} /YStep ${number(height)} /Matrix [${onPage(node.turn ?? [1, 0, 0, 1, 0, 0])}] /Resources ${cell.resources()}`;
      content.pattern(once(`${head}\n${data}`, () => packed(head, encoder.encode(`${data}\n`))), false);
      content.push(everywhere);
    } else {
      if (node.turn) content.push(`${numbers(node.turn)} cm`);
      draw(content);
    }
    content.push("Q");
  };

  const group = (content: Content, node: ShapeGroup, black: boolean): void => {
    if (node.blur !== undefined) throw new Refused("A PDF has no blur, and this one was not made into a picture.");
    if (node.clip !== undefined) content.push("q", ...pathOps(node.clip), node.clip_evenodd ? "W* n" : "W n");
    if (node.mask !== undefined || node.opacity !== undefined || node.blend !== undefined || node.isolate) {
      const inner = inPx();
      list(inner, node.c, black);
      const state: string[] = [];
      if (node.opacity !== undefined) state.push(`/ca ${number(node.opacity)} /CA ${number(node.opacity)}`);
      if (node.blend !== undefined && BLENDS[node.blend]) state.push(`/BM /${BLENDS[node.blend]}`);
      if (node.mask) {
        const outside = node.mask.kind === "outside";
        const cover = inPx();
        // White all around, the shapes black on it.
        if (outside) cover.push("1 1 1 rg", everywhere);
        list(cover, node.mask.c, outside);
        state.push(softMask(outside ? "Luminosity" : "Alpha", form(cover, "DeviceRGB")));
      }
      const drawn = form(inner, "DeviceRGB");
      const set = state.length ? dictionary(`<< /Type /ExtGState ${state.join(" ")} >>`) : null;
      content.push("q");
      asThePage(content, () => {
        if (set !== null) content.state(set);
        content.draw(drawn);
      });
      content.push("Q");
    } else list(content, node.c, black);
    if (node.clip !== undefined) content.push("Q");
  };

  function list(content: Content, nodes: readonly ShapeNode[], black: boolean): void {
    for (const node of nodes) {
      if (node.t === "group") group(content, node, black);
      else if (node.t === "path") path(content, node, black);
      else if (node.t === "image") image(content, node, black);
      else throw new Refused("The text of a PDF is outlines, and this one was not.");
    }
  }

  const blends = (nodes: readonly ShapeNode[]): boolean => nodes.some((node) => node.t === "group" && (node.blend !== undefined || blends(node.c)));

  return (): Uint8Array => {
    const body = inPx();
    list(body, scene.nodes, false);
    // Blend modes see the layers of this file, not what it is laid on.
    const root = form(body, blends(scene.nodes) ? "DeviceRGB" : undefined);
    const page = new Content();
    if (input.background) {
      const { r, g, b } = input.background;
      page.push("q", `${exact(laid)} cm`, `${part(r)} ${part(g)} ${part(b)} rg`, everywhere, "Q");
    }
    page.draw(root);
    const contents = packed("", encoder.encode(`${page.ops.join("\n")}\n`));
    fill(1, "<< /Type /Catalog /Pages 2 0 R >>");
    fill(2, "<< /Type /Pages /Count 1 /Kids [3 0 R] >>");
    fill(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${numbers([wide, high])}] /Group << /Type /Group /S /Transparency /CS /DeviceRGB >> /Resources ${page.resources()} /Contents ${contents} 0 R >>`);

    const chunks: Uint8Array[] = [new Uint8Array([...encoder.encode("%PDF-1.4\n%"), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])];
    const offsets: number[] = [];
    let length = chunks[0]!.length;
    const push = (bytes: Uint8Array) => {
      chunks.push(bytes);
      length += bytes.length;
    };
    for (const [index, parts] of objects.entries()) {
      offsets.push(length);
      push(encoder.encode(`${index + 1} 0 obj\n`));
      parts!.forEach(push);
      push(encoder.encode("\nendobj\n"));
    }
    const xref = length;
    const rows = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
    push(encoder.encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
    const out = new Uint8Array(length);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  };
}

/** The pictures of the engine that the shapes show, unpacked. */
async function unpacked(scene: ShapeScene): Promise<Map<number, PngPixels>> {
  const wanted = new Set<number>();
  const walk = (nodes: readonly ShapeNode[]) => {
    for (const node of nodes) {
      if (node.t === "image" && "picture" in node.src) wanted.add(node.src.picture);
      else if (node.t === "group") {
        walk(node.c);
        if (node.mask) walk(node.mask.c);
      }
    }
  };
  walk(scene.nodes);
  const out = new Map<number, PngPixels>();
  for (const index of wanted) out.set(index, await pngPixels(Uint8Array.from(atob(scene.pictures[index]!), (char) => char.charCodeAt(0))));
  return out;
}

/** The file, or why there is none. Nothing of a refused file is given out. */
export async function writePdf(input: PdfInput): Promise<PdfResult> {
  const { width, height } = input;
  const over = pictureLimitProblem("pdf", width, height);
  if (over) return { ok: false, tooLarge: true, message: over };
  try {
    return { ok: true, bytes: writer(input, await unpacked(input.scene))() };
  } catch (cause) {
    if (cause instanceof Refused) return { ok: false, message: cause.message, ...(cause.tooLarge ? { tooLarge: true as const } : {}) };
    throw cause;
  }
}
