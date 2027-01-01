// Browser proof: Chromium and Firefox open an exported website from disk and read the head of two pages.
// WebKit does not run on this machine today, so it is not part of this suite.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { chromium, firefox, type Browser, type BrowserType } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { exportHtml } from "./html";
import { prepareSite } from "./siteSharing";

/** The smallest PNG and JPEG that can be read to their end. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...Array<number>(17).fill(0), 0, 0, 0, 1, 0x49, 0x44, 0x41, 0x54, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 18, 0xff, 0xd9]);

const node = (id: string): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as unknown as Node;

function documentOf(): Document {
  const home = node("n-home");
  const about = node("n-about");
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-head-browser"), project_id: parseId("proj-head-browser"), title: "Shop",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      site: { url: "https://example.com", icon: { asset_ref: "icon" } },
      pages: [
        { id: parseId("p1"), name: "Home", nodes: [home], ordered_root_ids: [home.id], web: { path: "index", title: "Kawa & Herbata", description: `Opis <b> & "x"`, image: { asset_ref: "social" } } },
        { id: parseId("p2"), name: "About us", nodes: [about], ordered_root_ids: [about.id], web: { path: "about", description: "Poznaj nas", hidden: true } },
      ],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

// Chromium is always there; the others only where somebody installed them.
const engines = ([["chromium", chromium], ["firefox", firefox]] as Array<[string, BrowserType]>).filter(([, type]) => type === chromium || existsSync(type.executablePath()));
const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

async function writeSite(prefix: string): Promise<string> {
  const document = documentOf();
  const prepared = await prepareSite({ document, assets: { icon: PNG, social: JPG } });
  const result = exportHtml(document, { format: "html", site: prepared });
  const dir = mkdtempSync(join(tmpdir(), `lh-site-head-${prefix}-`));
  tempDirs.push(dir);
  const write = (path: string, bytes: Uint8Array) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  for (const file of result.files) write(file.path, new TextEncoder().encode(file.content));
  for (const file of prepared.files) write(file.path, file.bytes);
  return dir;
}

describe("heads of exported pages in real browsers", () => {
  it.each(engines)("%s: reads the head of the home page and of a hidden page", async (name, engine) => {
    const dir = await writeSite(name);
    const browser: Browser = await engine.launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
      const page = await context.newPage();
      const base = pathToFileURL(dir).href;
      const readHead = () =>
        page.evaluate(() => ({
          title: document.title,
          description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? null,
          ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute("content") ?? null,
          ogDescription: document.querySelector('meta[property="og:description"]')?.getAttribute("content") ?? null,
          ogType: document.querySelector('meta[property="og:type"]')?.getAttribute("content") ?? null,
          ogUrl: document.querySelector('meta[property="og:url"]')?.getAttribute("content") ?? null,
          ogImage: document.querySelector('meta[property="og:image"]')?.getAttribute("content") ?? null,
          canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? null,
          icon: document.querySelector('link[rel="icon"]')?.getAttribute("href") ?? null,
          robots: document.querySelector('meta[name="robots"]')?.getAttribute("content") ?? null,
        }));

      await page.goto(`${base}/index.html`);
      expect(await readHead(), `${name} home`).toEqual({
        title: "Kawa & Herbata",
        description: `Opis <b> & "x"`,
        ogTitle: "Kawa & Herbata",
        ogDescription: `Opis <b> & "x"`,
        ogType: "website",
        ogUrl: "https://example.com",
        ogImage: "https://example.com/og-image.jpg",
        canonical: "https://example.com",
        icon: "icon.png",
        robots: null,
      });

      await page.goto(`${base}/about.html`);
      expect(await readHead(), `${name} about`).toEqual({
        title: "About us – Shop",
        description: "Poznaj nas",
        ogTitle: null,
        ogDescription: "Poznaj nas",
        ogType: "website",
        ogUrl: "https://example.com/about.html",
        ogImage: null,
        canonical: "https://example.com/about.html",
        icon: "icon.png",
        robots: "noindex",
      });
    } finally {
      await browser.close();
    }
  }, 240_000);
});
