// What a written SVG may hold. A file is read tag by tag: an element or attribute that is not listed here, an
// address that leaves the file, or a tag that does not close fails the test.
import { expect } from "vitest";

const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  svg: ["xmlns", "xmlns:xlink", "width", "height", "viewBox"],
  defs: [],
  g: ["id", "clip-path", "mask", "filter", "opacity", "style"],
  path: ["id", "d", "clip-path", "fill", "fill-opacity", "fill-rule", "clip-rule", "stroke", "stroke-opacity", "stroke-width", "stroke-linecap", "stroke-linejoin"],
  rect: ["x", "y", "width", "height", "clip-path", "fill", "opacity"],
  image: ["style", "clip-path", "x", "y", "width", "height", "preserveAspectRatio", "transform", "opacity", "xlink:href"],
  clipPath: ["id", "clip-path"],
  mask: ["id", "maskUnits", "x", "y", "width", "height", "mask-type"],
  pattern: ["id", "patternUnits", "x", "y", "width", "height", "patternTransform"],
  linearGradient: ["id", "gradientUnits", "x1", "y1", "x2", "y2", "gradientTransform"],
  radialGradient: ["id", "gradientUnits", "cx", "cy", "r", "gradientTransform"],
  stop: ["offset", "stop-color", "stop-opacity"],
  text: ["x", "y", "font-family", "font-weight", "font-style", "font-size", "textLength", "lengthAdjust", "xml:space", "direction", "transform", "clip-path", "fill", "fill-opacity"],
  filter: ["id", "filterUnits", "x", "y", "width", "height", "color-interpolation-filters"],
  feGaussianBlur: ["stdDeviation"],
  feColorMatrix: ["type", "values"],
};

const BLEND = "(?:multiply|screen|overlay|darken|lighten|color-dodge|color-burn|hard-light|soft-light|difference|exclusion|hue|saturation|color|luminosity)";
const STYLE = new RegExp(`^(?:mix-blend-mode:${BLEND}(?:;isolation:isolate)?|isolation:isolate|image-rendering:pixelated)$`);

export function expectSafeSvg(text: string): void {
  const open: string[] = [];
  const known = new Set<string>();
  const used: string[] = [];
  let at = 0;
  const tag = /<(\/?)([A-Za-z][A-Za-z0-9]*)((?: [A-Za-z][A-Za-z0-9:-]*="[^"<>]*")*)(\/?)>/y;
  while (at < text.length) {
    if (text[at] === "\n") {
      at += 1;
      continue;
    }
    tag.lastIndex = at;
    const found = tag.exec(text);
    expect(found, `not a tag at ${at}: ${text.slice(at, at + 80)}`).not.toBeNull();
    const [whole, closing, name, attributes, empty] = found!;
    at += whole!.length;
    if (closing) {
      expect(open.pop(), `closes ${name}`).toBe(name);
      continue;
    }
    expect(Object.keys(ALLOWED), `element ${name}`).toContain(name);
    for (const [, key, value] of attributes!.matchAll(/ ([^=]+)="([^"]*)"/g)) {
      expect(ALLOWED[name!], `attribute ${key} of ${name}`).toContain(key);
      expect(value, `value of ${key}`).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
      if (key === "xlink:href") expect(value).toMatch(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]*=*$/);
      else if (key === "style") expect(value).toMatch(STYLE);
      else if (value!.includes("url(")) {
        expect(value).toMatch(/^url\(#[^)]+\)$/);
        used.push(value!.slice(5, -1));
      } else if (key === "id") {
        expect(known.has(value!), `id ${value} twice`).toBe(false);
        known.add(value!);
      }
    }
    if (!empty) open.push(name!);
    // Characters stand in a text element only, with its markup escaped.
    if (name === "text" && !empty) {
      const end = text.indexOf("<", at);
      expect(text.slice(at, end), "characters of a text").not.toMatch(/>|&(?!amp;|lt;|gt;|quot;|apos;)/);
      expect(text.startsWith("</text>", end), "an element inside a text").toBe(true);
      at = end;
    }
  }
  expect(open, "tags left open").toEqual([]);
  for (const id of used) expect([...known], `url(#${id})`).toContain(id);
}
