/**
 * @vitest-environment node
 *
 * Handoff in real headless Chromium (production build, loopback only, no network): Deliver exports
 * the bundle, the downloaded zip carries a valid hashed manifest, and the Inspect panel copies the
 * layer CSS to the real clipboard. Screenshots are written to the repository only with
 * STAGE3_HANDOFF_WRITE=1; failure shots go to an OS temp dir.
 */
import { openDeliverPart } from "../test/browserApp.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { makeNode, packFixture } from "../product/go14.browserFixtures";
import { readZip } from "../export/zip";
import { verifyBundleManifest, type BundleManifest } from "../export/bundleManifest";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WRITE = process.env.STAGE3_HANDOFF_WRITE === "1";
const EVIDENCE_DIR = WRITE ? path.join(repoDir, "docs/production-plan/evidence/stage3-handoff") : fs.mkdtempSync(path.join(os.tmpdir(), "stage3-handoff-browser-"));

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";
let externalRequests = 0;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage3-handoff-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html");
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});


/** Invented document: a card frame with a heading, bound to nothing secret. */
function handoffDocument(title: string): Document {
  const iso = "2026-12-21T12:00:00.000Z";
  const nodes: Node[] = [
    makeNode({
      id: parseId("card"), kind: "frame", name: "Karta", children: [parseId("head")],
      geometry: { x: 0, y: 0, width: 320, height: 180, rotation: 0 },
      paint: { kind: "solid", r: 240, g: 244, b: 255, a: 255 },
      layout: { kind: "column", gap: 8, padding: { top: 12, right: 12, bottom: 12, left: 12 }, align: "start" },
    }),
    makeNode({
      id: parseId("head"), kind: "text", name: "Nagłówek", parent_id: parseId("card"),
      geometry: { x: 12, y: 12, width: 240, height: 32, rotation: 0 },
      text: { characters: "Witaj w LayoutHero", font_size: 20, font_id: "inter-regular-4.0" },
      paint: { kind: "solid", r: 10, g: 10, b: 30, a: 255 },
    }),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-handoff"),
      project_id: parseId("proj-handoff"),
      title,
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Strona 1", nodes, ordered_root_ids: [parseId("card")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

async function openContext(width: number, colorScheme: "light" | "dark"): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width, height: 1000 }, locale: "pl-PL", colorScheme });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    if (host === "127.0.0.1" || host === "localhost") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

async function importProject(page: Page, title: string): Promise<string> {
  const bytes = await packFixture(handoffDocument(title));
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "handoff.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

async function shot(page: Page, name: string) {
  if (WRITE) await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`), fullPage: false });
}

async function failShot(page: Page, name: string) {
  await page.screenshot({ path: path.join(WRITE ? EVIDENCE_DIR : os.tmpdir(), `stage3-handoff-${name}.png`) }).catch(() => undefined);
}


describe("Deliver handoff in Chromium (M4-02.02, M4-02.03, M4-03.01, M4-05.01)", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`export bundle -> valid hashed manifest in the zip -> Inspect CSS copy (${scheme})`, async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
      }
      const context = await openContext(1280, scheme);
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(String(error)));
      try {
        const projectId = await importProject(page, `Handoff ${scheme}`);
        await page.goto(`${base}/p/${projectId}/deliver`);
        await page.getByTestId("export-files").waitFor();
        await page.getByTestId("export-files").locator(".lh-export-single > summary").click();
        const paths = await page.getByTestId("export-files").locator("[data-path]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-path")!));
        expect(paths).toContain("manifest.json");
        expect(paths.some((p) => p.endsWith("-web-bundle.zip"))).toBe(true);
        expect(paths.some((p) => p.endsWith("-react-project.zip"))).toBe(true);

        // Download the real zip and verify the manifest against the bytes inside it.
        const download = async (suffix: string): Promise<Uint8Array> => {
          const [event] = await Promise.all([
            page.waitForEvent("download"),
            page.getByRole("button", { name: new RegExp(`Pobierz .*${suffix}$`) }).click(),
          ]);
          const file = await event.path();
          return new Uint8Array(fs.readFileSync(file));
        };
        const entries = readZip(await download("-web-bundle.zip"));
        expect(entries.some((entry) => entry.path === "manifest.json")).toBe(false);
        expect(entries.some((entry) => entry.path.endsWith(".tsx"))).toBe(false);
        expect(entries.some((entry) => /^handoff-.*\.json$/.test(entry.path))).toBe(false);
        const manifest = JSON.parse(new TextDecoder().decode(await download("manifest.json"))) as BundleManifest;
        expect(manifest.schema).toBe("layouthero.bundle-manifest/1");
        expect(manifest.files.length).toBeGreaterThanOrEqual(3);
        expect(verifyBundleManifest(manifest, entries)).toEqual({ ok: true, problems: [] });
        expect(JSON.stringify(manifest)).not.toMatch(/generatedAt|\/home\//);
        const project = readZip(await download("-react-project.zip")).map((entry) => entry.path);
        expect(project).toEqual(expect.arrayContaining(["package.json", "src/main.tsx", "src/App.tsx", "README.md"]));

        // Inspect: pick a layer, copy its CSS to the real clipboard.
        await openDeliverPart(page, "code");
        await page.getByTestId("code-layer-select").selectOption({ label: "Nagłówek" });
        // Files are written with rgb(); the code view starts with HEX, so the same writing is chosen to compare them. Only the space after a comma in it differs.
        await page.getByTestId("code-color-select").selectOption("rgb");
        const shown = await page.getByTestId("inspect-css-code").innerText();
        expect(shown).toContain(".lh-head {");
        await page.getByTestId("inspect-css-copy").click();
        await page.waitForFunction(() => document.querySelector('[data-testid="inspect-css-status"]')?.textContent?.includes("Skopiowano"));
        const clipboard = await page.evaluate(() => navigator.clipboard.readText());
        expect(clipboard.trim()).toBe(shown.trim());
        // The copied rule is exactly what the downloaded stylesheet of the page contains; the React file has its own beside it.
        const css = new TextDecoder().decode(entries.find((entry) => entry.path.endsWith(".css") && !entry.path.startsWith("Document-"))!.bytes);
        const tight = (text: string) => text.replace(/, (?=\d)/g, ",");
        expect(tight(css)).toContain(tight(clipboard));
        await page.getByTestId("inspect-css").scrollIntoViewIfNeeded();
        await shot(page, `inspect-css-${scheme}`);
        expect(problems).toEqual([]);
        expect(externalRequests).toBe(0);
      } catch (error) {
        await failShot(page, `flow-failure-${scheme}`);
        throw error;
      } finally {
        await context.close();
      }
    }, 180_000);
  }
});
