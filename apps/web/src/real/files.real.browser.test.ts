/**
 * @vitest-environment node
 *
 * .lhproj files, shared images and limits on the real path: the built app, its own file inputs and downloads,
 * and Chromium's IndexedDB. The older tests of RS05, RS07-RS12, SE09, M1-06.02 and M2-02.04 use a mocked IndexedDB.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { decodeArchiveBytes, encodeArchiveBytes, parseId, sha256Hex, MAX_ARCHIVE_BYTES, type Document, type Node } from "@layouthero/core";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { NEEDS_DEVTOOLS, DB_NAME, canvasOf, chooseFile, close, coloursAt, createBlank, downloadOf, exportProject, draw, importFile, layerNames, nodesOf, pack, projectIdOf, readDb, saved, startRealApp, storedProject, until, type RealApp } from "../test/realApp.ts";

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/core/src/__fixtures__");
const RED = encodePng(40, 40, gridRgba(40, 40, () => [220, 30, 40, 255]));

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

/** A frame with texts and an image layer; `heavy` adds a hidden text of that many characters. */
async function imageDocument(heavy = 0): Promise<{ document: Document; sha: string }> {
  const sha = await sha256Hex(RED);
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const text = page.nodes.find((node) => node.kind === "text")!;
  const image = { ...structuredClone(text), id: parseId("photo"), kind: "image", name: "Photo", asset_ref: sha, geometry: { x: 260, y: 200, width: 40, height: 40, rotation: 0 } } as Node;
  delete (image as { text?: unknown }).text;
  page.nodes.push(image);
  page.nodes[0]!.children.push(image.id);
  if (heavy > 0) {
    page.nodes.push({ ...structuredClone(text), id: parseId("heavy"), name: "Heavy", visible: false, text: { ...text.text!, characters: "a".repeat(heavy) } } as Node);
    page.nodes[0]!.children.push(parseId("heavy"));
  }
  return { document, sha };
}

const archiveInput = (page: Page) => page.getByLabel(".lhproj archive file");
const choose = (page: Page, bytes: Buffer, name?: string) => chooseFile(page, app.base, bytes, name);
const importOk = (page: Page, bytes: Buffer) => importFile(page, app.base, bytes);

/** Chooses the file, waits for the refusal and checks that the database is untouched. */
async function refused(page: Page, bytes: Buffer, name?: string): Promise<string> {
  await page.goto(`${app.base}/projects`);
  await page.getByTestId("library-trash").waitFor();
  const before = await readDb(page);
  await choose(page, bytes, name);
  const alert = page.locator(".lh-projects-banner[role=alert]");
  await alert.waitFor();
  expect(await readDb(page)).toEqual(before);
  return alert.innerText();
}

/** Aborts the transaction of the next write to the store after `writes` writes to it, as a failing disk would. */
async function abortAfter(page: Page, store: string, writes: number): Promise<void> {
  await page.evaluate(
    ([target, count]) => {
      const put = IDBObjectStore.prototype.put;
      let seen = 0;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        const request = put.apply(this, args);
        if (this.name === target && ++seen === count) {
          IDBObjectStore.prototype.put = put;
          const tx = this.transaction;
          request.addEventListener("success", () => tx.abort());
        }
        return request;
      };
    },
    [store, writes] as const,
  );
}

const showsPhoto = (page: Page) => until(async () => (await coloursAt(page, [[280, 220]]))[0]!, (colour) => close(colour, [220, 30, 40]), "the image is drawn on the canvas");

const withoutIds = (value: unknown) => {
  const copy = structuredClone(value) as { manifest: Record<string, unknown> };
  for (const key of ["project_id", "document_id", "updated_at", "created_at", "revision"]) delete copy.manifest[key];
  return copy;
};

describe("files on the real path", () => {
  it("RS07, RS10, M2-02.04: export, empty profile, import twice; broken files and a failure after the last image leave no trace", { timeout: 240_000 }, async () => {
    const { document, sha } = await imageDocument();
    let exported!: Buffer;
    let original!: unknown;
    await inContext(async (page) => {
      const id = await importOk(page, await pack(document, [RED]));
      await showsPhoto(page);
      await page.getByRole("treeitem", { name: /^Nagłówek/ }).click();
      await page.getByLabel("Name", { exact: true }).fill("Edited here");
      await until(async () => nodesOf((await storedProject(page, id)).document).some((node) => node.name === "Edited here"), Boolean, "the edit is stored");
      const file = await exportProject(page);
      expect(file.name).toMatch(/\.lhproj$/);
      exported = file.bytes;
      original = withoutIds((await storedProject(page, id)).document);
    });
    await inContext(async (page) => {
      const first = await importOk(page, exported);
      await showsPhoto(page);
      expect(withoutIds((await storedProject(page, first)).document)).toEqual(original);
      const second = await importOk(page, exported);
      await showsPhoto(page);
      expect(second).not.toBe(first);
      let db = await readDb(page);
      expect(db.projects!.map((row) => row.projectId).sort()).toEqual([first, second].sort());
      const blobs = JSON.stringify(db.assetBlobs);
      expect(blobs).toContain(`${RED.length}:${sha}`);

      // An edit of one copy does not reach the other.
      await page.getByRole("treeitem", { name: /^Edited here/ }).click();
      await page.getByLabel("Name", { exact: true }).fill("Only the second");
      await until(async () => nodesOf((await storedProject(page, second)).document).some((node) => node.name === "Only the second"), Boolean, "stored");
      expect(withoutIds((await storedProject(page, first)).document)).toEqual(original);

      const entries = decodeArchiveBytes(new Uint8Array(exported)).entries;
      const asset = entries.find((entry) => entry.name.includes(sha))!;
      const changed = asset.data.slice();
      changed[changed.length - 20]! ^= 1;
      await refused(page, exported.subarray(0, Math.floor(exported.length * 0.6)));
      await refused(page, Buffer.from(encodeArchiveBytes(entries.filter((entry) => entry !== asset))));
      await refused(page, Buffer.from(encodeArchiveBytes(entries.map((entry) => (entry === asset ? { ...entry, data: changed } : entry)))));

      // The disk fails right after the image was written.
      await page.goto(`${app.base}/projects`);
      await page.getByTestId("library-trash").waitFor();
      db = await readDb(page);
      for (const store of ["assetBlobs", "assetRefs", "assets"].filter((name) => db[name]!.length > 0)) {
        await abortAfter(page, store, 1);
        await archiveInput(page).setInputFiles({ name: "again.lhproj", mimeType: "application/octet-stream", buffer: exported });
        await page.locator(".lh-projects-banner[role=alert]").waitFor();
        expect(await readDb(page), store).toEqual(db);
        await page.reload();
        await page.getByTestId("library-trash").waitFor();
      }
      // The same file goes in once the disk works.
      await importOk(page, exported);
      await showsPhoto(page);
    });
  });

  // LH_PROJECTS=<folder>: the same check for real projects, for example those of an audit.
  it.skipIf(!process.env.LH_PROJECTS)("every project of a folder comes back the same offline in an empty profile", { timeout: 240_000 }, async () => {
    const dir = process.env.LH_PROJECTS!;
    for (const name of fs.readdirSync(dir).filter((file) => file.endsWith(".lhproj")).sort()) {
      const view = async (page: Page) => {
        const document = withoutIds((await storedProject(page, projectIdOf(page))).document);
        await page.waitForTimeout(1_500);
        const db = await readDb(page);
        return { document, picture: await canvasOf(page).screenshot({ animations: "disabled" }), files: db.assetBlobs!.map((row) => row.bytes).sort() };
      };
      const exportFile = async (page: Page) => (await exportProject(page)).bytes;
      let file!: Buffer;
      let before!: Awaited<ReturnType<typeof view>>;
      await inContext(async (page) => {
        await importOk(page, fs.readFileSync(path.join(dir, name)));
        before = await view(page);
        file = await exportFile(page);
      });
      await inContext(async (page, context) => {
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("library-trash").waitFor();
        await page.waitForTimeout(2_500); // the offline copy of the app is stored
        await context.setOffline(true);
        await archiveInput(page).setInputFiles({ name, mimeType: "application/octet-stream", buffer: file });
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        await canvasOf(page).waitFor();
        const after = await view(page);
        expect(after.document, name).toEqual(before.document);
        expect(after.files, name).toEqual(before.files);
        expect(after.picture.equals(before.picture), `${name}: picture`).toBe(true);
        expect((await exportFile(page)).byteLength, name).toBe(file.byteLength);
        console.log(`${name}: document, stored files and canvas are the same offline (${file.byteLength} bytes)`);
      });
    }
  });

  it("RS08: every older file opens in the current format, a second import gives the same content, a failure keeps the database", { timeout: 180_000 }, () =>
    inContext(async (page) => {
      for (const name of ["archive-v0-doc-v0", "archive-v0-doc-v1", "archive-v1-doc-v0", "archive-v1-doc-v1"]) {
        const file = path.join(fixtures, `${name}.lhproj`);
        const bytes = fs.readFileSync(file);
        const imported: unknown[] = [];
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("library-trash").waitFor();
        const before = await readDb(page);
        await abortAfter(page, "projects", 1);
        await archiveInput(page).setInputFiles(file);
        await page.locator(".lh-projects-banner[role=alert]").waitFor();
        expect(await readDb(page), name).toEqual(before);
        for (let round = 0; round < 2; round += 1) {
          await choose(page, bytes, `${name}.lhproj`);
          const report = page.getByTestId("import-report-open");
          if (name !== "archive-v1-doc-v1") await report.click();
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await canvasOf(page).waitFor();
          const stored = await storedProject(page, projectIdOf(page));
          expect((stored.document.manifest as unknown as { format_version: number }).format_version).toBe(1);
          expect(nodesOf(stored.document).length).toBeGreaterThan(0);
          imported.push(withoutIds(stored.document));
        }
        expect(imported[1], name).toEqual(imported[0]);
        expect(fs.readFileSync(file).equals(bytes)).toBe(true);
      }
    }));

  it("RS09: a newer file is refused before anything is written, and the original can be kept byte for byte", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      for (const name of ["archive-v2-doc-v2", "archive-v1-required-feature-future", "archive-v1-doc-required-feature-future"]) {
        const bytes = fs.readFileSync(path.join(fixtures, `${name}.lhproj`));
        expect(await refused(page, bytes, `${name}.lhproj`)).toMatch(/newer version of LayoutHero.*Update the app/s);
        const kept = await downloadOf(page, () => page.locator(".lh-projects-banner[role=alert]").getByRole("button", { name: /original file/i }).click());
        expect(kept.name).toBe(`${name}.lhproj`);
        expect(kept.bytes.equals(bytes)).toBe(true);
      }
      // A newer document already in the database (written by a newer app): it is not opened, saved or converted.
      const id = await createBlank(page, app.base, "Newer");
      const url = page.url();
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      await page.goto(`${app.base}/projects`);
      await page.getByTestId("project-card").first().waitFor();
      await page.evaluate(
        async ([name, project]) => {
          const db = await new Promise<IDBDatabase>((resolve) => {
            const request = indexedDB.open(name);
            request.onsuccess = () => resolve(request.result);
          });
          const tx = db.transaction("projects", "readwrite");
          const rows = tx.objectStore("projects");
          rows.get(project).onsuccess = (event) => {
            const row = (event.target as IDBRequest).result as { documentJson: string; formatVersion: number };
            const document = JSON.parse(row.documentJson) as { manifest: { format_version: number } };
            document.manifest.format_version = 2;
            rows.put({ ...row, documentJson: JSON.stringify(document), formatVersion: 2 });
          };
          await new Promise((resolve) => (tx.oncomplete = resolve));
          db.close();
        },
        [DB_NAME, id] as const,
      );
      const before = (await readDb(page)).projects;
      await page.goto(url);
      await page.getByRole("alert").first().waitFor();
      expect(await canvasOf(page).count()).toBe(0);
      expect((await readDb(page)).projects).toEqual(before);
    }));

  it("RS05: history over the 8 MB limit drops old points, keeps the named one with its image, and an interrupted save keeps the old index", { timeout: 300_000 }, () =>
    inContext(async (page) => {
      const { document } = await imageDocument(400_000);
      const id = await importOk(page, await pack(document, [RED]));
      const url = page.url();
      await showsPhoto(page);
      const history = page.getByRole("dialog");
      await page.getByRole("button", { name: /^History/ }).first().click();
      await history.getByLabel("Point name").fill("With photo");
      await history.getByRole("button", { name: "Name the current point" }).click();
      await history.getByRole("button", { name: "Close history" }).click();
      await page.getByRole("treeitem", { name: /^Photo/ }).click();
      await canvasOf(page).focus();
      await page.keyboard.press("Delete");
      await until(() => layerNames(page), (names) => !names.includes("Photo"), "the image layer is gone");
      await page.getByRole("treeitem", { name: /^Nagłówek/ }).click();
      const name = page.getByLabel("Name", { exact: true });
      const storedName = async (value: string) => until(async () => nodesOf((await storedProject(page, id)).document).some((node) => node.name === value), Boolean, `${value} is stored`, 30_000);
      for (let step = 1; step <= 30; step += 1) {
        await name.fill(`Step ${step}`);
        if (step % 5 === 0) await storedName(`Step ${step}`);
      }
      await saved(page);
      const row = async () => (await readDb(page)).history!.find((item) => item.projectId === id)!;
      const kept = await row();
      const text = JSON.stringify(kept);
      expect(text.length).toBeLessThanOrEqual(8 * 1024 * 1024 * 1.2);
      expect(text).toContain("With photo");

      // The next save is cut after the history record was written.
      const before = await readDb(page);
      await abortAfter(page, "history", 1);
      await name.fill("Interrupted");
      await page.locator(".lh-statusbar-save [role=alert]").waitFor();
      expect(await readDb(page)).toEqual(before);

      // The cut change is offered back; the saved project waits untouched until the user chooses.
      await page.goto(url);
      await page.getByText("Unsaved changes found").waitFor();
      expect(await readDb(page)).toEqual(before);
      await page.getByRole("button", { name: "Discard", exact: true }).click();
      await until(() => layerNames(page), (names) => names.includes("Step 30"), "the last saved state opens");
      await page.getByRole("button", { name: /^History/ }).first().click();
      expect(await history.getByRole("list", { name: "Versions" }).getByRole("button").count()).toBeLessThan(31);
      await history.getByRole("button", { name: /^Version \d+: With photo/ }).click();
      await history.getByRole("button", { name: "Open as a project copy" }).click();
      await page.waitForURL((next) => !next.pathname.includes(id));
      await until(() => layerNames(page), (names) => names.includes("Photo"), "the named point holds the image layer");
      await showsPhoto(page);
    }));

  it("RS11, M1-07.04: two projects share one image; trash, delete for ever and restore under a taken name keep it", { timeout: 240_000 }, () =>
    inContext(async (page) => {
      const { document, sha } = await imageDocument();
      const first = await importOk(page, await pack(document, [RED]));
      const menu = async (id: string, item: string) => {
        await page.locator(`[data-testid=project-card][data-project-id="${id}"]`).getByTestId("project-menu-button").click();
        await page.getByTestId(item).click();
      };
      const list = async () => {
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("library-trash").waitFor();
      };
      const stored = async (id: string) => (await readDb(page)).projects!.find((row) => row.projectId === id);
      await list();
      const source = await stored(first);
      await menu(first, "duplicate-project-button");
      const duplicate = page.getByRole("dialog");
      await duplicate.getByRole("textbox").fill("Inspect");
      await duplicate.getByRole("button", { name: "Duplicate" }).last().click();
      await until(() => page.getByTestId("project-card").count(), (count) => count === 2, "the copy is listed");
      const titles = await page.getByTestId("project-title").allInnerTexts();
      expect(new Set(titles).size).toBe(2);
      expect(await stored(first)).toEqual(source);
      const second = (await readDb(page)).projects!.map((row) => row.projectId as string).find((id) => id !== first)!;
      const blobs = async () => ((await readDb(page)).assetBlobs ?? []).filter((row) => JSON.stringify(row).includes(sha)).length;
      expect(await blobs()).toBe(1);

      // An interrupted move to the trash changes nothing.
      const before = await readDb(page);
      await abortAfter(page, "trash", 1);
      await menu(first, "delete-project-button");
      await page.getByTestId("delete-confirm").click();
      await page.locator(".lh-projects-banner[role=alert]").waitFor();
      expect(await readDb(page)).toEqual(before);

      await list();
      await menu(first, "delete-project-button");
      await page.getByTestId("delete-confirm").click();
      await page.getByTestId("library-trash").click();
      await page.getByTestId("trash-item").waitFor();
      await page.goto(`${app.base}/p/${second}`);
      await canvasOf(page).waitFor();
      await showsPhoto(page);

      // Another project takes the name; the restored one gets a new name and both keep theirs.
      await createBlank(page, app.base, "Inspect");
      await list();
      await page.getByTestId("library-trash").click();
      await page.getByTestId("restore-trash-button").click();
      await page.getByTestId("projects-trash-empty").waitFor();
      await list();
      await until(() => page.getByTestId("project-card").count(), (count) => count === 3, "restored");
      const names = await page.getByTestId("project-title").allInnerTexts();
      expect(names).toContain("Inspect");
      expect(new Set(names).size).toBe(3);
      const restored = (await readDb(page)).projects!.find((row) => row.projectId !== second && String(row.documentJson).includes(sha))!.projectId as string;
      await page.goto(`${app.base}/p/${restored}`);
      await canvasOf(page).waitFor();
      await showsPhoto(page);

      // Delete one for ever: the image stays for the other. Delete both: it may go.
      await list();
      await menu(restored, "delete-project-button");
      await page.getByTestId("delete-confirm").click();
      await page.getByTestId("library-trash").click();
      await page.getByTestId("delete-trash-button").click();
      await page.getByRole("dialog").getByRole("button").last().click();
      await page.getByTestId("projects-trash-empty").waitFor();
      expect(await blobs()).toBe(1);
      await page.goto(`${app.base}/p/${second}`);
      await canvasOf(page).waitFor();
      await showsPhoto(page);
    }));

  it("RS12, M1-06.02: the browser's own full disk keeps the edit, offers a copy, and one retry after freeing space saves it", { timeout: 180_000 }, ({ skip }) => {
    skip(app.engine !== "chromium", NEEDS_DEVTOOLS);
    return inContext(async (page, context) => {
      const { document } = await imageDocument(400_000);
      const id = await importOk(page, await pack(document, [RED]));
      await saved(page).catch(() => undefined);
      const cdp = await context.newCDPSession(page);
      // Less than the document alone: a part of the usage now is not enough, it falls when the browser packs its files.
      await cdp.send("Storage.overrideQuotaForOrigin", { origin: app.base, quotaSize: 1 });
      // Chromium keeps its last answer about free space for 30 seconds.
      await page.waitForTimeout(31_000);
      const before = await storedProject(page, id);
      await page.getByRole("treeitem", { name: /^Nagłówek/ }).click();
      await page.getByLabel("Name", { exact: true }).fill("Kept in memory");
      const alert = page.locator(".lh-statusbar-save [role=alert]");
      await alert.filter({ hasText: /Local storage is full/ }).waitFor();
      expect(await storedProject(page, id)).toEqual(before);

      // A refused download does not clear the edit.
      await page.evaluate(() => {
        const state = window as unknown as { createUrl: typeof URL.createObjectURL };
        state.createUrl = URL.createObjectURL;
        URL.createObjectURL = () => {
          throw new Error("refused");
        };
      });
      const recovery = page.getByTestId("storage-download-recovery").first();
      await recovery.click();
      await page.getByRole("alert").filter({ hasText: /recovery copy/i }).first().waitFor();
      await page.evaluate(() => (URL.createObjectURL = (window as unknown as { createUrl: typeof URL.createObjectURL }).createUrl));
      const file = await downloadOf(page, () => recovery.click());
      expect(file.bytes.toString("utf8")).toContain("Kept in memory");

      await cdp.send("Storage.overrideQuotaForOrigin", { origin: app.base });
      await page.getByTestId("storage-retry-save").first().click();
      await saved(page);
      const after = await storedProject(page, id);
      expect(after.revision).toBe(before.revision + 1);
      expect(after.document.manifest.revision).toBe(before.document.manifest.revision + 1);
      expect(nodesOf(after.document).filter((node) => node.name === "Kept in memory")).toHaveLength(1);
    });
  });

  it("RS06, M1-06.02: two tabs edit the same revision; the second, which heard nothing, cannot overwrite and keeps its own copy", { timeout: 180_000 }, () =>
    inContext(async (page, context) => {
      const id = await createBlank(page, app.base, "RS06");
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      const url = page.url();
      // As after sleep: no message from other tabs arrives.
      const second = await context.newPage();
      await second.addInitScript(() => {
        (window as unknown as { BroadcastChannel?: unknown }).BroadcastChannel = undefined;
      });
      await second.goto(url);
      await second.getByRole("treeitem").first().click();
      await page.getByRole("treeitem").first().click();
      await page.getByLabel("Name", { exact: true }).fill("From tab one");
      await until(async () => nodesOf((await storedProject(page, id)).document)[0]!.name, (name) => name === "From tab one", "tab one is stored");
      const winner = await storedProject(page, id);
      await second.getByLabel("Name", { exact: true }).fill("From tab two");
      const problem = second.getByTestId("save-failed");
      await problem.waitFor();
      expect(await problem.innerText()).toMatch(/Another tab saved this project\. Your changes are only in this tab\./);
      expect((await problem.boundingBox())!.height, "the conflict is one short bar").toBeLessThanOrEqual(60);
      await problem.getByTestId("save-problem-details").click();
      const compare = problem.locator(".lh-conflict-compare");
      await compare.waitFor();
      await until(() => compare.innerText(), (text) => /From tab/.test(text), "the comparison names the layer");
      expect(await storedProject(page, id)).toEqual(winner);

      // Neither a further edit, the save key nor a hidden tab forces it through.
      await second.getByLabel("Name", { exact: true }).fill("From tab two again");
      await second.keyboard.press("ControlOrMeta+s");
      await page.bringToFront();
      await second.waitForTimeout(1_500);
      expect(await storedProject(page, id)).toEqual(winner);

      // Nor does the history; its refusal is one line, and the canvas keeps its room.
      const canvasHeight = async () => (await second.locator(".lh-canvas-view").boundingBox())!.height;
      const roomBefore = await canvasHeight();
      await second.getByRole("button", { name: /^History/ }).first().click();
      const history = second.getByRole("dialog", { name: "History" });
      await history.locator(".lh-history-entry").nth(1).click();
      await history.getByRole("button", { name: "Restore the selected point" }).click();
      await second.keyboard.press("Escape");
      const refusal = second.locator(".lh-editor-alert");
      await refusal.waitFor();
      if (process.env.LH_SHOTS) await second.screenshot({ path: `${process.env.LH_SHOTS}/refusal.png` });
      expect((await refusal.boundingBox())!.height, "the refusal is one short line").toBeLessThanOrEqual(60);
      expect(await canvasHeight()).toBeGreaterThan(roomBefore - 70);
      expect(await storedProject(page, id)).toEqual(winner);

      await second.getByTestId("conflict-save-copy").first().click();
      const copy = await until(async () => (await readDb(page)).projects!.find((row) => row.projectId !== id), Boolean, "the copy");
      expect(nodesOf(JSON.parse(copy!.documentJson as string))[0]!.name).toBe("From tab two again");
      expect(await storedProject(page, id)).toEqual(winner);

      // The work is safe now: the bar is a notice with the two ways on, no longer an alarm with the same offers.
      const names = async () => (await problem.getByRole("button").allInnerTexts()).map((name) => name.trim());
      await problem.getByRole("button", { name: "Open copy" }).waitFor();
      expect(await names()).toEqual(["Open copy", "Load latest", "Details"]);
      expect(await problem.getAttribute("class")).toContain("lh-save-problem--done");
      // A further edit is not in the copy, so there is again something to save.
      await second.getByLabel("Name", { exact: true }).fill("After the copy");
      await problem.getByTestId("conflict-save-copy").waitFor();
      expect(await names()).not.toContain("Open copy");
    }));

  it("a tab without changes of its own offers only the newer version, without speaking of changes, and loads it in one press", { timeout: 120_000 }, () =>
    inContext(async (page, context) => {
      await createBlank(page, app.base, "Behind");
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      const second = await context.newPage();
      await second.goto(page.url());
      await second.getByRole("treeitem").first().waitFor();
      await page.getByRole("treeitem").first().click();
      await page.getByLabel("Name", { exact: true }).fill("From tab one");
      await page.keyboard.press("Enter");
      const problem = second.getByTestId("save-failed");
      await problem.waitFor();
      expect(await problem.innerText()).toMatch(/Another tab saved this project\. Here you see the version before that\./);
      expect((await problem.getByRole("button").allInnerTexts()).map((name) => name.trim())).toEqual(["Load latest", "Details"]);
      await problem.getByTestId("conflict-load-latest").click();
      await second.getByRole("treeitem", { name: /^From tab one/ }).waitFor();
      expect(await second.getByTestId("save-failed").count()).toBe(0);

      // With a change of its own the same tab has something to lose, and is asked first.
      await page.getByLabel("Name", { exact: true }).fill("From tab one again");
      await page.keyboard.press("Enter");
      await problem.waitFor();
      await second.getByRole("treeitem").first().click();
      await second.getByLabel("Name", { exact: true }).fill("From tab two");
      await problem.getByTestId("conflict-save-copy").waitFor();
      expect(await problem.innerText()).toMatch(/Your changes are only in this tab\./);
      await problem.getByTestId("conflict-load-latest").click();
      await second.getByRole("dialog", { name: "Load latest" }).waitFor();
    }));

  it("SE09: a file exactly at each limit goes in, one step more is refused before a write; clashing names void the whole file", { timeout: 300_000 }, () =>
    inContext(async (page) => {
      const { document } = await imageDocument();
      const good = decodeArchiveBytes(new Uint8Array(await pack(document, [RED]))).entries;
      const nfc = Buffer.from(encodeArchiveBytes([...good, { name: "assets/caf\u00e9", data: new Uint8Array(1) }, { name: "assets/cafe\u0301", data: new Uint8Array(1) }]));
      await refused(page, nfc);

      // 1,000 entries: manifest, document and 998 images.
      const images = Array.from({ length: 998 }, (_, index) => encodePng(1, 1, [index & 255, index >> 8, 7, 255]));
      const plain = makeInspectDocument();
      const full = await pack(plain, images);
      const extra = encodePng(1, 1, [1, 2, 3, 255]);
      const extraSha = await sha256Hex(extra);
      const over = decodeArchiveBytes(new Uint8Array(full)).entries;
      expect(over).toHaveLength(1000);
      const id = await importOk(page, full);
      expect((await readDb(page)).assetRefs?.length ?? 0).toBeGreaterThanOrEqual(998);
      expect(nodesOf((await storedProject(page, id)).document)).toHaveLength(4);
      await refused(page, Buffer.from(encodeArchiveBytes([...over, { name: `assets/${extraSha}`, data: extra }])));
    }));

  it("SE09, RS07: a file whose content is exactly 100 MB goes in, one byte more is refused", { timeout: 300_000 }, () =>
    inContext(async (page) => {
      const chunk = 10 * 1024 * 1024;
      const plain = makeInspectDocument();
      const build = async (total: number) => {
        // Nine images of 10 MB and one that fills the rest; the size of the two JSON parts is measured first.
        const images = (last: number) => Array.from({ length: 10 }, (_, index) => {
          const bytes = new Uint8Array(index < 9 ? chunk : last);
          bytes.set(RED);
          bytes[bytes.length - 1] = index;
          return bytes;
        });
        const sizeOf = (bytes: Buffer) => decodeArchiveBytes(new Uint8Array(bytes)).entries.filter((entry) => !entry.name.startsWith("assets/")).reduce((sum, entry) => sum + entry.data.length, 0);
        const json = sizeOf(await pack(plain, images(chunk - 100_000)));
        return pack(plain, images(total - 9 * chunk - json));
      };
      const at = await build(MAX_ARCHIVE_BYTES);
      expect(decodeArchiveBytes(new Uint8Array(at)).entries.reduce((sum, entry) => sum + entry.data.length, 0)).toBe(MAX_ARCHIVE_BYTES);
      const files = path.join(app.dist, "..");
      const file = path.join(files, `lh-limit-${process.pid}.lhproj`);
      try {
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("library-trash").waitFor();
        fs.writeFileSync(file, at);
        const entries = decodeArchiveBytes(new Uint8Array(at)).entries;
        await archiveInput(page).setInputFiles(file);
        await page.waitForURL(/\/p\/[^/]+\/design\//, { timeout: 60_000 }).catch(async (error) => {
          throw new Error(`not imported: ${(await page.locator("main").innerText()).slice(0, 600)}`, { cause: error });
        });
        const document = entries.find((entry) => entry.name === "document.json")!;
        const longer = { ...document, data: new Uint8Array([...document.data, 32]) };
        fs.writeFileSync(file, Buffer.from(encodeArchiveBytes(entries.map((entry) => (entry === document ? longer : entry)))));
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("library-trash").waitFor();
        await archiveInput(page).setInputFiles(file);
        await page.locator(".lh-projects-banner[role=alert]").waitFor({ timeout: 60_000 });
        expect(await page.getByTestId("project-card").count()).toBe(1);
      } finally {
        fs.rmSync(file, { force: true });
      }
    }));
});
