// Shared start for the browser regressions: the real production build (app, engine WASM and service
// worker) on a loopback server, and a headless browser. Locally a missing prerequisite skips the
// test with a reason; in CI it fails, so a regression cannot pass by not running.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import type { Page } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
export const webDir = path.resolve(here, "../..");
export const repoDir = path.resolve(webDir, "../..");
export const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

export interface BuiltApp {
  url: string;
  close(): Promise<void>;
}

export function requireInCi(reason: string): void {
  if (process.env.CI) throw new Error(`browser regression cannot run: ${reason}`);
  console.warn(`browser regression skipped: ${reason}`);
}

export async function startBuiltApp(): Promise<BuiltApp> {
  if (!fs.existsSync(wasmPath)) throw new Error("missing lh_adapter.wasm (pnpm run test:artifacts)");
  const distDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-built-app-"));
  await build({
    root: webDir,
    configFile: path.join(webDir, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: distDir, emptyOutDir: true },
  });
  const server = http.createServer((req, res) => {
    const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
    let file = path.join(distDir, requested);
    if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(distDir, "index.html");
    }
    res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
    res.setHeader("cache-control", "no-store");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(distDir, { recursive: true, force: true });
    },
  };
}

/** New project through the UI; ends on the Design route with the canvas ready. */
export async function createProject(page: Page, base: string, title: string): Promise<{ projectId: string; designUrl: string }> {
  await page.goto(`${base}/projects`);
  await page.getByRole("link", { name: "Utwórz projekt" }).click();
  await page.getByLabel("Nazwa projektu").fill(title);
  await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+$/);
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
  const designUrl = page.url();
  return { designUrl, projectId: decodeURIComponent(new URL(designUrl).pathname.split("/")[2]!) };
}

/** A frame drawn with the keyboard, saved locally. */
export async function addFrame(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
  await page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
  await page.keyboard.press("Enter");
  await page.getByRole("treeitem", { name: /^(Ramka|Frame) 1, / }).waitFor();
  await page.getByText("Zapisano lokalnie", { exact: true }).waitFor();
}
