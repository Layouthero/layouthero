/**
 * @vitest-environment node
 *
 * M5-01.01: every real route of the production build is driven into data, empty, loading, error,
 * offline and no-permission, as listed in routeStates.ts. A state that cannot occur has a reason there.
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pl } from "../i18n/pl.ts";
import { importDocument, serveApp } from "../test/browserApp.ts";
import { makeDocument } from "./go14.browserFixtures.ts";
import { APP_ROUTES, type AppRoute, type StateName, type StateProof } from "./routeStates.ts";

let browser: Browser;
let app: Awaited<ReturnType<typeof serveApp>>;

beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

/** Storage as a broken browser would offer it, installed before the app starts. */
const BROKEN_STORAGE = {
  // The database never answers.
  loading: () => {
    IDBFactory.prototype.open = () => ({}) as IDBOpenDBRequest;
  },
  // The database reports an error.
  openFails: () => {
    IDBFactory.prototype.open = () => {
      const request = { error: new DOMException("broken", "UnknownError") } as unknown as IDBOpenDBRequest;
      setTimeout(() => request.onerror?.(new Event("error")));
      return request;
    };
  },
  // The browser gives the page no database at all.
  denied: () => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
  },
};

async function newContext(broken?: keyof typeof BROKEN_STORAGE): Promise<BrowserContext> {
  const context = await browser.newContext({ locale: "pl-PL", viewport: { width: 1280, height: 800 } });
  context.setDefaultTimeout(30_000);
  await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
  if (broken) await context.addInitScript(BROKEN_STORAGE[broken]);
  return context;
}

const urlOf = (route: AppRoute, id: string, pageId: string) => route.path.replace(":id", id).replace(":page", pageId);

async function missing(page: Page, proof: StateProof): Promise<string | null> {
  if ("cannotOccur" in proof) return null;
  const target = "selector" in proof ? page.locator(proof.selector).first() : page.getByText(proof.text).first();
  try {
    await target.waitFor({ state: "visible", timeout: 15_000 });
    return null;
  } catch {
    return `${JSON.stringify(proof)} not shown: ${(await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300)}`;
  }
}

async function visitAll(page: Page, state: StateName, ids: { id: string; pageId: string }, problems: string[]) {
  for (const route of APP_ROUTES) {
    if ("cannotOccur" in route.states[state]) continue;
    await page.goto(`${app.base}${urlOf(route, ids.id, ids.pageId)}`);
    const problem = await missing(page, route.states[state]);
    if (problem) problems.push(`${route.id}: ${problem}`);
  }
}

/** A stored project whose id the routes can name, so a failure is not merely an unknown address. */
const ANY = { id: "no-such-project", pageId: "page-1" };

describe("M5-01.01 states of every real route", () => {
  it("declares all six states for each route, with a reason where one cannot occur", () => {
    for (const route of APP_ROUTES) {
      expect(Object.keys(route.states).sort()).toEqual(["data", "denied", "empty", "error", "loading", "offline"]);
      for (const proof of Object.values(route.states)) {
        if ("cannotOccur" in proof) expect(proof.cannotOccur.length).toBeGreaterThan(20);
      }
    }
  });

  it("data, and the same screens after the connection drops", async () => {
    const context = await newContext();
    const problems: string[] = [];
    try {
      const page = await context.newPage();
      const ids = { id: await importDocument(page, app.base, makeDocument()), pageId: "page-1" };
      await visitAll(page, "data", ids, problems);
      await page.goto(`${app.base}/projects`);
      await page.locator(".lh-project-card").first().waitFor();
      await context.setOffline(true);
      for (const route of APP_ROUTES) {
        // In-app navigation: a full load while offline is the service worker's job (offline.test.tsx).
        await page.evaluate((url) => {
          history.pushState(null, "", url);
          dispatchEvent(new PopStateEvent("popstate"));
        }, urlOf(route, ids.id, ids.pageId));
        const problem = await missing(page, route.states.offline);
        if (problem) problems.push(`offline ${route.id}: ${problem}`);
      }
    } finally {
      await context.close();
    }
    expect(problems).toEqual([]);
  }, 600_000);

  it("empty: a browser with no project, then a new project with nothing in it", async () => {
    const context = await newContext();
    const problems: string[] = [];
    try {
      const page = await context.newPage();
      for (const route of APP_ROUTES.filter((r) => r.id === "projects" || r.id === "connections")) {
        await page.goto(`${app.base}${route.path}`);
        const problem = await missing(page, route.states.empty);
        if (problem) problems.push(`${route.id}: ${problem}`);
      }
      await page.goto(`${app.base}/projects/new`);
      await page.locator("main input[type=text], main input:not([type])").first().fill("Pusty");
      await page.getByRole("button", { name: pl["projects.new.createBlank"] }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\//);
      const [, id, pageId] = /\/p\/([^/]+)\/design\/([^/?]+)/.exec(page.url())!;
      for (const route of APP_ROUTES.filter((r) => r.path.startsWith("/p/"))) {
        const { empty } = route.states;
        await page.goto(`${app.base}${urlOf(route, id!, pageId!)}${"part" in empty && empty.part ? `#${empty.part}` : ""}`);
        const problem = await missing(page, empty);
        if (problem) problems.push(`${route.id}: ${problem}`);
      }
    } finally {
      await context.close();
    }
    expect(problems).toEqual([]);
  }, 600_000);

  for (const [name, broken, state] of [
    ["loading: the database has not answered yet", "loading", "loading"],
    ["no permission: the browser gives no database", "denied", "denied"],
    ["error: the database fails", "openFails", "error"],
  ] as const) {
    it(name, async () => {
      const context = await newContext(broken);
      const problems: string[] = [];
      try {
        const page = await context.newPage();
        const routes = APP_ROUTES.filter((r) => !(state === "error" && r.path.startsWith("/p/")));
        for (const route of routes) {
          if ("cannotOccur" in route.states[state]) continue;
          await page.goto(`${app.base}${urlOf(route, ANY.id, ANY.pageId)}`);
          const problem = await missing(page, route.states[state]);
          if (problem) problems.push(`${route.id}: ${problem}`);
        }
      } finally {
        await context.close();
      }
      expect(problems).toEqual([]);
    }, 600_000);
  }

  it("error: a project address that names nothing says so and offers recovery", async () => {
    const context = await newContext();
    const problems: string[] = [];
    try {
      const page = await context.newPage();
      for (const route of APP_ROUTES.filter((r) => r.path.startsWith("/p/"))) {
        await page.goto(`${app.base}${urlOf(route, ANY.id, ANY.pageId)}`);
        const problem = await missing(page, route.states.error);
        if (problem) problems.push(`${route.id}: ${problem}`);
        else await page.getByRole("button", { name: pl["app.notFound.importArchive"] }).waitFor();
      }
    } finally {
      await context.close();
    }
    expect(problems).toEqual([]);
  }, 600_000);
});
