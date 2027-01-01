// Browser proof: Chromium, Firefox and WebKit open a website for different widths from disk.
// Two screens, two widths each. At each width a click on a page, a frame and a layer goes to the right file and place.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";
import { fromJson, parseId, toJson, type Document, type Node, type Page as DocPage } from "@layouthero/core";
import { exportFittedWebsite } from "./byWidth";

const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: over.kind ?? "frame", name: over.name ?? id, parent_id: over.parent_id ?? null, children: over.children ?? [],
  visible: true, locked: false, geometry: over.geometry ?? { x: 20, y: 20, width: 200, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000],
  paint: over.paint ?? { kind: "solid", r: 40, g: 40, b: 40, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...over,
});
const text = (id: string, characters: string, over: Partial<Node> = {}): Node =>
  layer(id, { kind: "text", name: over.name ?? id, paint: { kind: "solid", r: 20, g: 20, b: 20, a: 255 }, ...over, text: { characters, font_size: 16, font_id: "inter-regular-4.0" } as Node["text"] });

function site(): Document {
  const home: Node[] = [
    layer("land-d", { name: "Landing / Desktop", geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, children: [parseId("to-page-d"), parseId("to-frame-d"), parseId("to-layer-d"), parseId("to-one-d")] }),
    text("to-page-d", "About", { name: "To page desktop", parent_id: parseId("land-d"), geometry: { x: 20, y: 20, width: 200, height: 40, rotation: 0 }, link: { to: "page:p2" } }),
    text("to-frame-d", "About frame", { name: "To frame desktop", parent_id: parseId("land-d"), geometry: { x: 20, y: 80, width: 200, height: 40, rotation: 0 }, link: { to: "node:about-d" } }),
    text("to-layer-d", "Prices", { name: "To layer desktop", parent_id: parseId("land-d"), geometry: { x: 20, y: 140, width: 200, height: 40, rotation: 0 }, link: { to: "node:about-prices-d" } }),
    text("to-one-d", "Desktop only", { name: "To one width desktop", parent_id: parseId("land-d"), geometry: { x: 20, y: 200, width: 200, height: 40, rotation: 0 }, link: { to: "node:about-only" } }),
    layer("land-m", { name: "Landing / Mobile", geometry: { x: 1500, y: 0, width: 390, height: 844, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, children: [parseId("to-page-m"), parseId("to-frame-m"), parseId("to-layer-m"), parseId("to-one-m")] }),
    text("to-page-m", "About", { name: "To page mobile", parent_id: parseId("land-m"), geometry: { x: 20, y: 20, width: 200, height: 40, rotation: 0 }, link: { to: "page:p2" } }),
    text("to-frame-m", "About frame", { name: "To frame mobile", parent_id: parseId("land-m"), geometry: { x: 20, y: 80, width: 200, height: 40, rotation: 0 }, link: { to: "node:about-d" } }),
    text("to-layer-m", "Prices", { name: "To layer mobile", parent_id: parseId("land-m"), geometry: { x: 20, y: 140, width: 200, height: 40, rotation: 0 }, link: { to: "node:about-prices-m" } }),
    text("to-one-m", "Desktop only", { name: "To one width mobile", parent_id: parseId("land-m"), geometry: { x: 20, y: 200, width: 200, height: 40, rotation: 0 }, link: { to: "node:about-only" } }),
  ];
  const about: Node[] = [
    layer("about-d", { name: "About / Desktop", geometry: { x: 0, y: 0, width: 1440, height: 1900, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, children: [parseId("about-spacer-d"), parseId("about-prices-d"), parseId("about-only")] }),
    layer("about-spacer-d", { name: "Spacer desktop", parent_id: parseId("about-d"), geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 }, paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 } }),
    text("about-prices-d", "Prices", { name: "About prices", parent_id: parseId("about-d"), geometry: { x: 20, y: 920, width: 300, height: 40, rotation: 0 } }),
    text("about-only", "Desktop only", { name: "About desktop only", parent_id: parseId("about-d"), geometry: { x: 20, y: 980, width: 300, height: 40, rotation: 0 } }),
    layer("about-m", { name: "About / Mobile", geometry: { x: 1500, y: 0, width: 390, height: 1800, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, children: [parseId("about-spacer-m"), parseId("about-prices-m")] }),
    layer("about-spacer-m", { name: "Spacer mobile", parent_id: parseId("about-m"), geometry: { x: 0, y: 0, width: 390, height: 900, rotation: 0 }, paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 } }),
    text("about-prices-m", "Prices", { name: "About prices mobile", parent_id: parseId("about-m"), geometry: { x: 20, y: 920, width: 300, height: 40, rotation: 0 } }),
  ];
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-fit-browser"), project_id: parseId("proj-fit-browser"), title: "Fit",
      created_at: "2026-12-28T00:00:00.000Z", updated_at: "2026-12-28T00:00:00.000Z",
      pages: [
        { id: parseId("p1"), name: "Home", nodes: home, ordered_root_ids: [parseId("land-d"), parseId("land-m")] },
        { id: parseId("p2"), name: "About us", nodes: about, ordered_root_ids: [parseId("about-d"), parseId("about-m")] },
      ] as unknown as DocPage[],
      active_branch: null, revision: 1, required_features: ["links.site.1"],
    },
    tokens: [], components: [],
  } as unknown as Document));
}

function writeSite(document: Document, prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), `lh-fit-links-${prefix}-`));
  const files = exportFittedWebsite(document, { format: "html" })!.files;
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

async function clickTo(page: Page, base: string, width: number, selector: string): Promise<{ file: string; hash: string; scrollY: number }> {
  await page.setViewportSize({ width, height: 800 });
  await page.goto(`${base}/index.html`);
  const locator = page.locator(selector).first();
  await locator.waitFor({ state: "visible" });
  await Promise.all([page.waitForURL((url) => url.pathname.endsWith("about-us.html") || url.href.includes("about-us.html")), locator.click()]);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const url = new URL(page.url());
  return { file: url.pathname.split("/").pop() ?? "", hash: url.hash, scrollY: await page.evaluate(() => window.scrollY) };
}

describe("links of a website for different widths in real browsers", () => {
  it.each(engines)("%s: each kind of link at each width goes to the right file and place", async (name, engine) => {
    const dir = writeSite(site(), name);
    tempDirs.push(dir);
    const browser: Browser = await engine.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 800 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const base = pathToFileURL(dir).href;
      for (const width of [390, 1440]) {
        const suffix = width < 1440 ? "m" : "d";
        const pageLink = await clickTo(page, base, width, `a.lh-id-to-page-${suffix}`);
        expect(pageLink, `${name} ${width} page`).toMatchObject({ file: "about-us.html", hash: "" });

        const frameLink = await clickTo(page, base, width, `a.lh-id-to-frame-${suffix}`);
        expect(frameLink.file, `${name} ${width} frame`).toBe("about-us.html");
        expect(frameLink.hash, `${name} ${width} frame hash`).toBe("");

        const layerLink = await clickTo(page, base, width, `a.lh-id-to-layer-${suffix}`);
        const anchor = width < 1440 ? "#about-prices-mobile" : "#about-prices";
        expect(layerLink, `${name} ${width} layer`).toMatchObject({ file: "about-us.html", hash: anchor });
        const targetId = width < 1440 ? "about-prices-mobile" : "about-prices";
        const top = await page.locator(`#${targetId}`).evaluate((element) => element.getBoundingClientRect().top);
        expect(Math.abs(top), `${name} ${width} layer top`).toBeLessThanOrEqual(1.5);
        expect(layerLink.scrollY, `${name} ${width} layer scroll`).toBeGreaterThan(800);

        const one = await clickTo(page, base, width, `a.lh-id-to-one-${suffix}`);
        expect(one.file, `${name} ${width} one-width file`).toBe("about-us.html");
        if (width >= 1440) {
          expect(one.hash, `${name} ${width} one-width hash`).toBe("#about-desktop-only");
          const onlyTop = await page.locator("#about-desktop-only").evaluate((element) => element.getBoundingClientRect().top);
          expect(Math.abs(onlyTop), `${name} ${width} one-width top`).toBeLessThanOrEqual(1.5);
        } else {
          expect(one.scrollY, `${name} ${width} one-width opens at the top`).toBeLessThanOrEqual(1.5);
        }
      }
    } finally {
      await browser.close();
    }
  }, 240_000);
});

// A link to a place that is not on the screen at this width leads to the top of that screen. From a scrolled place in
// the same file the browser would otherwise stay where it is: a hidden element gives it nothing to scroll to.
function hiddenPlaces(): Document {
  const white = { kind: "solid" as const, r: 255, g: 255, b: 255, a: 255 };
  const nodes: Node[] = [
    layer("land-d", { name: "Landing / Desktop", geometry: { x: 0, y: 0, width: 1440, height: 2400, rotation: 0 }, paint: white, children: [parseId("only-desktop")] }),
    text("only-desktop", "Desktop only", { name: "Only desktop", parent_id: parseId("land-d"), geometry: { x: 20, y: 1200, width: 300, height: 40, rotation: 0 } }),
    layer("land-m", { name: "Landing / Mobile", geometry: { x: 1500, y: 0, width: 390, height: 2400, rotation: 0 }, paint: white, children: [parseId("low-link")] }),
    text("low-link", "Desktop place", { name: "Low link", parent_id: parseId("land-m"), geometry: { x: 20, y: 1800, width: 200, height: 40, rotation: 0 }, link: { to: "node:only-desktop" } }),
  ];
  const ranged: Node[] = [
    layer("ranged", { name: "Ranged", geometry: { x: 0, y: 0, width: 1440, height: 2400, rotation: 0 }, paint: white, size_mode: ["fill", "fixed"], children: [parseId("box"), parseId("far-link")] }),
    layer("box", { name: "Box", parent_id: parseId("ranged"), geometry: { x: 20, y: 1200, width: 300, height: 100, rotation: 0 }, width_overrides: [{ range_ids: [parseId("phone")], set: { visible: false } }] as Node["width_overrides"], children: [parseId("boxed")] }),
    text("boxed", "Boxed place", { name: "Boxed place", parent_id: parseId("box"), geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } }),
    text("far-link", "To the box", { name: "Far link", parent_id: parseId("ranged"), geometry: { x: 20, y: 1800, width: 200, height: 40, rotation: 0 }, link: { to: "node:boxed" } }),
  ];
  return fromJson(toJson({
    manifest: {
      format_version: 1, document_id: parseId("doc-hidden-places"), project_id: parseId("proj-hidden-places"), title: "Hidden",
      created_at: "2026-12-28T00:00:00.000Z", updated_at: "2026-12-28T00:00:00.000Z",
      breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 799 }],
      pages: [
        { id: parseId("p1"), name: "Home", nodes, ordered_root_ids: [parseId("land-d"), parseId("land-m")] },
        { id: parseId("p2"), name: "Ranged", nodes: ranged, ordered_root_ids: [parseId("ranged")] },
      ] as unknown as DocPage[],
      active_branch: null, revision: 1, required_features: ["links.site.1", "layout.breakpoints"],
    },
    tokens: [], components: [],
  } as unknown as Document));
}

describe("a link to a place hidden at this width", () => {
  it.each(engines)("%s: from a scrolled place it leads to the top of the screen", async (name, engine) => {
    const dir = writeSite(hiddenPlaces(), `hidden-${name}`);
    tempDirs.push(dir);
    const browser: Browser = await engine.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 1 });
      const page = await context.newPage();
      const base = pathToFileURL(dir).href;
      for (const [file, link] of [["index.html", "a.lh-id-low-link"], ["ranged.html", "a.lh-id-far-link"]] as const) {
        await page.goto(`${base}/${file}`);
        await page.locator(link).scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => window.scrollY), `${name} ${file} starts scrolled`).toBeGreaterThan(500);
        await page.locator(link).click();
        await expect.poll(() => page.evaluate(() => window.scrollY), { message: `${name} ${file} goes to the top` }).toBeLessThanOrEqual(1.5);
        const id = (await page.locator(link).getAttribute("href"))!.split("#")[1]!;
        expect(await page.locator(`[id="${id}"]`).count(), `${name} ${file} one element with the id`).toBe(1);
        expect(await page.locator(`[id="${id}"]`).isVisible(), `${name} ${file} still not seen`).toBe(false);
      }
      // Where the place is on the screen, the link goes to it as before.
      await page.setViewportSize({ width: 1440, height: 800 });
      await page.goto(`${base}/ranged.html`);
      await page.locator("a.lh-id-far-link").click();
      await expect.poll(async () => Math.abs(await page.locator("#boxed-place").evaluate((element) => element.getBoundingClientRect().top)), { message: `${name} wide` }).toBeLessThanOrEqual(1.5);
    } finally {
      await browser.close();
    }
  }, 240_000);
});
