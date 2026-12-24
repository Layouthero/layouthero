/**
 * @vitest-environment node
 *
 * M5-03.02 on the production build in local mode: every request of a working session stays on the
 * app's own origin, and deleting one project for good leaves nothing of it in the browser while the
 * other project stays byte for byte. (Diagnostics content: support/crashReport.test.tsx.)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { addFrame, createProject, requireInCi, startBuiltApp, type BuiltApp } from "../test/builtApp.ts";

let app: BuiltApp | null = null;
let browser: Browser | null = null;

beforeAll(async () => {
  try {
    browser = await chromium.launch();
    app = await startBuiltApp();
  } catch (error) {
    requireInCi(error instanceof Error ? error.message.split("\n")[0]! : String(error));
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

/** Every record of every IndexedDB store and every web storage entry, as "place: text" lines. */
function everything(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const storage of [localStorage, sessionStorage]) {
      for (const key of Object.keys(storage)) out.push(`web storage ${key}: ${storage.getItem(key)}`);
    }
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const source = db.transaction(store, "readonly").objectStore(store);
        const read = <T>(request: IDBRequest<T>) =>
          new Promise<T>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
        const [keys, values] = await Promise.all([read(source.getAllKeys()), read(source.getAll())]);
        keys.forEach((key, index) => out.push(`${name}/${store} ${JSON.stringify(key)}: ${JSON.stringify(values[index])}`));
      }
      db.close();
    }
    return out;
  });
}

/** A web storage entry holds one record per project; only the record of `projectId` is compared. */
function ownRecord(line: string, projectId: string): string {
  const [, key, json] = /^web storage (\S+): (\{.*\})$/.exec(line) ?? [];
  const record = json ? (JSON.parse(json) as Record<string, unknown>)[projectId] : undefined;
  return record === undefined ? line : `web storage ${key}: ${JSON.stringify(record)}`;
}

async function walkStages(page: Page, projectId: string): Promise<void> {
  for (const stage of ["plan", "review", "deliver"]) {
    await page.goto(`${app!.url}/p/${projectId}/${stage}`);
    await page.getByRole("heading", { level: 1 }).first().waitFor();
  }
}

describe("M5-03.02 local mode privacy", () => {
  it("sends nothing outside the app and deletes only the chosen project", async (ctx) => {
    if (!app || !browser) return ctx.skip();
    const context = await browser.newContext({ locale: "pl-PL", viewport: { width: 1440, height: 900 } });
    const outside: string[] = [];
    const watch = (url: string) => {
      if (!url.startsWith(app!.url) && !url.startsWith("data:") && !url.startsWith("blob:")) outside.push(url);
    };
    context.on("request", (request) => watch(request.url()));
    const page = await context.newPage();
    page.on("websocket", (socket) => watch(socket.url()));

    const gone = await createProject(page, app.url, "Zebra Clinic Portal");
    await addFrame(page);
    await walkStages(page, gone.projectId);
    const kept = await createProject(page, app.url, "Harbor Shop");
    await addFrame(page);
    await walkStages(page, kept.projectId);

    await page.goto(`${app.url}/projects`);
    const card = page.getByRole("article").filter({ hasText: "Zebra Clinic Portal" });
    await card.getByTestId("project-menu-button").click();
    await page.getByRole("menuitem", { name: "Przenieś do kosza" }).click();
    await page.getByRole("button", { name: "Przenieś do kosza" }).click();
    await page.getByTestId("library-trash").click();
    await page.getByRole("button", { name: "Usuń bezpowrotnie" }).click();
    const about = (lines: string[], project: { projectId: string }) => lines.filter((line) => line.includes(project.projectId)).sort();
    const keptBefore = about(await everything(page), kept).map((line) => ownRecord(line, kept.projectId));
    await page.getByRole("dialog").getByRole("button", { name: "Usuń bezpowrotnie" }).click();
    await page.getByTestId("projects-trash-empty").waitFor();

    const after = await everything(page);
    expect(about(after, gone), "data of the deleted project").toEqual([]);
    expect(after.filter((line) => line.includes("Zebra Clinic")), "title of the deleted project").toEqual([]);
    expect(keptBefore.length).toBeGreaterThan(0);
    expect(about(after, kept).map((line) => ownRecord(line, kept.projectId))).toEqual(keptBefore);
    expect(outside).toEqual([]);
    await context.close();
  }, 180_000);
});
