// `layouthero code compare` (AI17, M9-02.01): the design of one revision next to its implementation, at
// several widths, in the same browser. The report names element, layer, component, width and difference.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { BUNDLED_FACES, EMOJI_FONT_FAMILY, hiddenLayers, type Document, type Id, type Node } from "@layouthero/core";
import { cjkFontFamily, cjkFontsOf, cssClassName, exportHtml } from "@layouthero/export";
import { verifyImplementation, type ComponentRegionInput, type ImplementationCapture } from "@layouthero/platform";
import { many, need, one, writeNewFolder } from "./args";
import { safeText } from "./changePreview";
import { readEmojiFont } from "./emojiFont";
import { readCjkFont } from "./cjkFont";
import { imagesNotDrawn, imagesNotDrawnLines, imageType, type ImageNotDrawn } from "./images";
import { decodePng, encodePng, markChanges, withHeight, type Picture } from "./png";
import { folderSource, memorySource, openBrowser, openViewer, siteSource, type SeenElement, type Source } from "./siteBrowser";

const DESIGN = "http://design.invalid";
const PAGE = "http://implementation.invalid";
const PIXEL_TOLERANCE = 16;

export interface SpacingDifference {
  width: number;
  /** Where it is in the page: a DOM path, or the layer id the page carries. */
  element: string;
  layer: string;
  layer_id: string;
  component: string;
  measure: "space before" | "space after" | "side inset" | "width" | "height";
  design_px: number;
  implementation_px: number;
  difference_px: number;
}

interface LayerInfo {
  id: string;
  name: string;
  component: string;
  node: Node | null;
}

/** One page (and one of its frames) as the only content, at the given width. */
export function framed(document: Document, pageName: string | undefined, frameName: string | undefined, width: number): Document {
  const pages = document.manifest.pages.filter((page) => pageName === undefined || page.id.value === pageName || page.name === pageName);
  if (pages.length !== 1) throw new Error(pages.length === 0 ? `no page "${safeText(pageName ?? "")}" in the design` : "the design has more than one page; choose one with --page");
  const page = pages[0]!;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const hidden = hiddenLayers(document);
  const roots = page.ordered_root_ids.filter((id: Id) => {
    const node = byId.get(id.value);
    return node && !hidden(node) && (frameName === undefined || id.value === frameName || node.name === frameName);
  });
  if (roots.length !== 1) throw new Error(roots.length === 0 ? "the page has no such frame" : `the page has ${roots.length} frames; choose one with --frame`);
  const root = byId.get(roots[0]!.value)!;
  const kept = new Set<string>();
  const keep = (id: string): void => {
    if (kept.has(id)) return;
    kept.add(id);
    for (const child of byId.get(id)?.children ?? []) keep(child.value);
  };
  keep(root.id.value);
  const nodes = page.nodes.filter((node) => kept.has(node.id.value)).map((node) => node === root
    ? { ...node, geometry: { ...node.geometry, x: 0, y: 0, width }, size_mode: ["fixed", node.size_mode[1]] as Node["size_mode"], min: [0, node.min[1]] as Node["min"], max: [Math.max(width, node.max[0]), node.max[1]] as Node["max"] }
    : node);
  return { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes, ordered_root_ids: roots }] } };
}

function layerInfo(document: Document, sourceComponents: Map<string, string>): (key: string, parents: Map<string, string | null>) => LayerInfo {
  const nodes = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) nodes.set(cssClassName(node).slice(3), node);
  const names = new Map(document.components.map((component) => [component.id.value, component.name]));
  return (key, parents) => {
    const own = nodes.get(key) ?? null;
    let component = "";
    let holder: Node | null = own;
    for (let at: string | null = key; at && !component; at = parents.get(at) ?? null) {
      const node = nodes.get(at);
      holder ??= node ?? null;
      component = (node?.component_ref ? names.get(node.component_ref.value) : sourceComponents.get(at)) ?? "";
    }
    const name = own ? own.name : `${holder?.name ?? "layer"} > ${key}`;
    return { id: own?.id.value ?? key, name, component: component || name, node: own };
  };
}

const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * Distances an element has to its own parent and to the layer before it. A shift is therefore reported
 * where it starts, not again for everything that moves with it.
 */
function compareSpacing(design: SeenElement[], page: SeenElement[], tolerance: number, describe: (key: string) => { info: LayerInfo; element: string }, width: number): SpacingDifference[] {
  const there = new Map(page.map((item) => [item.key, item]));
  const out: SpacingDifference[] = [];
  const add = (key: string, measure: SpacingDifference["measure"], a: number, b: number): void => {
    if (Math.abs(b - a) <= tolerance) return;
    const { info, element } = describe(key);
    out.push({ width, element, layer: info.name, layer_id: info.id, component: info.component, measure, design_px: round(a), implementation_px: round(b), difference_px: round(b - a) });
  };
  for (const parent of design) {
    const children = design.filter((item) => item.parent === parent.key);
    const target = there.get(parent.key);
    if (!target) continue;
    const row = parent.display.includes("flex") && parent.direction.startsWith("row");
    const free = /center|end|space/.test(parent.justify);
    const [start, size, side] = row ? (["x", "width", "y"] as const) : (["y", "height", "x"] as const);
    // Lines of a grid or a wrapping row have no single "before".
    const single = children.every((item, index) => index === 0 || item[start] >= children[index - 1]![start] + children[index - 1]![size] - 0.5);
    children.forEach((child, index) => {
      const other = there.get(child.key);
      if (!other) return;
      const before = children[index - 1];
      const otherBefore = before && there.get(before.key);
      if (single && !before && (!free || parent.justify.includes("space-between"))) add(child.key, "space before", child[start] - parent[start], other[start] - target[start]);
      else if (single && before && otherBefore && !parent.justify.includes("space")) add(child.key, "space before", child[start] - before[start] - before[size], other[start] - otherBefore[start] - otherBefore[size]);
      if (!/center|end/.test(parent.align)) add(child.key, "side inset", child[side] - parent[side], other[side] - target[side]);
      const mode = describe(parent.key).info.node?.size_mode[row ? 0 : 1];
      if (single && index === children.length - 1 && mode === "hug") add(parent.key, "space after", parent[start] + parent[size] - child[start] - child[size], target[start] + target[size] - other[start] - other[size]);
    });
    // Text is as large as its font makes it, and a frame with layers as large as they are.
    if (children.length === 0 && parent.font === null) {
      add(parent.key, "width", parent.width, target.width);
      add(parent.key, "height", parent.height, target.height);
    }
  }
  return out;
}

const firstFamily = (list: string): string => list.split(",")[0]!.trim().replace(/^["']|["']$/g, "");

interface FontFile {
  family: string;
  /** The weights the file stands for, as in `@font-face`. */
  weight: string;
  body: Buffer;
}

/** The fonts the design is drawn with in the browser: bundled ones, the project's own, then those named with `--font`. */
export function fontFiles(args: string[], defaults: string, { document, assets }: Pick<CompareInput, "document" | "assets">): FontFile[] {
  let files: FontFile[] = [];
  for (const { family, weight, file } of BUNDLED_FACES) {
    try {
      files.push({ family, weight: String(weight), body: readFileSync(join(defaults, file)) });
    } catch {
      // Not a checkout: the font is then named with --font, or the comparison says it is missing.
    }
  }
  for (const font of document.fonts ?? []) {
    const bytes = assets[font.sha256];
    const weight = font.weight_range ? font.weight_range.join(" ") : String(font.weight);
    if (bytes) files.push({ family: font.family, weight, body: Buffer.from(bytes) });
  }
  const emoji = document.script_fonts?.emoji ? readEmojiFont() : null;
  if (emoji) files.push({ family: EMOJI_FONT_FAMILY, weight: "400", body: Buffer.from(emoji) });
  for (const { font } of cjkFontsOf(document)) {
    const bytes = readCjkFont(font);
    if (bytes) files.push({ family: cjkFontFamily(font.language), weight: font.weight === 400 ? "1 500" : "501 1000", body: Buffer.from(bytes) });
  }
  for (const entry of many(args, "--font")) {
    const split = entry.indexOf("=");
    if (split <= 0) throw new Error('--font must be "<family>=<font file>"');
    const family = entry.slice(0, split);
    // The named file replaces every weight of the family: it may be a variable font.
    files = [...files.filter((font) => font.family !== family), { family, weight: "1 1000", body: readFileSync(entry.slice(split + 1)) }];
  }
  return files;
}

export interface CompareInput {
  document: Document;
  assets: Record<string, Uint8Array>;
  /** Folder with the design's fonts in a checkout. */
  fontDir: string;
}

export async function runCompare({ document, assets, fontDir }: CompareInput, args: string[], print: (line: string) => void): Promise<boolean> {
  const out = need(args, "--out");
  const widths = (one(args, "--widths") ?? "390,768,1440").split(",").map(Number);
  if (widths.length > 10 || widths.some((width) => !Number.isInteger(width) || width < 200 || width > 4000)) throw new Error("--widths must be up to 10 whole numbers from 200 to 4000");
  const tolerance = Number(one(args, "--tolerance") ?? 1);
  if (!(tolerance >= 0 && tolerance <= 100)) throw new Error("--tolerance must be a number of pixels from 0 to 100");
  const revision = Number(one(args, "--revision") ?? document.manifest.revision);
  if (revision !== document.manifest.revision) throw new Error(`PINNED_REVISION_MISMATCH: the file is revision ${document.manifest.revision}, not ${one(args, "--revision")}`);

  const paths: Array<[string, string]> = [];
  const sourceComponents = new Map<string, string>();
  const elementOf = new Map<string, string>();
  const mapFile = one(args, "--map");
  if (mapFile) {
    if (statSync(mapFile).size > 16 * 1024 * 1024) throw new Error("the source map is too large");
    const map = JSON.parse(readFileSync(mapFile, "utf8"));
    if (map?.schema !== "layouthero-source-map-v1" || !Array.isArray(map.entries)) throw new Error("--map must be a source-map.json of code import");
    for (const entry of map.entries) {
      const key = cssClassName({ id: { value: String(entry.node_id) } } as Node).slice(3);
      paths.push([String(entry.source.dom_path), key]);
      elementOf.set(key, String(entry.source.dom_path));
      if (entry.source.component) sourceComponents.set(key, String(entry.source.component));
    }
  }

  const dir = one(args, "--dir");
  const address = one(args, "--url");
  if ((dir === undefined) === (address === undefined)) throw new Error("name the implementation with --url <address> --allow <origin>, or with --dir <folder>");
  let source: Source;
  let url: string;
  if (address !== undefined) ({ source, url } = await siteSource(address, many(args, "--allow")));
  else {
    const file = one(args, "--file") ?? "index.html";
    source = folderSource(resolve(dir!), PAGE);
    url = new URL(file.split("/").map(encodeURIComponent).join("/"), `${PAGE}/`).href;
  }

  const fonts = fontFiles(args, fontDir, { document, assets });
  const designFiles: Record<string, { type: string; body: Buffer }> = {};
  const fontCss = fonts.map(({ family, weight, body }, index) => {
    designFiles[`/font-${index}`] = { type: "font/ttf", body };
    return `@font-face{font-family:${JSON.stringify(family)};font-weight:${weight};src:url("/font-${index}")}`;
  }).join("");
  for (const [hash, bytes] of Object.entries(assets)) designFiles[`/assets/${hash}`] = { type: imageType(bytes) ?? "application/octet-stream", body: Buffer.from(bytes) };
  const imageProblem = (ref: string): string | null => (!(ref in assets) ? "the image is not in the design file" : imageType(assets[ref]!) ? null : "the image file is damaged or of an unknown format");
  let images: ImageNotDrawn[] = [];

  const captures: ImplementationCapture[] = [];
  const regions: ComponentRegionInput[] = [];
  const spacing: SpacingDifference[] = [];
  const notFound = new Set<string>();
  const files: Record<string, string | Uint8Array> = {};
  let reference: Document = document;
  let matched = 0;
  const browser = await openBrowser();
  const refused = new Set<string>();
  try {
    const designView = await openViewer(browser, memorySource(designFiles, DESIGN));
    const pageView = await openViewer(browser, source);
    for (const width of widths) {
      reference = framed(document, one(args, "--page"), one(args, "--frame"), width);
      images = imagesNotDrawn(reference, imageProblem);
      // The page takes the emoji font from the rule added below, like every other font.
      const emojiFont = fonts.some((font) => font.family === EMOJI_FONT_FAMILY);
      const html = exportHtml(reference, { format: "html", width, emojiFont }).files[0]!.content;
      designFiles["/"] = { type: "text/html; charset=utf-8", body: Buffer.from(html.replace("</head>", `<style>${fontCss}</style></head>`)) };
      const wanted = [...new Set([...html.matchAll(/font-family:\s*"([^"]+)"/g)].map((match) => match[1]!))];
      const [design, page] = await Promise.all([designView.capture(`${DESIGN}/`, width, wanted, []), pageView.capture(url, width, wanted, paths)]);
      const families = [...new Set(design.elements.flatMap((item) => (item.font ? [firstFamily(item.font)] : [])))];
      const missing = families.filter((family) => design.missingFonts.includes(family) || page.missingFonts.includes(family));

      const parents = new Map(design.elements.map((item) => [item.key, item.parent]));
      const info = layerInfo(reference, sourceComponents);
      const describe = (key: string) => ({ info: info(key, parents), element: elementOf.get(key) ?? `[${key}]` });
      const seen = new Set(page.elements.map((item) => item.key));
      for (const item of design.elements) {
        if (seen.has(item.key)) matched += 1;
        else notFound.add(`${describe(item.key).info.name} at ${width} px`);
        const layer = describe(item.key).info;
        regions.push({ viewport_width: width, component_id: layer.component, node_id: layer.id, x: item.x, y: item.y, width: item.width, height: item.height });
      }
      spacing.push(...compareSpacing(design.elements, page.elements, tolerance, describe, width));

      let a: Picture = decodePng(design.png);
      let b: Picture = decodePng(page.png);
      const height = Math.max(a.height, b.height);
      a = withHeight(a, height);
      b = withHeight(b, height);
      const required = [...new Set(reference.manifest.pages.flatMap((entry) => entry.nodes).concat(document.components.flatMap((entry) => entry.nodes)).flatMap((node) => (node.text && "font_id" in node.text ? [String(node.text.font_id)] : [])))];
      const lost = missing.length === 0 ? [] : required.filter((id) => missing.some((family) => id.startsWith(family.toLowerCase().replaceAll(" ", "-"))));
      const unavailable = missing.length > 0 && lost.length === 0 ? required : lost;
      captures.push({
        width, height, reference_rgba: a.rgba, implementation_rgba: b.rgba,
        fonts: { loaded: required.filter((id) => !unavailable.includes(id)), unavailable },
        animations: { settled: design.moving.length + page.moving.length === 0, pending: [...new Set([...design.moving, ...page.moving])] },
      });
      files[`design-${width}.png`] = encodePng(a);
      files[`page-${width}.png`] = encodePng(b);
      files[`changes-${width}.png`] = encodePng(markChanges(a, b, PIXEL_TOLERANCE));
    }
    for (const origin of pageView.refused) refused.add(origin);
  } finally {
    await browser.close();
  }
  if (matched === 0) throw new Error("no layer of the design was found in the page: use --map with the source map of code import, or mark elements with data-lh-layer=\"<layer id>\"");

  const verified = verifyImplementation({ pinned_revision: revision, document: reference, captures, tolerance: { channelTolerance: PIXEL_TOLERANCE }, component_regions: regions });
  if (!verified.ok) throw new Error(`${verified.error.code}: ${verified.error.message}`);
  const pixels = verified.report;
  const status = !pixels.reliable ? "unreliable" : pixels.verified && spacing.length === 0 ? "match" : "different";
  const report = {
    schema: "layouthero-implementation-comparison-v1",
    status,
    design: { document_id: document.manifest.document_id.value, title: document.manifest.title, revision, sha256: createHash("sha256").update(JSON.stringify(document)).digest("hex") },
    implementation: address !== undefined ? url : `${basename(resolve(dir!))}/${one(args, "--file") ?? "index.html"}`,
    widths, tolerance_px: tolerance, spacing, pixels,
    layers_not_found: [...notFound],
    images_not_drawn: images,
    requests_refused: [...refused].sort(),
    scripts_run: false,
  };
  const lines = [
    `# Design and implementation: ${status}`, "",
    `Design revision ${revision} of "${safeText(document.manifest.title)}", widths ${widths.join(", ")} px. The page's scripts were not run.`, "",
    ...pixels.results.flatMap((result) => result.unreliability_reasons.map((reason) => `- **Unreliable** at ${result.width} px: ${safeText(reason.message)}${reason.pending ? ` Still moving: ${safeText(reason.pending.join(", "))}.` : ""}`)),
    ...(spacing.length > 0 ? ["", "| Width | Component | Layer | Element | Measure | Design | Page | Difference |", "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ...spacing.map((row) => `| ${[`${row.width} px`, row.component, row.layer, row.element, row.measure, `${row.design_px} px`, `${row.implementation_px} px`, `${row.difference_px > 0 ? "+" : ""}${row.difference_px} px`].map((cell) => safeText(cell).replaceAll("|", "\\|")).join(" | ")} |`)] : []),
    "",
    ...pixels.results.filter((result) => result.reliable).map((result) => `- ${result.width} px: ${result.changed_pixels === 0 ? "same picture" : `${result.changed_pixels} pixels differ, most in ${result.differences.slice(0, 3).map((item) => safeText(item.component_id)).filter((name, index, all) => all.indexOf(name) === index).join(", ")}`}`),
    ...(notFound.size > 0 ? ["", `Layers not found in the page: ${[...notFound].map(safeText).join("; ")}`] : []),
    ...(refused.size > 0 ? ["", `Requests refused (another address than the allowed one): ${[...refused].sort().join(", ")}`] : []),
  ];
  lines.push(...imagesNotDrawnLines(images));
  files["report.json"] = `${JSON.stringify(report, null, 2)}\n`;
  files["report.md"] = `${lines.join("\n")}\n`;
  writeNewFolder(out, files);
  for (const line of lines) print(line);
  print("");
  print(`Pictures and report written to ${out}`);
  return status === "match" && notFound.size === 0;
}
