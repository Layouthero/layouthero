// The production build of the app served on loopback, for tests in a real browser.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { packArchive, sha256Hex, type AssetManifest, type Document } from "@layouthero/core";
import type { Page } from "playwright";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

async function buildApp(dist: string): Promise<void> {
  // The test runner sets NODE_ENV to "test", and Vite then packs the development build of React: slower, and not
  // what people get. SPEED_PROFILE (see gestures.speed.ts) keeps the names of the functions.
  const mode = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const readable = process.env.SPEED_PROFILE ? { minify: false as const } : {};
    await build({ root: webDir, configFile: path.join(webDir, "vite.config.ts"), logLevel: "silent", mode: "production", build: { outDir: dist, emptyOutDir: true, ...readable } });
  } finally {
    process.env.NODE_ENV = mode;
  }
}

export interface ServedApp {
  base: string;
  dist: string;
  close: () => Promise<void>;
}

export async function serveApp(built?: string): Promise<ServedApp> {
  // LH_DIST=<folder> serves a build that is there already, so that many runs share one.
  const ready = built ?? process.env.LH_DIST;
  const dist = ready ? path.resolve(ready) : fs.mkdtempSync(path.join(os.tmpdir(), "lh-browser-app-"));
  if (!ready) await buildApp(dist);
  const server = http.createServer((req, res) => {
    let file = path.join(dist, decodeURIComponent((req.url ?? "/").split("?")[0]!));
    if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, "index.html");
    res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    dist,
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      if (!ready) fs.rmSync(dist, { recursive: true, force: true });
    },
  };
}

/** Imports the document through the app's own file input; the new project's id. */
export async function importDocument(page: Page, base: string, document: Document, images: Array<{ mimeType: string; bytes: Uint8Array; width?: number; height?: number; license?: string; source?: string }> = []): Promise<string> {
  const assets: Record<string, Uint8Array> = {};
  const manifest: AssetManifest = { assets: {} };
  for (const { mimeType, bytes, width = 1, height = 1, ...rights } of images) {
    const sha256 = await sha256Hex(bytes);
    assets[sha256] = bytes;
    manifest.assets[sha256] = { sha256, mime_type: mimeType, byte_size: bytes.byteLength, dimensions: { width, height }, ...rights };
  }
  const packed = await packArchive({ document, assets, manifest });
  if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
  await page.goto(`${base}/projects`);
  await page.locator('input[type="file"][accept=".lhproj"]').setInputFiles({ name: "test.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(packed.bytes) });
  const opened = page.waitForURL(/\/p\/[^/]+\/design\//);
  await opened.catch(async (error) => {
    throw new Error(`the import did not open the project: ${(await page.locator("main").innerText()).slice(0, 1500)}`, { cause: error });
  });
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

/**
 * Closes the notice about storage, if it is up. It also closes by itself, so it is found and pressed in one step:
 * a click sent from here after a look can find it gone and wait until the test times out.
 */
export async function closeStorageNotice(page: Page): Promise<void> {
  await page.evaluate(() => document.querySelector<HTMLButtonElement>(".lh-storage-notice-close")?.click());
  await page.locator(".lh-storage-notice-close").waitFor({ state: "hidden" });
}

/** Deliver shows one part at a time: opens the one with this heading from the menu, as a person does. */
export async function openDeliverPart(page: Page, part: "export" | "diagnostics" | "preview" | "code" | "export-areas"): Promise<void> {
  const target = `deliver-${part}-heading`;
  const inRow = page.locator(`.lh-subnav-item[data-target="${target}"]`);
  await inRow.waitFor({ state: "attached" });
  // On a phone a name without room in the row is in the list at its end.
  if (await inRow.isVisible()) return inRow.click();
  await page.getByTestId("stage-subnav-more").click();
  await page.getByTestId(`stage-part-${target}`).click();
}
