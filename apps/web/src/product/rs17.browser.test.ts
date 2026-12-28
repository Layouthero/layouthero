/**
 * @vitest-environment node
 *
 * RS17 storage compatibility on the production build: after a browser restart the project opens, or
 * the app warned before editing that it would not last; a refused IndexedDB offers a temporary mode
 * that starts only on a click. Runs in every Playwright browser installed on the machine; a missing
 * one is reported as skipped, never as passed. CI installs Chromium only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit, type BrowserContext, type BrowserType, type Page } from "playwright";
import { addFrame, createProject, requireInCi, startBuiltApp, type BuiltApp } from "../test/builtApp.ts";

const BROWSERS: [string, BrowserType][] = [["chromium", chromium], ["firefox", firefox], ["webkit", webkit]];
const installed = (type: BrowserType) => fs.existsSync(type.executablePath());

let app: BuiltApp | null = null;
const directories: string[] = [];
const open: BrowserContext[] = [];

beforeAll(async () => {
  try {
    if (!installed(chromium)) throw new Error("Chromium is not installed");
    app = await startBuiltApp();
  } catch (error) {
    requireInCi(error instanceof Error ? error.message.split("\n")[0]! : String(error));
  }
}, 180_000);

afterAll(async () => {
  for (const context of open) await context.close().catch(() => undefined);
  await app?.close();
  for (const directory of directories) fs.rmSync(directory, { recursive: true, force: true });
});

function profileDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lh-rs17-"));
  directories.push(directory);
  return directory;
}

/** `fault` makes every IndexedDB open fail with that DOMException before the app loads. */
async function start(type: BrowserType, directory: string, fault?: "QuotaExceededError" | "SecurityError") {
  const context = await type.launchPersistentContext(directory, { headless: true, locale: "pl-PL", viewport: { width: 1280, height: 800 } });
  open.push(context);
  if (fault) {
    await context.addInitScript((name) => {
      const fail = () => {
        throw new DOMException("RS17 storage fault", name);
      };
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        get: () => ({ open: fail, deleteDatabase: fail, cmp: () => 0, databases: async () => [] }),
      });
    }, fault);
  }
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${app!.url}/projects`);
  await page.getByRole("heading", { name: "Projekty", exact: true, level: 1 }).waitFor();
  await page.getByTestId("storage-probe-pending").waitFor({ state: "detached" });
  // The list comes a moment after the probe: read before it, "nothing is kept" would be true of any project.
  await page.getByTestId("projects-loading").waitFor({ state: "detached" });
  return { context, page };
}

/** The titles once the list is read: until then the page says that it loads, and has none. */
const titles = async (page: Page) => {
  await page.getByTestId("projects-loading").waitFor({ state: "detached" });
  return page.getByTestId("project-title").allTextContents();
};

describe.each(BROWSERS)("RS17 storage in %s", (name, type) => {
  const available = installed(type);

  it.skipIf(!available)(`${name}: normal profile keeps the project across a restart`, async (ctx) => {
    if (!app) return ctx.skip();
    const directory = profileDirectory();
    const first = await start(type, directory);
    expect(await first.page.getByTestId("temporary-mode-notice").count()).toBe(0);
    const { designUrl } = await createProject(first.page, app.url, "RS17 normal");
    await addFrame(first.page);
    await first.context.close();

    const second = await start(type, directory);
    expect((await titles(second.page)).join()).toContain("RS17 normal");
    await second.page.goto(designUrl);
    await second.page.getByRole("treeitem", { name: /Ramka 1, ramka/i }).waitFor();
    await second.context.close();
  }, 180_000);

  it.skipIf(!available)(`${name}: restricted writes are announced before any edit and nothing is kept`, async (ctx) => {
    if (!app) return ctx.skip();
    const directory = profileDirectory();
    const first = await start(type, directory, "QuotaExceededError");
    await first.page.getByTestId("storage-warning").filter({ hasText: "Przeglądarka ogranicza zapis (na przykład kończy się miejsce)" }).waitFor();
    expect(await first.page.getByTestId("temporary-mode-notice").count()).toBe(0);
    await first.page.getByRole("link", { name: "Utwórz projekt" }).click();
    await first.page.getByLabel("Nazwa projektu").fill("RS17 restricted");
    await first.page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
    await first.page.getByText("Przekroczono limit magazynu lokalnego.").waitFor();
    expect(first.page.url()).not.toContain("/p/");
    await first.context.close();

    const second = await start(type, directory, "QuotaExceededError");
    expect((await titles(second.page)).join()).not.toContain("RS17 restricted");
    await second.context.close();
  }, 180_000);

  it.skipIf(!available)(`${name}: refused IndexedDB offers a temporary mode that starts only on a click`, async (ctx) => {
    if (!app) return ctx.skip();
    const { context, page } = await start(type, profileDirectory(), "SecurityError");
    await page.getByTestId("storage-unavailable").filter({ hasText: "Ta przeglądarka nie pozwala zapisywać projektów" }).waitFor();
    await page.getByTestId("create-project-locked").waitFor();
    expect(await page.getByTestId("temporary-mode-notice").count()).toBe(0);
    await page.getByRole("button", { name: "Włącz tryb tymczasowy" }).click();
    await page.getByTestId("temporary-mode-notice").waitFor();
    // In-app navigation only: the temporary store lives in this tab's memory.
    await page.getByRole("link", { name: "Utwórz projekt" }).click();
    await page.getByLabel("Nazwa projektu").fill("RS17 temporary");
    await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
    await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+$/);
    await addFrame(page);
    await page.reload();
    await page.getByTestId("temporary-mode-notice").waitFor();
    await page.getByRole("heading", { name: "Nie znaleziono projektu" }).waitFor();
    await context.close();
  }, 180_000);
});
