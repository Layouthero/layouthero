// A browser that only looks. It has no way to the network: its proxy is a closed port and every request
// is answered here, from a folder or by one GET to an address the person allowed. Scripts are off, so
// nothing of the page runs. Used by `code compare` (AI17, M9-02.01).
import { extname } from "node:path";
import type { Browser, BrowserContext, Page, Request, Route } from "playwright";
import { authorizeSiteUrl } from "@layouthero/platform";
import { createDataFlowGate } from "@layouthero/secrets";
import { readInside } from "./args";

const MAX_BODY_BYTES = 32 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20_000;
const SETTLE_MS = 6_000;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2" };

export interface Answer {
  status: number;
  type: string;
  body: Buffer;
}

/** Answers one GET, or null to refuse it. */
export type Source = (url: URL) => Promise<Answer | null>;

const file = (body: Buffer, name: string): Answer => ({ status: 200, type: TYPES[extname(name).toLowerCase()] ?? "application/octet-stream", body });

/** Files of one folder under an address that exists nowhere. */
export function folderSource(root: string, origin: string): Source {
  return async (url) => {
    if (url.origin !== origin) return null;
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return null;
    }
    const name = path.endsWith("/") ? `${path}index.html` : path;
    const body = readInside(root, `.${name}`, MAX_BODY_BYTES);
    return body ? file(body, name) : { status: 404, type: "text/plain", body: Buffer.from("not found") };
  };
}

export const memorySource = (files: Record<string, { type: string; body: Buffer }>, origin: string): Source => async (url) => {
  const found = url.origin === origin ? files[url.pathname] : undefined;
  return found ? { status: 200, ...found } : null;
};

export class OutsideConsent extends Error {}

/** One request to an address the person named with --allow. Redirects are followed only inside that consent. */
async function fetchAllowed(start: URL, allowed: string[], gate: ReturnType<typeof createDataFlowGate>): Promise<{ answer: Answer; url: URL }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const consent = authorizeSiteUrl(url.href, allowed);
    if (!consent.ok) throw new OutsideConsent(`${consent.code}: ${consent.reason}; nothing was sent there`);
    const decision = gate.authorizeSend({ policyId: "site-comparison", url: url.href, dataClasses: ["none"] });
    if (!decision.allowed) throw new OutsideConsent(`OUTBOUND_BLOCKED: ${decision.reason}`);
    const response = await fetch(url, { redirect: "manual", credentials: "omit", referrerPolicy: "no-referrer", headers: { "user-agent": "design-comparison" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new Error(`${url.origin} sent more than ${MAX_BODY_BYTES} bytes`);
      chunks.push(chunk);
    }
    return { url, answer: { status: response.status, type: response.headers.get("content-type") ?? "application/octet-stream", body: Buffer.concat(chunks) } };
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

/** A website the person consented to. Returns the address after redirects, so the page's own links are right. */
export async function siteSource(address: string, allowed: string[]): Promise<{ source: Source; url: string }> {
  const consent = authorizeSiteUrl(address, allowed);
  if (!consent.ok) throw new OutsideConsent(`${consent.code}: ${consent.reason}. Add --allow <origin> only for a site you may inspect; nothing was sent`);
  const gate = createDataFlowGate();
  gate.setEnabled("site-comparison", true);
  const first = await fetchAllowed(new URL(address), allowed, gate);
  if (first.answer.status !== 200) throw new Error(`${first.url.href} answered ${first.answer.status}`);
  return {
    url: first.url.href,
    source: async (url) => {
      if (url.href === first.url.href) return first.answer;
      try {
        return (await fetchAllowed(url, allowed, gate)).answer;
      } catch (err) {
        if (err instanceof OutsideConsent) return null;
        throw err;
      }
    },
  };
}

export async function openBrowser(): Promise<Browser> {
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    throw new Error("the comparison needs Playwright with Chromium, which was not found next to this program");
  }
  return playwright.chromium.launch({ headless: true, args: ["--font-render-hinting=none"], proxy: { server: "http://127.0.0.1:9", bypass: "<-loopback>" } });
}

export interface SeenElement {
  key: string;
  parent: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  display: string;
  direction: string;
  justify: string;
  align: string;
  /** Font family of an element with text of its own, else null. */
  font: string | null;
}

export interface Capture {
  png: Buffer;
  elements: SeenElement[];
  missingFonts: string[];
  /** What was still moving when the time was over. */
  moving: string[];
}

/** Finds elements by the class of a LayoutHero export, a `data-lh-layer` attribute, or a DOM path of `code import`. */
function readElements(paths: Array<[string, string]>): SeenElement[] {
  const byPath = new Map(paths);
  const out: SeenElement[] = [];
  const visit = (element: Element, parentPath: string, index: number, parentKey: string | null): void => {
    const classes = (element.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
    const path = `${parentPath}${element.tagName.toLowerCase()}${classes.map((name) => `.${name}`).join("")}:${index}`;
    const key = byPath.size > 0 ? byPath.get(path) : element.getAttribute("data-lh-layer") ?? classes.find((name) => name.startsWith("lh-id-"))?.slice(6);
    const box = element.getBoundingClientRect();
    const shown = box.width > 0 || box.height > 0;
    if (key && shown) {
      const style = getComputedStyle(element);
      // An export writes the letters of a text in an element inside the one of the layer.
      const letters = [...element.querySelectorAll(".lh__letters")].some((inner) => inner.closest('[class*="lh-id-"], [data-lh-layer]') === element);
      const text = letters || [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim());
      out.push({ key, parent: parentKey, x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height, display: style.display, direction: style.flexDirection, justify: style.justifyContent, align: style.alignItems, font: text ? style.fontFamily : null });
      // Bare text has no element of its own: a source map gives it as <path>>#text:n.
      let texts = 0;
      for (const node of element.childNodes) {
        if (node.nodeType !== 3 || !node.textContent?.trim()) continue;
        texts += 1;
        const textKey = byPath.get(`${path}>#text:${texts}`);
        if (!textKey) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        out.push({ key: textKey, parent: key, x: rect.x + scrollX, y: rect.y + scrollY, width: rect.width, height: rect.height, display: "inline", direction: "", justify: "", align: "", font: style.fontFamily });
      }
    }
    [...element.children].forEach((child, childIndex) => visit(child, `${path}>`, element.tagName === "HTML" ? 1 : childIndex + 1, key && shown ? key : parentKey));
  };
  visit(document.documentElement, "", 1, null);
  return out;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits, from outside the page, until its fonts are loaded and nothing moves. */
async function settle(page: Page): Promise<string[]> {
  const until = Date.now() + SETTLE_MS;
  let moving: string[] = [];
  let last: Buffer | null = null;
  do {
    moving = await page.evaluate(() => {
      const running = document.getAnimations().filter((animation) => animation.playState === "running" || animation.pending);
      const names = running.map((animation) => ("animationName" in animation ? String(animation.animationName) : "transitionProperty" in animation ? String(animation.transitionProperty) : "animation"));
      return [...(document.readyState === "complete" ? [] : ["page still loading"]), ...(document.fonts.status === "loaded" ? [] : ["fonts still loading"]), ...new Set(names)];
    });
    if (moving.length === 0) {
      const now = await page.screenshot();
      if (last?.equals(now)) return [];
      last = now;
      moving = ["the picture still changes"];
    } else last = null;
    await pause(100);
  } while (Date.now() < until);
  return moving;
}

/**
 * Chromium on macOS draws letters bolder unless the page asks for `antialiased`. The export of a design asks, most
 * pages do not, so every text of a right page would count as different. Both are drawn the same way here. The sheet
 * is not an element of the page, so the paths of its elements stay, and its content policy does not stop it.
 */
async function sameLetters(page: Page): Promise<void> {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    // The id weighs more than the page's own rules.
    sheet.replaceSync(":is(#layouthero-compare, *) { -webkit-font-smoothing: antialiased !important; }");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** Families that draw exactly like the fallback are not there, whatever the style sheet says. */
async function missingFonts(page: Page, families: string[]): Promise<string[]> {
  return page.evaluate((names) => names.filter((name) => {
    const probe = document.createElement("span");
    probe.textContent = "mmmmmmmmmmlliWgQ@0123456789";
    probe.style.cssText = "position:absolute!important;left:-9999px;top:0;font-size:72px;white-space:nowrap;letter-spacing:0";
    document.documentElement.append(probe);
    const width = (family: string): number => {
      probe.style.fontFamily = family;
      return probe.getBoundingClientRect().width;
    };
    const absent = ["monospace", "serif"].every((fallback) => width(`${JSON.stringify(name)}, ${fallback}`) === width(fallback));
    probe.remove();
    return absent;
  }), families);
}

export interface Viewer {
  capture(url: string, width: number, families: string[], paths: Array<[string, string]>): Promise<Capture>;
  /** Origins the page asked for and did not get. */
  refused: Set<string>;
  close(): Promise<void>;
}

export async function openViewer(browser: Browser, source: Source): Promise<Viewer> {
  const context: BrowserContext = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block", acceptDownloads: false, deviceScaleFactor: 1, colorScheme: "light", locale: "en-US" });
  const refused = new Set<string>();
  await context.route("**/*", async (route: Route, request: Request) => {
    let answer: Answer | null = null;
    const url = new URL(request.url());
    if (request.method() === "GET" && /^https?:$/.test(url.protocol)) answer = await source(url).catch(() => null);
    if (!answer) {
      refused.add(url.origin);
      return route.abort("blockedbyclient");
    }
    // Only the type: no cookie, redirect or policy header of the site reaches the browser.
    return route.fulfill({ status: answer.status, contentType: answer.type, body: answer.body, headers: { "access-control-allow-origin": "*" } });
  });
  return {
    refused,
    close: () => context.close(),
    async capture(url, width, families, paths) {
      const page = await context.newPage();
      try {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(url, { waitUntil: "load", timeout: TIMEOUT_MS });
        await sameLetters(page);
        // A declared font is only fetched when text uses it: ask once, then wait for it.
        await missingFonts(page, families);
        const moving = await settle(page);
        const missing = await missingFonts(page, families);
        const elements = await page.evaluate(readElements, paths);
        const size = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, 1));
        const png = await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width, height: Math.min(size, 16_000) } });
        return { png, elements, missingFonts: missing, moving };
      } finally {
        await page.close();
      }
    },
  };
}
