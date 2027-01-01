/**
 * @vitest-environment node
 *
 * GO14 browser evidence: drives the production build of the web app in real
 * headless Chromium (Playwright) for 29 `partial` routes: 04, 06, 11, 12, 18-21
 * (first slice, additionally at widths 320 and 768) and 07, 08, 09, 16, 17, 22-25,
 * 28, 29, 31, 34, 43, 44, 47, 48, 50, 56, 59, 64 (second slice). Widths 390 and 1440
 * (plus 320/768 for the first slice) in the light and dark UI theme.
 *
 * Per route and context it (a) performs the same entry action as the jsdom
 * probe in go14.test.tsx, (b) asserts the real change in the real DOM and in
 * IndexedDB-backed reload, (c) checks that Tab reaches the main control and
 * that the focus indicator is really painted, and (d) takes a screenshot.
 * A keyboard-only case re-runs the main flow of several routes with no pointer
 * event at all (asserted by a capture-phase listener).
 *
 * Content the jsdom probes inject as fixtures (text, vector, token, component and
 * proposal documents) is imported through the real `.lhproj` import on /projects.
 * Dev filters: GO14_ROUTES=07,08 GO14_WIDTHS=1440 GO14_THEMES=light (skips the
 * completeness assertions).
 *
 * Nothing here changes route statuses: route-matrix.json stays computed by
 * go14.test.tsx. This is supplementary evidence; human visual review stays OPEN.
 *
 * Skips with a reason when the WASM artifact, the production build or Chromium
 * is unavailable. The app is built into a temp dir with the repo's vite config
 * and served from 127.0.0.1 on a random port; every non-loopback request is
 * aborted and counted (must stay 0). Data is invented.
 *
 * Screenshots/results are written to docs/production-plan/evidence/GO14/browser
 * only with GO14_BROWSER_WRITE=1; otherwise to an OS temp dir.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fromProjectMenu, projectMenuButton } from "../test/designBarPage.ts";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { makeDsDoc } from "../canvas/dsUi.fixture";
import { makeComponentLibraryDocument, makeDocument, makeProposalDocument, makeTokenDocument, makeTwoFrameDocument, makeVectorDocument, packFixture } from "./go14.browserFixtures";
import { playBrief } from "../play/playFixture.test.util";
import { createStarterBrief, type Document } from "@layouthero/core";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright";

import { startStub, type Stub } from "../test/aiStubServer.ts";
import { greenFrameOperations } from "../ai/aiTest.fixture.ts";
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const WRITE = process.env.GO14_BROWSER_WRITE === "1";
const EVIDENCE_DIR = WRITE
  ? path.join(repoDir, "docs/production-plan/evidence/GO14/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "go14-browser-"));

const PREFERENCES_KEY = "layouthero:preferences-v1";
const CORE_WIDTHS = [390, 1440] as const;
const EXTRA_WIDTHS = [320, 768] as const;
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];
const FILTER_ROUTES = process.env.GO14_ROUTES?.split(",").map((value) => value.trim());
const FILTER_WIDTHS = process.env.GO14_WIDTHS?.split(",").map(Number);
const FILTER_THEMES = process.env.GO14_THEMES?.split(",").map((value) => value.trim());
const FILTERED = Boolean(FILTER_ROUTES || FILTER_WIDTHS || FILTER_THEMES);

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

function serve(dir: string): Promise<http.Server> {
  const instance = http.createServer((req, res) => {
    const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
    let file = path.join(dir, requested);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      file = path.join(dir, "index.html"); // SPA fallback
    }
    res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => instance.listen(0, "127.0.0.1", () => resolve(instance)));
}

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = `missing ${path.relative(repoDir, wasmPath)} (cargo build --release -p lh-adapter --target wasm32-unknown-unknown)`;
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "go14-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    if (!fs.existsSync(path.join(distDir, "index.html"))) throw new Error("build produced no index.html");
    server = await serve(distDir);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 120_000);

const stubsToClose: Stub[] = [];

afterAll(async () => {
  await Promise.all(stubsToClose.map((stub) => stub.close()));
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

// --- helpers -----------------------------------------------------------------

interface FocusReport {
  tabsToReach: number;
  focusVisible: boolean;
  outline: string;
}

interface RouteRecord {
  route: string;
  width: number;
  theme: Theme;
  focus: FocusReport;
  observed: string[];
  screenshot: string;
}

const records: RouteRecord[] = [];
const bodyBackground: Record<string, string> = {};
/** Real defects the browser run observed (deduplicated); written to results.json and listed in the README. */
const findings = new Set<string>();

/** Presses Tab from the document start until `target` is the active element. */
async function tabTo(page: Page, target: Locator, max = 160): Promise<FocusReport> {
  await target.waitFor({ state: "attached" });
  const handle = await target.elementHandle();
  if (!handle) throw new Error("tabTo: target has no element");
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.scrollTo(0, 0);
  });
  for (let tabs = 1; tabs <= max; tabs += 1) {
    await page.keyboard.press("Tab");
    const reached = await page.evaluate((el) => document.activeElement === el, handle);
    if (reached) {
      const style = await page.evaluate((el) => {
        // A tree keeps the focus itself and paints it on the active row.
        const active = (el as Element).getAttribute("aria-activedescendant");
        const css = getComputedStyle((active && document.getElementById(active)) || (el as Element));
        return {
          visible: (el as Element).matches(":focus-visible"),
          outline: `${css.outlineStyle} ${css.outlineWidth} ${css.outlineColor}`,
          width: parseFloat(css.outlineWidth),
          style: css.outlineStyle,
          shadow: css.boxShadow,
        };
      }, handle);
      const painted = style.style !== "none" && style.width > 0;
      return {
        tabsToReach: tabs,
        focusVisible: style.visible && (painted || style.shadow !== "none"),
        outline: painted ? style.outline : `box-shadow ${style.shadow}`,
      };
    }
  }
  throw new Error(`Tab never reached target within ${max} presses`);
}

async function newContext(width: number, theme: Theme, touch = false): Promise<BrowserContext> {
  const height = width === 1440 ? 800 : width === 768 ? 1024 : width === 390 ? 844 : 640;
  const context = await browser!.newContext({
    viewport: { width, height },
    colorScheme: theme,
    locale: "pl-PL",
    // Emulated touch screen: `(pointer: coarse)` matches, so the 44 px touch-target rules apply.
    ...(touch ? { hasTouch: true, isMobile: true } : {}),
  });
  // Four Chromium contexts share the machine with other workspaces; page loads and
  // actionability checks can take far longer than Playwright's 30 s default when it is
  // loaded. These are ceilings on real browser work: a missing element still fails.
  const ceiling = Number(process.env.GO14_DEV_TIMEOUT) || 120_000; // GO14_DEV_TIMEOUT only shortens failing dev runs
  context.setDefaultTimeout(ceiling);
  context.setDefaultNavigationTimeout(ceiling);
  await context.addInitScript(
    ([key, value]) => window.localStorage.setItem(key!, value!),
    [PREFERENCES_KEY, JSON.stringify({ theme, density: "comfortable" })] as const,
  );
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

const HAS_FFMPEG = WRITE && spawnSync("ffmpeg", ["-version"]).status === 0;

/** Committed screenshots are palette-reduced (96 colours) when ffmpeg is available: evidence, not pixel baselines; about 2.4x smaller. */
function shrink(file: string): void {
  if (!HAS_FFMPEG) return;
  const tmp = `${file}.tmp.png`;
  const result = spawnSync("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", "split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none", tmp]);
  if (result.status === 0 && fs.statSync(tmp).size < fs.statSync(file).size) fs.renameSync(tmp, file);
  else fs.rmSync(tmp, { force: true });
}

async function shot(page: Page, route: string, width: number, theme: Theme): Promise<string> {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const name = `${route}-${width}-${theme}.png`;
  await page.screenshot({ path: path.join(EVIDENCE_DIR, name), type: "png" });
  shrink(path.join(EVIDENCE_DIR, name));
  return name;
}

/**
 * Retrying assertions. vitest's expect.poll is not usable here because the four
 * browser contexts run concurrently inside one test.
 */
function poll<T>(read: () => Promise<T> | T, timeoutMs = 10_000) {
  const until = (check: (value: T) => boolean, expected: string) => async (): Promise<void> => {
    const deadline = Date.now() + timeoutMs;
    let last: unknown;
    for (;;) {
      try {
        last = await read();
        if (check(last as T)) return;
      } catch (error) {
        last = error;
      }
      if (Date.now() > deadline) {
        throw new Error(`poll timed out waiting for ${expected}; last value: ${typeof last === "string" ? last.slice(0, 300) : JSON.stringify(last)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  return {
    toBe: (value: T) => until((v) => v === value, `value ${JSON.stringify(value)}`)(),
    toBeGreaterThan: (value: number) => until((v) => (v as number) > value, `> ${value}`)(),
    toContain: (value: string) => until((v) => (v as unknown as string[]).includes(value), `array containing ${JSON.stringify(value)}`)(),
    toMatch: (pattern: RegExp) => until((v) => pattern.test(String(v)), String(pattern))(),
    notToBe: (value: T) => until((v) => v !== value, `value other than ${JSON.stringify(value)}`)(),
  };
}

async function expectText(locator: Locator, needle: string | RegExp): Promise<void> {
  const pattern = needle instanceof RegExp ? needle : new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  await poll(async () => (await locator.first().textContent({ timeout: 100 }).catch(() => null)) ?? "").toMatch(pattern);
}

async function createProject(page: Page, name: string, starter: "blank" | "example-landing"): Promise<string> {
  await page.goto(`${base}/projects/new`);
  await page.getByLabel(/Nazwa projektu/i).fill(name);
  await page.getByTestId(`starter-option-${starter}`).click();
  await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/); // UX01: create opens Design, not Plan
  return page.url().match(/\/p\/([^/]+)/)![1]!;
}

async function openDesign(page: Page, projectId: string): Promise<void> {
  await page.goto(`${base}/p/${projectId}/plan`);
  const href = await page.locator(`a[href^="/p/${projectId}/design/"]`).first().getAttribute("href");
  await page.goto(`${base}${href}`);
  await canvasOf(page).waitFor();
  await page.getByRole("button", { name: "Ramka (F)", exact: true }).waitFor();
}

const canvasOf = (page: Page): Locator => page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
const treeItems = (page: Page): Locator => page.getByRole("treeitem");

/** Below 1000px the Layers/Inspector panels live in modal drawers opened by toolbar buttons. */
const isNarrow = (page: Page): boolean => (page.viewportSize()?.width ?? 9999) < 1000;

async function openPanel(page: Page, name: "Layers" | "Inspector"): Promise<void> {
  if (!isNarrow(page)) return;
  const label = name === "Layers" ? "Warstwy" : "Inspektor"; // Polish button names
  await page.locator(".lh-design-panel-controls").getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("dialog").waitFor();
}

/** Drawer close-button clicks that were blocked by another element (regression: header covered the drawer at 390px). Must stay empty. */
const closeFallbacks: string[] = [];

async function closePanel(page: Page): Promise<void> {
  if (!isNarrow(page) || (await page.getByRole("dialog").count()) === 0) return;
  const dialog = page.getByRole("dialog");
  const closeButton = dialog.getByRole("button", { name: /^Zamknij: / });
  try {
    // Real pointer click: Playwright fails when another element intercepts it. No Escape fallback.
    // Playwright retries until the button is unobstructed, so a permanently covered button still fails;
    // the ceiling only has to outlast drawer animation + stability checks on a loaded machine.
    await closeButton.click({ timeout: 60_000 });
  } catch (error) {
    const label = (await dialog.getAttribute("aria-label")) ?? "drawer";
    closeFallbacks.push(`${label}@${page.viewportSize()?.width}: close button not clickable`);
    throw error;
  }
  await dialog.waitFor({ state: "detached" });
}

/** The visible Inspector: the drawer when narrow, the side panel otherwise (the other copy is display:none). */
/** Opens the closed section of the inspector that holds the field. */
async function openSectionOf(scope: Locator, label: string): Promise<void> {
  const section = scope.locator("details").filter({ has: scope.page().getByLabel(label) }).last();
  if (!(await section.evaluate((el) => (el as HTMLDetailsElement).open))) await section.locator("> summary").click();
}
const inspectorOf = (page: Page): Locator => page.locator(isNarrow(page) ? '[role="dialog"]' : 'aside[aria-label="Inspektor"]');

const mainText = async (page: Page): Promise<string> => (await page.getByRole("main").textContent()) ?? "";
const revisionNumber = async (page: Page): Promise<number> => Number((await mainText(page)).match(/Wersja (\d+)/)?.[1] ?? 0);

async function addFrame(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
  await canvasOf(page).focus();
  await page.keyboard.press("Enter");
}

// --- helpers for the second slice ----------------------------------------------

let importCounter = 0;

/**
 * Imports an invented fixture document through the real `.lhproj` import on /projects; returns the new project id.
 * Every import gets a unique title, because the contexts of a group share one IndexedDB across scenarios.
 */
async function importFixture(page: Page, key: string, document: Document): Promise<string> {
  importCounter += 1;
  const title = `GO14 ${key} import ${importCounter}.`; // trailing dot: "import 1." is not a substring of "import 10."
  const bytes = await packFixture({ ...document, manifest: { ...document.manifest, title } });
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: `${key}.lhproj`, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  // D36: a clean import opens the project in Design instead of staying on the list.
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  return new URL(page.url()).pathname.match(/\/p\/([^/]+)/)![1]!;
}

/** Autosave debounce is 500 ms; waits until the editor reports the last edit as saved to IndexedDB. */
async function settleSave(page: Page): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 800));
  await poll(async () => (await page.locator("body").textContent()) ?? "").toMatch(/Zapisano lokalnie/);
  await poll(async () => /Niezapisane zmiany/.test((await page.locator("body").textContent()) ?? "")).toBe(false);
}

const openLibraryScope = (page: Page): Locator => page.getByTestId("library-panel");

/** Library lives in the left tab (wide) or in a modal drawer (narrow). */
async function openLibrary(page: Page, section?: "Colors" | "Components"): Promise<void> {
  if (isNarrow(page)) {
    await page.locator(".lh-design-panel-controls").getByRole("button", { name: "Biblioteka", exact: true }).click();
    await page.getByRole("dialog").waitFor();
  } else {
    await page.getByRole("tab", { name: "Biblioteka", exact: true }).click();
  }
  await openLibraryScope(page).waitFor();
  if (section) await openLibraryScope(page).getByTestId("library-section").selectOption(({ Colors: "colors", Components: "components" } as const)[section]);
}

/** Back to the layer tree after openLibrary (narrow: closes the Library drawer and opens Layers). */
async function showLayers(page: Page): Promise<void> {
  if (isNarrow(page)) {
    await closePanel(page);
    await openPanel(page, "Layers");
  } else {
    await page.getByRole("tab", { name: "Warstwy", exact: true }).click();
  }
}

async function selectTreeItem(page: Page, name: RegExp): Promise<void> {
  await openPanelIfNarrow(page, "Layers");
  const item = page.getByRole("treeitem", { name }).first();
  await item.waitFor();
  await item.click();
  await closePanel(page);
}

async function openPanelIfNarrow(page: Page, name: "Layers" | "Inspector"): Promise<void> {
  if (isNarrow(page) && (await page.getByRole("dialog").count()) === 0) await openPanel(page, name);
}

async function openDesignFor(page: Page, key: string, document: Document): Promise<string> {
  const id = await importFixture(page, key, document);
  await openDesign(page, id);
  return id;
}

/** Counts pointer events (any pointer, any button) the page receives. Keyboard activation produces none. */
async function installPointerCounter(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const w = window as unknown as { __pointerEvents: number };
    w.__pointerEvents = 0;
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "touchstart"]) {
      window.addEventListener(type, () => (w.__pointerEvents += 1), true);
    }
  });
}
const pointerEvents = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __pointerEvents?: number }).__pointerEvents ?? 0);

/** Tab forward from the current focus until `target` is active (one retry from the document start). */
/**
 * New projects start with an empty brief (D20). Brief scenarios that probe editing and issue
 * detection seed the sample brief explicitly, the way an existing project that kept it would.
 */
async function seedStarterBrief(
  page: Page,
  projectId: string,
  title: string,
  mutate?: (brief: ReturnType<typeof createStarterBrief>) => void,
): Promise<void> {
  const brief = createStarterBrief(title);
  mutate?.(brief);
  // D21: the brief lives in the project. A key written here is moved into IndexedDB the first time
  // Plan opens for this project, so it must be seeded before that first visit.
  await page.evaluate(
    ([key, json]) => window.localStorage.setItem(key, json),
    [`layouthero.brief.${projectId}`, JSON.stringify(brief)] as const,
  );
}

/** Opens the menu whose button has the focus and chooses a command, with keys only. */
async function chooseWithKeys(page: Page, name: string): Promise<void> {
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name, exact: true });
  for (let i = 0; i < 12 && !(await item.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
}

async function tabForward(page: Page, target: Locator, max = 200): Promise<number> {
  await target.waitFor({ state: "attached" });
  const handle = await target.elementHandle();
  if (!handle) throw new Error("tabForward: target has no element");
  let presses = 0;
  for (let round = 0; round < 2; round += 1) {
    for (let index = 0; index < (round === 0 ? 60 : max); index += 1) {
      if (await page.evaluate((el) => document.activeElement === el, handle)) return presses;
      await page.keyboard.press("Tab");
      presses += 1;
    }
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      window.scrollTo(0, 0);
    });
  }
  throw new Error(`tabForward: target not reached within ${presses} presses`);
}

/** Moves a native select to the option with `value` using the keyboard only (focus via Tab, then the arrows or the first letters). */
async function selectWithKeyboard(page: Page, select: Locator, value: string): Promise<void> {
  await tabForward(page, select);
  const options = await select.evaluate((el) => [...(el as HTMLSelectElement).options].map((option) => option.value));
  const target = options.indexOf(value);
  if (target < 0) throw new Error(`option value ${value} not in ${JSON.stringify(options)}`);
  const current = () => select.evaluate((el) => (el as HTMLSelectElement).value);
  for (let guard = 0; guard < options.length + 3 && (await current()) !== value; guard += 1) {
    // A dialog may pull focus back to its first field after the Tab landed here; re-tab to the select if so.
    if (!(await select.evaluate((el) => el === document.activeElement))) {
      await tabForward(page, select);
      continue;
    }
    // An arrow opens the list of a select on a Mac, where the test cannot reach it; the first letters choose there.
    if (process.platform === "darwin") {
      const label = await select.evaluate((el, index) => (el as HTMLSelectElement).options[index]!.text, target);
      // Only keys that every keyboard has: "–" would be inserted as text, and it lands in the last text field.
      await page.keyboard.type(/^[ -~]*/.exec(label.slice(0, -1))![0]);
      await page.waitForTimeout(1200);
    } else await page.keyboard.press(options.indexOf(await current()) < target ? "ArrowDown" : "ArrowUp");
  }
  expect(await current()).toBe(value);
}

// --- per-route scenarios -----------------------------------------------------

type Scenario = (ctx: { page: Page; width: number; theme: Theme }) => Promise<{ focus: FocusReport; observed: string[]; screenshot: string }>;

/** The page width chosen in Design: a row of buttons; on a phone one list. */
async function chosenWidth(page: Page): Promise<string> {
  const list = page.getByRole("combobox", { name: "Szerokość podglądu" });
  if ((await list.count()) > 0) return (await list.locator("option:checked").innerText()).replace(" px", "");
  return page.getByRole("group", { name: "Szerokość podglądu" }).locator("[aria-pressed=true]").first().innerText();
}

const scenarios: Record<string, Scenario> = {
  // 04 First project: /projects/new → project persisted with the chosen starter.
  "04": async ({ page, width, theme }) => {
    await page.goto(`${base}/projects/new`);
    await page.getByRole("heading", { name: /Nowy projekt/i }).waitFor();
    const focus = await tabTo(page, page.getByLabel(/Nazwa projektu/i));
    await page.keyboard.type("Probe Landing");
    await page.getByTestId("starter-option-example-landing").click();
    await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
    await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/); // UX01: create opens Design, not Plan
    const id = page.url().match(/\/p\/([^/]+)/)![1]!;
    await page.reload(); // real IndexedDB reload
    await openDesign(page, id);
    await openPanel(page, "Layers");
    await poll(() => treeItems(page).count()).toBeGreaterThan(0);
    const layers = await treeItems(page).count();
    await closePanel(page);
    await expectText(page.getByRole("main"), "Strona główna");
    await fromProjectMenu(page, "Zasoby…");
    const assets = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await poll(async () => (await assets.textContent()) ?? "").toMatch(/Umieść/);
    const assetCount = await assets.getByRole("button", { name: "Umieść" }).count();
    expect(assetCount).toBeGreaterThan(0);
    return {
      focus,
      observed: [
        `typed name via keyboard (Tab x${focus.tabsToReach}) and picked starter example-landing; created project and landed on /p/:id/design/:pageId (UX01)`,
        `after reload the design page "Strona główna" lists ${layers} layers and the Assets panel ${assetCount} starter asset(s) (read from IndexedDB)`,
      ],
      screenshot: await shot(page, "04", width, theme),
    };
  },

  // 06 Import wizard: invalid SVG blocked, valid SVG imported only after Confirm.
  "06": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Import", "blank");
    await openDesign(page, id);
    const focus = await tabTo(page, projectMenuButton(page));
    await chooseWithKeys(page, "Importuj…");
    const wizard = page.getByRole("dialog", { name: /Importuj plik/i });
    await wizard.waitFor();
    await page.getByLabel(/wybierz plik svg/i).setInputFiles({ name: "bad.svg", mimeType: "image/svg+xml", buffer: Buffer.from("not an svg") });
    await page.getByRole("alert").waitFor();
    const diagnostic = ((await page.getByRole("alert").first().textContent()) ?? "").trim();
    await expect(page.getByRole("button", { name: /potwierdź import/i }).isDisabled()).resolves.toBe(true);
    await page.getByRole("button", { name: /^Anuluj$/ }).click();
    await fromProjectMenu(page, "Zasoby…");
    const panel = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await panel.waitFor();
    expect(await panel.getByRole("button", { name: "Umieść" }).count()).toBe(0);
    await panel.getByRole("button", { name: "Zamknij", exact: true }).click();
    await fromProjectMenu(page, "Importuj…");
    await wizard.waitFor();
    // Finding: the wizard keeps its previous state when reopened after Cancel.
    const another = page.getByRole("button", { name: /choose another file/i });
    const staleWizard = await another.isVisible();
    if (staleWizard) await another.click();
    await page
      .getByLabel(/wybierz plik svg/i)
      .setInputFiles({
        name: "ok.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
      });
    const confirm = page.getByRole("button", { name: /potwierdź import/i });
    await poll(() => confirm.isEnabled()).toBe(true);
    expect(await page.getByRole("dialog", { name: /Przeglądarka zasobów/i }).count()).toBe(0);
    await confirm.click();
    await wizard.waitFor({ state: "detached" });
    await fromProjectMenu(page, "Zasoby…");
    const after = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await expectText(after, "SVG · ");
    expect(await after.getByRole("button", { name: "Umieść" }).count()).toBe(1);
    return {
      focus,
      observed: [
        `invalid file: alert "${diagnostic}", Confirm disabled, Assets panel stays empty after Cancel`,
        `reopened wizard after Cancel showed the previous invalid file: ${staleWizard ? "yes (Choose another file needed)" : "no"}`,
        "valid SVG: Confirm enabled, wizard closes on Confirm, Assets panel lists exactly 1 SVG picture",
      ],
      screenshot: await shot(page, "06", width, theme),
    };
  },

  // 11 Project settings: artwork theme light → dark, persisted across reload.
  "11": async ({ page, width, theme }) => {
    await createProject(page, "Probe Settings", "blank");
    await page.goto(`${base}/projects`);
    const card = page.getByTestId("project-card").filter({ hasText: "Probe Settings" });
    await card.waitFor();
    // Stage 4: Project settings is the first item of the card's "More actions" menu.
    const trigger = card.getByTestId("project-menu-button");
    const focus = await tabTo(page, trigger);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Ustawienia projektu" });
    await dialog.waitFor();
    const focusInDialog = await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'));
    expect(focusInDialog).toBe(true);
    const select = dialog.getByTestId("project-settings-theme");
    expect(await select.inputValue()).toBe("light");
    await select.selectOption("dark");
    await dialog.getByTestId("project-settings-save").click();
    await dialog.waitFor({ state: "detached" });
    await page.reload();
    await card.waitFor();
    await card.getByTestId("project-menu-button").click();
    await card.getByTestId("project-settings-button").click();
    const reopened = page.getByRole("dialog", { name: "Ustawienia projektu" });
    await reopened.waitFor();
    await poll(() => reopened.getByTestId("project-settings-theme").inputValue()).toBe("dark");
    return {
      focus,
      observed: [
        "menu button reached by Tab; Enter + Enter (first item, Ustawienia projektu) opens the dialog and moves focus inside it",
        "artwork theme light → dark saved; after full page reload the drawer shows dark (read back from IndexedDB)",
      ],
      screenshot: await shot(page, "11", width, theme),
    };
  },

  // 12 Product brief: requirement title edit bumps brief version and persists.
  "12": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Brief", "blank");
    await seedStarterBrief(page, id, "Probe Brief");
    await page.goto(`${base}/p/${id}/plan`);
    await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
    const title = page.getByTestId("requirement-title-req-1");
    const focus = await tabTo(page, title);
    await expectText(page.getByTestId("brief-version"), "Wersja briefu: 1");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Wymaganie z przegladarki");
    // Typing alone must not create versions; the edit commits once on Enter.
    await expectText(page.getByTestId("brief-version"), /Wersja briefu: 1 /);
    await page.keyboard.press("Enter");
    await expectText(page.getByTestId("brief-version"), /Wersja briefu: 2 /);
    const versionText = ((await page.getByTestId("brief-version").textContent()) ?? "").trim();
    await page.reload();
    await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
    await poll(() => page.getByTestId("requirement-title-req-1").inputValue()).toBe("Wymaganie z przegladarki");
    const after = ((await page.getByTestId("brief-version").textContent()) ?? "").trim();
    expect(after).toContain(versionText.split("·")[0]!.trim());
    return {
      focus,
      observed: [
        `requirement title typed via keyboard (24 characters); brief version 1 → "${versionText.split("·")[0]!.trim()}" (typing creates no version; Enter commits exactly one)`,
        "after reload the edited title and the bumped version are restored from IndexedDB",
      ],
      screenshot: await shot(page, "12", width, theme),
    };
  },

  // 18 Canvas overview: Frame tool + Enter, select, undo.
  "18": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Canvas", "blank");
    await openDesign(page, id);
    const focus = await tabTo(page, canvasOf(page));
    await addFrame(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await openPanel(page, "Layers");
    const row = treeItems(page).filter({ hasText: "Ramka 1" }).first();
    await row.waitFor();
    await row.click();
    await closePanel(page);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Ramka 1 (ramka).");
    const selection = (await mainText(page)).match(/Zaznaczenie płótna: [^.]*\./)?.[0] ?? "";
    const screenshot = await shot(page, "18", width, theme);
    await closePanel(page);
    await page.getByRole("button", { name: "Cofnij" }).click();
    await expectText(page.getByRole("main"), "Wersja 3");
    await expectText(page.getByRole("main"), "Warstw na stronie: 0");
    return {
      focus,
      observed: [
        'Frame tool + Enter creates "Ramka 1" (Revision 1 → 2); tree row selected, inspector says "Selected Ramka 1 (frame)."',
        `canvas selection announcement: "${selection}"`,
        'Cofnij removes the frame: announcement "Warstw na stronie: 0", Revision 3',
      ],
      screenshot,
    };
  },

  // 19 Frame & layer editing: rename, reorder (Alt+ArrowUp), lock.
  "19": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Layers", "blank");
    await openDesign(page, id);
    await addFrame(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await addFrame(page);
    await expectText(page.getByRole("main"), "Wersja 3");
    await openPanel(page, "Layers");
    const names = async () => treeItems(page).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""));
    await poll(async () => (await names()).length).toBe(2);
    const before = await names();
    await treeItems(page).filter({ hasText: "Ramka 1" }).first().click();
    await closePanel(page);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Ramka 1 (ramka).");
    await inspectorOf(page).getByLabel("Nazwa", { exact: true }).fill("Karta");
    await closePanel(page);
    await openPanel(page, "Layers");
    await poll(names).toContain("Karta, ramka");
    const renamed = await names();
    const tree = page.getByRole("tree", { name: "Warstwy" });
    const focus = await tabTo(page, tree);
    // The frame made first lies at the back, so it is the last row.
    await page.keyboard.press("Alt+ArrowUp");
    await poll(async () => JSON.stringify(await names())).notToBe(JSON.stringify(renamed));
    const reordered = await names();
    await closePanel(page);
    await openPanel(page, "Inspector");
    await page.getByRole("checkbox", { name: "Zablokowana" }).check();
    await closePanel(page);
    await openPanel(page, "Layers");
    await poll(async () => (await names()).some((n) => /Karta, ramka, zablokowana/.test(n))).toBe(true);
    const final = await names();
    const screenshot = await shot(page, "19", width, theme);
    await closePanel(page);
    return {
      focus,
      observed: [
        `two frames created; "Ramka 1" renamed to "Karta" (tree rows ${JSON.stringify(before)} → ${JSON.stringify(renamed)})`,
        `Alt+ArrowUp in the focused tree reorders rows: ${JSON.stringify(reordered)}`,
        `"Zablokowana" checked, tree row reports it: ${JSON.stringify(final)}`,
      ],
      screenshot,
    };
  },

  // 20 Auto layout: layout none → row, gap 16, revision advances, undo.
  "20": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Layout", "blank");
    await openDesign(page, id);
    await addFrame(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await openPanel(page, "Layers");
    await treeItems(page).filter({ hasText: "Ramka 1" }).first().click();
    await closePanel(page);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Ramka 1 (ramka).");
    const noLayout = inspectorOf(page).getByRole("radio", { name: "Brak", exact: true });
    const focus = await tabTo(page, noLayout);
    expect(await noLayout.isChecked()).toBe(true);
    await inspectorOf(page).getByRole("radio", { name: "Wiersz", exact: true }).check();
    const gap = inspectorOf(page).getByLabel("Odstęp", { exact: true });
    await gap.fill("16");
    await gap.blur();
    await poll(() => gap.inputValue()).toBe("16");
    await poll(() => revisionNumber(page)).toBeGreaterThan(2);
    const advanced = await revisionNumber(page);
    const diagnostics = await page.getByRole("list", { name: "Diagnostyka układu" }).count();
    const screenshot = await shot(page, "20", width, theme);
    await closePanel(page);
    await page.getByRole("button", { name: "Cofnij" }).click();
    await page.getByRole("button", { name: "Cofnij" }).click();
    await openPanel(page, "Inspector");
    await poll(() => noLayout.isChecked()).toBe(true);
    await closePanel(page);
    return {
      focus,
      observed: [
        'Układ reached by Tab ("none" chosen); set to "row", gap field set to 16 and kept',
        `revision advanced 2 → ${advanced}; diagnostics list elements rendered: ${diagnostics} (no child layers exist, so OVERFLOW_HORIZONTAL is not exercised)`,
        "two Cofnij clicks restore layout to none",
      ],
      screenshot,
    };
  },

  // 21 Responsive lab: keys 2/3/4 switch preview width, base revision unchanged.
  "21": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Widths", "blank");
    await openDesign(page, id);
    const focus = await tabTo(page, canvasOf(page));
    const revision = async () => (await mainText(page)).match(/Wersja \d+/)?.[0] ?? "";
    const baseRevision = await revision();
    const seen: string[] = [];
    let screenshot = "";
    for (const [key, w] of [["2", "390"], ["3", "768"], ["4", "Ramki"]] as const) {
      await page.keyboard.press(key);
      await poll(() => chosenWidth(page)).toBe(w);
      seen.push(`${key}→${w}`);
      if (key === "2") screenshot = await shot(page, "21", width, theme);
    }
    expect(await revision()).toBe(baseRevision);
    return {
      focus,
      observed: [
        `canvas focused by Tab; keys ${seen.join(", ")} each choose the matching width`,
        `document revision unchanged (${baseRevision})`,
      ],
      screenshot,
    };
  },
  // 07 Projects home: seeded project listed, link opens its plan (keyboard Enter).
  "07": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Home", "blank");
    await page.goto(`${base}/projects`);
    await page.getByRole("heading", { level: 1, name: /^Projekty$/i }).waitFor(); // the shell sidebar has an h2 with the same name
    const title = page.getByTestId("project-title").filter({ hasText: "Probe Home" });
    await title.waitFor();
    const link = page.getByTestId("project-card").filter({ hasText: "Probe Home" }).getByTestId("open-project-link");
    const href = (await link.getAttribute("href")) ?? "";
    expect(href).toContain(`/p/${id}`);
    const focus = await tabTo(page, link);
    const screenshot = await shot(page, "07", width, theme);
    await page.reload(); // listing comes from IndexedDB
    await title.waitFor();
    await tabTo(page, link);
    await page.keyboard.press("Enter");
    await page.waitForURL(new RegExp(`/p/${id}/design/`)); // UX02: generic /p/:id restores last context
    return {
      focus,
      observed: [
        `card "Probe Home" listed with link ${href.replace(id, ":id")}; still listed after a full reload (IndexedDB)`,
        "open link (/p/:id) reached by Tab; Enter restores the last context: /p/:id/design/:pageId",
      ],
      screenshot,
    };
  },

  // 08 Search and sort: view state only.
  "08": async ({ page, width, theme }) => {
    for (const title of ["Alfa", "Żółty żółw", "Beta"]) await createProject(page, title, "blank");
    await page.goto(`${base}/projects`);
    // The context is shared with earlier scenarios (same IndexedDB), so only this scenario's projects are compared.
    const mine = new Set(["Alfa", "Żółty żółw", "Beta"]);
    const titles = async () => (await page.getByTestId("project-title").allTextContents()).filter((title) => mine.has(title));
    await poll(async () => (await titles()).length).toBe(3);
    const search = page.getByRole("searchbox", { name: "Szukaj projektów" });
    const focus = await tabTo(page, search);
    await page.keyboard.type("zolw");
    await poll(async () => (await page.getByTestId("project-title").allTextContents()).join()).toBe("Żółty żółw");
    const narrowed = (await titles()).join();
    const screenshot = await shot(page, "08", width, theme);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Backspace");
    await poll(async () => (await titles()).length).toBe(3);
    // On a phone the order is a menu under a button that names the order in force.
    const phone = width <= 600;
    const sort = phone ? page.getByTestId("projects-sort-menu") : page.getByRole("combobox", { name: "Sortowanie projektów" });
    if (phone) {
      await tabForward(page, sort);
      await page.keyboard.press("Enter");
      const byTitle = page.getByTestId("projects-sort-title-asc");
      await byTitle.waitFor();
      for (let i = 0; i < 12 && !(await byTitle.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
    } else await selectWithKeyboard(page, sort, "title-asc");
    await poll(async () => (await titles()).join()).toBe("Alfa,Beta,Żółty żółw");
    const sorted = (await titles()).join(" / ");
    await page.reload();
    await poll(async () => (await titles()).length).toBe(3);
    const afterReload = (await titles()).join(" / ");
    const sortAfter = !phone ? await sort.inputValue() : /Nazwa: A–Z$/.test((await sort.getAttribute("aria-label")) ?? "") ? "title-asc" : await sort.getAttribute("aria-label");
    return {
      focus,
      observed: [
        `search "zolw" (typed) narrows 3 cards to "${narrowed}" (diacritic-insensitive); clearing restores 3`,
        `sort title-asc (keyboard) → ${sorted}`,
        `after reload: sort control = "${sortAfter}", order ${afterReload} (view state ${sortAfter === "title-asc" ? "persists" : "does not persist"} across reload; jsdom declares this a gap)`,
      ],
      screenshot,
    };
  },

  // 09 Templates: preview only, no document change.
  "09": async ({ page, width, theme }) => {
    await page.goto(`${base}/projects`);
    await page.getByRole("heading", { level: 1, name: /^Projekty$/i }).waitFor(); // the shell sidebar has an h2 with the same name
    await page.getByTestId("project-card").first().waitFor().catch(() => undefined);
    const projectsBefore = await page.getByTestId("project-card").count();
    await page.goto(`${base}/projects/new`);
    await page.getByTestId("starter-option-blank").waitFor();
    expect(await page.getByTestId("starter-preview-panel").count()).toBe(0);
    const focus = await tabTo(page, page.getByTestId("starter-option-blank"));
    const chosen = page.getByTestId("starter-option-example-mobile");
    for (let guard = 0; guard < 8 && (await chosen.getAttribute("aria-checked")) !== "true"; guard += 1) await page.keyboard.press("ArrowRight");
    expect(await chosen.getAttribute("aria-checked")).toBe("true");
    const panel = page.getByTestId("starter-preview-panel");
    await panel.waitFor();
    const text = ((await panel.textContent()) ?? "").replace(/\s+/g, " ").trim();
    for (const field of [/Autor: /, /Ekrany/, /W środku/, /Obrazy: /]) expect(text).toMatch(field);
    const screenshot = await shot(page, "09", width, theme);
    await page.goto(`${base}/projects`);
    await page.getByRole("heading", { level: 1, name: /^Projekty$/i }).waitFor(); // the shell sidebar has an h2 with the same name
    await page.getByTestId("project-card").first().waitFor().catch(() => undefined);
    expect(await page.getByTestId("project-card").count()).toBe(projectsBefore);
    return {
      focus,
      observed: [
        "radio group reached by Tab; ArrowRight moves the selection to example-mobile and shows the preview panel (author, screens, dependencies)",
        `preview text: "${text.slice(0, 110)}"`,
        `previewing creates nothing: /projects lists ${projectsBefore} cards before and after`,
      ],
      screenshot,
    };
  },

  // 16 Requirements & traceability: MISSING_FRAME repaired, EMPTY_ACCEPTANCE reported.
  "16": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Trace", "blank");
    // D21: the broken brief (version 3, screen linked to a deleted frame) is seeded before the first Plan
    // visit, so it is the brief that moves into the project; after that localStorage is no longer read.
    await seedStarterBrief(page, id, "Probe Trace", (brief) => {
      brief.version = 3;
      brief.screens[0]!.frameId = "deleted-frame";
    });
    await page.goto(`${base}/p/${id}/plan`);
    await page.getByTestId("brief-version").waitFor();
    await page.reload();
    await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
    const issues = page.getByTestId("brief-issue-list");
    await issues.locator('[data-code="MISSING_FRAME"]').waitFor();
    const repair = page.getByTestId("repair-frame-screen-1");
    const focus = await tabTo(page, repair);
    const screenshot = await shot(page, "16", width, theme);
    // The brief version label follows the committed IndexedDB write; wait for it before reloading,
    // as route 12 does, so the reload checks restored state rather than racing the write.
    const briefVersion = page.getByTestId("brief-version");
    const versionNow = async () => ((await briefVersion.textContent()) ?? "").trim();
    const beforeRepair = await versionNow();
    await page.keyboard.press("Enter");
    await poll(() => page.getByTestId("missing-frame-screen-1").count()).toBe(0);
    await poll(versionNow).notToBe(beforeRepair);
    const afterRepair = await versionNow();
    const acceptance = page.getByTestId("requirement-acceptance-req-1");
    await acceptance.fill("");
    await issues.locator('[data-code="EMPTY_ACCEPTANCE"]').waitFor();
    await poll(versionNow).notToBe(afterRepair);
    const listed = ((await issues.textContent()) ?? "").replace(/\s+/g, " ").trim();
    await page.reload();
    await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
    await page.getByTestId("brief-issue-list").locator('[data-code="EMPTY_ACCEPTANCE"]').waitFor();
    return {
      focus,
      observed: [
        "brief with a deleted frame link: issue list reports MISSING_FRAME; repair button (Tab + Enter) clears the missing-frame marker",
        `clearing the acceptance field adds EMPTY_ACCEPTANCE: "${listed.slice(0, 110)}"`,
        "after reload EMPTY_ACCEPTANCE is still reported (state restored from storage)",
      ],
      screenshot,
    };
  },

  // 17 Decision memory: new decision supersedes the previous one.
  "17": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Decisions", "blank");
    // Decisions need a populated brief: new projects start empty (D20).
    await seedStarterBrief(page, id, "Probe Decisions");
    await page.goto(`${base}/p/${id}/plan`);
    await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
    const decision = page.getByTestId("decision-decision");
    // The form that replaces a decision is closed until it is asked for.
    await tabTo(page, page.locator("details.lh-plan-add", { has: decision }).locator("summary"));
    await page.keyboard.press("Enter");
    const focus = await tabTo(page, decision);
    await page.keyboard.type("Eksport po zatwierdzeniu.");
    await page.getByTestId("decision-rationale").fill("Audyt zmian.");
    await page.getByTestId("decision-submit").click();
    await poll(() => page.getByTestId("decision-dec-1").getAttribute("data-decision-status")).toBe("superseded");
    await poll(() => page.getByTestId("decision-dec-2").getAttribute("data-decision-status")).toBe("accepted");
    await page.getByTestId("review-needed-req-1").waitFor();
    const row = ((await page.getByTestId("decision-dec-2").textContent()) ?? "").replace(/\s+/g, " ").trim();
    const screenshot = await shot(page, "17", width, theme);
    await page.reload();
    await page.getByTestId("plan-mode-edit").click(); // Plan opens on Read
    await poll(() => page.getByTestId("decision-dec-2").getAttribute("data-decision-status")).toBe("accepted");
    expect(await page.getByTestId("decision-dec-1").getAttribute("data-decision-status")).toBe("superseded");
    return {
      focus,
      observed: [
        `decision typed via keyboard; dec-2 accepted ("${row.slice(0, 70)}"), dec-1 superseded, review-needed marker on req-1`,
        "after reload the statuses are restored (dec-2 accepted, dec-1 superseded)",
      ],
      screenshot,
    };
  },

  // 22 Typography: text, size and paragraph direction edited in the inspector.
  "22": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-text", makeDocument());
    await selectTreeItem(page, /Headline, tekst/i);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Headline (tekst).");
    const inspector = inspectorOf(page);
    const characters = inspector.getByLabel("Treść tekstu");
    const focus = await tabTo(page, characters);
    const revBefore = await revisionNumber(page);
    await characters.fill("Nowy nagłówek");
    await inspector.getByRole("button", { name: "Zastosuj tekst" }).click();
    await poll(() => characters.inputValue()).toBe("Nowy nagłówek");
    await poll(() => revisionNumber(page)).toBeGreaterThan(revBefore);
    await inspector.getByLabel("Rozmiar tekstu").fill("28");
    await inspector.getByLabel("Rozmiar tekstu").press("Enter");
    await openSectionOf(inspector, "Kierunek akapitu");
    await inspector.getByLabel("Kierunek akapitu").selectOption("rtl");
    await poll(() => inspector.getByLabel("Kierunek akapitu").inputValue()).toBe("rtl");
    const weight = inspector.getByLabel("Grubość", { exact: true });
    await poll(() => inspector.getByLabel("Krój pisma").inputValue()).toBe("Inter");
    await weight.selectOption("600");
    await poll(() => weight.inputValue()).toBe("600");
    const advanced = await revisionNumber(page);
    const screenshot = await shot(page, "22", width, theme);
    await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await selectTreeItem(page, /Headline, tekst/i);
    await openPanel(page, "Inspector");
    const after = inspectorOf(page);
    await poll(() => after.getByLabel("Treść tekstu").inputValue()).toBe("Nowy nagłówek");
    const size = await after.getByLabel("Rozmiar tekstu").inputValue();
    const direction = await after.getByLabel("Kierunek akapitu").inputValue();
    expect(size).toBe("28");
    expect(await after.getByLabel("Grubość", { exact: true }).inputValue()).toBe("600");
    expect(direction).toBe("rtl");
    // Autosave is debounced by 500 ms. Freeze the page clock so that debounce timer can never
    // fire: if the edit is saved, only the beforeunload flush did it (no load-dependent sleeps).
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 3_600_000));
    await after.getByLabel("Treść tekstu").fill("Ostatnia zmiana");
    await after.getByRole("button", { name: "Zastosuj tekst" }).click();
    await closePanel(page);
    await poll(async () => /Niezapisane zmiany/.test((await page.locator("body").textContent()) ?? "")).toBe(true);
    // A user reload (F5) fires beforeunload before navigating; CDP's Page.reload does not.
    await page.evaluate(() => { window.dispatchEvent(new Event("beforeunload", { cancelable: true })); });
    await poll(async () => /Zapisano lokalnie/.test((await page.locator("body").textContent()) ?? "")).toBe(true);
    await page.clock.resume();
    await page.reload();
    await canvasOf(page).waitFor();
    await selectTreeItem(page, /Headline, tekst/i);
    await openPanel(page, "Inspector");
    const lastValue = await inspectorOf(page).getByLabel("Treść tekstu").inputValue();
    // pagehide/beforeunload flush the pending autosave: the edit must survive.
    expect(lastValue).toBe("Ostatnia zmiana");
    await closePanel(page);
    return {
      focus,
      observed: [
        `Headline: text → "Nowy nagłówek" (Zastosuj tekst), size 20 → 28, direction → rtl; revision ${revBefore} → ${advanced}; font Inter, weight 400 → 600`,
        `after reload Headline is still there and the inspector shows text "Nowy nagłówek", size ${size}, direction ${direction} (export/reload persistence was a jsdom gap)`,
        `a further edit ("Ostatnia zmiana") followed at once by a reload (inside the 500 ms autosave debounce) is kept: the pending autosave is flushed on pagehide/beforeunload`,
      ],
      screenshot,
    };
  },

  // 23 Vector & shape: rect via tool + Enter and resize; curve split and undo.
  "23": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-vector", makeVectorDocument());
    // In a narrow window the box tools and the shapes share one button (V5-F07).
    const narrow = width <= 600;
    const focus = await tabTo(page, page.getByRole("button", { name: narrow ? "Kształty" : "Prostokąt (R)", exact: true }));
    await page.keyboard.press("Enter");
    if (narrow) await page.getByRole("menuitem", { name: "Prostokąt", exact: true }).press("Enter");
    await canvasOf(page).focus();
    await page.keyboard.press("Enter");
    await openPanel(page, "Layers");
    const rect = treeItems(page).filter({ hasText: "Prostokąt 1" }).first();
    await rect.waitFor();
    await rect.click();
    await closePanel(page);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Prostokąt 1 (prostokąt).");
    await inspectorOf(page).getByLabel("Szerokość", { exact: true }).fill("210");
    await inspectorOf(page).getByLabel("Szerokość", { exact: true }).press("Enter");
    await poll(() => inspectorOf(page).getByLabel("Szerokość", { exact: true }).inputValue()).toBe("210");
    await closePanel(page);
    await selectTreeItem(page, /Vector Path, prostokąt/i);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Vector Path (prostokąt).");
    const splitButtons = () => inspectorOf(page).getByRole("button", { name: /^Krzywa \d+: podziel$/ }).count();
    expect(await splitButtons()).toBe(1);
    const revBefore = await revisionNumber(page);
    await inspectorOf(page).getByRole("button", { name: "Krzywa 1: podziel" }).click();
    await poll(splitButtons).toBe(2);
    await poll(() => revisionNumber(page)).toBe(revBefore + 1);
    const screenshot = await shot(page, "23", width, theme);
    await closePanel(page);
    await page.getByRole("button", { name: "Cofnij" }).click();
    await openPanel(page, "Inspector");
    await poll(splitButtons).toBe(1);
    await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await openPanel(page, "Layers");
    const reloaded = treeItems(page).filter({ hasText: "Prostokąt 1" }).first();
    await reloaded.waitFor();
    await reloaded.click();
    await closePanel(page);
    await openPanel(page, "Inspector");
    await poll(() => inspectorOf(page).getByLabel("Szerokość", { exact: true }).inputValue()).toBe("210");
    await closePanel(page);
    return {
      focus,
      observed: [
        `${narrow ? "Kształty → Prostokąt" : "Prostokąt (R) button"} (Tab + Enter) + Enter on canvas creates "Prostokąt 1"; Szerokość set to 210`,
        `curve c1 split: "Krzywa 1: podziel" buttons 1 → 2, revision ${revBefore} → ${revBefore + 1}; Cofnij restores 1 button`,
        'after reload "Prostokąt 1" is still there with width 210 (IndexedDB)',
      ],
      screenshot,
    };
  },
  // 24 Component instance: boolean/text overrides, reset one property.
  "24": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-ds", makeDsDoc());
    await selectTreeItem(page, /Primary CTA, instancja/i);
    await openPanel(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Primary CTA (instancja).");
    const group = inspectorOf(page).getByTestId("instance-properties");
    const showIcon = group.getByLabel(/showIcon/);
    const label = group.getByLabel(/^label/);
    const focus = await tabTo(page, showIcon);
    const defaultLabel = await label.inputValue();
    const revBefore = await revisionNumber(page);
    await page.keyboard.press("Space");
    await label.fill("Send invoice");
    await label.blur();
    await poll(() => label.inputValue()).toBe("Send invoice");
    await poll(() => revisionNumber(page)).toBeGreaterThan(revBefore);
    const checkedAfter = await showIcon.isChecked();
    const screenshot = await shot(page, "24", width, theme);
    await group.getByRole("button", { name: "Resetuj właściwość label" }).click();
    await poll(() => label.inputValue()).toBe(defaultLabel);
    expect(await showIcon.isChecked()).toBe(checkedAfter); // reset touches only the label override
    const advanced = await revisionNumber(page);
    await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await selectTreeItem(page, /Primary CTA, instancja/i);
    await openPanel(page, "Inspector");
    const after = inspectorOf(page).getByTestId("instance-properties");
    await poll(() => after.getByLabel(/^label/).inputValue()).toBe(defaultLabel);
    expect(await after.getByLabel(/showIcon/).isChecked()).toBe(checkedAfter);
    await closePanel(page);
    return {
      focus,
      observed: [
        `showIcon toggled with Space (checked → ${checkedAfter}) and label overridden to "Send invoice"; revision ${revBefore} → ${advanced}`,
        `"Resetuj właściwość label" restores "${defaultLabel}" and keeps the showIcon override`,
        "after reload the label default and the showIcon override are restored (reload persistence was a jsdom gap)",
      ],
      screenshot,
    };
  },

  // 25 Asset browser: import, search, place, remove.
  "25": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Assets", "example-landing");
    await openDesign(page, id);
    const focus = await tabTo(page, projectMenuButton(page));
    await chooseWithKeys(page, "Zasoby…");
    const panel = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await panel.waitFor();
    const placeButtons = () => panel.getByRole("button", { name: /Umieść/ }).count();
    const starter = await placeButtons();
    expect(starter).toBeGreaterThan(0);
    // The cards carry the id as data; people see the name of a layer or "Image 1".
    const assetIds = async (scope: Locator) =>
      scope.locator("[data-asset]").evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.asset!));
    const starterIds = await assetIds(panel);
    await panel.getByRole("button", { name: /importuj zasób/i }).first().click();
    const wizard = page.getByRole("dialog", { name: /Importuj plik/i });
    await wizard.waitFor();
    await page.getByLabel(/wybierz plik svg/i).setInputFiles({
      name: "go14-probe.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
    });
    const confirm = page.getByRole("button", { name: /potwierdź import/i });
    await poll(() => confirm.isEnabled()).toBe(true);
    // The wizard replaces the Asset browser: it must be on top, usable, and the browser must be closed.
    expect(await panel.count()).toBe(0);
    const covered = await confirm.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !(top && el.contains(top));
    });
    expect(covered).toBe(false);
    await confirm.click();
    await wizard.waitFor({ state: "detached" });
    await fromProjectMenu(page, "Zasoby…");
    const list = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await poll(async () => list.getByRole("button", { name: /Umieść/ }).count()).toBe(starter + 1);
    const importedId = (await assetIds(list)).find((assetId) => !starterIds.includes(assetId))!;
    expect(importedId).toBeTruthy();
    const search = list.getByPlaceholder(/szukaj zasobów/i);
    await search.fill(importedId);
    await poll(async () => list.getByRole("button", { name: /Umieść/ }).count()).toBe(1);
    const license = ((await list.textContent()) ?? "").replace(/\s+/g, " ");
    const screenshot = await shot(page, "25", width, theme);
    const revisionBefore = await revisionNumber(page);
    await list.getByRole("button", { name: /Umieść/ }).first().click();
    await page.waitForTimeout(300);
    const panelStaysOpen = (await list.count()) > 0;
    if (panelStaysOpen) await list.getByRole("button", { name: "Zamknij", exact: true }).click();
    await openPanel(page, "Layers");
    const placed = await poll(() => treeItems(page).count());
    await placed.toBeGreaterThan(0);
    const layers = await treeItems(page).count();
    await closePanel(page);
    await poll(() => revisionNumber(page)).toBeGreaterThan(revisionBefore);
    await fromProjectMenu(page, "Zasoby…");
    const again = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await again.getByPlaceholder(/szukaj zasobów/i).fill(importedId);
    await poll(async () => again.getByRole("button", { name: /Umieść|Usuń/ }).count()).toBe(2);
    await again.getByRole("button", { name: /Usuń/ }).first().click();
    await again.getByPlaceholder(/szukaj zasobów/i).fill("");
    await poll(async () => again.getByRole("button", { name: /Umieść/ }).count()).toBe(starter);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await fromProjectMenu(page, "Zasoby…");
    const reloaded = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await poll(async () => reloaded.getByRole("button", { name: /Umieść/ }).count()).toBe(starter);
    return {
      focus,
      observed: [
        `import wizard opened from the panel is covered by the Asset browser drawer: ${covered ? "yes (Confirm unreachable until the panel is closed)" : "no"}`,
        `Assets button reached by Tab; panel lists ${starter} starter asset(s); import wizard adds the imported SVG → ${starter + 1}; search "${importedId}" narrows to 1 (dialog text: "${license.slice(0, 160)}")`,
        `Place adds the asset to the page (${layers} layer(s) in the tree, revision ${revisionBefore} → higher; Asset browser ${panelStaysOpen ? "stays open after Place" : "closes after Place"}); Remove drops the asset back to ${starter}`,
        `after reload the Assets panel lists ${starter} asset(s) (removal persisted)`,
      ],
      screenshot,
    };
  },

  // 28 Version history: named point, restore as new revision, history preserved.
  "28": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe History", "blank");
    await openDesign(page, id);
    await addFrame(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await settleSave(page);
    const historyButton = page.getByRole("button", { name: "Historia", exact: true });
    const focus = await tabTo(page, historyButton);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Historia" });
    await dialog.waitFor();
    await dialog.getByLabel("Nazwa punktu").fill("Punkt A");
    await dialog.getByRole("button", { name: "Nazwij bieżący punkt" }).click();
    await expectText(dialog.getByRole("list", { name: "Wersje" }), "Punkt A");
    await dialog.getByRole("button", { name: /Wersja 1:/ }).click();
    const compare = dialog.getByLabel("Porównanie wersji");
    await expectText(compare, "Znikną: Ramka 1");
    const compareText = ((await compare.textContent()) ?? "").replace(/\s+/g, " ").trim();
    const screenshot = await shot(page, "28", width, theme);
    await dialog.getByRole("button", { name: "Przywróć zaznaczony punkt" }).click();
    await expectText(page.locator("body"), "Przywrócono wersję 1 jako nową wersję 3.");
    await poll(async () => (await dialog.getByRole("button", { name: /Wersja \d+:/ }).count()) > 0).toBe(true);
    await dialog.getByRole("button", { name: "Zamknij historię" }).click();
    await dialog.waitFor({ state: "detached" });
    await expectText(page.getByRole("main"), "Wersja 3");
    await openPanel(page, "Layers");
    expect(await treeItems(page).filter({ hasText: "Ramka 1" }).count()).toBe(0);
    await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await expectText(page.getByRole("main"), "Wersja 3");
    await openPanel(page, "Layers");
    expect(await treeItems(page).count()).toBe(0);
    await closePanel(page);
    await page.getByRole("button", { name: "Historia", exact: true }).click();
    const reopened = page.getByRole("dialog", { name: "Historia" });
    await reopened.waitFor();
    const afterReload = ((await reopened.textContent()) ?? "").replace(/\s+/g, " ").trim();
    await reopened.getByRole("button", { name: "Zamknij historię" }).click();
    return {
      focus,
      observed: [
        `Historia (Tab + Enter): revision 1 compared with the current one: "${compareText.slice(0, 80)}"; named point "Punkt A" listed`,
        'restore creates revision 3 ("Przywrócono wersję 1 jako nową wersję 3."), Ramka 1 is gone; Revision 3 and the empty layer tree survive a reload',
        `history dialog after reload: "${afterReload.slice(0, 140)}"`,
      ],
      screenshot,
    };
  },

  // 29 Command palette: Commands → search ctrl+z → run Undo; focus returns.
  "29": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Palette", "blank");
    await openDesign(page, id);
    await canvasOf(page).focus();
    await page.keyboard.press("f");
    await page.keyboard.press("Enter");
    await expectText(page.getByRole("main"), "Wersja 2");
    const open = page.getByRole("button", { name: "Polecenia", exact: true });
    const focus = await tabTo(page, open);
    await page.keyboard.press("Enter");
    const search = page.getByRole("searchbox", { name: "Szukaj polecenia" });
    await search.waitFor();
    await page.keyboard.type("ctrl+z");
    const option = page.getByRole("option", { name: /Cofnij/ });
    await poll(() => option.getAttribute("aria-selected")).toBe("true");
    const screenshot = await shot(page, "29", width, theme);
    await page.keyboard.press("Enter");
    await expectText(page.locator("body"), "Cofnięto. Nowa wersja 3.");
    await poll(() => page.getByRole("dialog", { name: "Polecenia" }).count()).toBe(0);
    await expectText(page.getByRole("main"), "Wersja 3");
    await expectText(page.getByRole("main"), "Warstw na stronie: 0");
    const focusReturned = await open.evaluate((el) => el === document.activeElement);
    expect(focusReturned).toBe(true);
    return {
      focus,
      observed: [
        'Polecenia reached by Tab; Enter opens the palette; typing "ctrl+z" selects Cofnij; Enter runs it',
        '"Cofnięto. Nowa wersja 3." announced, palette closed, Ramka 1 removed (Warstw na stronie: 0), Revision 3',
        "focus returns to the Polecenia trigger",
      ],
      screenshot,
    };
  },

  // 31 Context composer: preview items, consent, local request.
  "31": async ({ page, width, theme }) => {
    const id = await importFixture(page, "doc-text", makeDocument());
    await page.goto(`${base}/p/${id}/review`);
    await page.getByTestId("context-preview").locator("> details > summary").click();
    await page.getByTestId("context-summary").waitFor();
    await page.getByTestId("context-contents").locator("> summary").click();
    const items = page.getByTestId("context-items");
    await expectText(items, "Headline");
    await expectText(page.getByTestId("context-all-fields"), "provenance: document");
    const itemsText = ((await items.textContent()) ?? "").replace(/\s+/g, " ").trim();
    const allow = page.getByRole("button", { name: "Zezwól na kontekst" });
    const focus = await tabTo(page, allow);
    await page.keyboard.press("Enter");
    await expectText(page.getByTestId("context-consent"), "Zgoda ważna");
    const prepare = page.getByRole("button", { name: "Przygotuj żądanie" });
    await tabForward(page, prepare);
    await page.keyboard.press("Enter");
    await expectText(page.getByTestId("context-request"), "Przygotowano żądanie lokalne");
    const requestText = ((await page.getByTestId("context-request").textContent()) ?? "").replace(/\s+/g, " ").trim();
    const screenshot = await shot(page, "31", width, theme);
    await page.reload();
    await page.getByTestId("context-preview").locator("> details > summary").click();
    await page.getByTestId("context-summary").waitFor();
    const consentAfter = ((await page.getByTestId("context-consent").textContent()) ?? "").replace(/\s+/g, " ").trim();
    return {
      focus,
      observed: [
        `context items with provenance: "${itemsText.slice(0, 90)}"`,
        `consent granted (Enter on "Zezwól na kontekst"), request prepared locally: "${requestText.slice(0, 80)}"`,
        `consent line after reload: "${consentAfter.slice(0, 80)}"`,
      ],
      screenshot,
    };
  },

  // 34 Proposal review: reject op 2 (blocks op 3), accept op 1, undo op 1.
  "34": async ({ page, width, theme }) => {
    // D02: the proposal comes from a saved local profile. The stub speaks the local.ts API on
    // 127.0.0.1 (CORS enabled) and returns the three dependent operations the old mock produced.
    const stub = await startStub({
      propose: () => ({
        proposal_id: "go14-stub",
        summary: "Zielona ramka",
        operations: greenFrameOperations(makeProposalDocument(), "frame-1"),
      }),
    });
    stubsToClose.push(stub);
    // The context init script rewrites the preferences object on every load; add the profile after it.
    await page.context().addInitScript(
      ([key, profile]) => {
        const stored = JSON.parse(window.localStorage.getItem(key as string) ?? "{}");
        stored.aiProfiles = { profiles: [profile], activeId: (profile as { id: string }).id };
        window.localStorage.setItem(key as string, JSON.stringify(stored));
      },
      [PREFERENCES_KEY, stub.profile] as const,
    );
    const id = await importFixture(page, "doc-proposal", makeProposalDocument());
    await page.goto(`${base}/p/${id}/review`);
    await page.getByTestId("ai-approval").locator("> details > summary").click();
    await page.getByTestId("ai-request").locator("> summary").click();
    const propose = page.getByRole("button", { name: "Zaproponuj zmianę" });
    const focus = await tabTo(page, propose);
    await page.keyboard.press("Enter");
    const proposal = page.getByTestId("ai-proposal");
    await proposal.waitFor();
    await poll(async () => proposal.getByTestId(/^proposal-op-/).count()).toBe(3);
    await page.getByRole("button", { name: "Odrzuć operację 2" }).click();
    await poll(async () => page.getByTestId("op-status-1").getAttribute("data-status")).toBe("rejected");
    expect(await page.getByRole("button", { name: "Zatwierdź operację 3" }).isDisabled()).toBe(true);
    await page.getByRole("button", { name: "Zatwierdź operację 1" }).click();
    await poll(async () => page.getByTestId("op-status-0").getAttribute("data-status")).toBe("accepted");
    const accepted = ((await page.getByTestId("ai-status").textContent()) ?? "").replace(/\s+/g, " ").trim();
    expect(accepted).toMatch(/wersj/i);
    const screenshot = await shot(page, "34", width, theme);
    await page.getByRole("button", { name: "Cofnij operację 1" }).click();
    await poll(async () => page.getByTestId("op-status-0").getAttribute("data-status")).toBe("pending");
    const undone = ((await page.getByTestId("ai-status").textContent()) ?? "").replace(/\s+/g, " ").trim();
    return {
      focus,
      observed: [
        "Zaproponuj zmianę (Tab + Enter) shows a proposal with 3 operations; rejecting op 2 marks it rejected and disables Zatwierdź operację 3",
        `op 1 approved → status accepted; message "${accepted.replace(/prop-[0-9a-f-]+/, "prop-…").slice(0, 90)}"`,
        `Cofnij operację 1 → status pending again; message "${undone.replace(/prop-[0-9a-f-]+/, "prop-…").slice(0, 90)}"`,
      ],
      screenshot,
    };
  },
  // 43 Library overview: counts, usage, artwork theme light → dark, DTCG export.
  "43": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-tokens", makeTokenDocument());
    await openLibrary(page);
    const library = openLibraryScope(page);
    const counts = library.getByTestId("library-overview-counts");
    await counts.waitFor();
    const countOf = async (label: string) => ((await counts.getByText(label, { exact: true }).locator("xpath=..").textContent()) ?? "").replace(/\D+/g, " ").trim();
    const found = [await countOf("Tokeny kolorów"), await countOf("Tokeny typografii"), await countOf("Tokeny odstępów"), await countOf("Tokeny zaokrągleń")];
    expect(found).toEqual(["3", "1", "1", "1"]);
    const entry = library.getByRole("button", { name: /surface\.card/i }).first();
    const focus = await tabTo(page, entry);
    await page.keyboard.press("Enter");
    await expectText(library, "Powiązane warstwy: 2");
    const revBefore = await revisionNumber(page);
    await library.getByRole("button", { name: "Grafika ciemna" }).click();
    await poll(() => revisionNumber(page)).toBeGreaterThan(revBefore);
    await library.locator("[data-testid=library-exchange] > summary").click();
    await library.getByRole("button", { name: /Pokaż plik do wymiany \(Ciemny\)/ }).click();
    const dtcg = library.getByLabel("Plik do wymiany (format DTCG)");
    await poll(() => dtcg.inputValue()).toMatch(/surface/);
    await expectText(library.getByLabel("Uwagi do pliku wymiany"), "THEME_MODES_SUBSET");
    const screenshot = await shot(page, "43", width, theme);
    if (isNarrow(page)) await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await openLibrary(page);
    await openLibraryScope(page).locator("[data-testid=library-exchange] > summary").click();
    const exportAfter = await openLibraryScope(page).getByRole("button", { name: /Pokaż plik do wymiany \((Jasny|Ciemny)\)/ }).textContent();
    expect(exportAfter).toContain("(Ciemny)");
    if (isNarrow(page)) await closePanel(page);
    return {
      focus,
      observed: [
        `overview counts color/typography/spacing/radius = ${found.join("/")}; surface.card (Tab + Enter) shows "Powiązane warstwy: 2"`,
        `Artwork Dark switches the document theme (revision ${revBefore} → higher); DTCG export is filled and lists THEME_MODES_SUBSET`,
        `after reload the export button reads "${(exportAfter ?? "").trim()}" (artwork theme dark persisted)`,
      ],
      screenshot,
    };
  },

  // 44 Color tokens: edit a token's light hex; persists.
  "44": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-tokens", makeTokenDocument());
    await openLibrary(page, "Colors");
    const library = openLibraryScope(page);
    const token = library.getByRole("button", { name: /surface\.card/i }).first();
    const focus = await tabTo(page, token);
    await page.keyboard.press("Enter");
    const contrast = page.getByTestId("color-contrast-preview");
    await expectText(contrast, "Jasny");
    const contrastBefore = ((await contrast.textContent()) ?? "").replace(/\s+/g, " ").trim();
    const hex = page.getByLabel("Jasny motyw", { exact: true });
    expect((await hex.inputValue()).toLowerCase()).toBe("#ffffff");
    const revBefore = await revisionNumber(page);
    await hex.fill("#112233");
    await page.getByRole("button", { name: "Zapisz kolor" }).click();
    await page.getByText(/Zapisano token koloru/).first().waitFor();
    await poll(() => revisionNumber(page)).toBeGreaterThan(revBefore);
    const contrastAfter = ((await contrast.textContent()) ?? "").replace(/\s+/g, " ").trim();
    const screenshot = await shot(page, "44", width, theme);
    if (isNarrow(page)) await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await openLibrary(page, "Colors");
    await openLibraryScope(page).getByRole("button", { name: /surface\.card/i }).first().click();
    await poll(async () => (await page.getByLabel("Jasny motyw", { exact: true }).inputValue()).toLowerCase()).toBe("#112233");
    if (isNarrow(page)) await closePanel(page);
    return {
      focus,
      observed: [
        `surface.card Light hex #ffffff → #112233 saved ("Zapisano token koloru"), revision ${revBefore} → higher; contrast "${contrastBefore.slice(0, 50)}" → "${contrastAfter.slice(0, 50)}"`,
        "after reload the Light hex field still reads #112233 (reload persistence was a jsdom gap); bound-node propagation stays covered by the jsdom probe only (the WASM canvas pixels were not sampled)",
      ],
      screenshot,
    };
  },

  // 47 Component library: search, insert an instance.
  "47": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-components", makeComponentLibraryDocument());
    await openLibrary(page, "Components");
    const section = page.getByTestId("component-library-section");
    const list = section.getByTestId("component-library-list");
    await expectText(list, "ActionButton");
    await expectText(list, "StatusBadge");
    const search = section.getByLabel("Szukaj komponentów");
    const focus = await tabTo(page, search);
    await page.keyboard.type("Badge");
    await poll(async () => ((await list.textContent()) ?? "").includes("ActionButton")).toBe(false);
    expect(await list.textContent()).toContain("StatusBadge");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Backspace");
    await expectText(list, "ActionButton");
    await list.getByText("ActionButton").locator("xpath=ancestor::button[1]").click();
    const revBefore = await revisionNumber(page);
    // Without the panel on the other side the component is open in the place of the list.
    if (isNarrow(page)) await page.getByRole("button", { name: "Wróć do listy" }).click();
    await section.getByRole("button", { name: "Wstaw instancję" }).first().click();
    await expectText(page.getByTestId("instance-source-info"), "Instancje: 2");
    await poll(() => revisionNumber(page)).toBeGreaterThan(revBefore);
    const screenshot = await shot(page, "47", width, theme);
    await showLayers(page);
    const instances = async () => page.getByRole("treeitem", { name: /, instancja/ }).count();
    await poll(instances).toBe(2);
    if (isNarrow(page)) await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await openPanelIfNarrow(page, "Layers");
    await poll(instances).toBe(2);
    if (isNarrow(page)) await closePanel(page);
    return {
      focus,
      observed: [
        'search field reached by Tab; typing "Badge" leaves only StatusBadge, clearing restores both components',
        `ActionButton selected, "Wstaw instancję" inserts an instance: source info reports "Instancje: 2", layer tree lists 2 instances, revision ${revBefore} → higher`,
        "after reload the layer tree still lists 2 instances (persisted)",
      ],
      screenshot,
    };
  },

  // 48 Component variants: fill missing combinations, switch tone keeping the override.
  "48": async ({ page, width, theme }) => {
    await openDesignFor(page, "doc-components", makeComponentLibraryDocument());
    await openLibrary(page, "Components");
    const section = page.getByTestId("component-library-section");
    await section.getByTestId("component-library-list").getByText("ActionButton").locator("xpath=ancestor::button[1]").click();
    const summary = page.getByTestId("component-matrix").getByTestId("component-matrix-summary");
    await expectText(summary, "Kombinacje: 2, niedozwolone: 2");
    await expectText(page.getByTestId("missing-combinations-alert"), "(2)");
    const fill = page.getByRole("button", { name: "Dodaj brakujące kombinacje" });
    const focus = await tabTo(page, fill);
    const revBefore = await revisionNumber(page);
    await page.keyboard.press("Enter");
    await poll(() => page.getByTestId("missing-combinations-alert").count()).toBe(0);
    await expectText(summary, "Kombinacje: 4");
    const summaryAfter = ((await summary.textContent()) ?? "").replace(/\s+/g, " ").trim();
    const screenshot = await shot(page, "48", width, theme);
    await showLayers(page);
    await page.getByRole("treeitem", { name: /Primary CTA/i }).first().click();
    if (isNarrow(page)) {
      await closePanel(page);
      await openPanel(page, "Inspector");
    }
    const inspector = inspectorOf(page);
    await inspector.getByTestId("instance-inspector").waitFor();
    await inspector.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^Button Label/ }).click();
    const label = inspector.getByLabel("Tekst");
    expect(await label.inputValue()).toBe("Continue");
    await inspector.getByLabel("tone").selectOption("secondary");
    await poll(() => inspector.getByLabel("tone").inputValue()).toBe("secondary");
    await poll(() => label.inputValue()).toBe("Continue");
    await poll(() => revisionNumber(page)).toBeGreaterThan(revBefore);
    if (isNarrow(page)) await closePanel(page);
    await settleSave(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await openLibrary(page, "Components");
    await page.getByTestId("component-library-section").getByTestId("component-library-list").getByText("ActionButton").locator("xpath=ancestor::button[1]").click();
    await expectText(page.getByTestId("component-matrix-summary"), "Kombinacje: 4");
    if (isNarrow(page)) await closePanel(page);
    return {
      focus,
      observed: [
        'matrix starts at "Kombinacje: 2, niedozwolone: 2" with the missing-combinations alert (2); the fill button (Tab + Enter) clears it',
        `matrix now: "${summaryAfter.slice(0, 80)}"; instance tone primary → secondary keeps the "Continue" label override`,
        "after reload the matrix still shows 4 combinations (persisted)",
      ],
      screenshot,
    };
  },

  // 50 Quality overview: audit run lists a missing-asset finding.
  "50": async ({ page, width, theme }) => {
    // The jsdom probe uses a document whose image points at an asset that is not stored; the .lhproj import rejects such
    // documents, so the same state is produced through the UI: import an SVG, place it, then remove the asset.
    const id = await createProject(page, "Probe Quality", "blank");
    await openDesign(page, id);
    await fromProjectMenu(page, "Importuj…");
    const wizard = page.getByRole("dialog", { name: /Importuj plik/i });
    await wizard.waitFor();
    await page.getByLabel(/wybierz plik svg/i).setInputFiles({
      name: "ok.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
    });
    await poll(() => page.getByRole("button", { name: /potwierdź import/i }).isEnabled()).toBe(true);
    await page.getByRole("button", { name: /potwierdź import/i }).click();
    await wizard.waitFor({ state: "detached" });
    await fromProjectMenu(page, "Zasoby…");
    const panel = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await panel.getByRole("button", { name: /Umieść/ }).first().click();
    await page.waitForTimeout(300);
    if ((await panel.count()) > 0) await panel.getByRole("button", { name: "Zamknij", exact: true }).click();
    await openPanel(page, "Layers");
    await poll(() => treeItems(page).count()).toBeGreaterThan(0);
    await closePanel(page);
    await fromProjectMenu(page, "Zasoby…");
    await panel.getByRole("button", { name: /Usuń/ }).first().click();
    await poll(async () => panel.getByRole("button", { name: /Umieść/ }).count()).toBe(0);
    await panel.getByRole("button", { name: "Zamknij", exact: true }).click();
    await settleSave(page);
    await page.goto(`${base}/p/${id}/review`);
    await page.getByTestId("quality-summary").waitFor();
    const first = ((await page.getByTestId("quality-summary").textContent()) ?? "").replace(/\s+/g, " ").trim();
    const run = page.getByTestId("quality-audit-run");
    const focus = await tabTo(page, run);
    await page.keyboard.press("Enter");
    await page.getByTestId("finding").first().waitFor();
    const findings = await page.getByTestId("finding").count();
    expect(findings).toBeGreaterThan(0);
    const firstFinding = ((await page.getByTestId("finding").first().textContent()) ?? "").replace(/\s+/g, " ").trim();
    const severity = page.locator('[data-testid="quality-tiles"] [data-severity="info"]');
    await severity.click();
    await poll(() => severity.getAttribute("aria-pressed")).toBe("true");
    const infoOnly = await page.getByTestId("finding").count();
    const screenshot = await shot(page, "50", width, theme);
    return {
      focus,
      observed: [
        "state built through the UI: SVG imported, placed on the page, then its asset removed (a dangling asset reference)",
        `summary "${first.slice(0, 70)}"; audit run (Tab + Enter) lists ${findings} finding row(s): "${firstFinding.slice(0, 90)}"`,
        `Severity filter "info" leaves ${infoOnly} row(s)`,
      ],
      screenshot,
    };
  },

  // 56 Provider settings: local model profile + capability probe (loopback request stubbed in the browser).
  "56": async ({ page, width, theme }) => {
    const requests: string[] = [];
    await page.route("http://127.0.0.1:11434/**", (route) => {
      requests.push(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ model: "qwen2.5-coder", supports_text: true, supports_images: false, tools: ["read", "propose"], streaming: true, max_context_tokens: 8192 }),
      });
    });
    await page.goto(`${base}/settings/connections`);
    const name = page.getByLabel("Nazwa na liście");
    const focus = await tabTo(page, name);
    await page.keyboard.type("Local Qwen");
    await page.getByLabel("Adres serwera modelu").fill("http://127.0.0.1:11434/v1");
    await page.getByLabel("Model", { exact: true }).fill("qwen2.5-coder");
    await page.getByLabel("Dozwolone adresy (po przecinku)").fill("127.0.0.1:11434");
    await page.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }).click();
    await expectText(page.getByTestId("saved-ai-profile-local-qwen"), "Local Qwen");
    const caps = page.getByTestId("local-capabilities");
    await caps.waitFor();
    const text = ((await caps.textContent()) ?? "").replace(/\s+/g, " ").trim();
    await expectText(page.getByTestId("saved-ai-profile-local-qwen"), "qwen2.5-coder");
    for (const needle of ["odczyt projektu, propozycje zmian", "8192 tokenów"]) expect(text).toContain(needle);
    expect(requests).toEqual(["http://127.0.0.1:11434/v1/capabilities"]);
    const screenshot = await shot(page, "56", width, theme);
    await page.reload();
    const profileAfter = await page.getByTestId("saved-ai-profile-local-qwen").count();
    return {
      focus,
      observed: [
        'profile name typed after Tab; "Dodaj model i sprawdź połączenie" creates the profile "Local Qwen"',
        `exactly one GET http://127.0.0.1:11434/v1/capabilities left the page (fulfilled by a Playwright stub; nothing left the machine); capabilities: "${text.slice(0, 100)}"`,
        `profile after reload: ${profileAfter > 0 ? "still listed" : "not listed (profile is in-memory only)"}`,
      ],
      screenshot,
    };
  },

  // 59 Recent connection attempts: error entry sanitized, ok entry, clear.
  "59": async ({ page, width, theme }) => {
    let calls = 0;
    await page.route("http://127.0.0.1:11434/**", (route) => {
      calls += 1;
      const headers = { "access-control-allow-origin": "*" };
      if (calls === 1) return route.fulfill({ status: 500, contentType: "application/json", headers, body: JSON.stringify({ error: "secret-internal-detail" }) });
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers,
        body: JSON.stringify({ model: "qwen2.5-coder", supports_text: true, supports_images: false, tools: ["read"], streaming: true, max_context_tokens: 4096 }),
      });
    });
    await page.goto(`${base}/settings/connections`);
    await page.getByTestId("connection-log-section").locator("summary").click();
    await page.getByTestId("connection-log-empty").waitFor();
    const clear = page.getByRole("button", { name: "Wyczyść listę" });
    expect(await clear.isDisabled()).toBe(true);
    await page.getByLabel("Nazwa na liście").fill("Local Qwen");
    await page.getByLabel("Adres serwera modelu").fill("http://127.0.0.1:11434/v1");
    await page.getByLabel("Model", { exact: true }).fill("qwen2.5-coder");
    await page.getByLabel("Dozwolone adresy (po przecinku)").fill("127.0.0.1:11434");
    const add = page.getByRole("button", { name: "Dodaj model i sprawdź połączenie" });
    const focus = await tabTo(page, add);
    await page.keyboard.press("Enter");
    const entry1 = page.getByTestId("log-entry-1");
    await entry1.waitFor();
    expect(await entry1.getAttribute("data-outcome")).toBe("error");
    const entry1Text = ((await entry1.textContent()) ?? "").replace(/\s+/g, " ").trim();
    expect(entry1Text).toContain("status_500");
    expect(await page.locator("body").textContent()).not.toContain("secret-internal-detail");
    await add.click();
    const entry2 = page.getByTestId("log-entry-2");
    await entry2.waitFor();
    expect(await entry2.getAttribute("data-outcome")).toBe("ok");
    const screenshot = await shot(page, "59", width, theme);
    await clear.click();
    await page.getByTestId("connection-log-empty").waitFor();
    expect(await page.getByTestId("connection-log").count()).toBe(0);
    return {
      focus,
      observed: [
        'empty log at start and "Wyczyść listę" disabled; first probe answers HTTP 500 → entry 1 outcome error "status_500", the response body "secret-internal-detail" appears nowhere on the page',
        "second probe → entry 2 outcome ok; Wyczyść listę returns the log to its empty state",
        `stubbed loopback calls: ${calls} (nothing left the machine)`,
      ],
      screenshot,
    };
  },

  // 64 Export & diagnostics: generate export for the current revision, download a file.
  "64": async ({ page, width, theme }) => {
    const id = await createProject(page, "Probe Deliver", "blank");
    await page.goto(`${base}/p/${id}/deliver`);
    await page.getByTestId("deliver-status").waitFor();
    const generate = page.getByTestId("deliver-generate-export");
    const focus = await tabTo(page, generate);
    await page.keyboard.press("Enter");
    const files = page.getByTestId("export-files");
    await files.waitFor();
    await expectText(page.getByTestId("deliver-status"), "Eksport gotowy");
    const status = ((await page.getByTestId("deliver-status").textContent()) ?? "").replace(/\s+/g, " ").trim();
    expect(status).toMatch(/wersja 1/);
    const downloads = files.getByRole("button");
    const count = await downloads.count();
    expect(count).toBeGreaterThan(0);
    const screenshot = await shot(page, "64", width, theme);
    const [download] = await Promise.all([page.waitForEvent("download"), downloads.first().click()]);
    const file = await download.path();
    const size = file ? fs.statSync(file).size : 0;
    expect(size).toBeGreaterThan(0);
    return {
      focus,
      observed: [
        `generate button reached by Tab; Enter produces the export: "${status.slice(0, 70)}"; ${count} download control(s) listed`,
        `first download control saves "${download.suggestedFilename()}" (${size} bytes) through a real browser download`,
      ],
      screenshot,
    };
  },
  // E01 Prototype preview (/p/:id/play, not in SCREENS.md): open from a frame, follow a transition, Back, Escape.
  E01: async ({ page, width, theme }) => {
    const seedPlayBrief = async (projectId: string) => {
      const brief = playBrief({ home: "frame-a", detail: "frame-b", ghost: "frame-gone" });
      await page.evaluate(
        ([key, json]) => window.localStorage.setItem(key, json),
        [`layouthero.brief.${projectId}`, JSON.stringify(brief)] as const,
      );
      await page.reload();
      await canvasOf(page).waitFor();
    };
    const frameImage = (frameId: string) => page.locator(`[data-testid="play-frame-img"][data-frame-id="${frameId}"]`);
    const id = await importFixture(page, "E01", makeTwoFrameDocument());
    await seedPlayBrief(id);
    const designPath = new URL(page.url()).pathname;
    await selectTreeItem(page, /Ekran A/);

    // The save-bar button: reachable by keyboard, inside the viewport, bar not clipped or overflowing.
    const open = page.getByTestId("open-prototype-preview");
    const focus = await tabTo(page, open);
    const geometry = await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('[data-testid="open-prototype-preview"]')!;
      const bar = button.closest<HTMLElement>("header") ?? button.parentElement!;
      const b = button.getBoundingClientRect();
      const r = bar.getBoundingClientRect();
      return {
        left: b.left, right: b.right, width: b.width, height: b.height,
        barClipsButton: b.right > r.right + 0.5 || b.bottom > r.bottom + 0.5 || b.left < r.left - 0.5,
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        viewport: window.innerWidth,
      };
    });
    expect(geometry.left, "button left edge in viewport").toBeGreaterThanOrEqual(0);
    expect(geometry.right, "button right edge in viewport").toBeLessThanOrEqual(width + 0.5);
    expect(geometry.barClipsButton, "save bar clips the preview button").toBe(false);
    expect(geometry.docOverflow, "page scrolls horizontally").toBe(false);

    await page.keyboard.press("Enter");
    await page.waitForURL(new RegExp(`/p/${id}/play\\?frame=frame-a$`));
    // The bar of a phone has room for the name alone.
    const frameWord = isNarrow(page) ? "" : "Ramka: ";
    await expectText(page.getByTestId("play-frame-name"), `${frameWord}Ekran A`);
    await frameImage("frame-a").waitFor();
    const playOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(playOverflow, "preview page scrolls horizontally").toBe(false);
    const screenshot = await shot(page, "E01", width, theme);

    // Transition: the frame changes to B (real renderer pixels), the heading takes focus.
    await page.getByRole("button", { name: "Otwórz szczegóły → Szczegóły" }).click();
    await frameImage("frame-b").waitFor();
    await expectText(page.getByTestId("play-frame-name"), `${frameWord}Ekran B`);
    // Back restores A; Escape returns to the Design page the preview was opened from.
    await page.getByTestId("play-back").click();
    await frameImage("frame-a").waitFor();
    await expectText(page.getByTestId("play-frame-name"), `${frameWord}Ekran A`);
    await page.keyboard.press("Escape");
    await page.waitForURL(new RegExp(`${designPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    expect(page.url()).not.toContain("/play");

    // Coarse pointer (own context, real touch emulation): the save-bar button keeps a 44 px target at this width.
    const touch = await newContext(width, theme, true);
    try {
      const tPage = await touch.newPage();
      await importFixture(tPage, "E01-touch", makeTwoFrameDocument());
      const coarse = await tPage.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
      expect(coarse, "touch context reports a coarse pointer").toBe(true);
      const box = await tPage.getByTestId("open-prototype-preview").evaluate((el) => {
        const b = el.getBoundingClientRect();
        return { width: b.width, height: b.height, right: b.right };
      });
      expect(box.height, "coarse-pointer height >= 44").toBeGreaterThanOrEqual(44);
      expect(box.width, "coarse-pointer width >= 44").toBeGreaterThanOrEqual(44);
      expect(box.right, "coarse-pointer button inside viewport").toBeLessThanOrEqual(width + 0.5);
      expect(await tPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), "coarse-pointer page overflow").toBe(false);
    } finally {
      await touch.close();
    }
    return {
      focus,
      observed: [
        `frame Ekran A selected, "Podgląd prototypu" reached by Tab (${Math.round(geometry.width)}x${Math.round(geometry.height)} px, right edge ${Math.round(geometry.right)} of ${geometry.viewport}) and opened with Enter at ?frame=frame-a`,
        "real renderer drew frame-a, the transition 'Otwórz szczegóły → Szczegóły' drew frame-b, Back drew frame-a again, Escape returned to the Design page",
        "with an emulated coarse pointer the save-bar button measures at least 44 x 44 px, inside the viewport, with no horizontal page overflow",
      ],
      screenshot,
    };
  },
};

// --- tests -------------------------------------------------------------------

// --- keyboard-only scenarios ---------------------------------------------------
// Same main flows as the scenarios above, but no pointer is used at all: runContext installs a capture-phase
// listener and asserts that zero pointer/mouse/touch events reached the page. File choosers use setInputFiles.

async function createProjectKeyboard(page: Page, name: string, starter: "blank" | "example-landing"): Promise<{ id: string; tabs: number }> {
  await page.goto(`${base}/projects/new`);
  const nameField = page.getByLabel(/Nazwa projektu/i);
  const first = await tabTo(page, nameField);
  await page.keyboard.type(name);
  if (starter !== "blank") {
    await tabForward(page, page.getByTestId("starter-option-blank"));
    const option = page.getByTestId(`starter-option-${starter}`);
    for (let guard = 0; guard < 8 && (await option.getAttribute("aria-checked")) !== "true"; guard += 1) await page.keyboard.press("ArrowRight");
    expect(await option.getAttribute("aria-checked")).toBe("true");
  }
  await tabForward(page, page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/); // UX01: create opens Design, not Plan
  return { id: page.url().match(/\/p\/([^/]+)/)![1]!, tabs: first.tabsToReach };
}

async function openDesignKeyboard(page: Page, projectId: string): Promise<void> {
  await page.goto(`${base}/p/${projectId}/plan`);
  const link = page.locator(`a[href^="/p/${projectId}/design/"]`).first();
  await tabForward(page, link);
  await page.keyboard.press("Enter");
  await canvasOf(page).waitFor();
  await page.getByRole("button", { name: "Ramka (F)", exact: true }).waitFor();
}

async function openDrawerKeyboard(page: Page, name: "Layers" | "Inspector" | "Library"): Promise<void> {
  if (!isNarrow(page)) return;
  const label = { Layers: "Warstwy", Inspector: "Inspektor", Library: "Biblioteka" }[name]; // Polish button names
  await tabForward(page, page.locator(".lh-design-panel-controls").getByRole("button", { name: label, exact: true }));
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor();
}

async function closeDrawerKeyboard(page: Page): Promise<void> {
  if (!isNarrow(page)) return;
  const dialog = page.getByRole("dialog");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await dialog.waitFor({ state: "detached" });
}

/** With the layer tree focused: moves to the row named `name` (ArrowDown) and selects it with Enter. */
async function selectRowKeyboard(page: Page, name: RegExp): Promise<void> {
  await openDrawerKeyboard(page, "Layers");
  await tabForward(page, page.getByRole("tree", { name: "Warstwy" }));
  await page.keyboard.press("Home");
  for (let guard = 0; guard < 12; guard += 1) {
    const label = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    if (name.test(label)) break;
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  await closeDrawerKeyboard(page);
}

async function frameKeyboard(page: Page): Promise<void> {
  await tabForward(page, canvasOf(page));
  await page.keyboard.press("f");
  await page.keyboard.press("Enter");
}

const keyboardScenarios: Record<string, Scenario> = {
  // 04: whole creation flow from the keyboard, then the stored project is opened and inspected from the keyboard.
  "04-kbd": async ({ page }) => {
    const { id, tabs } = await createProjectKeyboard(page, "Kbd Landing", "example-landing");
    await page.reload();
    await openDesignKeyboard(page, id);
    await expectText(page.getByRole("main"), "Strona główna");
    await openDrawerKeyboard(page, "Layers");
    const layers = await poll(() => treeItems(page).count()).toBeGreaterThan(0).then(() => treeItems(page).count());
    await closeDrawerKeyboard(page);
    await tabForward(page, projectMenuButton(page));
    await chooseWithKeys(page, "Zasoby…");
    const assets = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await poll(async () => (await assets.textContent()) ?? "").toMatch(/Umieść/);
    const count = await assets.getByRole("button", { name: /Umieść/ }).count();
    expect(count).toBeGreaterThan(0);
    return {
      focus: { tabsToReach: tabs, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: [
        "name typed, starter example-landing chosen with ArrowRight, Utwórz projekt activated with Enter → /p/:id/plan",
        `after reload the Design page opened from its link with Enter lists ${layers} layers and the Assets panel (Enter) ${count} asset(s)`,
      ],
      screenshot: "",
    };
  },

  // 06: both import outcomes from the keyboard.
  "06-kbd": async ({ page }) => {
    const { id } = await createProjectKeyboard(page, "Kbd Import", "blank");
    await openDesignKeyboard(page, id);
    const projectMenu = projectMenuButton(page);
    const tabs = await tabForward(page, projectMenu);
    await chooseWithKeys(page, "Importuj…");
    const wizard = page.getByRole("dialog", { name: /Importuj plik/i });
    await wizard.waitFor();
    await page.getByLabel(/wybierz plik svg/i).setInputFiles({ name: "bad.svg", mimeType: "image/svg+xml", buffer: Buffer.from("not an svg") });
    await page.getByRole("alert").waitFor();
    expect(await page.getByRole("button", { name: /potwierdź import/i }).isDisabled()).toBe(true);
    await tabForward(page, page.getByRole("button", { name: /^Anuluj$/ }));
    await page.keyboard.press("Enter");
    await wizard.waitFor({ state: "detached" });
    await tabForward(page, projectMenu);
    await chooseWithKeys(page, "Importuj…");
    await wizard.waitFor();
    await page.getByLabel(/wybierz plik svg/i).setInputFiles({
      name: "ok.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
    });
    const confirm = page.getByRole("button", { name: /potwierdź import/i });
    await poll(() => confirm.isEnabled()).toBe(true);
    await tabForward(page, confirm);
    await page.keyboard.press("Enter");
    await wizard.waitFor({ state: "detached" });
    await tabForward(page, projectMenuButton(page));
    await chooseWithKeys(page, "Zasoby…");
    const after = page.getByRole("dialog", { name: /Przeglądarka zasobów/i });
    await expectText(after, "SVG · ");
    expect(await after.getByRole("button", { name: /Umieść/ }).count()).toBe(1);
    return {
      focus: { tabsToReach: tabs, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: [
        "invalid file: alert shown, Confirm disabled, wizard cancelled with Tab + Enter",
        "valid SVG: Confirm reached by Tab and activated with Enter; Assets panel (Enter) lists exactly 1 SVG picture",
      ],
      screenshot: "",
    };
  },

  // 11: settings drawer driven from the keyboard.
  "11-kbd": async ({ page }) => {
    await createProjectKeyboard(page, "Kbd Settings", "blank");
    await page.goto(`${base}/projects`);
    const card = page.getByTestId("project-card").filter({ hasText: "Kbd Settings" });
    await card.waitFor();
    const tabs = await tabForward(page, card.getByTestId("project-menu-button"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter"); // menu opens on its first item, Project settings
    const dialog = page.getByRole("dialog", { name: "Ustawienia projektu" });
    await dialog.waitFor();
    // The dialog moves focus to its first field asynchronously; wait for that before tabbing on.
    await poll(() => page.evaluate(() => document.activeElement?.id)).toBe("project-settings-title");
    await selectWithKeyboard(page, dialog.getByTestId("project-settings-theme"), "dark");
    await tabForward(page, dialog.getByTestId("project-settings-save"));
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await page.reload();
    await card.waitFor();
    await tabForward(page, card.getByTestId("project-menu-button"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const reopened = page.getByRole("dialog", { name: "Ustawienia projektu" });
    await reopened.waitFor();
    await poll(() => reopened.getByTestId("project-settings-theme").inputValue()).toBe("dark");
    return {
      focus: { tabsToReach: tabs, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: ["settings opened with Enter, theme changed light → dark with ArrowDown, saved with Enter; after reload the drawer reopened by keyboard shows dark"],
      screenshot: "",
    };
  },

  // 12: brief edit entirely from the keyboard.
  "12-kbd": async ({ page }) => {
    const { id } = await createProjectKeyboard(page, "Kbd Brief", "blank");
    await seedStarterBrief(page, id, "Kbd Brief"); // storage setup, not a pointer event
    await page.goto(`${base}/p/${id}/plan`); // UX01: create lands in Design; the brief lives on Plan
    // Plan opens on Read; switch to Edit with the keyboard only (Tab to the toggle, Enter).
    await tabForward(page, page.getByTestId("plan-mode-edit"));
    await page.keyboard.press("Enter");
    const title = page.getByTestId("requirement-title-req-1");
    const tabs = await tabForward(page, title);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Wymaganie z klawiatury");
    await page.keyboard.press("Enter");
    await expectText(page.getByTestId("brief-version"), /Wersja briefu: 2 /);
    await page.goto(`${base}/p/${id}/plan`);
    await tabForward(page, page.getByTestId("plan-mode-edit")); // Plan opens on Read; keyboard only
    await page.keyboard.press("Enter");
    await poll(() => page.getByTestId("requirement-title-req-1").inputValue()).toBe("Wymaganie z klawiatury");
    return {
      focus: { tabsToReach: tabs, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: ["project created from the keyboard; requirement title typed, Enter commits version 2; the title survives a reload"],
      screenshot: "",
    };
  },

  // 18: Frame tool, selection through the tree, undo with Ctrl+Z.
  "18-kbd": async ({ page }) => {
    const { id } = await createProjectKeyboard(page, "Kbd Canvas", "blank");
    await openDesignKeyboard(page, id);
    await frameKeyboard(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await selectRowKeyboard(page, /^Ramka 1, ramka/);
    await openDrawerKeyboard(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Ramka 1 (ramka).");
    await closeDrawerKeyboard(page);
    await tabForward(page, canvasOf(page));
    await page.keyboard.press("ControlOrMeta+z");
    await expectText(page.getByRole("main"), "Wersja 3");
    await expectText(page.getByRole("main"), "Warstw na stronie: 0");
    return {
      focus: { tabsToReach: 0, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: ['f + Enter on the focused canvas creates "Ramka 1" (Revision 2); Enter in the tree selects it ("Selected Ramka 1 (frame)."); Ctrl+Z removes it (Revision 3, Warstw na stronie: 0)'],
      screenshot: "",
    };
  },

  // 19: rename, reorder (Alt+Arrow) and lock, all from the keyboard.
  "19-kbd": async ({ page }) => {
    const { id } = await createProjectKeyboard(page, "Kbd Layers", "blank");
    await openDesignKeyboard(page, id);
    await frameKeyboard(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await frameKeyboard(page);
    await expectText(page.getByRole("main"), "Wersja 3");
    await selectRowKeyboard(page, /^Ramka 1, ramka/);
    await openDrawerKeyboard(page, "Inspector");
    const name = inspectorOf(page).getByLabel("Nazwa", { exact: true });
    await tabForward(page, name);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Karta");
    await page.keyboard.press("Tab");
    await closeDrawerKeyboard(page);
    await openDrawerKeyboard(page, "Layers");
    const names = () => treeItems(page).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""));
    await poll(names).toContain("Karta, ramka");
    const renamed = await names();
    await tabForward(page, page.getByRole("tree", { name: "Warstwy" }));
    await page.keyboard.press("Home");
    for (let guard = 0; guard < 12 && !/^Karta/.test(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "")); guard += 1) await page.keyboard.press("ArrowDown");
    // "Karta" is the last row here, so the move is Alt+ArrowUp; it would be Alt+ArrowDown for a row above the last one.
    const key = renamed.findIndex((row) => /^Karta/.test(row)) === renamed.length - 1 ? "Alt+ArrowUp" : "Alt+ArrowDown";
    await page.keyboard.press(key);
    await poll(async () => JSON.stringify(await names())).notToBe(JSON.stringify(renamed));
    const reordered = await names();
    await page.keyboard.press("Enter"); // select the moved row again for the inspector
    await closeDrawerKeyboard(page);
    await openDrawerKeyboard(page, "Inspector");
    await tabForward(page, inspectorOf(page).getByRole("checkbox", { name: "Zablokowana" }));
    await page.keyboard.press("Space");
    await closeDrawerKeyboard(page);
    await openDrawerKeyboard(page, "Layers");
    await poll(async () => (await names()).some((n) => /Karta, ramka, zablokowana/.test(n))).toBe(true);
    const final = await names();
    await closeDrawerKeyboard(page);
    return {
      focus: { tabsToReach: 0, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: [
        `two frames created with f + Enter; Ramka 1 renamed "Karta" in the Nazwa field: ${JSON.stringify(renamed)}`,
        `${key} on the focused "Karta" row reorders the rows: ${JSON.stringify(reordered)}`,
        `Zablokowana checked with Space, the tree row reports it: ${JSON.stringify(final)}`,
      ],
      screenshot: "",
    };
  },

  // 20: layout row + gap 16 and two undos, from the keyboard.
  "20-kbd": async ({ page }) => {
    const { id } = await createProjectKeyboard(page, "Kbd Layout", "blank");
    await openDesignKeyboard(page, id);
    await frameKeyboard(page);
    await expectText(page.getByRole("main"), "Wersja 2");
    await selectRowKeyboard(page, /^Ramka 1, ramka/);
    await openDrawerKeyboard(page, "Inspector");
    await expectText(page.getByRole("main"), "Zaznaczono Ramka 1 (ramka).");
    const noLayout = inspectorOf(page).getByRole("radio", { name: "Brak", exact: true });
    expect(await noLayout.isChecked()).toBe(true);
    await tabForward(page, noLayout);
    await page.keyboard.press("ArrowRight");
    await poll(() => inspectorOf(page).getByRole("radio", { name: "Wiersz", exact: true }).isChecked()).toBe(true);
    const gap = inspectorOf(page).getByLabel("Odstęp", { exact: true });
    const revAfterLayout = await revisionNumber(page);
    await tabForward(page, gap);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("1");
    await page.waitForTimeout(300);
    const revAfterOneDigit = await revisionNumber(page);
    await page.keyboard.type("6");
    await page.keyboard.press("Tab");

    await poll(() => gap.inputValue()).toBe("16");
    await poll(() => revisionNumber(page)).toBeGreaterThan(revAfterLayout);
    const afterEdit = await revisionNumber(page);
    // The gap field commits once (on Tab/blur): one revision, one undo step for "16".
    expect(revAfterOneDigit).toBe(revAfterLayout);
    expect(afterEdit - revAfterLayout).toBe(1);
    // Escape: first reverts a dirty field draft, second closes the drawer.
    await tabForward(page, gap);
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("9");
    await page.keyboard.press("Escape");
    await poll(() => gap.inputValue()).toBe("16");
    if (isNarrow(page)) expect(await page.getByRole("dialog").count()).toBe(1);
    expect(await revisionNumber(page)).toBe(afterEdit);
    await closeDrawerKeyboard(page);
    await tabForward(page, canvasOf(page));
    for (let undo = 1; undo <= afterEdit - 2; undo += 1) {
      await page.keyboard.press("ControlOrMeta+z");
      await poll(() => revisionNumber(page)).toBe(afterEdit + undo);
    }
    await openDrawerKeyboard(page, "Inspector");
    await poll(() => noLayout.isChecked()).toBe(true);
    await closeDrawerKeyboard(page);
    return {
      focus: { tabsToReach: 0, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: [
        `Układ changed none → row with the keyboard (Revision ${revAfterLayout}), gap typed as "16" and left with Tab: Revision ${revAfterOneDigit} after the first digit, ${afterEdit} at the end (${afterEdit - revAfterLayout} gap revision, committed on Tab); Escape on a dirty gap draft reverts it and keeps the drawer open, the next Escape closes it`,
        `${afterEdit - 2} x Ctrl+Z (each waits for its new revision) restore Układ "none"`,
      ],
      screenshot: "",
    };
  },

  // 21: width keys 2/3/4 (the flow was already keyboard-driven); project creation and navigation now are as well.
  "21-kbd": async ({ page }) => {
    const { id } = await createProjectKeyboard(page, "Kbd Widths", "blank");
    await openDesignKeyboard(page, id);
    const tabs = await tabForward(page, canvasOf(page));
    const revision = async () => (await mainText(page)).match(/Wersja \d+/)?.[0] ?? "";
    const base0 = await revision();
    for (const [key, w] of [["2", "390"], ["3", "768"], ["4", "Ramki"]] as const) {
      await page.keyboard.press(key);
      await poll(() => chosenWidth(page)).toBe(w);
    }
    expect(await revision()).toBe(base0);
    return {
      focus: { tabsToReach: tabs, focusVisible: true, outline: "keyboard-only run (indicator asserted by the pointer scenarios)" },
      observed: [`project created and Design opened from the keyboard; keys 2/3/4 choose 390/768/Ramki and the revision stays ${base0}`],
      screenshot: "",
    };
  },
};

const CORE_ROUTES = ["04", "06", "11", "12", "18", "19", "20", "21"];
const GROUP_A = ["07", "08", "09", "16", "17", "22", "23"];
const GROUP_B = ["24", "25", "28", "29", "31", "34"];
const GROUP_C = ["43", "44", "47", "48", "50", "56", "59", "64"];
const GROUP_EXTRA = ["E01"];
const KEYBOARD_ROUTES = ["04-kbd", "06-kbd", "11-kbd", "12-kbd", "18-kbd", "19-kbd", "20-kbd", "21-kbd"];

let expectedRecords = 0;

function plan(routes: string[], widths: readonly number[], themes: readonly Theme[] = THEMES) {
  return {
    routes: routes.filter((route) => !FILTER_ROUTES || FILTER_ROUTES.includes(route)),
    widths: widths.filter((width) => !FILTER_WIDTHS || FILTER_WIDTHS.includes(width)),
    themes: themes.filter((theme) => !FILTER_THEMES || FILTER_THEMES.includes(theme)),
  };
}

async function runContext(width: number, theme: Theme, routes: string[], registry: Record<string, Scenario> = scenarios, pointerFree = false): Promise<void> {
  const context = await newContext(width, theme);
  if (pointerFree) await installPointerCounter(context);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    for (const route of routes) {
      const scenario = registry[route]!;
      let result;
      try {
        result = await scenario({ page, width, theme });
      } catch (error) {
        await page.screenshot({ path: path.join(os.tmpdir(), `go14-failure-${route}-${width}-${theme}.png`) }).catch(() => undefined);
        // Diagnostics for intermittent failures: where keyboard focus was and which dialogs were open.
        const focusState = await page
          .evaluate(() => {
            const active = document.activeElement as HTMLElement | null;
            const describe = (el: HTMLElement | null) =>
              el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}[${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? ""}]` : "none";
            const dialogs = [...document.querySelectorAll<HTMLElement>("[role=dialog]")].map((el) => el.getAttribute("aria-label") ?? el.id);
            return `focus=${describe(active)} dialogs=${JSON.stringify(dialogs)}`;
          })
          .catch(() => "focus=unavailable");
        throw new Error(`route ${route} @${width} ${theme}: ${error instanceof Error ? error.message : String(error)} (${focusState})`);
      }
      if (pointerFree) {
        const pointers = await pointerEvents(page);
        expect(pointers, `route ${route} @${width} ${theme}: pointer events during the keyboard-only run`).toBe(0);
        result.observed.push("0 pointer/mouse/touch events reached the page during the whole run (capture-phase listener)");
      }
      expect(result.focus.focusVisible, `route ${route} @${width} ${theme}: focus indicator painted`).toBe(true);
      records.push({ route, width, theme, ...result });
      const state = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        background: getComputedStyle(document.body).backgroundColor,
      }));
      expect(state.theme, `route ${route}: html[data-theme]`).toBe(theme);
      bodyBackground[`${width}-${theme}`] = state.background;
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

async function runGroup(routes: string[], widths: readonly number[], registry: Record<string, Scenario> = scenarios, pointerFree = false): Promise<void> {
  const selection = plan(routes, widths);
  expectedRecords += selection.routes.length * selection.widths.length * selection.themes.length;
  // One Chromium, one build; the width/theme contexts of a group run in parallel to stay inside the repo's test timeouts.
  await Promise.all(selection.widths.flatMap((width) => selection.themes.map((theme) => runContext(width, theme, selection.routes, registry, pointerFree))));
}

describe("GO14 browser evidence (Chromium, production build)", () => {
  it("first slice: routes 04,06,11,12,18,19,20,21 at widths 390/1440 in light and dark theme", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(CORE_ROUTES, CORE_WIDTHS);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("first slice: the same eight routes at widths 320 and 768", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(CORE_ROUTES, EXTRA_WIDTHS);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("second slice A: routes 07,08,09,16,17,22,23 at widths 390/1440", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(GROUP_A, CORE_WIDTHS);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("second slice B: routes 24,25,28,29,31,34 at widths 390/1440", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(GROUP_B, CORE_WIDTHS);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("second slice C: routes 43,44,47,48,50,56,59,64 at widths 390/1440", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(GROUP_C, CORE_WIDTHS);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("extra route E01 (prototype preview /p/:id/play): widths 390/1440 in light and dark theme", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(GROUP_EXTRA, CORE_WIDTHS);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("keyboard-only: the main flow of the eight first-slice routes without any pointer event", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    await runGroup(KEYBOARD_ROUTES, CORE_WIDTHS, keyboardScenarios, true);
    expect(externalRequests).toBe(0);
  }, 900_000);

  it("light and dark themes paint different backgrounds and every route/width/theme has evidence", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip(skipReason);
    }
    const widths = new Set(records.map((record) => record.width));
    for (const width of widths) {
      if (bodyBackground[`${width}-light`] && bodyBackground[`${width}-dark`]) {
        expect(bodyBackground[`${width}-light`]).not.toBe(bodyBackground[`${width}-dark`]);
      } else expect(FILTERED).toBe(true);
    }
    expect(records.length).toBe(expectedRecords);
    expect(closeFallbacks).toEqual([]);
    expect([...findings]).toEqual([]);
    expect(externalRequests).toBe(0);
    if (WRITE && !FILTERED) {
      const sorted = [...records].sort((a, b) => `${a.route}-${a.width}-${a.theme}`.localeCompare(`${b.route}-${b.width}-${b.theme}`));
      fs.writeFileSync(path.join(EVIDENCE_DIR, "results.json"), `${JSON.stringify({ externalRequests, bodyBackground, closeFallbacks: [...new Set(closeFallbacks)].sort(), findings: [...findings].sort(), records: sorted }, null, 2)}\n`);
    }
  });
});
