/**
 * @vitest-environment node
 *
 * A4 on the built app: a database of the app on `main` (version 5) is raised without a change to the projects,
 * the notice offers copies of all of them, and a database of a newer app is refused in plain words.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { unpackArchiveBytes } from "@layouthero/core";
import { readZip } from "../export/zip.ts";
import { DB_NAME, createBlank, downloadOf, draw, readDb, saved, startRealApp, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  try {
    await run(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** Puts the same rows into a database of `version`, with the stores that version has. Runs on a page without the app. */
const rebuild = (page: Page, version: number, stores: string[] | null) =>
  page.evaluate(
    async ([name, target, keep]) => {
      const wait = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => ((request.onsuccess = () => resolve(request.result)), (request.onerror = () => reject(request.error))));
      const old = await wait(indexedDB.open(name));
      const all = [...old.objectStoreNames].filter((store) => !keep || keep.includes(store));
      const tables = await Promise.all(all.map(async (store) => {
        const source = old.transaction(store).objectStore(store);
        return { store, keyPath: source.keyPath as string, indexes: [...source.indexNames].map((index) => ({ index, path: source.index(index).keyPath as string })), rows: (await wait(source.getAll())) as unknown[] };
      }));
      old.close();
      await wait(indexedDB.deleteDatabase(name));
      const request = indexedDB.open(name, target);
      request.onupgradeneeded = () => {
        for (const table of tables) {
          const created = request.result.createObjectStore(table.store, { keyPath: table.keyPath });
          for (const { index, path } of table.indexes) created.createIndex(index, path);
          for (const row of table.rows) created.put(row);
        }
      };
      (await wait(request)).close();
    },
    [DB_NAME, version, stores] as const,
  );
/** A file of the same address, not the app. The worker for offline use answers every page with the app, which would raise the database, so it goes first. */
const withoutTheApp = async (page: Page) => {
  await page.evaluate(async () => Promise.all((await navigator.serviceWorker.getRegistrations()).map((worker) => worker.unregister())));
  await page.goto(`${app.base}/extension-revocations.json`);
  expect(await page.locator("#root").count()).toBe(0);
};

describe("A4: the database of another version of the app", () => {
  it("raises an older one without a change to the projects and offers copies of all of them", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const first = await createBlank(page, app.base, "Shop");
      await draw(page, "r", [200, 200], [320, 280]);
      await saved(page);
      await createBlank(page, app.base, "Blog");
      await saved(page);
      await withoutTheApp(page);
      await rebuild(page, 5, ["projects", "checkpoints", "assets", "history", "journal", "trash"]);
      const old = await readDb(page);
      expect(Object.keys(old)).not.toContain("assetBlobs");

      await page.goto(`${app.base}/projects`);
      const notice = page.getByTestId("storage-upgrade");
      await notice.waitFor();
      // Every record of the older app is exactly as it was; only new, separate stores were added.
      expect(await readDb(page)).toMatchObject(old);
      expect(await notice.innerText()).toContain("an older version of the app can no longer open them");
      if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/upgrade-notice.png` });

      const file = await downloadOf(page, () => notice.getByRole("button", { name: "Download copies of all projects" }).click());
      expect(file.name).toMatch(/^layouthero-projects-\d{4}-\d\d-\d\d\.zip$/);
      const entries = readZip(new Uint8Array(file.bytes));
      expect(entries.map((entry) => entry.path).sort()).toEqual(["Blog.lhproj", "Shop.lhproj"]);
      const shop = await unpackArchiveBytes(entries.find((entry) => entry.path === "Shop.lhproj")!.bytes);
      expect(JSON.parse(JSON.stringify(shop.archive!.document))).toEqual((await storedProject(page, first)).document);
      await notice.getByText("Projects in the downloaded file: 2.").waitFor();
      expect((await readDb(page)).projects).toEqual(old.projects);

      await notice.getByRole("button", { name: "Dismiss storage notice" }).click();
      await notice.waitFor({ state: "detached" });
      await page.reload();
      await page.getByText("Shop", { exact: true }).first().waitFor();
      expect(await notice.count()).toBe(0);
    }));

  it("refuses a newer one in plain words and leaves it as it is", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "Shop");
      await saved(page);
      await withoutTheApp(page);
      await rebuild(page, 99, null);

      await page.goto(`${app.base}/projects`);
      await page.getByTestId("projects-unread").waitFor();
      const list = await page.locator("main").innerText();
      expect(list).toContain("saved by a newer version of LayoutHero");
      expect(list).toContain("Nothing is lost");
      expect(list).not.toContain("blocks site data");
      if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/newer-database.png` });
      await page.goto(`${app.base}/p/${id}`);
      await page.getByTestId("project-newer-format").waitFor();
      await until(() => page.evaluate(async (name) => (await indexedDB.databases()).find((entry) => entry.name === name)?.version, DB_NAME), (version) => version === 99, "the newer database is untouched");
    }));
});
