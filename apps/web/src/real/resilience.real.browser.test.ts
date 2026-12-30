/**
 * @vitest-environment node
 *
 * Failures on the real path: 100 rounds with failed transactions and a killed browser process (RS13), an update
 * from one real build to another with two open tabs (RS15), and a crash inside the inspector (RS16).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { encodePng } from "../test/pngFixture.ts";
import { packArchive, sha256Hex } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { cutOffByNextPage, canvasOf, createBlank, downloadOf, draw, layerNames, nodesOf, projectIdOf, readDb, saved, startRealApp, storedProject, tempDir, until, type RealApp } from "../test/realApp.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const oldFile = path.join(webDir, "../../packages/core/src/__fixtures__/archive-v0-doc-v0.lhproj");

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const nameField = (page: Page) => page.getByLabel("Name", { exact: true });

/** A write to the store fails and takes its transaction with it, until `stop` is called. */
async function failWrites(page: Page, store: string): Promise<() => Promise<void>> {
  await page.evaluate((target) => {
    const state = window as unknown as { put?: IDBObjectStore["put"] };
    const put = (state.put ??= IDBObjectStore.prototype.put);
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      const request = put.apply(this, args);
      if (this.name === target) {
        const tx = this.transaction;
        request.addEventListener("success", () => tx.abort());
      }
      return request;
    };
  }, store);
  return () => page.evaluate(() => void (IDBObjectStore.prototype.put = (window as unknown as { put: IDBObjectStore["put"] }).put));
}

/** Small seeded generator (mulberry32), so a failed round can be repeated. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

describe("failures on the real path", () => {
  it("RS13, M1-06.01: 100 rounds of failed writes and killed browsers lose nothing that was reported as saved", { timeout: 900_000 }, async () => {
    const seed = Number(process.env.RS13_REAL_SEED ?? 20261222);
    const next = random(seed);
    const dir = tempDir("rs13");
    const open = async () => {
      const started = await app.profile(dir);
      return { started, page: started.pages()[0] ?? (await started.newPage()) };
    };
    let { started: context, page } = await open();
    const counts: Record<string, number> = {};
    try {
      const id = await createBlank(page, app.base, "RS13");
      const url = page.url();
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      const image = encodePng(1, 1, [9, 9, 9, 255]);
      const sha = await sha256Hex(image);
      const packed = await packArchive({
        document: makeInspectDocument(),
        assets: { [sha]: image },
        manifest: { assets: { [sha]: { sha256: sha, mime_type: "image/png", byte_size: image.length, dimensions: { width: 1, height: 1 } } } },
      });
      const kinds = ["projects", "checkpoints", "history", "journal", "asset", "migration", "kill", "kill"] as const;
      let typed = 0;
      for (let round = 0; round < 100; round += 1) {
        const kind = kinds[Math.floor(next() * kinds.length)]!;
        counts[kind] = (counts[kind] ?? 0) + 1;
        const label = `round ${round} ${kind}, seed ${seed}`;
        if (kind === "asset" || kind === "migration") {
          await page.goto(`${app.base}/projects`);
          await page.getByTestId("project-card").first().waitFor();
          const before = await readDb(page);
          const stop = await failWrites(page, kind === "asset" ? "assetBlobs" : "projects");
          await page.getByLabel(".lhproj archive file").setInputFiles(
            kind === "asset" ? { name: "a.lhproj", mimeType: "application/octet-stream", buffer: Buffer.from(packed.bytes!) } : oldFile,
          );
          await page.locator(".lh-projects-banner[role=alert]").waitFor();
          await stop();
          expect(await readDb(page), label).toEqual(before);
          continue;
        }
        if (page.url() !== url) await page.goto(url);
        const row = page.getByRole("treeitem").first();
        await row.waitFor();
        if ((await row.getAttribute("aria-selected")) !== "true") await row.click();
        await nameField(page).waitFor();
        if (kind !== "kill") {
          const before = await readDb(page);
          const stop = await failWrites(page, kind);
          await nameField(page).fill(`Edit ${(typed += 1)}`);
          await page.locator(".lh-statusbar-save [role=alert]").waitFor();
          expect(await readDb(page), label).toEqual(before);
          await stop();
          await page.getByTestId("storage-retry-save").first().click();
          await saved(page);
          expect(nodesOf((await storedProject(page, id)).document)[0]!.name, label).toBe(`Edit ${typed}`);
          continue;
        }
        // Edits go on while the process is killed at a random moment.
        let confirmed = Number(/Edit (\d+)/.exec(nodesOf((await storedProject(page, id)).document)[0]!.name)?.[1] ?? 0);
        const process9 = setTimeout(() => execFileSync("pkill", ["-9", "-f", dir]), Math.floor(200 + next() * 1500));
        try {
          for (;;) {
            await nameField(page).fill(`Edit ${typed + 1}`, { timeout: 5_000 });
            typed += 1;
            if (next() < 0.5) {
              await page.locator(".lh-statusbar-save > span").filter({ hasText: /Saved locally/ }).first().waitFor({ timeout: 5_000 });
              confirmed = typed;
            }
          }
        } catch {
          clearTimeout(process9);
        }
        await context.close().catch(() => undefined);
        await until(async () => { try { execFileSync("pgrep", ["-f", dir]); return true; } catch { return false; } }, (alive) => !alive, `${label}: the browser is gone`);
        ({ started: context, page } = await open());
        await page.goto(url);
        await canvasOf(page).waitFor();
        const db = await readDb(page);
        const project = db.projects!.find((item) => item.projectId === id)!;
        const kept = Number(/Edit (\d+)/.exec(nodesOf(JSON.parse(project.documentJson as string))[0]!.name)?.[1] ?? 0);
        expect(kept, `${label}: confirmed ${confirmed}, stored ${kept}`).toBeGreaterThanOrEqual(confirmed);
        // The parts written by one transaction belong together.
        const checkpoint = db.checkpoints!.filter((item) => item.projectId === id).sort((a, b) => Number(b.storageRevision) - Number(a.storageRevision))[0]!;
        expect(checkpoint.storageRevision, label).toBe(project.storageRevision);
        expect(checkpoint.documentJson, label).toBe(project.documentJson);
        await until(() => layerNames(page), (names) => names[0] === (kept === 0 ? names[0] : `Edit ${kept}`), `${label}: the stored state opens`);
      }
      console.info(`RS13 rounds: ${JSON.stringify(counts)}`);
      expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(100);
      expect(Object.keys(counts).sort()).toEqual([...new Set(kinds)].sort());
    } finally {
      await context.close().catch(() => undefined);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("RS15: with two tabs open the app goes from build A to build B; old tabs keep A, unsaved work waits, an incomplete build C is not used", { timeout: 300_000 }, async () => {
    const dir = tempDir("rs15");
    const [a, b, c] = ["a", "b", "c"].map((name) => path.join(dir, name)) as [string, string, string];
    fs.cpSync(app.dist, a, { recursive: true });
    // B is built from changed sources: other file names, another version.
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      plugins: [{ name: "next-version", enforce: "pre", transform: (code, id) => (/i18n\/en\.ts$/.test(id) ? code.replace('"projects.title": "', '"projects.title": "Next ') : null) }],
      build: { outDir: b, emptyOutDir: true },
    });
    const versionOf = (folder: string) => /name="lh-app-version" content="([^"]+)"/.exec(fs.readFileSync(path.join(folder, "index.html"), "utf8"))![1]!;
    fs.cpSync(b, c, { recursive: true });
    const versionC = "0123456789ab";
    for (const name of ["index.html", "sw.js"]) fs.writeFileSync(path.join(c, name), fs.readFileSync(path.join(c, name), "utf8").replaceAll(versionOf(b), versionC));
    fs.rmSync(path.join(c, "lh_adapter.wasm"));
    const scripts = (folder: string) => fs.readdirSync(path.join(folder, "assets")).filter((name) => name.endsWith(".js"));
    expect(scripts(b).filter((name) => !scripts(a).includes(name)).length).toBeGreaterThan(0);

    let root = a;
    const missing: string[] = [];
    const server = http.createServer((req, res) => {
      const name = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
      const file = path.join(root, name);
      const found = file.startsWith(root) && fs.existsSync(file) && !fs.statSync(file).isDirectory();
      if (!found && path.extname(name)) {
        missing.push(name);
        res.writeHead(404).end();
        return;
      }
      const served = found ? file : path.join(root, "index.html");
      const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".html": "text/html", ".svg": "image/svg+xml" };
      res.setHeader("content-type", types[path.extname(served)] ?? "application/octet-stream");
      fs.createReadStream(served).pipe(res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const context = await app.context();
    try {
      const version = (page: Page) => page.locator('meta[name="lh-app-version"]').getAttribute("content");
      const shells = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("layouthero-shell-")).sort());
      const update = (page: Page) => page.evaluate(async () => void (await (await navigator.serviceWorker.getRegistration())!.update().catch(() => undefined)));
      const one = await context.newPage();
      const problems: string[] = [];
      one.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
      const id = await createBlank(one, base, "RS15");
      await draw(one, "f", [60, 60], [260, 260]);
      await saved(one);
      await until(() => shells(one), (names) => names.length === 1, "A is cached");
      await one.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      const two = await context.newPage();
      two.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
      await two.goto(`${base}/projects`);
      await two.getByTestId("project-card").waitFor();

      root = b;
      await update(one);
      for (const page of [one, two]) await page.getByTestId("offline-update").waitFor({ state: "attached" });
      expect(await version(one)).toBe(versionOf(a));

      // Unsaved work: the switch waits for the save.
      const stop = await failWrites(one, "projects");
      await nameField(one).fill("Before the update");
      await one.locator(".lh-statusbar-save [role=alert]").waitFor();
      await one.getByTestId("offline-update").getByRole("button", { name: "Update now" }).click();
      await one.getByTestId("offline-update").getByText(/will wait until your changes are saved/).waitFor();
      const waiting = () => one.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())!.waiting));
      expect(await waiting()).toBe(true);
      await stop();
      await one.getByTestId("storage-retry-save").first().click();
      await saved(one);
      await until(waiting, (value) => !value, "B took over after the save");

      // The server has only B now. Both old tabs open routes they had not loaded: every file must be A's.
      missing.length = 0;
      await one.locator(`a[href="/p/${id}/deliver"]`).first().click();
      await one.getByRole("heading", { level: 1 }).first().waitFor();
      await one.locator(`a[href="/p/${id}/review"]`).first().click();
      await one.getByRole("heading", { level: 1 }).first().waitFor();
      await two.getByTestId("open-project-link").click();
      // It opens on the stage used last (Review, in tab one).
      await two.locator(`a[href^="/p/${id}/design"]`).first().click();
      await canvasOf(two).waitFor();
      await until(() => layerNames(two), (names) => names[0] === "Before the update", "the saved work is there");
      expect(await version(one)).toBe(versionOf(a));
      expect(await version(two)).toBe(versionOf(a));
      expect(missing).toEqual([]);

      const three = await context.newPage();
      await three.goto(`${base}/projects`);
      await three.getByRole("heading", { level: 1, name: /^Next / }).waitFor();
      expect(await version(three)).toBe(versionOf(b));

      root = c;
      await update(three);
      await until(async () => missing.includes("/lh_adapter.wasm"), Boolean, "C was tried");
      await until(() => shells(three), (names) => !names.some((name) => name.includes(versionC)), "nothing of C is kept");
      expect(await three.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())!.waiting))).toBe(false);
      await three.reload();
      await three.getByRole("heading", { level: 1, name: /^Next / }).waitFor();
      expect(await version(three)).toBe(versionOf(b));
      expect(problems).toEqual([]);
    } finally {
      await context.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("RS16: an error inside the inspector leaves canvas, layers and the newest copy; the second one opens safe mode, without a loop", { timeout: 180_000 }, async () => {
    const context = await app.context();
    try {
      const page = await context.newPage();
      await createBlank(page, app.base, "RS16");
      await draw(page, "f", [60, 60], [260, 260]);
      await saved(page);
      await draw(page, "r", [320, 60], [420, 160]);
      await saved(page);
      await nameField(page).fill("Newest");
      await until(() => layerNames(page), (names) => names.includes("Newest"), "the edit");
      // The browser refuses to create any form field inside the inspector.
      await page.evaluate(() => {
        const state = window as unknown as { broken: boolean };
        state.broken = true;
        const create = Document.prototype.createElement;
        Document.prototype.createElement = function (this: Document, ...args: Parameters<typeof create>) {
          if (state.broken && args[0] === "input") throw new Error("inspector test failure");
          return create.apply(this, args);
        } as typeof create;
      });
      const other = page.getByRole("treeitem").filter({ hasNotText: "Newest" }).first();
      await other.click();
      const failed = page.getByTestId("view-error-inspector");
      await failed.waitFor();
      expect(await failed.getAttribute("data-safe-mode")).toBe("false");
      await canvasOf(page).waitFor();
      expect(await layerNames(page)).toContain("Newest");
      const file = await downloadOf(page, () => failed.getByRole("button", { name: "Download recovery copy" }).click());
      expect(file.bytes.toString("utf8")).toContain("Newest");

      await failed.getByRole("button").nth(1).click();
      await until(() => failed.getAttribute("data-safe-mode"), (value) => value === "true", "safe mode");
      const count = () => page.evaluate(() => sessionStorage.getItem("layouthero:view-failures"));
      const failures = await count();
      await page.waitForTimeout(1_500);
      expect(await count()).toBe(failures);
      expect(JSON.parse(failures!)).toEqual({ inspector: 2 });

      await page.evaluate(() => ((window as unknown as { broken: boolean }).broken = false));
      await failed.getByRole("button").nth(1).click();
      await failed.waitFor({ state: "detached" });
      await nameField(page).waitFor();
      expect(projectIdOf(page)).not.toBe("");
    } finally {
      await context.close();
    }
  });
});
