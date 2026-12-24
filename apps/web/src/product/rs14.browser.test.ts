/**
 * @vitest-environment node
 *
 * RS14: after one online run, a restarted browser with the network off opens the app, creates,
 * edits and exports a project, and every response comes from the service worker. A first start
 * without offline support says what is required instead of showing an empty screen.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page, type Response } from "playwright";
import { unpackArchiveBytes } from "@layouthero/core";
import { addFrame, createProject, requireInCi, startBuiltApp, type BuiltApp } from "../test/builtApp.ts";
import { exportProject } from "../test/realApp.ts";

let app: BuiltApp | null = null;
let browser: Browser | null = null;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "lh-rs14-"));
const freshProfile = fs.mkdtempSync(path.join(os.tmpdir(), "lh-rs14-fresh-"));
const open: BrowserContext[] = [];

beforeAll(async () => {
  try {
    browser = await chromium.launch();
    app = await startBuiltApp();
  } catch (error) {
    requireInCi(error instanceof Error ? error.message.split("\n")[0]! : String(error));
  }
}, 180_000);

afterAll(async () => {
  for (const context of open) await context.close().catch(() => undefined);
  await browser?.close();
  await app?.close();
  for (const directory of [profile, freshProfile]) fs.rmSync(directory, { recursive: true, force: true });
});

async function launch(directory: string): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await chromium.launchPersistentContext(directory, { headless: true, locale: "pl-PL", viewport: { width: 1440, height: 900 } });
  open.push(context);
  const page = context.pages()[0] ?? (await context.newPage());
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return { context, page, errors };
}

describe("RS14 full offline session", () => {
  it("creates, edits and exports after a restart with the network off", async (ctx) => {
    if (!app) return ctx.skip();
    const online = await launch(profile);
    await online.page.goto(`${app.url}/projects`);
    // Ready means the worker controls the page and its cache holds the engine. The loop runs in the
    // page: waitForFunction would take the returned promise itself for a truthy value.
    await online.page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      for (;;) {
        for (const name of await caches.keys()) {
          const cached = await (await caches.open(name)).keys();
          const paths = cached.map((request) => new URL(request.url).pathname);
          if (navigator.serviceWorker.controller && paths.includes("/__lh_offline_meta__")) return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    });
    await online.context.close();

    const offline = await launch(profile);
    await offline.context.setOffline(true);
    const responses: Response[] = [];
    offline.page.on("response", (response) => {
      if (response.url().startsWith("http")) responses.push(response);
    });
    await createProject(offline.page, app.url, "RS14 offline");
    await addFrame(offline.page);
    const unpacked = await unpackArchiveBytes(new Uint8Array((await exportProject(offline.page)).bytes));
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok || !unpacked.archive) return;
    expect(unpacked.archive!.document.manifest.pages[0]!.nodes.map((node) => node.name)).toContain("Ramka 1");

    expect(responses.filter((response) => response.url().includes("/lh_adapter.wasm")).length).toBeGreaterThan(0);
    expect(responses.filter((response) => !response.fromServiceWorker()).map((response) => response.url())).toEqual([]);
    expect(offline.errors).toEqual([]);
    await offline.context.close();
  }, 180_000);

  it("explains the requirements on a first start that cannot keep an offline copy", async (ctx) => {
    if (!app) return ctx.skip();
    const fresh = await launch(freshProfile);
    await fresh.context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "serviceWorker", { get: () => undefined, configurable: true });
    });
    await fresh.page.goto(`${app.url}/projects`);
    const notice = await fresh.page.getByTestId("offline-requirements").textContent();
    // It says what the person can do, without the names of browser parts.
    for (const fact of ["potrzebna jest sieć", "Projekty są na tym urządzeniu", "aktualnej przeglądarce"]) expect(notice).toContain(fact);
    await fresh.page.getByRole("heading", { name: "Projekty", exact: true, level: 1 }).waitFor();
    await fresh.context.close();
  }, 120_000);

  /** A10: these two texts appear without the app, so nothing can translate them. Both languages stand there, each marked for a screen reader. */
  const inBoth = async (page: Page, pl: string[], en: string[]) => {
    const texts = Object.fromEntries(await page.locator("[role=status] p[lang]").evaluateAll((all) => all.map((one) => [(one as HTMLElement).lang, (one as HTMLElement).innerText])));
    expect(Object.keys(texts).sort()).toEqual(["en", "pl"]);
    for (const part of en) expect(texts.en).toContain(part);
    for (const part of pl) expect(texts.pl).toContain(part);
    expect(`${texts.en} ${texts.pl}`).not.toMatch(/service worker|Cache Storage|IndexedDB|WASM|powłok|shell/i);
  };

  it("says in both languages that the app did not start, and takes the text away when a slow start works", async (ctx) => {
    if (!app) return ctx.skip();
    const context = await browser!.newContext({ locale: "pl-PL", serviceWorkers: "block", viewport: { width: 390, height: 800 } });
    open.push(context);
    const page = await context.newPage();
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/assets/index-*.js", async (route) => { await held; await route.continue(); });
    await page.goto(`${app.url}/projects`, { waitUntil: "commit" });
    const text = page.locator("#lh-boot-fallback");
    await text.waitFor();
    await inBoth(page, ["LayoutHero jeszcze się nie uruchomił", "odśwież stronę"], ["LayoutHero has not started yet", "reload this page"]);
    release();
    await page.getByRole("heading", { level: 1 }).waitFor();
    expect(await text.isVisible()).toBe(false);
  }, 120_000);

  it("says in both languages that there is no network and no kept copy", async (ctx) => {
    if (!app) return ctx.skip();
    const context = await browser!.newContext({ locale: "pl-PL", viewport: { width: 390, height: 800 } });
    open.push(context);
    const page = await context.newPage();
    await page.goto(`${app.url}/projects`);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      while (!navigator.serviceWorker.controller) await new Promise((resolve) => setTimeout(resolve, 50));
      // What a browser does when it needs the space.
      for (const name of await caches.keys()) await caches.delete(name);
    });
    // The last test: "offline" of Playwright does not reach the requests of the worker, a server that is gone does.
    const url = app.url;
    await app.close();
    app = null;
    const answer = await page.goto(`${url}/projects`);
    expect([answer!.status(), answer!.fromServiceWorker()]).toEqual([503, true]);
    await inBoth(page, ["Nie ma połączenia z internetem", "odśwież stronę"], ["There is no internet connection", "reload this page"]);
    if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/no-copy.png` });
  }, 120_000);
});
