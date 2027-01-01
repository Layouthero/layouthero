// Shared parts of the *.real.browser tests: the production build of the app in a real Chromium, with the
// browser's own IndexedDB, workers and engine. Nothing here replaces a part of the product; faults are put
// into the browser API below the product (a write that fails, a process that is killed).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit, type Browser, type BrowserContext, type BrowserContextOptions, type BrowserType, type Locator, type Page } from "playwright";
import { fromJson, packArchive, sha256Hex, type AssetManifest, type Document } from "@layouthero/core";
import { serveApp, type ServedApp } from "./browserApp.ts";

export const DB_NAME = "layouthero-checkpoints";
export const VIEW = { viewport: { width: 1440, height: 1000 }, locale: "en-US" } as const;

const TYPES = { chromium, firefox, webkit } satisfies Record<string, BrowserType>;
export type Engine = keyof typeof TYPES;
export const isInstalled = (engine: Engine): boolean => fs.existsSync(TYPES[engine].executablePath());
/** LH_ENGINE=webkit or firefox runs these tests in another engine (`npx playwright install webkit firefox`). */
export const ENGINE: Engine = (process.env.LH_ENGINE as Engine | undefined) || "chromium";

/**
 * A file of the app whose loading was cut off by the next page. WebKit reports it in these words as an error of the
 * page. Firefox, when the service worker was just answering, reports it in the console; an answer that the service
 * worker really failed to give has other words there ("passed a promise ... that rejected").
 * WebKit also reports a cache it was reading or writing when the page was left, although the app catches that; the
 * context is "stopped" only then. Firefox can also tell of a cut request in the script of the test tool itself.
 * Only the app's own files, and only these engines: the same words about another address, or in another browser, stay a failure.
 */
export const cutOffByNextPage = (engine: Engine, base: string, error: string): boolean => {
  const { host, origin } = new URL(base);
  if (engine === "webkit" && error === "Cache API operation failed: Context is stopped") return true;
  if (engine === "webkit") return error.includes(`/${host}/`) && error.endsWith("due to access control checks.");
  if (engine === "firefox" && error.startsWith('[JavaScript Error: "NS_BINDING_ABORTED: " {file: "chrome://juggler/')) return true;
  return engine === "firefox" && error.includes(`Failed to load ‘${origin}/`) && error.includes("A ServiceWorker intercepted the request and encountered an unexpected error.");
};

/**
 * WebKit writes these words when the offline worker asks a server that is off and gets no answer. Only for a test
 * that takes the server away, and only WebKit: in another browser they stay a failure.
 */
export const askedServerThatIsOff = (engine: Engine, error: string): boolean =>
  engine === "webkit" && error.endsWith("FetchEvent.respondWith received an error: TypeError: Load failed");

export interface RealApp {
  engine: Engine;
  base: string;
  dist: string;
  browser: Browser;
  /** Every request a page made to another host. Always empty: the app works locally. */
  outside: string[];
  /** A fresh browser context (an empty profile) that may only reach this machine. */
  context: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  /** A profile on disk: closing the context ends the browser process, a second call starts a new one. */
  profile: (dir: string) => Promise<BrowserContext>;
  close: () => Promise<void>;
}

const within = <T>(work: Promise<T>, ms: number): Promise<T | null> => Promise.race([work.catch(() => null), new Promise<null>((resolve) => setTimeout(resolve, ms, null))]);
/**
 * Chromium on Linux rounds the width of every letter to whole pixels: a line of 538.67 px takes 541. On macOS it
 * does not. These tests compare places and pictures with the engine, so they measure with the true widths everywhere.
 * Exported pages and the text editor ask for the true widths themselves (`text-rendering`); the rest of the app does not.
 *
 * It also smooths letters with colored edges, one color for each third of a pixel. The engine and macOS smooth them in
 * gray, so the pictures are compared in gray.
 */
const launchOptions = (engine: Engine) => ({ headless: true, ...(engine === "chromium" ? { args: ["--font-render-hinting=none", "--disable-lcd-text"] } : {}) });
const NO_PAGE = "WebKit opened no page. This is the machine, not the app: try again later or restart it.";

/**
 * On macOS a process of WebKit sometimes stops while it starts: it waits for an answer of the system that never comes
 * (a refused look-up of `com.apple.analyticsd`), before it asks for anything of ours. It never wakes up, but the next
 * one may be well. So a browser or a page that does not open a small file in three seconds is thrown away.
 */
async function started(type: BrowserType, engine: Engine): Promise<Browser> {
  if (engine !== "webkit") return type.launch(launchOptions(engine));
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const browser = await type.launch({ headless: true });
    const page = await within(browser.newPage(), 3000);
    if (page) {
      await page.close();
      return browser;
    }
    await within(browser.close(), 1500);
  }
  throw new Error(NO_PAGE);
}
function withPagesThatOpen(context: BrowserContext, base: string): BrowserContext {
  const newPage = context.newPage.bind(context);
  context.newPage = async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const page = await within(newPage(), 3000);
      // The first address of a site can start a process of its own.
      if (page && (await within(page.goto(`${base}/extension-revocations.json`), 3000))) return page;
      if (page) void page.close().catch(() => undefined);
    }
    throw new Error(NO_PAGE);
  };
  return context;
}

/**
 * Opening and closing a page have no time limit of their own in Playwright. A browser that stops there used to end as
 * "Test timed out" without a place; now the failure names the step. Nothing is tried again.
 */
export function withNamedStalls(context: BrowserContext, engine: Engine, limit = 60_000): BrowserContext {
  const named = <T>(work: Promise<T>, step: string): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${engine} did not ${step} in ${limit / 1000} s. The browser stands still, not a step of this test.`)), limit);
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  };
  const newPage = context.newPage.bind(context);
  const close = context.close.bind(context);
  context.newPage = () => named(newPage(), "open a page");
  context.close = (options) => named(close(options), "close its pages");
  return context;
}

/** The app and the browser, or the reason they are missing here. In CI a missing part is a failure. One served app can do for many browsers. */
export async function startRealApp(engine: Engine = ENGINE, served?: ServedApp): Promise<RealApp> {
  const type = TYPES[engine];
  const app = served ?? (await serveApp());
  const outside: string[] = [];
  const guard = async (context: BrowserContext): Promise<BrowserContext> => {
    context.setDefaultTimeout(30_000);
    // Only Chromium has these permissions; the others ask nobody or show their own button.
    if (engine !== "chromium") context.grantPermissions = async () => undefined;
    await context.addInitScript(() => {
      // The empty page a tab begins with has no storage.
      if (window.origin === "null") return;
      if (!window.localStorage.getItem("layouthero:locale-v1")) window.localStorage.setItem("layouthero:locale-v1", "en");
    });
    // LH_LATE=400 holds back what React leaves for later by that many milliseconds, as a busy computer does: what a
    // person has already typed or chosen must stay.
    if (process.env.LH_LATE) {
      await context.addInitScript((ms) => {
        const post = MessagePort.prototype.postMessage as (this: MessagePort, ...message: unknown[]) => void;
        MessagePort.prototype.postMessage = function (this: MessagePort, ...message: unknown[]) {
          if (message.length === 1 && message[0] === null) setTimeout(() => post.apply(this, message), ms);
          else post.apply(this, message);
        } as MessagePort["postMessage"];
      }, Number(process.env.LH_LATE));
    }
    await context.route("**/*", (route) => {
      const { hostname, protocol } = new URL(route.request().url());
      // WebKit asks here for what the page made itself as well.
      if (hostname === "127.0.0.1" || protocol === "blob:") return route.continue();
      outside.push(route.request().url());
      return route.abort();
    });
    return withNamedStalls(engine === "webkit" ? withPagesThatOpen(context, app.base) : context, engine, engine === "webkit" ? 200_000 : 60_000);
  };
  if (!fs.existsSync(path.join(app.dist, "lh_adapter.wasm"))) throw new Error("the build has no engine: build lh_adapter.wasm first");
  const browser = await started(type, engine);
  return {
    engine,
    base: app.base,
    dist: app.dist,
    browser,
    outside,
    context: async (options = {}) => guard(await browser.newContext({ ...VIEW, acceptDownloads: true, ...options })),
    profile: async (dir) => guard(await type.launchPersistentContext(dir, { ...VIEW, ...launchOptions(engine), acceptDownloads: true })),
    close: async () => {
      await browser.close();
      if (!served) await app.close();
    },
  };
}

/** Why a walkthrough that drives the browser over the Chrome DevTools protocol is skipped in another engine. */
export const NEEDS_DEVTOOLS = "needs a Chrome DevTools session, which only Chromium has";

/**
 * A server of its own for the build of `app`, for a walkthrough that takes the network away. `cut` stops it, and then
 * nothing can be fetched any more. Only Chromium is also told that it is offline: the Firefox of the tests, told so,
 * keeps the app's own offline copy away as well.
 */
export async function ownServer(app: RealApp): Promise<{ base: string; cut: (context: BrowserContext) => Promise<void> }> {
  const served = await serveApp(app.dist);
  return {
    base: served.base,
    cut: async (context) => {
      if (app.engine === "chromium") await context.setOffline(true);
      await served.close();
    },
  };
}

export function tempDir(name: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `lh-${name}-`));
}

export function projectIdOf(page: Page): string {
  return decodeURIComponent(/\/p\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1] ?? "");
}

/** Creates an empty project through the form and waits for the editor. */
export async function createBlank(page: Page, base: string, title: string, waitForEngine = true): Promise<string> {
  await page.goto(`${base}/projects/new`);
  await page.getByLabel(/Project name/i).fill(title);
  await page.getByTestId("starter-option-blank").click();
  await page.getByRole("button", { name: /Create (empty )?project/i }).click();
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
  if (waitForEngine) await canvasOf(page).waitFor();
  return projectIdOf(page);
}

/** The canvas once its engine is there; before that it takes no drawing. */
export const canvasOf = (page: Page) => page.locator('[role="application"]:is([aria-label*="Design canvas"], [aria-label*="Płótno projektu"]):not([aria-busy])');

/** Draws with the tool on the given key, by mouse, from one canvas point to the other. */
export async function draw(page: Page, key: "f" | "r" | "o" | "t", from: [number, number], to: [number, number]): Promise<void> {
  const canvas = canvasOf(page);
  await canvas.focus();
  await page.keyboard.press(key);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + to[0], box.y + to[1], { steps: 5 });
  await page.mouse.up();
  // The text tool goes straight to writing; a text without a character makes no layer.
  if (key === "t") {
    await page.keyboard.type("Text");
    await page.keyboard.press("ControlOrMeta+Enter");
  }
}

/** Names of the layers in the tree, top row first. */
export async function layerNames(page: Page): Promise<string[]> {
  return page.getByRole("tree").getByRole("treeitem").evaluateAll((items) => items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!));
}

export async function until<T>(read: () => Promise<T>, ok: (value: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  let last = await read();
  while (!ok(last)) {
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(last)?.slice(0, 1500)}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    last = await read();
  }
  return last;
}

export interface StoredNode {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  children: string[];
  geometry: { x: number; y: number; width: number; height: number; rotation: number };
  [key: string]: unknown;
}
export interface StoredDocument {
  manifest: { title: string; revision: number; project_id: string; document_id: string; pages: Array<{ id: string; name: string; nodes: StoredNode[]; ordered_root_ids: string[] }> };
  [key: string]: unknown;
}

/** Every record of the app's database as stored; bytes are written as their length and SHA-256. */
export async function readDb(page: Page): Promise<Record<string, Array<Record<string, unknown>>>> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const out: Record<string, unknown[]> = {};
    for (const store of Array.from(db.objectStoreNames)) {
      out[store] = await new Promise((resolve, reject) => {
        const request = db.transaction(store).objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    db.close();
    const plain = async (value: unknown): Promise<unknown> => {
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
        const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        const digest = await crypto.subtle.digest("SHA-256", bytes.slice());
        return `${bytes.length}:${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      }
      if (Array.isArray(value)) return Promise.all(value.map(plain));
      if (value && typeof value === "object") {
        return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await plain(item)])));
      }
      return value;
    };
    return (await plain(out)) as Record<string, Array<Record<string, unknown>>>;
  }, DB_NAME);
}

export async function storedProject(page: Page, projectId: string): Promise<{ revision: number; document: StoredDocument }> {
  const row = (await readDb(page)).projects!.find((item) => item.projectId === projectId);
  if (!row) throw new Error(`no stored project ${projectId}`);
  return { revision: row.storageRevision as number, document: fromJson(row.documentJson as string) as unknown as StoredDocument };
}

/** The document as its JSON text says it: every id is a string, as in the attributes of the page. */
export async function storedJson(page: Page, projectId: string): Promise<{ revision: number; document: StoredDocument }> {
  const row = (await readDb(page)).projects!.find((item) => item.projectId === projectId);
  if (!row) throw new Error(`no stored project ${projectId}`);
  return { revision: row.storageRevision as number, document: JSON.parse(row.documentJson as string) as StoredDocument };
}

export const nodesOf = (document: StoredDocument): StoredNode[] => document.manifest.pages.flatMap((item) => item.nodes);

/** Waits until the last edit is in IndexedDB: the status bar says so and the save button is off. */
export async function saved(page: Page): Promise<void> {
  await page.locator(".lh-statusbar-save > span").filter({ hasText: /Saved locally/ }).first().waitFor();
}

/**
 * Waits until everything the last action did is stored. The app saves half a second after an edit, so a plain read
 * right after a key says "nothing changed" of every key: a check that something was refused reads after this.
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await saved(page);
}

/** `storedJson` once the last action is stored. */
export async function settledJson(page: Page, projectId: string): ReturnType<typeof storedJson> {
  await settled(page);
  return storedJson(page, projectId);
}

/** `storedProject` once the last action is stored. */
export async function settledProject(page: Page, projectId: string): ReturnType<typeof storedProject> {
  await settled(page);
  return storedProject(page, projectId);
}

/** Reads a downloaded file. `saveAs` waits for the file to be complete; `path()` can hand back a file still being written. */
export async function downloadOf(page: Page, click: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const target = path.join(os.tmpdir(), `layouthero-download-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
  await download.saveAs(target);
  try {
    return { name: download.suggestedFilename(), bytes: fs.readFileSync(target) };
  } finally {
    fs.rmSync(target, { force: true });
  }
}

/** Presses the button that makes the PNG files of all areas and waits until the browser has got every one of them. */
export async function takePictures(page: Page, card: Locator, count: number): Promise<void> {
  let got = 0;
  const all = page.waitForEvent("download", () => (got += 1) === count);
  await Promise.all([all, card.getByRole("button", { name: new RegExp(`^Download ${count} PNG files?$`) }).click()]);
}

/** The project file from the export menu of the editor, in either language. */
export function exportProject(page: Page): Promise<{ name: string; bytes: Buffer }> {
  return downloadOf(page, async () => {
    await page.locator(".lh-bar-export").click();
    await page.getByRole("menuitem", { name: /\(\.lhproj\)$/ }).click();
  });
}

const archiveInput = (page: Page) => page.getByLabel(".lhproj archive file");

/** Packs a document and PNG images into a .lhproj file. */
export async function pack(document: Document, images: Uint8Array[] = []): Promise<Buffer> {
  const assets: Record<string, Uint8Array> = {};
  const manifest: AssetManifest = { assets: {} };
  for (const bytes of images) {
    const sha256 = await sha256Hex(bytes);
    assets[sha256] = bytes;
    const size = Buffer.from(bytes.subarray(16, 24));
    manifest.assets[sha256] = { sha256, mime_type: "image/png", byte_size: bytes.byteLength, dimensions: { width: size.readUInt32BE(0), height: size.readUInt32BE(4) } };
  }
  const packed = await packArchive({ document, assets, manifest });
  if (!packed.ok) throw new Error(packed.errors.join("; "));
  return Buffer.from(packed.bytes!);
}

/** Opens the project list and gives the file to the app's own import. */
export async function chooseFile(page: Page, base: string, file: Buffer | string, name = "file.lhproj"): Promise<void> {
  await page.goto(`${base}/projects`);
  // The library sidebar is hidden by responsive CSS on a phone; its file input is still available.
  await page.getByTestId("library-trash").waitFor({ state: "attached" });
  await archiveInput(page).setInputFiles(typeof file === "string" ? file : { name, mimeType: "application/octet-stream", buffer: file });
}

/** Imports the file through the project list and waits for the editor; the new project's id. */
export async function importFile(page: Page, base: string, file: Buffer | string): Promise<string> {
  await chooseFile(page, base, file);
  await page.waitForURL(/\/p\/[^/]+\/design\//).catch(async (error) => {
    throw new Error(`not imported: ${(await page.locator("main").innerText()).slice(0, 800)}`, { cause: error });
  });
  await canvasOf(page).waitFor();
  // Nobody presses a layer that is not to be seen yet; the canvas says then that it is not ready.
  // An empty page has nothing to draw and never gets a picture: it is ready when it offers the first frame.
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"]), [data-testid="empty-canvas"]').first().waitFor();
  return projectIdOf(page);
}

/** The point of the page (for the mouse) at document coordinates. */
export async function pointAt(page: Page, x: number, y: number): Promise<[number, number]> {
  return (await pointsAt(page, [[x, y]]))[0]!;
}

async function pointsAt(page: Page, points: Array<[number, number]>): Promise<Array<[number, number]>> {
  const canvas = canvasOf(page);
  const [cx, cy, zoom] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
  const box = (await canvas.boundingBox())!;
  return points.map(([x, y]) => [box.x + (x - cx) * zoom, box.y + (y - cy) * zoom]);
}

/** Colours the user sees on the canvas at document points. */
export async function coloursAt(page: Page, points: Array<[number, number]>): Promise<number[][]> {
  const canvas = canvasOf(page);
  const box = (await canvas.boundingBox())!;
  const pixels = (await pointsAt(page, points)).map(([px, py]): [number, number] => [Math.round(px - box.x), Math.round(py - box.y)]);
  return coloursOf(page, await canvas.screenshot(), pixels);
}

/** Pixels of a PNG, decoded by the browser. */
export async function coloursOf(page: Page, png: Buffer, pixels: Array<[number, number]>): Promise<number[][]> {
  return page.evaluate(
    async ([data, at]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      return at.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3));
    },
    [png.toString("base64"), pixels] as const,
  );
}

export const close = (a: readonly number[], b: readonly number[], by = 4): boolean => a.every((value, index) => Math.abs(value - b[index]!) <= by);

/** Selects layers in the tree: a click, then Ctrl/Cmd-clicks. */
export async function select(page: Page, ...names: string[]): Promise<void> {
  for (const [index, name] of names.entries()) {
    await page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem", { name: new RegExp(`^${name},`) }).click(index === 0 ? {} : { modifiers: ["ControlOrMeta"] });
  }
}

/** Waits until the stored document answers yes. */
export async function storedWhen(page: Page, projectId: string, ok: (nodes: StoredNode[], document: StoredDocument) => boolean, what: string): Promise<StoredDocument> {
  const found = await until(async () => (await storedProject(page, projectId)).document, (document) => ok(nodesOf(document), document), what);
  return found;
}

/** {@link storedWhen} for a document read by {@link storedJson}. */
export async function storedJsonWhen(page: Page, projectId: string, ok: (nodes: StoredNode[], document: StoredDocument) => boolean, what: string): Promise<StoredDocument> {
  return until(async () => (await storedJson(page, projectId)).document, (document) => ok(nodesOf(document), document), what);
}

/**
 * The notes of the canvas that say a setting of the file does not change the drawing: none are expected of a
 * setting this version draws.
 */
export async function unknownSettings(page: Page): Promise<string> {
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  const notes = (await page.getByTestId("canvas-notes").allTextContents()).join(" ");
  return /UNSUPPORTED_FIELD|do not change the drawing/.test(notes) ? notes : "";
}

/** The error with the text that was on the screen, so that a failure in CI can be read. */
export async function withScreen(page: Page, error: unknown): Promise<unknown> {
  const screen = await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "");
  // LH_SHOTS=<folder> also keeps a picture of the moment it failed.
  if (process.env.LH_SHOTS) await page.screenshot({ path: path.join(process.env.LH_SHOTS, `failed-${Date.now()}.png`) }).catch(() => undefined);
  // A window over the page comes last in its text, which is cut: whether one was open is said on its own.
  const windows = await page
    .evaluate(() => [...window.document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], [role="menu"]')].map((element) => `${element.getAttribute("role") ?? "dialog"} ${element.getAttribute("aria-label") ?? (element as HTMLElement).innerText.trim().split("\n")[0] ?? ""}`))
    .catch(() => ["not known"]);
  if (error instanceof Error) error.message += `\nOpen windows and menus: ${windows.join(", ") || "none"}\nOn the screen: ${screen.replace(/\s+/g, " ").slice(0, 900)}`;
  return error;
}
