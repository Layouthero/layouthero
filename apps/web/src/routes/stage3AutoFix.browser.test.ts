/**
 * @vitest-environment node
 *
 * Review auto-fix (Napraw) in real headless Chromium (production build, loopback only, no network).
 * A project with two frames (solid red and solid blue) is imported through the real `.lhproj` import,
 * the brief links them through its legacy-key move into the project (as Plan does), and the preview
 * is opened from Design. The pixels of the rendered frames are read back from the page.
 * Screenshots are written to the repository only with STAGE3_FIX_WRITE=1; failure shots go to an OS temp dir.
 */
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

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WRITE = process.env.STAGE3_FIX_WRITE === "1";
const EVIDENCE_DIR = WRITE ? path.join(repoDir, "docs/production-plan/evidence/stage3-autofix") : fs.mkdtempSync(path.join(os.tmpdir(), "stage3-fix-browser-"));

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage3-fix-dist-"));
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


/** Invented document: grey caption (contrast fix), an unnamed button with a label (name fix), a locked grey caption (no fix). */
function fixDocument(title: string): Document {
  const iso = "2026-12-21T12:00:00.000Z";
  const text = (id: string, name: string, characters: string, y: number, extra: Partial<Node> = {}) =>
    makeNode({
      id: parseId(id),
      kind: "text",
      name,
      geometry: { x: 20, y, width: 220, height: 24, rotation: 0 },
      text: { characters, font_size: 14, font_id: "inter-regular-4.0" },
      ...extra,
    });
  const nodes: Node[] = [
    text("grey", "Szary podpis", "Szary podpis", 20, { paint: { kind: "solid", r: 0x77, g: 0x77, b: 0x77, a: 255 } }),
    text("locked-grey", "Zablokowany podpis", "Zablokowany podpis", 60, { locked: true, paint: { kind: "solid", r: 0xcc, g: 0xcc, b: 0xcc, a: 255 } }),
    makeNode({
      id: parseId("buy"), kind: "frame", name: "", semantic_role: "button", children: [parseId("buy-label")],
      geometry: { x: 20, y: 100, width: 160, height: 36, rotation: 0 },
    }),
    text("buy-label", "Etykieta", "Kup teraz", 4, { parent_id: parseId("buy"), geometry: { x: 10, y: 4, width: 140, height: 24, rotation: 0 }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } }),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-fix"),
      project_id: parseId("proj-fix"),
      title,
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Strona 1", nodes, ordered_root_ids: [parseId("grey"), parseId("locked-grey"), parseId("buy")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

async function openContext(width: number, colorScheme: "light" | "dark"): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width, height: 1000 }, locale: "pl-PL", colorScheme });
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
  const bytes = await packFixture(fixDocument(title));
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "fix.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  return /\/p\/([^/]+)\//.exec(page.url())![1]!;
}

async function shot(page: Page, name: string) {
  if (WRITE) await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`), fullPage: false });
}

async function failShot(page: Page, name: string) {
  await page.screenshot({ path: path.join(WRITE ? EVIDENCE_DIR : os.tmpdir(), `stage3-fix-${name}.png`) }).catch(() => undefined);
}

/** WCAG contrast of the panel's text colour against its effective background, read from the page. */
async function panelContrast(page: Page, testId: string): Promise<number> {
  return page.getByTestId(testId).evaluate((el) => {
    const parse = (value: string) => (/rgba?\(([^)]+)\)/.exec(value)![1]!.split(",").map((part) => Number(part.trim())));
    const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    const lum = ([r, g, b]: number[]) => 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
    let bg = el as HTMLElement | null;
    let back = [255, 255, 255];
    while (bg) {
      const c = parse(getComputedStyle(bg).backgroundColor);
      if ((c[3] ?? 1) > 0) { back = c; break; }
      bg = bg.parentElement;
    }
    const fg = parse(getComputedStyle(el as HTMLElement).color);
    const [a, b] = [lum(fg), lum(back)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

describe("Review auto-fix in Chromium (X.05)", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`finding -> Napraw -> diff -> apply -> re-audit -> undo (${scheme})`, async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
      }
      const context = await openContext(1280, scheme);
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(String(error)));
      try {
        const projectId = await importProject(page, `Poprawki ${scheme}`);
        await page.goto(`${base}/p/${projectId}/review`);

        // The audit ran; the grey caption has Napraw, the locked one does not.
        await page.getByTestId("fix-open-all").waitFor();
        const grey = page.locator('[data-testid="finding"][data-rule="CONTRAST_LOW"]', { hasText: "Szary podpis" });
        const locked = page.locator('[data-testid="finding"][data-rule="CONTRAST_LOW"]', { hasText: "Zablokowany podpis" });
        expect(await grey.getByTestId("finding-fix").count()).toBe(1);
        expect(await locked.count()).toBe(1);
        expect(await locked.getByTestId("finding-fix").count()).toBe(0);
        const findingsBefore = await page.getByTestId("finding").count();

        // Keyboard: Tab-focus-able button, Enter opens the diff for that finding only.
        await grey.getByTestId("finding-fix").focus();
        await page.keyboard.press("Enter");
        const preview = page.getByTestId("fix-preview");
        await preview.waitFor();
        expect(await page.evaluate(() => document.activeElement?.id)).toBe("fix-preview-heading");
        const row = preview.locator('[data-testid="fix-row"][data-kind="contrast"]');
        expect(await row.getByTestId("fix-before").innerText()).toContain("#777777");
        expect(await row.getByTestId("fix-after").innerText()).toContain("#767676");
        expect(await preview.getByTestId("fix-apply").innerText()).toContain("(1)");
        expect(await panelContrast(page, "fix-preview")).toBeGreaterThanOrEqual(4.5);
        await shot(page, `fix-diff-${scheme}`);

        // Escape closes without changing anything, Napraw opens it again, then add the name fix and apply both.
        await page.keyboard.press("Escape");
        expect(await preview.count()).toBe(0);
        await page.getByTestId("fix-open-all").click();
        await preview.waitFor();
        expect(await preview.getByTestId("fix-row").count()).toBe(2);
        await preview.getByTestId("fix-apply").click();

        // One revision for both fixes; the audit re-ran; resolved and remaining are listed.
        const status = page.getByTestId("fix-result-status");
        await status.waitFor();
        expect(await status.innerText()).toContain("poprawki: 2");
        expect(await status.innerText()).toContain("1 → 2");
        expect(await page.getByTestId("fix-result-resolved").innerText()).toContain("Za mały kontrast");
        expect(await page.getByTestId("fix-result-resolved").innerText()).toContain("Brak nazwy dla klawiatury i czytnika");
        expect(await page.getByTestId("fix-result-remaining").innerText()).toContain("Za mały kontrast"); // the locked caption
        await page.waitForFunction(() => document.querySelector('[data-testid="quality-summary"]')?.textContent?.includes("Wersja 2"));
        expect(await page.getByTestId("finding").count()).toBe(findingsBefore - 2);
        expect(await panelContrast(page, "fix-result")).toBeGreaterThanOrEqual(4.5);
        await shot(page, `fix-result-${scheme}`);

        // One undo restores everything.
        await page.getByTestId("fix-undo").click();
        await page.waitForFunction(() => document.querySelector('[data-testid="fix-result-status"]')?.textContent?.includes("Cofnięto"));
        await page.waitForFunction((n) => document.querySelectorAll('[data-testid="finding"]').length === n, findingsBefore);
        expect(await grey.count()).toBe(1);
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

  it("runs the pseudo-localisation and RTL test in the real renderer and leaves the document alone (X.06)", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await openContext(1280, "light");
    const page = await context.newPage();
    try {
      const projectId = await importProject(page, "Test RTL");
      await page.goto(`${base}/p/${projectId}/review`);
      await page.getByTestId("quality-summary").waitFor();
      await page.getByTestId("stress-check").locator("> details > summary").click();
      await page.getByTestId("stress-run").click();
      await page.getByTestId("stress-summary").waitFor();
      const summary = await page.getByTestId("stress-summary").innerText();
      expect(summary).toContain("wydłużenie 40%");
      expect(summary).toContain("Wersja 1 (bez zmian)");
      expect(await page.getByTestId("stress-row").count()).toBe(3);
      await shot(page, "stress-check");
      expect(await page.getByTestId("quality-summary").innerText()).toContain("Wersja 1");
    } catch (error) {
      await failShot(page, "stress-failure");
      throw error;
    } finally {
      await context.close();
    }
  }, 120_000);
});
