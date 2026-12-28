// V5-F14: the SVG file of the shapes the engine gives (vector.rs). The same shapes give the same text everywhere:
// numbers are rounded by the engine, and here only with its rule. A file holds what it shows: no outside
// address, no script, no event attribute, no foreignObject. Text that a person wrote goes through `xmlText`.
import { PICTURE_LIMITS, pictureLimitProblem, type PictureColor } from "@layouthero/core";
import type { ShapeFill, ShapeGroup, ShapeImage, ShapeNode, ShapePath, ShapeScene, ShapeStop, ShapeText } from "@layouthero/renderer";
import { crc32 } from "./crc32";
import { jpegToEmbed, pngToEmbed } from "./photoBytes";

/** `picture`: the most base64 characters of one picture, as the engine has it. Many readers of XML refuse an
 * attribute of more than 10,000,000. */
export const SVG_LIMITS = { side: PICTURE_LIMITS.svg.side, bytes: 64 * 1024 * 1024, paths: 200_000, picture: 9_990_000, reach: 9_998_000 } as const;

export interface SvgImage {
  bytes: Uint8Array;
  mime: "image/png" | "image/jpeg";
}

/** What a text names of the face it is drawn with. */
export interface SvgFace {
  family: string;
  weight: number;
}

export interface SvgInput {
  scene: ShapeScene;
  /** The part of the page the file shows, in px of the page. */
  view: { x: number; y: number; width: number; height: number };
  /** The size the file says it has. */
  width: number;
  height: number;
  /** Laid under everything; absent is transparent. */
  background?: PictureColor;
  /** Images are enlarged with hard pixel edges, not smoothed. */
  pixelated?: boolean;
  /** The stored bytes of an asset the shapes name. */
  asset: (ref: string) => SvgImage | null;
  /** The face of an id the text of the shapes names. */
  face?: (id: string) => SvgFace | undefined;
  /** What this file is of, from the design's own ids. The ids inside are made from it, so two exports can stand in one page. */
  key?: string;
  /** Given, layers get ids from their names: each layer with its name and the layer around it. */
  names?: ReadonlyMap<string, { name: string; parent: string | null; unnamed?: true }>;
}

export type SvgResult = { ok: true; svg: string; late?: string[] } | { ok: false; message: string; tooLarge?: true };

/** Text for an attribute or an element: markup is escaped, line breaks become spaces, and what XML cannot hold goes. */
export function xmlText(value: string): string {
  return value
    .replace(/[\t\n\r]/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** A letter of a script that reads from right to left. */
const FROM_RIGHT = /^(?=\p{L})[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** An XML id from the name of a layer. Letters of any script stay. */
export function xmlId(name: string): string {
  const id = name.replace(/[^\p{L}\p{M}\p{N}_.-]+/gu, "-").replace(/^-+(?=.)|(?<=.)-+$/g, (dashes, at: number) => (at === 0 && name.startsWith("-") ? dashes : ""));
  if (id === "" || id === "-") return "layer";
  return /^[\p{L}_]/u.test(id) ? id : `_${id}`;
}

/** The stored bytes of an image as an SVG can hold them: an upright PNG or JPEG that stands still. */
export function storedImage(bytes: Uint8Array): SvgImage | null {
  const starts = (...magic: number[]) => magic.every((byte, at) => bytes[at] === byte);
  const mime = starts(0xff, 0xd8, 0xff) ? "image/jpeg" : starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) ? "image/png" : null;
  if (mime === null) return null;
  const kept = mime === "image/jpeg" ? jpegToEmbed(bytes) : pngToEmbed(bytes);
  return kept ? { bytes: kept, mime } : null;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += 3 * 4096) {
    let part = "";
    const end = Math.min(bytes.length, start + 3 * 4096);
    for (let at = start; at < end; at += 3) {
      const three = (bytes[at]! << 16) | ((bytes[at + 1] ?? 0) << 8) | (bytes[at + 2] ?? 0);
      part += BASE64[three >> 18]! + BASE64[(three >> 12) & 63]! + (at + 1 < end ? BASE64[(three >> 6) & 63]! : "=") + (at + 2 < end ? BASE64[three & 63]! : "=");
    }
    parts.push(part);
  }
  return parts.join("");
}

/** At most three decimals and no `-0`, as the engine writes. */
const number = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
const hex = (r: number, g: number, b: number): string => `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const attribute = (name: string, value: string | number | undefined): string =>
  value === undefined ? "" : ` ${name}="${typeof value === "number" ? number(value) : value}"`;
const matrix = (values: readonly number[]): string => `matrix(${values.map(number).join(" ")})`;
const element = (name: string, attributes: string, children?: readonly string[]): string =>
  children === undefined ? `<${name}${attributes}/>` : `<${name}${attributes}>\n${children.map((child) => `${child}\n`).join("")}</${name}>`;

/** The message of a limit; thrown inside the writer, so that nothing more is made. */
class Refused extends Error {
  readonly tooLarge: boolean;
  constructor(message: string, tooLarge: boolean) {
    super(message);
    this.tooLarge = tooLarge;
  }
}

const tooLarge = (message: string): Refused => new Refused(message, true);

function writer(input: SvgInput) {
  const { scene, view, names } = input;
  const prefix = `lh${crc32(new TextEncoder().encode(JSON.stringify([input.key, view, input.width, input.height, scene]))).toString(16).padStart(8, "0")}`;
  const taken = new Set<string>();
  const defs: string[] = [];
  const made = new Map<string, string>();
  const named = new Set<string>();
  let paths = 0;
  let size = 0;
  let images = false;
  const placed: { layer: string; text: string }[] = [];

  const counted = (text: string): string => {
    size += text.length;
    if (size > SVG_LIMITS.bytes) throw tooLarge("The SVG would be larger than 64 MiB, the most for an SVG.");
    return text;
  };

  /** An id no other element of the file has. */
  const free = (base: string): string => {
    let id = base;
    for (let index = 2; taken.has(id); index += 1) id = `${base}-${index}`;
    taken.add(id);
    return id;
  };

  /** A definition, written once however often it is used. */
  const define = (name: string, attributes: string, children: readonly string[]): string => {
    const key = `${name}${attributes}\n${children.join("\n")}`;
    let id = made.get(key);
    if (id === undefined) {
      id = free(`${prefix}-${made.size + 1}`);
      made.set(key, id);
      defs.push(element(name, ` id="${id}"${attributes}`, children));
    }
    return id;
  };
  const url = (id: string): string => `url(#${id})`;
  const all = (): string => attribute("x", view.x) + attribute("y", view.y) + attribute("width", view.width) + attribute("height", view.height);

  const stops = (list: readonly ShapeStop[], black: boolean): string[] =>
    list.map(([offset, r, g, b, a]) =>
      element("stop", attribute("offset", offset) + attribute("stop-color", black ? "#000000" : hex(r, g, b)) + attribute("stop-opacity", a < 255 ? a / 255 : undefined)),
    );

  /** The paint of a fill and how much of it shows. */
  const paint = (fill: ShapeFill, black: boolean): { value: string; opacity?: number } => {
    if (fill.k === "solid") return { value: black ? "#000000" : hex(...fill.rgb), ...(fill.a < 255 ? { opacity: fill.a / 255 } : {}) };
    const placed = attribute("gradientTransform", matrix(fill.matrix));
    const space = attribute("gradientUnits", "userSpaceOnUse");
    if (fill.k === "linear") {
      const [x1, y1, x2, y2] = fill.points;
      const line = attribute("x1", x1) + attribute("y1", y1) + attribute("x2", x2) + attribute("y2", y2);
      return { value: url(define("linearGradient", space + line + placed, stops(fill.stops, black))) };
    }
    const circle = attribute("cx", fill.centre[0]) + attribute("cy", fill.centre[1]) + attribute("r", fill.radius);
    return { value: url(define("radialGradient", space + circle + placed, stops(fill.stops, black))) };
  };

  /** `clip` cuts the shape by itself; the same holds for `image` below. */
  const path = (node: ShapePath, black: boolean, clip?: string): string => {
    paths += 1;
    if (paths > SVG_LIMITS.paths) throw tooLarge(`The SVG would have more than ${SVG_LIMITS.paths} paths, the most for an SVG.`);
    const { value, opacity } = paint(node.fill, black);
    let text = attribute("d", node.d) + attribute("clip-path", clip === undefined ? undefined : url(clip));
    const pen = node.stroke;
    if (pen) {
      text +=
        attribute("fill", "none") +
        attribute("stroke", value) +
        attribute("stroke-opacity", opacity) +
        attribute("stroke-width", pen.width) +
        attribute("stroke-linecap", pen.cap === "butt" ? undefined : pen.cap) +
        attribute("stroke-linejoin", pen.join === "miter" ? undefined : pen.join);
    } else {
      text += attribute("fill", value) + attribute("fill-opacity", opacity) + attribute("fill-rule", node.evenodd ? "evenodd" : undefined);
    }
    return counted(element("path", text));
  };

  /** A family of its own for italic letters is named as CSS names it: the family, and the style. */
  const family = (id: string): string => {
    const face = input.face?.(id);
    if (!face) return attribute("font-family", "sans-serif");
    const italic = /\s(?:italic|oblique)$/i.test(face.family);
    const name = italic ? face.family.replace(/\s(?:italic|oblique)$/i, "") : face.family;
    return (
      attribute("font-family", xmlText(`'${name.replace(/[\\']/g, "\\$&")}'`)) +
      attribute("font-weight", face.weight) +
      attribute("font-style", italic ? "italic" : undefined)
    );
  };

  const words = (node: ShapeText, black: boolean, clip?: string): string => {
    paths += 1;
    if (paths > SVG_LIMITS.paths) throw tooLarge(`The SVG would have more than ${SVG_LIMITS.paths} paths, the most for an SVG.`);
    const { value, opacity } = paint(node.fill, black);
    const turn = node.turn ? matrix(node.turn) : undefined;
    // Every word starts at its left end: some programs pass over `direction` and would set a word that reads from
    // the right a whole width to the right. Where its ends say nothing of the direction (a mark, a digit), the word
    // is wrapped in the two characters that say it.
    const ends = [...node.text];
    const said = node.rtl && !(FROM_RIGHT.test(ends[0] ?? "") && FROM_RIGHT.test(ends.at(-1) ?? "")) ? `\u202b${node.text}\u202c` : node.text;
    const attributes =
      attribute("x", node.x) +
      attribute("y", node.y) +
      family(node.face) +
      attribute("font-size", node.size) +
      attribute("textLength", node.width > 0 ? node.width : undefined) +
      // Letters that read from the right hold that length in Firefox only when they stretch too.
      attribute("lengthAdjust", node.rtl && node.width > 0 ? "spacingAndGlyphs" : undefined) +
      attribute("xml:space", "preserve") +
      attribute("transform", turn) +
      attribute("clip-path", clip === undefined || turn !== undefined ? undefined : url(clip)) +
      attribute("fill", value) +
      attribute("fill-opacity", opacity);
    // No line break inside: it would be a character of the text.
    const text = counted(`<text${attributes}>${xmlText(said)}</text>`);
    // On a group around it: the clip of an element turns with the element.
    return clip !== undefined && turn !== undefined ? element("g", attribute("clip-path", url(clip)), [text]) : text;
  };

  const data = (node: ShapeImage): string => {
    images = true;
    if ("picture" in node.src) return `data:image/png;base64,${scene.pictures[node.src.picture]!}`;
    const stored = input.asset(node.src.asset);
    if (!stored) throw new Refused("An image of this design is not there, so the SVG cannot be made.", false);
    return `data:${stored.mime};base64,${base64(stored.bytes)}`;
  };

  /** Turns every colour black and keeps what covers. */
  const blackened = (): string =>
    define("filter", attribute("filterUnits", "userSpaceOnUse") + all() + attribute("color-interpolation-filters", "sRGB"), [
      element("feColorMatrix", attribute("type", "matrix") + attribute("values", "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0")),
    ]);

  const image = (node: ShapeImage, black: boolean, clip?: string): string => {
    const [x, y, width, height] = node.rect;
    const size =
      attribute("width", width) +
      attribute("height", height) +
      attribute("preserveAspectRatio", "none") +
      attribute("style", input.pixelated ? "image-rendering:pixelated" : undefined);
    const turn = node.turn ? matrix(node.turn) : undefined;
    const holds = (text: string): string => {
      placed.push({ layer: node.layer, text });
      return counted(text);
    };
    let text: string;
    if (node.tile) {
      const tile = define(
        "pattern",
        attribute("patternUnits", "userSpaceOnUse") + attribute("x", x) + attribute("y", y) + attribute("width", width) + attribute("height", height) + attribute("patternTransform", turn),
        [holds(element("image", size + attribute("xlink:href", data(node))))],
      );
      text = element("rect", all() + attribute("fill", url(tile)) + attribute("opacity", node.opacity));
    } else {
      text = holds(
        element("image", attribute("x", x) + attribute("y", y) + size + attribute("transform", turn) + attribute("opacity", node.opacity) + attribute("xlink:href", data(node))),
      );
    }
    if (black) text = element("g", attribute("filter", url(blackened())), [text]);
    // On a group around it: the clip of an element turns and moves with the element.
    return clip === undefined ? text : element("g", attribute("clip-path", url(clip)), [text]);
  };

  /** The layers around a shape that get ids, outermost first. */
  const chain = (node: ShapeNode): string[] => {
    if (!names) return [];
    if (node.t === "group") {
      let shared: string[] | null = null;
      for (const child of node.c) {
        const own = chain(child);
        if (shared === null) shared = own;
        else {
          const same = shared.findIndex((id, at) => own[at] !== id);
          if (same >= 0) shared = shared.slice(0, same);
        }
      }
      return shared ?? [];
    }
    const found: string[] = [];
    let steps = 0;
    for (let at: string | null = node.layer; at !== null && names.has(at) && steps <= names.size; at = names.get(at)!.parent) {
      if (!names.get(at)!.unnamed) found.unshift(at);
      steps += 1;
    }
    return found;
  };

  /** The clip of a group, inside `outer` when there is one. */
  const clipOf = (node: ShapeGroup, outer: string | undefined): string | undefined => {
    if (node.clip === undefined) return outer;
    const shape = element("path", attribute("d", node.clip) + attribute("clip-rule", node.clip_evenodd ? "evenodd" : undefined));
    return define("clipPath", outer === undefined ? "" : attribute("clip-path", url(outer)), [shape]);
  };

  /** `cut` is a clip of the groups around that this one has to take itself. */
  const group = (node: ShapeGroup, depth: number, black: boolean, cut?: string): string => {
    const effects = node.mask !== undefined || node.blur !== undefined || node.opacity !== undefined || node.blend !== undefined || node.isolate === true;
    // A browser shuts a clipped group off from what is under it; the engine does not. Where something inside
    // blends, the clip goes to the shapes one by one.
    if (!effects && (cut !== undefined || blends(node.c))) {
      const clip = clipOf(node, cut);
      if (blends(node.c)) return list(node.c, depth, black, clip).join("\n");
      return element("g", attribute("clip-path", url(clip!)), list(node.c, depth, black));
    }
    let text = "";
    const clip = clipOf(node, cut);
    if (clip !== undefined) text += attribute("clip-path", url(clip));
    if (node.mask) {
      const outside = node.mask.kind === "outside";
      const covered = list(node.mask.c, Number.POSITIVE_INFINITY, outside);
      const around = outside ? [element("rect", all() + attribute("fill", "#ffffff"))] : [];
      const units = attribute("maskUnits", "userSpaceOnUse") + all() + (outside ? "" : attribute("mask-type", "alpha"));
      text += attribute("mask", url(define("mask", units, [...around, ...covered])));
    }
    if (node.blur !== undefined) {
      const reach = Math.ceil(node.blur * 3) + 1;
      const region =
        attribute("x", view.x - reach) + attribute("y", view.y - reach) + attribute("width", view.width + 2 * reach) + attribute("height", view.height + 2 * reach);
      const filter = define("filter", attribute("filterUnits", "userSpaceOnUse") + region + attribute("color-interpolation-filters", "sRGB"), [
        element("feGaussianBlur", attribute("stdDeviation", node.blur)),
      ]);
      text += attribute("filter", url(filter));
    }
    text += attribute("opacity", node.opacity);
    const style = [node.blend === undefined ? "" : `mix-blend-mode:${node.blend}`, node.isolate ? "isolation:isolate" : ""].filter(Boolean).join(";");
    text += attribute("style", style || undefined);
    const children = list(node.c, depth, black);
    return text === "" ? children.join("\n") : element("g", text, children);
  };

  /** Shapes in their order. Neighbours that belong to one layer stand together in a group with its id. */
  function list(nodes: readonly ShapeNode[], depth: number, black: boolean, clip?: string): string[] {
    const chains = names && Number.isFinite(depth) ? nodes.map(chain) : null;
    const out: string[] = [];
    for (let at = 0; at < nodes.length; ) {
      const layer = chains?.[at]![depth];
      if (layer === undefined) {
        const node = nodes[at]!;
        const text =
          node.t === "group"
            ? group(node, depth, black, clip)
            : node.t === "path"
              ? path(node, black, clip)
              : node.t === "text"
                ? words(node, black, clip)
                : image(node, black, clip);
        if (text !== "") out.push(text);
        at += 1;
        continue;
      }
      let end = at + 1;
      while (end < nodes.length && chains![end]![depth] === layer) end += 1;
      // A layer gets its id once, where it is first painted.
      const first = !named.has(layer);
      named.add(layer);
      const id = first ? free(xmlId(names!.get(layer)!.name)) : "";
      const inner = list(nodes.slice(at, end), depth + 1, black, clip);
      if (first) out.push(element("g", attribute("id", xmlText(id)), inner));
      else out.push(...inner);
      at = end;
    }
    return out;
  }

  const blends = (nodes: readonly ShapeNode[]): boolean => nodes.some((node) => node.t === "group" && (node.blend !== undefined || blends(node.c)));

  /**
   * The layers whose picture ends further into the file than `sips`, `xmllint` and other programs built on
   * libxml2 read. Such a program refuses the whole file.
   */
  const late = (svg: string): string[] => {
    // No character is more than three bytes.
    if (svg.length * 3 <= SVG_LIMITS.reach) return [];
    const found = new Set<string>();
    const from = new Map<string, number>();
    for (const { layer, text } of placed) {
      const at = svg.indexOf(text, from.get(text) ?? 0);
      const end = at + text.length;
      from.set(text, end);
      if (new TextEncoder().encode(svg.slice(0, end)).length > SVG_LIMITS.reach) found.add(layer);
    }
    return [...found];
  };

  return (): { svg: string; late?: string[] } => {
    let body = list(scene.nodes, 0, false);
    // Blend modes see the layers of this file, not what it is laid on.
    if (blends(scene.nodes)) body = [element("g", attribute("style", "isolation:isolate"), body)];
    if (input.background) {
      const { r, g, b } = input.background;
      body.unshift(element("rect", all() + attribute("fill", hex(r, g, b))));
    }
    const root =
      attribute("xmlns", "http://www.w3.org/2000/svg") +
      (images ? attribute("xmlns:xlink", "http://www.w3.org/1999/xlink") : "") +
      attribute("width", input.width) +
      attribute("height", input.height) +
      attribute("viewBox", [view.x, view.y, view.width, view.height].map(number).join(" "));
    const svg = `${element("svg", root, [...(defs.length ? [element("defs", "", defs)] : []), ...body])}\n`;
    if (new TextEncoder().encode(svg).length > SVG_LIMITS.bytes) throw tooLarge("The SVG would be larger than 64 MiB, the most for an SVG.");
    const beyond = late(svg);
    return { svg, ...(beyond.length ? { late: beyond } : {}) };
  };
}

/** The file, or why there is none. Nothing of a refused file is given out. */
export function writeSvg(input: SvgInput): SvgResult {
  const { width, height } = input;
  const over = pictureLimitProblem("svg", width, height);
  if (over) return { ok: false, tooLarge: true, message: over };
  try {
    return { ok: true, ...writer(input)() };
  } catch (cause) {
    if (cause instanceof Refused) return { ok: false, message: cause.message, ...(cause.tooLarge ? { tooLarge: true as const } : {}) };
    throw cause;
  }
}
