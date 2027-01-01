// Browser proof: real Chromium, Firefox and WebKit open a two-page linked site from disk.
// Clicking and Enter go to the right page with the target at the top; linked and plain sites draw
// the same pixels; h2 and li keep their roles. If WebKit loses a role under display: contents, the
// measurement is logged and the test asserts the finding. Every file is written under mkdtemp.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";
import { iconDrawingOf, iconLayer, lucideSet, parseId, type Document, type ElementSettings, type Node, type Page as DocPage } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";
import { reactRootComponentNames } from "./html";

const requireWeb = createRequire(new URL("../../../apps/web/package.json", import.meta.url));
const React: any = requireWeb("react");
const { renderToStaticMarkup } = requireWeb("react-dom/server") as { renderToStaticMarkup: (element: unknown) => string };

/** The React export rendered by React itself to static HTML, for a real browser. */
function reactHtml(document: Document): string {
  const result = exportReact(document, { format: "react" });
  const tsx = result.files.find((file) => file.path.endsWith(".tsx"))!.content;
  const css = result.files.filter((file) => file.path.endsWith(".css")).map((file) => file.content).join("\n");
  const code = tsx.replace(/^import .*$/gm, "").replace(/^export const /gm, "const ");
  const names = [...tsx.matchAll(/export const (LH\w+) =/g)].map((found) => found[1]!);
  const factory = new Function("React", "createContext", "useContext", `${code}\nreturn { ${names.join(",")} };`) as (...args: unknown[]) => Record<string, unknown>;
  const components = factory(React, React.createContext, React.useContext);
  const body = reactRootComponentNames(document).map((root) => renderToStaticMarkup(React.createElement(components[root] as never))).join("\n");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
}

function writeReact(document: Document, prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `lh-links-${prefix}-`));
  writeFileSync(join(dir, "index.html"), reactHtml(document));
  return dir;
}

async function cursorOf(page: Page, selector: string): Promise<string> {
  return page.locator(selector).first().evaluate((element) => getComputedStyle(element).cursor);
}

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: over.kind ?? "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: over.visible ?? true, locked: false, geometry: over.geometry ?? { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
  layout: over.layout ?? { kind: "none" }, size_mode: over.size_mode ?? ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: over.paint ?? { kind: "none" }, asset_ref: null, component_ref: over.component_ref ?? null,
  overrides: over.overrides ?? {}, semantic_role: over.semantic_role ?? null, ...over,
});
const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(over.text ?? {}) } as Node["text"] });
const solid = (r: number, g: number, b: number, a = 255) => ({ kind: "solid" as const, r, g, b, a });

function documentOf(pages: Array<{ id: string; name: string; nodes: Node[] }>, components: Document["components"] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-browser"), project_id: parseId("proj-browser"), title: "Links browser proof",
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z",
      pages: pages.map((page) => ({
        id: parseId(page.id), name: page.name, nodes: page.nodes,
        ordered_root_ids: page.nodes.filter((item) => !item.parent_id).map((item) => item.id),
      })) as unknown as DocPage[],
      active_branch: null, revision: 1,
      required_features: ["links.site.1", "text.runs.1", "export.reading.1", "paint.corners"],
    },
    tokens: [], components,
  } as unknown as Document;
}

function site(live: boolean): Document {
  const card: Document["components"] = [{
    id: parseId("card-comp"), name: "Card", root_node_id: parseId("card-root"), overrides_whitelist: [],
    nodes: [
      layer("card-root", { name: "Card", paint: solid(230, 140, 40), geometry: { x: 0, y: 0, width: 180, height: 70, rotation: 0 }, children: [parseId("card-text")] }),
      text("card-text", "Card text", { geometry: { x: 12, y: 16, width: 140, height: 24, rotation: 0 }, parent_id: parseId("card-root") }),
    ],
  }];
  const L = (to: string, extra: Partial<Node> = {}): Partial<Node> => (live ? { link: { to }, ...extra } : extra);
  const home: Node[] = [
    layer("home-root", { name: "Home", paint: solid(255, 255, 255), geometry: { x: 0, y: 0, width: 800, height: 980, rotation: 0 }, children: [
      parseId("direct"), parseId("div-frame"), parseId("span-link"), parseId("button-link"), parseId("a-link"),
      parseId("h2-link"), parseId("p-link"), parseId("nav-link"), parseId("list"), parseId("run-link"),
      parseId("newtab-link"), parseId("shape-link"), parseId("inst-link"), parseId("flex-row"),
      parseId("abs-parent"), parseId("clip-frame"), parseId("clamp-link"),
    ] }),
    layer("direct", { name: "Direct frame", parent_id: parseId("home-root"), geometry: { x: 20, y: 20, width: 200, height: 40, rotation: 0 }, paint: solid(40, 120, 220), ...L("page:p2") }),
    layer("div-frame", { name: "Div frame", element: { tag: "div" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 240, y: 20, width: 200, height: 40, rotation: 0 }, paint: solid(40, 180, 100), ...L("node:target-heading") }),
    text("span-link", "Span link", { element: { tag: "span" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 20, y: 80, width: 160, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...L("node:target-heading") }),
    text("button-link", "Button link", { element: { tag: "button" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 200, y: 80, width: 160, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...L("page:p2") }),
    text("a-link", "Anchor link", { element: { tag: "a" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 380, y: 80, width: 160, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...L("page:p2") }),
    text("h2-link", "Linked heading", { element: { tag: "h2" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 20, y: 130, width: 300, height: 34, rotation: 0 }, text: { characters: "Linked heading", font_size: 26, font_id: "inter-regular-4.0" } as Node["text"], ...L("node:target-heading") }),
    text("p-link", "Linked paragraph", { element: { tag: "p" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 20, y: 175, width: 300, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...L("node:target-heading") }),
    layer("nav-link", { name: "Navigation", element: { tag: "nav" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 20, y: 215, width: 200, height: 36, rotation: 0 }, paint: solid(235, 235, 235), children: [parseId("nav-text")], ...L("page:p2") }),
    text("nav-text", "Navigation", { parent_id: parseId("nav-link"), geometry: { x: 10, y: 7, width: 160, height: 22, rotation: 0 }, paint: solid(20, 20, 20) }),
    layer("list", { name: "List", element: { tag: "ul" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 240, y: 215, width: 220, height: 60, rotation: 0 }, children: [parseId("li-link")] }),
    layer("li-link", { name: "Item", element: { tag: "li" } as ElementSettings, parent_id: parseId("list"), geometry: { x: 0, y: 0, width: 220, height: 32, rotation: 0 }, paint: solid(235, 235, 235), children: [parseId("li-text")], ...L("page:p2") }),
    text("li-text", "Linked item", { parent_id: parseId("li-link"), geometry: { x: 8, y: 5, width: 180, height: 22, rotation: 0 }, paint: solid(20, 20, 20) }),
    text("run-link", "See the target", { parent_id: parseId("home-root"), geometry: { x: 20, y: 270, width: 240, height: 24, rotation: 0 }, paint: solid(20, 20, 20), text: { characters: "See the target", font_size: 16, font_id: "inter-regular-4.0", ...(live ? { runs: [{ start: 8, end: 14, link: "node:target-heading" }] } : {}) } as Node["text"] }),
    text("newtab-link", "New tab link", { parent_id: parseId("home-root"), geometry: { x: 280, y: 270, width: 180, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...(live ? { link: { to: "https://example.com/new", new_tab: true } } : {}) }),
    layer("shape-link", { name: "Shape", kind: "rect", parent_id: parseId("home-root"), geometry: { x: 20, y: 320, width: 80, height: 60, rotation: 0 }, paint: solid(140, 60, 190), ...L("page:p2") }),
    layer("inst-link", { name: "Instance", kind: "instance", component_ref: parseId("card-comp"), parent_id: parseId("home-root"), geometry: { x: 140, y: 320, width: 180, height: 70, rotation: 0 }, ...L("page:p2") }),
    layer("flex-row", { name: "Flex row", parent_id: parseId("home-root"), geometry: { x: 20, y: 420, width: 420, height: 56, rotation: 0 }, paint: solid(240, 240, 240), layout: { kind: "row", gap: 12, padding: { top: 6, right: 6, bottom: 6, left: 6 }, align: "start" }, children: [parseId("flex-one"), parseId("flex-two")] }),
    text("flex-one", "Flex one", { parent_id: parseId("flex-row"), geometry: { x: 0, y: 0, width: 100, height: 24, rotation: 0 }, paint: solid(20, 20, 20) }),
    text("flex-two", "Flex two", { parent_id: parseId("flex-row"), geometry: { x: 0, y: 0, width: 100, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...L("page:p2") }),
    layer("abs-parent", { name: "Absolute parent", parent_id: parseId("home-root"), geometry: { x: 20, y: 500, width: 300, height: 120, rotation: 0 }, paint: solid(240, 240, 240), children: [parseId("abs-child")] }),
    layer("abs-child", { name: "Absolute child", parent_id: parseId("abs-parent"), geometry: { x: 110, y: 30, width: 140, height: 44, rotation: 0 }, paint: solid(220, 80, 80), ...L("page:p2") }),
    layer("clip-frame", { name: "Clipped rounded", parent_id: parseId("home-root"), geometry: { x: 20, y: 650, width: 200, height: 120, rotation: 0 }, paint: solid(30, 160, 170), clip_content: true, children: [parseId("clip-child")], surface: { corners: { radii: [28, 28, 28, 28], smooth: 0, proportion_lock: false } } as Node["surface"], ...L("page:p2") }),
    layer("clip-child", { name: "Clipped child", kind: "rect", parent_id: parseId("clip-frame"), geometry: { x: 100, y: 20, width: 140, height: 100, rotation: 0 }, paint: solid(240, 120, 20) }),
    text("clamp-link", "This is a long paragraph that wraps through several lines and is cut after two lines.", { element: { tag: "p" } as ElementSettings, parent_id: parseId("home-root"), geometry: { x: 260, y: 650, width: 220, height: 48, rotation: 0 }, paint: solid(20, 20, 20), text: { characters: "This is a long paragraph that wraps through several lines and is cut after two lines.", font_size: 16, font_id: "inter-regular-4.0", line_limit: 2 } as Node["text"], ...L("page:p2") }),
  ];
  const about: Node[] = [
    layer("about-root", { name: "About", paint: solid(255, 255, 255), geometry: { x: 0, y: 0, width: 800, height: 1900, rotation: 0 }, children: [parseId("about-spacer"), parseId("target-heading"), parseId("same-target")] }),
    layer("about-spacer", { name: "Spacer", parent_id: parseId("about-root"), geometry: { x: 0, y: 0, width: 800, height: 900, rotation: 0 }, paint: solid(245, 245, 245) }),
    text("target-heading", "Target heading", { name: "Target heading", element: { tag: "h2" } as ElementSettings, parent_id: parseId("about-root"), geometry: { x: 20, y: 900, width: 400, height: 40, rotation: 0 }, paint: solid(20, 20, 20), text: { characters: "Target heading", font_size: 26, font_id: "inter-regular-4.0" } as Node["text"] }),
    text("same-target", "Back to target", { parent_id: parseId("about-root"), geometry: { x: 20, y: 960, width: 240, height: 24, rotation: 0 }, paint: solid(20, 20, 20), ...L("node:target-heading") }),
  ];
  return documentOf([{ id: "p1", name: "Home", nodes: home }, { id: "p2", name: "About us", nodes: about }], card);
}

const iconLines = lucideSet({
  set: "lucide", version: "1.96.0", license: "ISC", grid: 24, line: 2, tags: [], derived: { license: "ISC AND MIT", names: ["square"] },
  icons: { square: ["M3 3H21V21H3Z", []] },
});
const iconDrawing = iconDrawingOf(iconLines, "square");
if (typeof iconDrawing === "string") throw new Error(iconDrawing);
const browserIcon = (id: string, parent: string, over: Partial<Node> = {}): Node => ({
  ...iconLayer({ drawing: iconDrawing, x: 8, y: 8, size: 32, id: parseId(id), parent_id: parseId(parent), color: { r: 20, g: 20, b: 20, a: 255 } }),
  ...over,
});
const imageFill = { fills: [{ id: "photo", visible: true, opacity: 1, blend: "normal", paint: { kind: "image" as const, asset_ref: "assets/photo.png", status: "ok" as const } }] };

/** Four linked frames whose names come from an unlabelled icon, a labelled icon, text and a picture fill. */
function namesSite(): Document {
  const frames: Node[] = [
    layer("icon-unlabelled", { name: "Icon link", parent_id: parseId("names-root"), geometry: { x: 20, y: 20, width: 200, height: 56, rotation: 0 }, paint: solid(235, 235, 235), children: [parseId("icon-a")], link: { to: "https://example.com/unlabelled" } }),
    layer("icon-labelled", { name: "Labelled icon frame", parent_id: parseId("names-root"), geometry: { x: 20, y: 90, width: 200, height: 56, rotation: 0 }, paint: solid(235, 235, 235), children: [parseId("icon-b")], link: { to: "https://example.com/labelled" } }),
    layer("text-link", { name: "Text frame", parent_id: parseId("names-root"), geometry: { x: 20, y: 160, width: 200, height: 56, rotation: 0 }, paint: solid(235, 235, 235), children: [parseId("text-child")], link: { to: "https://example.com/text" } }),
    layer("picture-link", { name: "Picture link", parent_id: parseId("names-root"), geometry: { x: 20, y: 230, width: 200, height: 56, rotation: 0 }, paint: solid(235, 235, 235), children: [parseId("picture-child")], link: { to: "https://example.com/picture" } }),
  ];
  const root = layer("names-root", { name: "Names root", paint: solid(255, 255, 255), geometry: { x: 0, y: 0, width: 400, height: 320, rotation: 0 }, children: frames.map((item) => item.id) });
  const nodes: Node[] = [
    root, ...frames,
    browserIcon("icon-a", "icon-unlabelled"),
    browserIcon("icon-b", "icon-labelled", { accessibility: { label: "Gear icon" } }),
    text("text-child", "Read more", { parent_id: parseId("text-link"), geometry: { x: 12, y: 16, width: 160, height: 24, rotation: 0 }, paint: solid(20, 20, 20) }),
    layer("picture-child", { kind: "rect", name: "Picture fill", parent_id: parseId("picture-link"), geometry: { x: 8, y: 8, width: 40, height: 40, rotation: 0 }, surface: imageFill as Node["surface"] }),
  ];
  return documentOf([{ id: "p1", name: "Home", nodes }]);
}

function plainCopy(document: Document): Document {
  const copy = JSON.parse(JSON.stringify(document)) as Document;
  for (const page of copy.manifest.pages) {
    for (const node of page.nodes) {
      delete (node as { link?: unknown }).link;
      const runs = node.text && node.text.runs;
      if (runs) for (const run of runs) {
        delete (run as { link?: unknown }).link;
        delete (run as { link_new_tab?: unknown }).link_new_tab;
      }
    }
  }
  for (const component of copy.components ?? []) for (const node of component.nodes) delete (node as { link?: unknown }).link;
  return copy;
}

function writeSite(document: Document, prefix: string, format: "html" | "tailwind" = "html"): string {
  const dir = mkdtempSync(join(tmpdir(), `lh-links-${prefix}-`));
  const files = format === "tailwind" ? exportTailwind(document).files : exportHtml(document, { format: "html" }).files;
  for (const file of files) {
    const target = join(dir, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content);
  }
  return dir;
}

// Chromium is always there; the others only where somebody installed them.
const engines = ([["chromium", chromium], ["firefox", firefox], ["webkit", webkit]] as Array<[string, BrowserType]>).filter(([, type]) => type === chromium || existsSync(type.executablePath()));
const tempDirs: string[] = [];
afterAll(() => { for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true }); });

interface Kind { id: string; selector: string; hash?: string; nestedSelector?: string }
const KINDS: Kind[] = [
  { id: "direct", selector: "a.lh-id-direct" },
  { id: "div-frame", selector: "a.lh-id-div-frame", hash: "#target-heading" },
  { id: "span-link", selector: "a.lh-id-span-link", hash: "#target-heading" },
  { id: "button-link", selector: "a.lh-id-button-link" },
  { id: "a-link", selector: "a.lh-id-a-link" },
  { id: "h2-link", selector: "h2 > a.lh-id-h2-link", hash: "#target-heading" },
  { id: "p-link", selector: "p > a.lh-id-p-link", hash: "#target-heading" },
  { id: "nav-link", selector: "nav > a.lh-id-nav-link" },
  { id: "li-link", selector: "li > a.lh-id-li-link" },
  { id: "run-link", selector: "a[href$='#target-heading']:not(.lh-id-div-frame):not(.lh-id-span-link):not(.lh-id-h2-link):not(.lh-id-p-link):not(.lh-id-li-link):not(.lh-id-inst-link)", hash: "#target-heading" },
  { id: "inst-link", selector: "a.lh-id-inst-link" },
  { id: "shape-link", selector: "a.lh-id-shape-link" },
  { id: "flex-two", selector: "a.lh-id-flex-two" },
  { id: "abs-child", selector: "a.lh-id-abs-child" },
  { id: "clip-frame", selector: "a.lh-id-clip-frame" },
  { id: "clamp-link", selector: "p > a.lh-id-clamp-link" },
];

async function gotoKind(page: Page, base: string, kind: Kind, mode: "click" | "enter"): Promise<void> {
  await page.goto(`${base}/index.html`);
  const locator = page.locator(kind.selector).first();
  await locator.waitFor({ state: "visible" });
  const expected = `about-us.html${kind.hash ?? ""}`;
  const reached = (url: URL) => `${url.pathname.split("/").pop() ?? ""}${url.hash}` === expected;
  if (mode === "click") {
    await Promise.all([page.waitForURL(reached), locator.click()]);
  } else {
    await locator.focus();
    await Promise.all([page.waitForURL(reached), page.keyboard.press("Enter")]);
  }
  // Wait for the page and its fonts.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (kind.hash) {
    const top = await page.locator("#target-heading").evaluate((element) => element.getBoundingClientRect().top);
    const scrollY = await page.evaluate(() => window.scrollY);
    expect(Math.abs(top), `${kind.id} ${mode} target top`).toBeLessThanOrEqual(1.5);
    expect(scrollY, `${kind.id} ${mode} scrollY`).toBeGreaterThan(800);
  } else {
    expect(page.url()).toContain("about-us.html");
  }
}

async function pixelDiff(page: Page, first: Buffer, second: Buffer): Promise<{ differing: number; total: number; maxChannel: number }> {
  return page.evaluate(async ({ a, b }: { a: string; b: string }) => {
    const pixels = async (data: string) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height);
    };
    const left = await pixels(a);
    const right = await pixels(b);
    if (left.width !== right.width || left.height !== right.height) return { differing: -1, total: left.width * left.height, maxChannel: 255 };
    let differing = 0;
    let maxChannel = 0;
    for (let at = 0; at < left.data.length; at += 4) {
      const delta = Math.max(Math.abs(left.data[at]! - right.data[at]!), Math.abs(left.data[at + 1]! - right.data[at + 1]!), Math.abs(left.data[at + 2]! - right.data[at + 2]!), Math.abs(left.data[at + 3]! - right.data[at + 3]!));
      if (delta > 0) {
        differing += 1;
        if (delta > maxChannel) maxChannel = delta;
      }
    }
    return { differing, total: left.width * left.height, maxChannel };
  }, { a: first.toString("base64"), b: second.toString("base64") });
}

describe("links in real browsers", () => {
  it.each(engines)("%s: click and Enter reach the page and the target stands at the top; pixels match; roles remain", async (name, engine) => {
    const linkedDoc = site(true);
    const plainDoc = plainCopy(linkedDoc);
    const linkedDir = writeSite(linkedDoc, `linked-${name}`);
    const plainDir = writeSite(plainDoc, `plain-${name}`);
    const reactDir = writeReact(linkedDoc, `react-${name}`);
    tempDirs.push(linkedDir, plainDir, reactDir);
    const browser: Browser = await engine.launch({ headless: true });
    const measurements: Record<string, unknown> = { engine: name };
    try {
      const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const base = pathToFileURL(linkedDir).href;
      for (const kind of KINDS) {
        for (const mode of ["click", "enter"] as const) {
          await gotoKind(page, base, kind, mode);
        }
      }
      measurements.navigations = KINDS.length * 2;
      // Same-page and back links.
      await page.goto(`${base}/about-us.html`);
      await Promise.all([page.waitForURL(/#target-heading$/), page.locator("a.lh-id-same-target").click()]);
      const sameTop = await page.locator("#target-heading").evaluate((element) => element.getBoundingClientRect().top);
      measurements.samePageTargetTop = sameTop;
      expect(Math.abs(sameTop)).toBeLessThanOrEqual(1.5);

      // Pixels of the linked home page and the same page without any link field.
      const shots: Record<string, Buffer> = {};
      for (const [label, dir] of [["linked", linkedDir], ["plain", plainDir]] as const) {
        await page.goto(`${pathToFileURL(dir).href}/index.html`);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        shots[label] = await page.screenshot({ fullPage: false, animations: "disabled" });
      }
      measurements.pixels = await pixelDiff(page, shots.linked!, shots.plain!);
      const pixels = measurements.pixels as { differing: number; total: number; maxChannel: number };
      expect(pixels.differing, `${name} pixel differences: ${JSON.stringify(pixels)}`).toBe(0);

      // Roles in the accessibility tree of the linked page.
      await page.goto(`${base}/index.html`);
      const heading = await page.getByRole("heading", { level: 2, name: /Linked heading/ }).count();
      const listitem = await page.getByRole("listitem").count();
      measurements.roles = { heading, listitem };
      const snapshot = await page.locator("body").ariaSnapshot();
      measurements.hasHeadingRole = /\bheading\b/.test(snapshot);
      measurements.hasListitemRole = /\blistitem\b/.test(snapshot);
      measurements.listitemLinks = await page.getByRole("listitem").getByRole("link", { name: "Linked item" }).count();
      const newTab = page.getByRole("link", { name: "New tab link (opens in a new tab)" });
      measurements.newTabNamed = await newTab.count();
      measurements.newTabTarget = await newTab.getAttribute("target");
      if (name === "webkit") {
        // The brief: if WebKit loses the role under display: contents, say so with the measurement.
        if (heading === 0 || listitem === 0) {
          // Reported in the final answer and measurements file; the linked thing stays a link.
          expect(await page.getByRole("link", { name: /Linked heading|Linked item/ }).count()).toBeGreaterThanOrEqual(1);
        } else {
          expect({ heading, listitem }).toEqual({ heading: 1, listitem: 1 });
        }
      } else {
        expect({ heading, listitem }).toEqual({ heading: 1, listitem: 1 });
      }
      expect(measurements.listitemLinks).toBe(1);
      expect(measurements.newTabNamed).toBe(1);
      expect(measurements.newTabTarget).toBe("_blank");

      // Review fix 1: the browser's hand cursor stays on a linked frame, a linked heading and a run link.
      const cursorSelectors = { frame: "a.lh-id-direct", heading: "a.lh-id-h2-link", run: "p.lh-id-run-link a" };
      await page.goto(`${base}/index.html`);
      measurements.cursorsHtml = {
        frame: await cursorOf(page, cursorSelectors.frame),
        heading: await cursorOf(page, cursorSelectors.heading),
        run: await cursorOf(page, cursorSelectors.run),
      };
      // WebKit reports "auto" for every native <a href> (its hand is native), not the reset's "inherit".
      const hand = name === "webkit" ? "auto" : "pointer";
      expect(measurements.cursorsHtml).toEqual({ frame: hand, heading: hand, run: hand });
      await page.goto(pathToFileURL(join(reactDir, "index.html")).href);
      measurements.cursorsReact = {
        frame: await cursorOf(page, cursorSelectors.frame),
        heading: await cursorOf(page, cursorSelectors.heading),
        run: await cursorOf(page, cursorSelectors.run),
      };
      expect(measurements.cursorsReact).toEqual({ frame: hand, heading: hand, run: hand });

      // Review fix 3: linked frames with an unlabelled icon, a labelled icon, text and a picture fill
      // have the same accessible names in HTML, Tailwind and React.
      const namesDoc = namesSite();
      const namesDirs = {
        html: writeSite(namesDoc, `names-html-${name}`, "html"),
        tailwind: writeSite(namesDoc, `names-tailwind-${name}`, "tailwind"),
        react: writeReact(namesDoc, `names-react-${name}`),
      };
      tempDirs.push(...Object.values(namesDirs));
      const linkedNames: Record<string, Record<string, number>> = {};
      const expectedNames = ["Icon link", "Gear icon", "Read more", "Picture link"] as const;
      for (const [kind, dir] of Object.entries(namesDirs)) {
        await page.goto(pathToFileURL(join(dir, "index.html")).href);
        const counts: Record<string, number> = {};
        for (const expected of expectedNames) {
          counts[expected] = await page.getByRole("link", { name: expected, exact: true }).count();
        }
        const total = await page.getByRole("link").count();
        linkedNames[kind] = counts;
        expect({ ...counts, total }, `${name} ${kind} accessible names`).toEqual({ "Icon link": 1, "Gear icon": 1, "Read more": 1, "Picture link": 1, total: 4 });
      }
      expect(linkedNames.tailwind).toEqual(linkedNames.html);
      expect(linkedNames.react).toEqual(linkedNames.html);
      measurements.linkedNames = linkedNames;
      // Keep the numbers in memory and on stdout; no file outside the mkdtemp folders.
      console.log("LINKS_BROWSER_MEASURE", name, JSON.stringify(measurements));
    } finally {
      await browser.close();
    }
  }, 240_000);
});
