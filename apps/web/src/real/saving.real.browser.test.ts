/**
 * @vitest-environment node
 *
 * Saving, history and recovery on the real path: the built app, Chromium's own IndexedDB and its own
 * transactions. The older tests of RS01-RS05, M1-05.03, M1-06.01 and M1-10.02 use a mocked IndexedDB,
 * which is atomic by construction.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { DB_NAME, canvasOf, createBlank, downloadOf, draw, layerNames, nodesOf, readDb, saved, startRealApp, storedProject, tempDir, until, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(run: (page: Page, context: BrowserContext) => Promise<void>): Promise<void> {
  const context = await app.context();
  try {
    await run(await context.newPage(), context);
  } finally {
    await context.close();
  }
}

const nameField = (page: Page) => page.getByLabel("Name", { exact: true });
const statusText = (page: Page) => page.locator(".lh-statusbar-save > span").first().innerText();
const revisionOf = async (page: Page, id: string) => (await storedProject(page, id)).revision;

/** Overwrites records of one store in place, as damage on the disk would. */
async function damage(page: Page, store: string, change: string): Promise<void> {
  // One text from outside the page: the page itself may not turn a text into code (its content policy).
  await page.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(${JSON.stringify(DB_NAME)});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(${JSON.stringify(store)}, "readwrite");
    const rows = tx.objectStore(${JSON.stringify(store)});
    const apply = (row) => { ${change} };
    const all = rows.getAll();
    all.onsuccess = () => {
      for (const row of all.result) rows.put(apply(row));
    };
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  })()`);
}

describe("saving on the real path", () => {
  it("RS01, M1-05.03: saves after 500 ms of rest and within 5 s of steady work, and says saved only when the transaction is over", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "RS01");
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      const start = await until(() => revisionOf(page, id), (value) => value >= 2, "the first save");
      await page.clock.install({ time: new Date() });
      await page.clock.pauseAt(new Date(Date.now() + 60_000));

      // Rest: nothing at 499 ms, a save at 500 ms.
      await nameField(page).fill("Edit 1");
      await page.clock.runFor(499);
      expect(await revisionOf(page, id)).toBe(start);
      expect(await statusText(page)).toMatch(/Unsaved changes/);
      await page.clock.runFor(1);
      await until(() => revisionOf(page, id), (value) => value === start + 1, "the save after 500 ms");
      await saved(page);

      // Steady work: an edit every 400 ms never rests for 500 ms, so the 5 s limit has to save.
      const steady = start + 1;
      for (let step = 0; step < 12; step += 1) {
        await nameField(page).fill(`Steady ${step}`);
        await page.clock.runFor(400);
      }
      expect(await revisionOf(page, id)).toBe(steady);
      await nameField(page).fill("Steady end");
      await page.clock.runFor(400);
      await until(() => revisionOf(page, id), (value) => value === steady + 1, "the save after 5 s");
      await page.clock.runFor(600);
      await saved(page);

      // A transaction that does not end: the bar must not say saved, and an edit made meanwhile stays unsaved.
      await page.evaluate(() => {
        const state = window as unknown as { hold: boolean };
        state.hold = true;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
          const request = put.apply(this, args);
          if (this.name === "projects") {
            const again = () => {
              if (state.hold) this.get("nothing").onsuccess = again;
            };
            again();
          }
          return request;
        };
      });
      const held = await until(() => revisionOf(page, id), () => true, "the revision");
      await nameField(page).fill("Held");
      await page.clock.runFor(500);
      await until(() => statusText(page), (text) => /Saving/.test(text), "the save has begun");
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await statusText(page)).toMatch(/Saving/);
      await nameField(page).fill("Newer than the save");
      await page.evaluate(() => ((window as unknown as { hold: boolean }).hold = false));
      await until(() => statusText(page), (text) => /Unsaved changes/.test(text), "the newer edit is still unsaved");
      const middle = await storedProject(page, id);
      expect(middle.revision).toBe(held + 1);
      expect(nodesOf(middle.document)[0]!.name).toBe("Held");
      await page.clock.runFor(500);
      await saved(page);
      expect(nodesOf((await storedProject(page, id)).document)[0]!.name).toBe("Newer than the save");
    }));

  it("RS02, M1-06.01: a damaged project opens again from the journal with all 100 edits; a damaged journal end is left out", { timeout: 240_000 }, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "RS02");
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      const x = async () => nodesOf((await storedProject(page, id)).document)[0]!.geometry.x;
      const from = await x();
      await canvasOf(page).focus();
      for (let step = 0; step < 100; step += 1) await page.keyboard.press("ArrowRight");
      await until(x, (value) => Math.abs(value - from - 100) < 1e-6, "100 stored moves");
      await saved(page);
      const journal = (await readDb(page)).journal!.find((row) => row.projectId === id)!;
      expect((journal.entries as unknown[]).length).toBeGreaterThanOrEqual(100);

      // The project record cannot be read: the app offers the last good state as a copy, and keeps the damaged record.
      await damage(page, "projects", 'return { ...row, documentJson: "{damaged" };');
      await page.reload();
      const failed = page.getByTestId("project-damaged");
      await failed.waitFor();
      await failed.getByRole("button", { name: "Open the last good version as a copy" }).click();
      await page.waitForURL((url) => /\/p\/[^/]+\/design\//.test(url.pathname) && !url.pathname.includes(id));
      await canvasOf(page).waitFor();
      const copyId = decodeURIComponent(/\/p\/([^/]+)/.exec(new URL(page.url()).pathname)![1]!);
      const all = await readDb(page);
      const copy = JSON.parse(all.projects!.find((row) => row.projectId === copyId)!.documentJson as string);
      expect(nodesOf(copy)[0]!.geometry.x).toBeCloseTo(from + 100, 6);
      expect(all.projects!.find((row) => row.projectId === id)!.documentJson).toBe("{damaged");

      // The last journal entry is damaged as well: the state before it comes back.
      await damage(page, "journal", `if (row.projectId === ${JSON.stringify(id)}) row.entries[row.entries.length - 1].checksum = "0".repeat(64); return row;`);
      await page.goto(`${app.base}/p/${id}/review`);
      await failed.getByRole("button", { name: "Open the last good version as a copy" }).click();
      await page.waitForURL((url) => /\/p\/[^/]+\/design\//.test(url.pathname));
      const secondId = decodeURIComponent(/\/p\/([^/]+)/.exec(new URL(page.url()).pathname)![1]!);
      expect(nodesOf((await storedProject(page, secondId)).document)[0]!.geometry.x).toBeCloseTo(from + 99, 6);
      // The rescue file of the damaged project is there too.
      await page.goto(`${app.base}/p/${id}/review`);
      const file = await downloadOf(page, () => failed.getByRole("button", { name: "Download recovery copy" }).click());
      expect(file.name).toBe(`layouthero-recovery-${id}.json`);
      expect(JSON.parse(file.bytes.toString("utf8")).projectId).toBe(id);
    }));

  it("RS03: undo and redo work after the browser process ended; a project without history says so", { timeout: 180_000 }, async () => {
    const dir = tempDir("rs03");
    let context = await app.profile(dir);
    try {
      let page = context.pages()[0] ?? (await context.newPage());
      const id = await createBlank(page, app.base, "RS03");
      const url = page.url();
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      await nameField(page).fill("State B");
      await until(async () => nodesOf((await storedProject(page, id)).document)[0]?.name, (name) => name === "State B", "B is stored");
      await context.close();

      context = await app.profile(dir);
      page = context.pages()[0] ?? (await context.newPage());
      await page.goto(url);
      await until(() => layerNames(page), (names) => names[0] === "State B", "B is open");
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await until(() => layerNames(page), (names) => names.length === 1 && names[0] !== "State B", "A after undo");
      await page.getByRole("button", { name: /^Redo/ }).first().click();
      await until(() => layerNames(page), (names) => names[0] === "State B", "B after redo");
      await saved(page);
      await context.close();

      context = await app.profile(dir);
      page = context.pages()[0] ?? (await context.newPage());
      await page.goto(`${app.base}/projects`);
      await page.getByTestId("projects-view-title").waitFor();
      await page.evaluate(async (name) => {
        const db = await new Promise<IDBDatabase>((resolve) => {
          const request = indexedDB.open(name);
          request.onsuccess = () => resolve(request.result);
        });
        const tx = db.transaction("history", "readwrite");
        tx.objectStore("history").clear();
        await new Promise((resolve) => (tx.oncomplete = resolve));
        db.close();
      }, DB_NAME);
      await page.goto(url);
      await until(() => layerNames(page), (names) => names[0] === "State B", "B is open");
      expect(await page.getByRole("button", { name: /^Undo/ }).first().isDisabled()).toBe(true);
      await page.getByRole("button", { name: /^History/ }).first().click();
      await page.getByRole("dialog").getByText("History from before the reopen is unavailable. Only the current version remains.").waitFor();
    } finally {
      await context.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("RS04, M1-10.02: after A, B, undo, C the named point B opens as a copy, redo is off, and restoring A keeps B", { timeout: 180_000 }, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "RS04");
      const url = page.url();
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      await nameField(page).fill("State B");
      await until(() => layerNames(page), (names) => names[0] === "State B", "B");
      const history = page.getByRole("dialog");
      const openHistory = () => page.getByRole("button", { name: /^History/ }).first().click();
      await openHistory();
      await history.getByLabel("Point name").fill("Point B");
      await history.getByRole("button", { name: "Name the current point" }).click();
      await history.getByRole("button", { name: "Close history" }).click();
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await until(() => layerNames(page), (names) => names[0] !== "State B", "A");
      await nameField(page).fill("State C");
      await until(() => layerNames(page), (names) => names[0] === "State C", "C");
      await saved(page);
      await page.reload();
      await until(() => layerNames(page), (names) => names[0] === "State C", "C after a reload");
      expect(await page.getByRole("button", { name: /^Redo/ }).first().isDisabled()).toBe(true);

      await openHistory();
      await history.getByRole("button", { name: /^Version \d+: Point B/ }).click();
      await history.getByRole("button", { name: "Open as a project copy" }).click();
      await page.waitForURL((next) => !next.pathname.includes(id));
      await until(() => layerNames(page), (names) => names[0] === "State B", "the copy holds B");
      await page.goto(url);
      await until(() => layerNames(page), (names) => names[0] === "State C", "the project still holds C");

      // Compare, then bring A back: a new revision D, B stays available, looking changed nothing.
      const before = await storedProject(page, id);
      await openHistory();
      const entries = history.getByRole("list", { name: "Versions" }).getByRole("button");
      // Point B is on the list too, but undo no longer reaches it: it can only be opened as a copy.
      const texts = (await entries.allInnerTexts()).filter((text) => !text.includes("Point B"));
      const target = Math.min(...texts.map((text) => Number(/Version (\d+)/.exec(text)![1])).filter((revision) => revision > 1));
      await entries.filter({ hasText: new RegExp(`Version ${target}\\b`) }).click();
      await history.getByRole("status", { name: "Version comparison" }).filter({ hasText: /After restoring/ }).waitFor();
      expect(await storedProject(page, id)).toEqual(before);
      await history.getByRole("button", { name: "Restore the selected point" }).click();
      await history.getByRole("button", { name: "Close history" }).click();
      await until(() => layerNames(page), (names) => names[0] !== "State C" && names[0] !== "State B", "A is back");
      await saved(page);
      await page.reload();
      await until(() => layerNames(page), (names) => names.length === 1 && names[0] !== "State C", "A after a reload");
      expect((await storedProject(page, id)).document.manifest.revision).toBeGreaterThan(before.document.manifest.revision);
      await openHistory();
      await history.getByRole("button", { name: "Named: 1" }).click();
      expect(await entries.allInnerTexts()).toEqual([expect.stringContaining("Point B")]);
    }));
});
