/**
 * @vitest-environment node
 *
 * Stage 3 Plan/Review browser check (real headless Chromium, production build, real IndexedDB, real
 * WASM renderer, loopback only), one real document end to end:
 *   Plan: create frame from requirement (one undoable revision, linked, not twice)
 *     → state coverage follows the document (default state from the frame, "Empty" from a second
 *       frame named after the first and the state)
 *   Review: per-frame results are fresh → an approved AI proposal edits ONE frame → only that frame's
 *     result (and the page level) is stale, the other frame keeps its result → re-run → fresh
 *     → comparePreviewToRequest shows its result with the evidence it compared.
 * Screenshots (light + dark) go to an OS temp dir, or to docs/production-plan/evidence/stage3-plan-review
 * with STAGE3_PLAN_WRITE=1. Skips with a reason when WASM/Chromium/build are missing.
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
import type { Document } from "@layouthero/core";
import { startStub, type Stub } from "../test/aiStubServer.ts";
import { greenFrameOperations } from "../ai/aiTest.fixture.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT =
  process.env.STAGE3_PLAN_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence/stage3-plan-review")
    : fs.mkdtempSync(path.join(os.tmpdir(), "stage3-plan-review-"));
const PREFERENCES_KEY = "layouthero:preferences-v1";
/** The request context names the selected frame: `"selected_frames":["<id>"]`. */
const SELECTED_FRAME = /"selected_frames":\["([^"]+)"/;

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";
let stub: Stub | null = null;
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
    fs.mkdirSync(OUT, { recursive: true });
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage3-plan-dist-"));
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
    // Local model stub: proposes a green fill for the frame the request is about (its id is in the request context).
    stub = await startStub({
      propose: ({ prompt }) => {
        const id = SELECTED_FRAME.exec(prompt)?.[1];
        if (!id) throw new Error("no selected frame in the prompt");
        return {
          proposal_id: "stage3-stub",
          summary: "Zielona ramka",
          operations: greenFrameOperations({ manifest: { pages: [] }, tokens: [] } as unknown as Document, id),
        };
      },
    });
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await stub?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

async function newContext(): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL" });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  await context.addInitScript(
    ([key, profile]) => {
      const stored = JSON.parse(window.localStorage.getItem(key as string) ?? "{}");
      stored.aiProfiles = { profiles: [profile], activeId: (profile as { id: string }).id };
      window.localStorage.setItem(key as string, JSON.stringify(stored));
    },
    [PREFERENCES_KEY, stub!.profile] as const,
  );
  return context;
}

async function goToStage(page: Page, stage: "Plan" | "Design" | "Review"): Promise<void> {
  await page.getByRole("navigation", { name: "Etapy pracy" }).getByRole("link", { name: new RegExp(stage) }).click();
}

const text = async (page: Page, testId: string): Promise<string> =>
  ((await page.getByTestId(testId).textContent()) ?? "").replace(/\s+/g, " ").trim();

/** Row of the per-frame result list for the frame called exactly `name`. */
const scopeRow = (page: Page, name: string) =>
  page.getByTestId("quality-scope").filter({ has: page.locator(".lh-scope-name", { hasText: new RegExp(`^${name}$`) }) });

describe("Stage 3 Plan/Review: one real document, end to end", () => {
  it("create frame from requirement → coverage → one frame edited → only its result stale → re-run → compare", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await newContext();
    const page = await context.newPage();
    /** Screenshot of the panel under test (the app scrolls inside its own container, so no full-page capture). */
    const shot = async (name: string, testId: string) => {
      const panel = page.getByTestId(testId);
      await panel.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: path.join(OUT, `${name}.png`) });
    };
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("Stage 3 Plan Review");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);

      // ---- Plan: two requirements, one frame each, created from the requirement card ----------
      await goToStage(page, "Plan");
      await page.getByTestId("plan-mode-edit").click();
      for (const title of ["Koszyk", "Płatność"]) {
        await page.getByTestId("requirement-new-title").fill(title);
        await page.getByTestId("requirement-new-acceptance").fill(`${title} działa`);
        await page.getByTestId("requirement-add").click();
      }
      await page.getByTestId("requirement-title-req-2").waitFor();
      await page.getByTestId("plan-no-screens").waitFor(); // no screens yet: nothing is claimed as covered

      const create1 = page.getByTestId("create-frame-req-1");
      await create1.focus();
      await page.keyboard.press("Enter"); // keyboard only
      await page.getByTestId("requirement-frame-req-1").waitFor();
      expect(await text(page, "requirement-frame-req-1")).toBe("Ramka: Koszyk");
      expect(await page.getByTestId("create-frame-req-1").count()).toBe(0); // a second frame cannot be requested
      await page.getByTestId("create-frame-req-2").click();
      await page.getByTestId("requirement-frame-req-2").waitFor();
      expect(await text(page, "create-frame-notice")).toContain("Utworzono ramkę „Płatność”");

      // Coverage computed from the real document: each frame covers its default state only.
      await page.getByTestId("plan-state-coverage-summary").waitFor();
      expect(await text(page, "plan-state-coverage-summary")).toBe("Wymagane stany: 2 z 8, krytyczne: 2 z 2");
      expect(await page.getByTestId("plan-coverage-state-screen-1:default").getAttribute("data-covered")).toBe("true");
      expect(await page.getByTestId("plan-coverage-state-screen-1:empty").getAttribute("data-covered")).toBe("false");
      await shot("01-plan-after-create-light", "plan-state-coverage");

      // ---- Design: ONE frame per requirement in the document; add a second frame "Koszyk Pusto" --
      await goToStage(page, "Design");
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();
      await page.getByRole("tree", { name: "Warstwy" }).waitFor();
      const layerNames = async () =>
        page.getByRole("tree", { name: "Warstwy" }).getByRole("treeitem").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""));
      await expect.poll(layerNames).toEqual(expect.arrayContaining(["Koszyk, ramka", "Płatność, ramka"]));
      expect((await layerNames()).filter((name) => name.endsWith(", ramka")).length).toBe(2);
      await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
      await canvas.focus();
      await page.keyboard.press("Enter");
      await page.getByLabel("Nazwa", { exact: true }).fill("Koszyk Pusto");
      await expect.poll(layerNames).toContain("Koszyk Pusto, ramka");

      await goToStage(page, "Plan");
      await page.getByTestId("plan-state-coverage-summary").waitFor();
      await expect.poll(() => text(page, "plan-state-coverage-summary")).toBe("Wymagane stany: 3 z 8, krytyczne: 2 z 2");
      const emptyState = page.getByTestId("plan-coverage-state-screen-1:empty");
      expect(await emptyState.getAttribute("data-covered")).toBe("true");
      expect(await emptyState.textContent()).toContain("Pokazuje go ramka „Koszyk Pusto”");
      expect(await page.getByTestId("plan-coverage-state-screen-1:loading").getAttribute("data-covered")).toBe("false");
      expect(await page.getByTestId("plan-coverage-state-screen-2:empty").getAttribute("data-covered")).toBe("false"); // other screen unaffected
      await shot("02-plan-coverage-light", "plan-state-coverage");

      // ---- Review: every frame has its own result; an approved edit stales only that frame -------
      await goToStage(page, "Review");
      await page.getByTestId("quality-scopes").waitFor();
      for (const name of ["Koszyk", "Płatność", "Koszyk Pusto"]) {
        expect(await scopeRow(page, name).getAttribute("data-status"), name).toBe("fresh");
      }
      expect(await page.getByTestId("quality-stale").count()).toBe(0);
      await shot("03-review-fresh-light", "quality-audit");

      await page.getByTestId("ai-approval").locator("> details > summary").click();
      await page.getByTestId("ai-request").locator("> summary").click();
      await page.getByRole("button", { name: "Zaproponuj zmianę" }).click();
      await page.getByTestId("ai-proposal").waitFor({ timeout: 15_000 }).catch(async (error) => {
        const status = await page.getByTestId("ai-status").textContent().catch(() => "(no ai-status)");
        throw new Error(`no proposal: ${status} | stub requests: ${JSON.stringify(stub!.requests).slice(0, 800)} | ${String(error).slice(0, 80)}`);
      });
      await page.getByRole("button", { name: "Zatwierdź operację 1" }).click();
      await page.locator('[data-testid="op-status-0"][data-status="accepted"]').waitFor();

      await expect.poll(() => scopeRow(page, "Koszyk").getAttribute("data-status")).toBe("stale");
      expect(await scopeRow(page, "Płatność").getAttribute("data-status")).toBe("fresh");
      expect(await scopeRow(page, "Koszyk Pusto").getAttribute("data-status")).toBe("fresh");
      expect(await page.getByTestId("quality-stale").textContent()).toMatch(/Nieaktualne zakresy: \d+ z \d+/);
      await shot("04-review-one-frame-stale-light", "quality-audit");

      // Re-run only that frame (named button): it becomes fresh, the others were never touched.
      await page.getByRole("button", { name: "Uruchom ponownie audyt dla: Koszyk", exact: true }).click();
      await expect.poll(() => scopeRow(page, "Koszyk").getAttribute("data-status")).toBe("fresh");
      expect(await scopeRow(page, "Płatność").getAttribute("data-status")).toBe("fresh");
      // The page level (relations between frames) depends on every frame's own box, so it is stale until re-run too.
      const pageRow = page.locator('[data-testid="quality-scope"][data-scope^="page:"]');
      expect(await pageRow.getAttribute("data-status")).toBe("stale");
      expect(await page.getByTestId("quality-stale").count()).toBe(1);
      await pageRow.getByRole("button", { name: /^Uruchom ponownie audyt dla: / }).click();
      await expect.poll(() => page.getByTestId("quality-stale").count()).toBe(0); // everything fresh: report is current

      // ---- comparePreviewToRequest with its evidence ----------------------------------------------
      await page.getByTestId("context-preview").locator("> details > summary").click();
      await page.getByRole("button", { name: "Zezwól na kontekst" }).click();
      await expect.poll(() => text(page, "context-consent")).toContain("Zgoda ważna");
      await page.getByRole("button", { name: "Przygotuj żądanie" }).click();
      const compare = page.getByTestId("context-compare");
      await compare.waitFor();
      expect(await compare.getAttribute("data-ok")).toBe("true");
      expect(await text(page, "context-compare-result")).toBe("Podgląd zgadza się z żądaniem, które zostanie wysłane.");
      expect(await text(page, "context-compare-evidence")).toMatch(/^Porównano: wersja \d+ · pól \d+ · tekstów \d+ · miniatur \d+\.$/);
      await shot("05-review-compare-light", "context-preview");

      // ---- dark theme: the same states stay readable (status is text, not only colour) --------------
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
      await page.getByRole("button", { name: "Przełącz motyw" }).click();
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");
      const darkBackground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(darkBackground).not.toBe(await page.evaluate(() => "rgb(255, 255, 255)"));
      await page.getByTestId("quality-scopes").waitFor();
      expect(await scopeRow(page, "Koszyk").getAttribute("data-status")).toBe("fresh");
      await shot("06-review-dark", "quality-audit");
      await goToStage(page, "Plan");
      await page.getByTestId("plan-state-coverage").waitFor();
      await shot("07-plan-coverage-dark", "plan-state-coverage");

      fs.writeFileSync(
        path.join(OUT, "result.json"),
        JSON.stringify({ externalRequests, stubRequests: stub!.requests.length, darkBackground }, null, 2),
      );
    } finally {
      await context.close();
    }
    expect(externalRequests).toBe(0);
  }, 300_000);
});
