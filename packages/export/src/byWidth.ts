// A website that shows the frame that fits the window. The plain HTML export draws every frame of a page where it lies
// on the canvas, so the page is as wide as the canvas. Here each screen is a file of its own, and of the frames
// that draw one screen ("Landing / Desktop", "Landing / Mobile") the window picks one. A frame with layouts of its own
// for some widths follows the window too, though it has one width on the canvas. The plain export is not changed.
import { iconNoticeFiles } from "./iconNotice";
import { COLLAPSED, landsAtTop } from "./hiddenTargets";
import { documentInUse, parseLinkTarget, type Document, type Node, type Page } from "@layouthero/core";
import { cssClassName, htmlPage, htmlParts } from "./html";
import { switchingRanges } from "./widthCopies";
import { buildSiteLinks, type SiteLinks } from "./siteLinks";
import { exportPages, pageFileSlugs, uniqueDiagnostics } from "./pages";
import { EMPTY_PREPARED_SITE, pageHead, siteDocumentFiles, unpreparedSiteNotes } from "./siteSharing";
import { fileSlug } from "@layouthero/core";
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
  /** Set for a binary site file such as the icon or a social picture. */
  bytes?: Uint8Array;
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

/**
 * The rules that hide one frame of a screen at some widths. A frame that holds a place a link leads to is not taken
 * out of the page: it keeps no room and is not seen, and the place in it can still be scrolled to, which leads to the top
 * of the screen (`hiddenTargets.ts`).
 */
function hideFrame(selector: string, anchors: readonly string[]): string {
  return anchors.length === 0 ? `${selector} { display: none !important; }` : `${selector} { ${COLLAPSED} } ${anchors.map(landsAtTop).join(" ")}`;
}

function chooserCss(screen: FittedScreen, nodes: readonly Node[], fluid: ReadonlySet<string>, targetAnchor: (nodeId: string) => string | undefined): string {
  const { variants } = screen;
  const nodeOf = (id: string) => nodes.find((node) => node.id.value === id)!;
  const classOf = (id: string) => `.${cssClassName(nodeOf(id))}`;
  // A frame that fills the width takes the window; any other has its own width, in the middle. One that follows the
  // window has another height in every range, so the page takes the height from it.
  const box = ({ frameId, width, height }: ScreenVariant) =>
    fluid.has(frameId) ? "width: 100%; height: auto;" : `width: ${nodeOf(frameId).size_mode[0] === "fill" ? "100%" : `${width}px`}; height: ${height}px;`;
  const from = (variant: ScreenVariant) => variant.from ?? variant.width;
  const anchorsIn = (frameId: string): string[] => {
    const found: string[] = [];
    const visit = (id: string): void => {
      for (const child of nodeOf(id)?.children ?? []) {
        const anchor = targetAnchor(child.value);
        if (anchor !== undefined) found.push(anchor);
        visit(child.value);
      }
    };
    visit(frameId);
    return found;
  };
  const lines = [`.lh-document { margin-inline: auto; ${box(variants[0]!)} }`];
  for (const { frameId } of variants) if (fluid.has(frameId)) lines.push(`${classOf(frameId)} { position: relative; }`);
  variants.forEach((variant, index) => {
    const next = variants[index + 1];
    if (index > 0) {
      lines.push(`@media (width < ${from(variant)}px) { ${hideFrame(classOf(variant.frameId), anchorsIn(variant.frameId))} }`);
      lines.push(`@media (width >= ${from(variant)}px) { .lh-document { ${box(variant)} } }`);
    }
    if (next) lines.push(`@media (width >= ${from(next)}px) { ${hideFrame(classOf(variant.frameId), anchorsIn(variant.frameId))} }`);
  });
  return `${lines.join("\n")}\n`;
}

/**
 * The file of every screen, in the order the website writes them. The first screen of a page takes the page's path;
 * the others take `<path>-<screen>`. The first page is always `index.html`.
 */
export function fittedFilesOf(document: Document): Array<{ page: Page; pageIndex: number; screen: FittedScreen; slug: string }> {
  const pageSlugs = pageFileSlugs(document);
  const taken = new Set<string>();
  const out: Array<{ page: Page; pageIndex: number; screen: FittedScreen; slug: string }> = [];
  document.manifest.pages.forEach((page, pageIndex) => {
    const pageSlug = pageSlugs[pageIndex] ?? `page-${pageIndex + 1}`;
    screensOf(document, page).forEach((screen, screenIndex) => {
      const base = screenIndex === 0 ? pageSlug : `${pageSlug}-${fileSlug(screen.name, "screen", screenIndex + 1)}`;
      let slug = base;
      for (let n = 2; taken.has(slug.toLowerCase()); n += 1) slug = `${base}-${n}`;
      taken.add(slug.toLowerCase());
      out.push({ page, pageIndex, screen, slug });
    });
  });
  return out;
}

interface FittedPlace {
  slug: string;
  frameIds: Set<string>;
  nodeIds: Set<string>;
  variants: Array<{ frameId: string; nodes: Set<string> }>;
}

function placesOf(document: Document): { files: ReturnType<typeof fittedFilesOf>; byPage: Map<string, FittedPlace>; byNode: Map<string, FittedPlace>; frames: Set<string> } {
  const files = fittedFilesOf(document);
  const byPage = new Map<string, FittedPlace>();
  const byNode = new Map<string, FittedPlace>();
  const frames = new Set<string>();
  for (const file of files) {
    const byId = new Map(file.page.nodes.map((node) => [node.id.value, node]));
    const variants = file.screen.variants.map((variant) => {
      const nodes = new Set<string>();
      const keep = (id: string): void => {
        nodes.add(id);
        for (const child of byId.get(id)?.children ?? []) keep(child.value);
      };
      keep(variant.frameId);
      frames.add(variant.frameId);
      return { frameId: variant.frameId, nodes };
    });
    const place: FittedPlace = {
      slug: file.slug,
      frameIds: new Set(file.screen.variants.map((variant) => variant.frameId)),
      nodeIds: new Set(variants.flatMap((variant) => [...variant.nodes])),
      variants,
    };
    if (!byPage.has(file.page.id.value)) byPage.set(file.page.id.value, place);
    for (const id of place.nodeIds) byNode.set(id, place);
  }
  return { files, byPage, byNode, frames };
}

/** Links of the website for different widths, written as the files of its screens. */
export function buildFittedSiteLinks(source: Document, fromSlug: string): SiteLinks {
  const base = buildSiteLinks(source);
  const places = placesOf(source);
  const hrefOf = (slug: string, anchor?: string): string => {
    const hash = anchor ? `#${anchor}` : "";
    return slug === fromSlug ? (hash || `${slug}.html`) : `${slug}.html${hash}`;
  };
  return {
    ...base,
    resolve(target, fromPageId) {
      const parsed = parseLinkTarget(target);
      if (!parsed.ok) return { ok: false, reason: "invalid" };
      if (parsed.kind === "address") return { ok: true, kind: "address", href: parsed.value };
      if (parsed.kind === "page") {
        const place = places.byPage.get(parsed.id);
        return place ? { ok: true, kind: "page", href: hrefOf(place.slug), pageId: parsed.id } : { ok: false, reason: "page-not-written" };
      }
      const known = base.resolve(target, fromPageId);
      if (!known.ok) return known;
      const place = places.byNode.get(parsed.id);
      // A layer beside the screens, not in one, is in no file of this website: there is nothing to lead to.
      if (!place) return { ok: false, reason: "page-not-written" };
      if (places.frames.has(parsed.id)) {
        return { ok: true, kind: "node", href: hrefOf(place.slug), nodeId: parsed.id, pageId: known.pageId };
      }
      const anchor = known.anchorOf ?? base.anchorFor(parsed.id);
      if (anchor === undefined) return known;
      return { ok: true, kind: "node", href: hrefOf(place.slug, anchor), anchorOf: anchor, nodeId: parsed.id, pageId: known.pageId };
    },
  };
}

/** Whether a layer of a screen drawn in several widths is missing from some of those widths. */
export function placeOnlyAtSomeWidths(document: Document, nodeId: string): boolean {
  const places = placesOf(document);
  const place = places.byNode.get(nodeId);
  if (!place || place.variants.length < 2) return false;
  if (places.frames.has(nodeId)) return false;
  return place.variants.some((variant) => !variant.nodes.has(nodeId));
}

/** Null when no screen changes with the window: the result would show nothing the plain export does not. */
export function exportFittedWebsite(source: Document, options: ExportOptions): FittedWebsite | null {
  const document = documentInUse(source);
  const screens = fittedScreens(document);
  if (screens.length === 0) return null;
  const prepared = options.site ?? EMPTY_PREPARED_SITE;
  const languages = exportPages(source).map((page) => page.lang);
  const files: FittedFile[] = [];
  const found: ExportDiagnostic[] = [];
  const planned = fittedFilesOf(document);
  const pageSlugs = pageFileSlugs(source);
  const firstSlug = new Map<string, string>();
  for (const file of planned) {
    if (!firstSlug.has(file.page.id.value)) firstSlug.set(file.page.id.value, file.slug);
  }
  const sourcePages = new Map(source.manifest.pages.map((page) => [page.id.value, page]));
  for (const file of planned) {
    const { page, pageIndex, screen, slug } = file;
    const frames = new Map(page.nodes.map((node) => [node.id.value, node]));
      const fluid = new Set(screen.variants.map((variant) => variant.frameId).filter((id) => rangesOf(document, page, frames.get(id)!) !== null));
      const only = pageOfScreen(page, screen, fluid);
      const links = buildFittedSiteLinks(document, slug);
      const parts = htmlParts({ ...source, manifest: { ...source.manifest, pages: [only] } }, options, undefined, [languages[pageIndex] ?? "en"], true, links);
      const css = parts.fontCss + parts.tokenCss + parts.boxCss + parts.nodeCss + parts.responsiveCss + parts.lookCss + rulesCss(parts.stateRules, parts.stateWords) + chooserCss(screen, only.nodes, fluid, links.targetAnchor);
      const title = `${screen.name} – ${source.manifest.title}`;
      const sourcePage = sourcePages.get(page.id.value) ?? page;
      const pageSlug = firstSlug.get(page.id.value) ?? pageSlugs[pageIndex] ?? slug;
      const head = pageHead(source, sourcePage, pageSlug, title, prepared);
      files.push(
        { path: `${slug}.html`, screen: screen.name, content: htmlPage({ title: head.title, lang: languages[pageIndex] ?? "en", meta: head.meta }, ["<style>", css.replaceAll("</", "<\\/"), "</style>"], parts.bodies[0] ?? "") },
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
  const siteDocs = siteDocumentFiles(
    source,
    document.manifest.pages.map((page, index) => ({
      id: page.id.value,
      slug: firstSlug.get(page.id.value) ?? pageSlugs[index] ?? page.id.value,
      page: sourcePages.get(page.id.value) ?? page,
    })),
    planned.flatMap(({ slug, page }) => [
      { path: `${slug}.html`, pageName: (sourcePages.get(page.id.value) ?? page).name },
      { path: `${slug}.css`, pageName: (sourcePages.get(page.id.value) ?? page).name },
    ]),
  );
  files.push(...siteDocs.files.map((file) => ({ ...file, screen: "" })));
  files.push(...prepared.files.map((file) => ({ path: file.path, content: "", screen: "", bytes: file.bytes })));
  files.push(...siteDocs.customFiles.map((file) => ({ path: file.path, content: "", screen: "", bytes: file.bytes })));
  files.push(...iconNoticeFiles(source).map((file) => ({ ...file, screen: "" })));
  return { screens, files, diagnostics: uniqueDiagnostics([...found, ...prepared.diagnostics, ...siteDocs.diagnostics, ...(options.site === undefined ? unpreparedSiteNotes(source) : [])]) };
}
