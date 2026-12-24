// Chromium E2E: an edit made right before the tab closes (inside the 500 ms autosave debounce, with
// IndexedDB not completing the write) survives through the synchronous localStorage recovery copy.
//   edit -> close the page with runBeforeUnload -> reopen -> "Przywróć niezapisane zmiany"
//   -> the edit is in the editor and the stored revision advanced through the normal save path.
// Run: node apps/web/src/storage/__tests__/recovery.chromium.e2e.mjs
// Env: PLAYWRIGHT_PATH / CHROMIUM_PATH as in chromium.e2e.mjs. Writes no tracked evidence.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "../../..");
const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_PATH || "playwright");
const chromiumExecutable = process.env.CHROMIUM_PATH;

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Vite at ${url}`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/** Stored revision and layer names, read through a fresh repository (a different tab id). */
async function readStored(page, projectId) {
  return page.evaluate(async (id) => {
    const storage = await import("/src/storage/index.ts");
    const repo = storage.createCheckpointRepository({ tabId: `e2e-reader-${Math.random()}` });
    const opened = await repo.open(id);
    await repo.close();
    if (!opened.ok) return { ok: false, code: opened.error.code };
    return {
      ok: true,
      revision: opened.value.revision,
      layers: opened.value.document.manifest.pages.flatMap((p) => p.nodes.map((n) => n.name)),
    };
  }, projectId);
}

const recoveryKeys = (page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("lh-recovery-")));

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = spawn(
    path.join(WEB_DIR, "node_modules/.bin/vite"),
    ["--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: WEB_DIR, stdio: ["ignore", "pipe", "pipe"] },
  );
  let browser;
  try {
    await waitForServer(baseUrl);
    browser = await playwright.chromium.launch({
      ...(chromiumExecutable ? { executablePath: chromiumExecutable } : {}),
      headless: true,
    });
    const context = await browser.newContext();

    // Tab 1: create a project and wait for the editor.
    const page1 = await context.newPage();
    page1.on("dialog", (dialog) => void dialog.accept()); // beforeunload "unsaved changes" prompt
    await page1.goto(`${baseUrl}/projects/new`, { waitUntil: "domcontentloaded" });
    await page1.getByLabel(/Nazwa projektu/i).fill("Odzyskiwanie E2E");
    await page1.getByRole("button", { name: /Utwórz projekt/i }).click();
    const canvas = page1.getByRole("application", { name: "Płótno projektu" });
    await canvas.waitFor({ timeout: 60000 });
    const projectId = decodeURIComponent(/\/p\/([^/]+)\//.exec(new URL(page1.url()).pathname)?.[1] ?? "");
    assert.ok(projectId, "project id in URL");

    const before = await readStored(page1, projectId);
    assert.equal(before.ok, true);

    // From here on IndexedDB never completes a write in this tab: the closing tab cannot save.
    await page1.evaluate(() => {
      const original = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
        if (mode === "readwrite") throw new DOMException("simulated: write did not complete", "AbortError");
        return original.call(this, stores, mode, ...rest);
      };
    });

    // Edit: draw a rectangle, then close at once (well inside the 500 ms debounce).
    await page1.getByRole("button", { name: "Prostokąt (R)" }).click();
    const box = await canvas.boundingBox();
    assert.ok(box, "canvas box");
    await page1.mouse.move(box.x + 120, box.y + 120);
    await page1.mouse.down();
    await page1.mouse.move(box.x + 260, box.y + 220, { steps: 4 });
    await page1.mouse.up();
    await page1.getByRole("treeitem", { name: /Prostokąt/ }).first().waitFor({ timeout: 10000 });
    await page1.close({ runBeforeUnload: true });

    // Tab 2 (same profile): the durable version has no edit, a recovery copy exists.
    const page2 = await context.newPage();
    await page2.goto(`${baseUrl}/projects`, { waitUntil: "domcontentloaded" });
    const keys = await recoveryKeys(page2);
    assert.equal(keys.length, 1, `one recovery copy expected, got ${JSON.stringify(keys)}`);
    assert.ok(keys[0].startsWith(`lh-recovery-v1:${projectId}:`), keys[0]);
    const durableAfterClose = await readStored(page2, projectId);
    assert.deepEqual(durableAfterClose, before, "the closed tab did not manage to save");

    // Reopen: prompt with summary, restore.
    await page2.goto(`${baseUrl}/p/${projectId}`, { waitUntil: "domcontentloaded" });
    await page2.getByTestId("recovery-prompt").waitFor({ timeout: 60000 });
    const summary = await page2.getByTestId("recovery-summary").innerText();
    assert.match(summary, /Zmienione warstwy: 1\./);
    await page2.getByRole("button", { name: "Przywróć niezapisane zmiany" }).click();
    await page2.getByRole("application", { name: "Płótno projektu" }).waitFor({ timeout: 60000 });
    await page2.getByRole("treeitem", { name: /Prostokąt/ }).first().waitFor({ timeout: 10000 });

    // The restore went through the normal save path: revision advanced, edit is durable, copy gone.
    let after;
    const deadline = Date.now() + 15000;
    do {
      after = await readStored(page2, projectId);
      if (after.ok && after.revision > before.revision) break;
      await page2.waitForTimeout(150);
    } while (Date.now() < deadline);
    assert.equal(after.ok, true);
    assert.ok(after.revision > before.revision, `revision ${before.revision} -> ${after.revision}`);
    assert.ok(after.layers.some((name) => /Prostokąt/.test(name)), JSON.stringify(after.layers));
    assert.deepEqual(await recoveryKeys(page2), []);

    console.log(
      JSON.stringify({ recoveryE2e: "ok", projectId: "<fake>", revisionBefore: before.revision, revisionAfter: after.revision, layers: after.layers, summary }, null, 2),
    );
    await context.close();
  } finally {
    if (browser) await browser.close();
    server.kill("SIGTERM");
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
