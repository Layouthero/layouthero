// A website that shows the frame that fits the window. The plain HTML export draws every frame of a page where it lies
// on the canvas, so the page is as wide as the canvas. Here each screen is a file of its own, and of the frames
// that draw one screen ("Landing / Desktop", "Landing / Mobile") the window picks one. A frame with layouts of its own
// for some widths follows the window too, though it has one width on the canvas. The plain export is not changed.
import { iconNoticeFiles } from "./iconNotice";
import { documentInUse, type Document, type Node, type Page } from "@layouthero/core";
import { cssClassName, htmlPage, htmlParts } from "./html";
import { switchingRanges } from "./widthCopies";
import { exportPages, fileSlug, uniqueDiagnostics } from "./pages";
import { rulesCss } from "./stateRules";
import type { ExportDiagnostic, ExportOptions } from "./types";

export interface ScreenVariant {
  frameId: string;
  /** The whole name of the frame. */
  name: string;
  /** The frame is shown from this window width on; the narrowest one is shown in every narrower window too. */
  width: number;
  height: number;
  /** A frame with a layout of its own for windows narrower than itself is shown from this width on instead. */
  from?: number;
}

export interface FittedScreen {
  name: string;
  /** From the narrowest to the widest. */
  variants: ScreenVariant[];
}

export interface FittedFile {
  path: string;
  content: string;
  screen: string;
}

export interface FittedWebsite {
  screens: FittedScreen[];
  files: FittedFile[];
  diagnostics: ExportDiagnostic[];
}

/** "Landing / Mobile" and "Landing/Desktop" are two widths of the screen "Landing". */
function screenName(frame: Node): string {
  const [first, ...rest] = frame.name.split("/");
  return rest.length > 0 && first!.trim() !== "" && rest.join("/").trim() !== "" ? first!.trim() : "";
}

/**
 * Where the ranges begin that a frame of one fixed width has values for; null for every other frame. On the canvas such
 * a frame has its width, on a page of its own it is as wide as the window: that is what its values are for.
 */
export function rangesOf(document: Document, page: Page, frame: Node): number[] | null {
  const ranges = document.manifest.breakpoints ?? [];
  if (ranges.length === 0 || frame.size_mode[0] === "fill") return null;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const used = new Set<string>();
  const look = (node: Node | undefined): void => {
    for (const override of node?.width_overrides ?? []) for (const id of override.range_ids) used.add(id.value);
    for (const child of node?.children ?? []) look(byId.get(child.value));
  };
  look(frame);
  // A frame whose instances take another variant in a range has a layout of its own there as well.
  for (const id of switchingRanges(document).get(frame.id.value) ?? []) used.add(id);
  return used.size === 0 ? null : ranges.filter((range) => used.has(range.id.value)).map((range) => range.min_width);
}

export function screensOf(document: Document, page: Page): FittedScreen[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const screens = new Map<string, FittedScreen>();
  for (const id of page.ordered_root_ids) {
    const frame = byId.get(id.value);
    if (!frame || frame.kind !== "frame" || !frame.visible) continue;
    const variant = { frameId: id.value, name: frame.name.trim(), width: Math.ceil(frame.geometry.width), height: Math.ceil(frame.geometry.height) };
    const name = screenName(frame);
    const known = name === "" ? undefined : screens.get(name.toLowerCase());
    // Two frames of one width (light and dark, two states) are not two widths: each stays a screen of its own.
    if (known && !known.variants.some((other) => other.width === variant.width)) known.variants.push(variant);
    else screens.set(known || name === "" ? `#${id.value}` : name.toLowerCase(), { name: known || name === "" ? variant.name : name, variants: [variant] });
  }
  const out = [...screens.values()];
  for (const screen of out) {
    screen.variants.sort((a, b) => a.width - b.width);
    screen.variants.forEach((variant, index) => {
      const before = screen.variants[index - 1];
      if (!before) return;
      const from = Math.min(...(rangesOf(document, page, byId.get(variant.frameId)!) ?? []).filter((min) => min > before.width));
      if (from < variant.width) variant.from = from;
    });
  }
  return out;
}

/**
 * The screens of the document that change with the window: drawn in more than one width, or one frame with layouts of its
 * own for some widths. Empty when the window has nothing to choose from.
 */
export function fittedScreens(document: Document): FittedScreen[] {
  return document.manifest.pages.flatMap((page) => {
    const frames = new Map(page.nodes.map((node) => [node.id.value, node]));
    return screensOf(document, page).filter((screen) => screen.variants.length > 1 || rangesOf(document, page, frames.get(screen.variants[0]!.frameId)!) !== null);
  });
}

/** The frame as wide as the window in every range; a range that gives it a height rule keeps that. */
export function followsWindow(node: Node): Partial<Node> {
  return {
    size_mode: ["fill", node.size_mode[1]],
    ...(node.width_overrides
      ? { width_overrides: node.width_overrides.map((entry) => (entry.set.size_mode ? { ...entry, set: { ...entry.set, size_mode: ["fill", entry.set.size_mode[1]] as Node["size_mode"] } } : entry)) }
      : {}),
  };
}

/** The page with the frames of one screen only, each at the corner of the window. */
export function pageOfScreen(page: Page, screen: FittedScreen, fluid: ReadonlySet<string>): Page {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const kept = new Set<string>();
  const keep = (id: string): void => {
    kept.add(id);
    for (const child of byId.get(id)?.children ?? []) keep(child.value);
  };
  for (const variant of screen.variants) keep(variant.frameId);
  const roots = new Set(screen.variants.map((variant) => variant.frameId));
  return {
    ...page,
    ordered_root_ids: page.ordered_root_ids.filter((id) => roots.has(id.value)),
    nodes: page.nodes
      .filter((node) => kept.has(node.id.value))
      .map((node) =>
        roots.has(node.id.value)
          ? { ...node, geometry: { ...node.geometry, x: 0, y: 0 }, ...(fluid.has(node.id.value) ? followsWindow(node) : {}) }
          : node,
      ),
  };
}

function chooserCss(screen: FittedScreen, nodes: readonly Node[], fluid: ReadonlySet<string>): string {
  const { variants } = screen;
  const nodeOf = (id: string) => nodes.find((node) => node.id.value === id)!;
  const classOf = (id: string) => `.${cssClassName(nodeOf(id))}`;
  // A frame that fills the width takes the window; any other has its own width, in the middle. One that follows the
  // window has another height in every range, so the page takes the height from it.
  const box = ({ frameId, width, height }: ScreenVariant) =>
    fluid.has(frameId) ? "width: 100%; height: auto;" : `width: ${nodeOf(frameId).size_mode[0] === "fill" ? "100%" : `${width}px`}; height: ${height}px;`;
  const from = (variant: ScreenVariant) => variant.from ?? variant.width;
  const lines = [`.lh-document { margin-inline: auto; ${box(variants[0]!)} }`];
  for (const { frameId } of variants) if (fluid.has(frameId)) lines.push(`${classOf(frameId)} { position: relative; }`);
  variants.forEach((variant, index) => {
    const next = variants[index + 1];
    if (index > 0) {
      lines.push(`@media (width < ${from(variant)}px) { ${classOf(variant.frameId)} { display: none !important; } }`);
      lines.push(`@media (width >= ${from(variant)}px) { .lh-document { ${box(variant)} } }`);
    }
    if (next) lines.push(`@media (width >= ${from(next)}px) { ${classOf(variant.frameId)} { display: none !important; } }`);
  });
  return `${lines.join("\n")}\n`;
}

/** Null when no screen changes with the window: the result would show nothing the plain export does not. */
export function exportFittedWebsite(source: Document, options: ExportOptions): FittedWebsite | null {
  const document = documentInUse(source);
  const screens = fittedScreens(document);
  if (screens.length === 0) return null;
  const languages = exportPages(source).map((page) => page.lang);
  const files: FittedFile[] = [];
  const found: ExportDiagnostic[] = [];
  const taken = new Set<string>();
  document.manifest.pages.forEach((page, pageIndex) => {
    const frames = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const screen of screensOf(document, page)) {
      const fluid = new Set(screen.variants.map((variant) => variant.frameId).filter((id) => rangesOf(document, page, frames.get(id)!) !== null));
      const only = pageOfScreen(page, screen, fluid);
      const parts = htmlParts({ ...source, manifest: { ...source.manifest, pages: [only] } }, options, undefined, [languages[pageIndex] ?? "en"], true);
      const css = parts.fontCss + parts.tokenCss + parts.boxCss + parts.nodeCss + parts.responsiveCss + parts.lookCss + rulesCss(parts.stateRules, parts.stateWords) + chooserCss(screen, only.nodes, fluid);
      const base = files.length === 0 ? "index" : fileSlug(screen.name, "screen", files.length / 2 + 1);
      let slug = base;
      for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
      taken.add(slug);
      const title = `${screen.name} – ${source.manifest.title}`;
      files.push(
        { path: `${slug}.html`, screen: screen.name, content: htmlPage({ title, lang: languages[pageIndex] ?? "en" }, ["<style>", css.replaceAll("</", "<\\/"), "</style>"], parts.bodies[0] ?? "") },
        { path: `${slug}.css`, screen: screen.name, content: css },
      );
      found.push(...parts.diagnostics);
      for (const id of fluid) {
        const frame = frames.get(id)!;
        found.push({
          ruleId: "WIDTH_RANGES_IN_WEBSITE",
          severity: "info",
          nodeId: frame.id,
          message: `Frame "${frame.name}" follows the window, with its layouts per width, in the website for different widths; in the other packages it keeps its width.`,
          suggestion: "Set the width of the frame to Fill to have its layouts in every package.",
        });
      }
    }
  });
  files.push(...iconNoticeFiles(source).map((file) => ({ ...file, screen: "" })));
  return { screens, files, diagnostics: uniqueDiagnostics(found) };
}
