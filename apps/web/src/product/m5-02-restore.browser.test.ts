/**
 * @vitest-environment node
 *
 * M5-02.02: the "volume" of a local-first project is the browser profile. A .lhproj backup is made,
 * the whole profile is destroyed, and the backup restores the same document, revision and asset in
 * an empty one. A damaged backup is refused and leaves the working set as it was. The local app has
 * no accounts or permissions, so there are none to compare; the self-host server stores nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "playwright";
import { requireInCi, startBuiltApp, type BuiltApp } from "../test/builtApp.ts";
import { importKit } from "../test/kitProject.ts";
import { exportProject } from "../test/realApp.ts";

let app: BuiltApp | null = null;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-m502-"));
const open: BrowserContext[] = [];

beforeAll(async () => {
  try {
    await (await chromium.launch()).close();
    app = await startBuiltApp();
  } catch (error) {
    requireInCi(error instanceof Error ? error.message.split("\n")[0]! : String(error));
  }
}, 180_000);

afterAll(async () => {
  for (const context of open) await context.close().catch(() => undefined);
  await app?.close();
  fs.rmSync(scratch, { recursive: true, force: true });
});

async function launch(name: string): Promise<{ context: BrowserContext; page: Page; directory: string }> {
  const directory = path.join(scratch, name);
  const context = await chromium.launchPersistentContext(directory, { headless: true, locale: "pl-PL", viewport: { width: 1440, height: 900 } });
  open.push(context);
  return { context, directory, page: context.pages()[0] ?? (await context.newPage()) };
}

interface StoredSet {
  projects: { title: string; revision: number; pages: { nodes: unknown[] }[]; tokens: unknown; components: unknown }[];
  assets: { sha256: string; mimeType: string; byteSize: number }[];
}

/** What is durably stored, without the ids a restored copy gets anew. */
function stored(page: Page): Promise<StoredSet> {
  return page.evaluate(
    () =>
      new Promise<StoredSet>((resolve, reject) => {
        const request = indexedDB.open("layouthero-checkpoints");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const transaction = request.result.transaction(["projects", "assets"], "readonly");
          const projects = transaction.objectStore("projects").getAll();
          const assets = transaction.objectStore("assets").getAll();
          transaction.oncomplete = () => {
            request.result.close();
            resolve({
              projects: (projects.result as { title: string; documentRevision: number; documentJson: string }[]).map((record) => {
                const document = JSON.parse(record.documentJson);
                return { title: record.title, revision: record.documentRevision, pages: document.manifest.pages, tokens: document.tokens, components: document.components };
              }),
              assets: (assets.result as { sha256: string; mimeType: string; byteSize: number }[]).map(({ sha256, mimeType, byteSize }) => ({ sha256, mimeType, byteSize })),
            });
          };
        };
      }),
  );
}

async function importBackup(page: Page, file: string): Promise<void> {
  await page.goto(`${app!.url}/projects`);
  await page.getByLabel("Plik archiwum .lhproj").setInputFiles(file);
}

describe("M5-02.02 restore after a volume failure", () => {
  it("restores revision, layers and asset from a backup, and refuses a damaged one", async (ctx) => {
    if (!app) return ctx.skip();
    const first = await launch("original");
    await importKit(first.page, app.url, "kit-saas", "M5-02 restore");
    await first.page.goto(`${app.url}/p/${new URL(first.page.url()).pathname.split("/")[2]}`);
    await first.page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
    const kit = await stored(first.page);
    await first.page.getByRole("button", { name: "Ramka (F)", exact: true }).click();
    await first.page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').focus();
    await first.page.keyboard.press("Enter");
    // The layer is there at once; the project is saved after half a second of rest, which leaves a busy computer
    // no room in the one second that a poll waits by itself.
    const layers = (document: { pages: { nodes: unknown[] }[] }) => document.pages.reduce((count, page) => count + page.nodes.length, 0);
    await expect.poll(async () => layers((await stored(first.page)).projects[0]!), { timeout: 15_000 }).toBe(layers(kit.projects[0]!) + 1);
    const original = await stored(first.page);
    expect(original.assets).toHaveLength(1);
    const backup = path.join(scratch, "backup.lhproj");
    fs.writeFileSync(backup, (await exportProject(first.page)).bytes);
    await first.context.close();
    fs.rmSync(first.directory, { recursive: true, force: true });

    const second = await launch("replacement");
    await second.page.goto(`${app.url}/projects`);
    await second.page.getByRole("heading", { name: "Projekty", exact: true, level: 1 }).waitFor();
    await importBackup(second.page, backup);
    // A clean import opens the restored project in Design.
    await second.page.waitForURL(/\/p\/[^/]+\/design\/[^/]+$/);
    await second.page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])').waitFor();
    const restored = await stored(second.page);
    expect(restored.assets).toEqual(original.assets);
    expect(restored.projects).toEqual(original.projects);

    const damaged = fs.readFileSync(backup);
    damaged[damaged.length - 1] = damaged[damaged.length - 1]! ^ 0xff;
    const damagedFile = path.join(scratch, "damaged.lhproj");
    fs.writeFileSync(damagedFile, damaged);
    await importBackup(second.page, damagedFile);
    await second.page.getByRole("alert").first().waitFor();
    expect(await stored(second.page)).toEqual(restored);
    await second.context.close();
  }, 180_000);
});
