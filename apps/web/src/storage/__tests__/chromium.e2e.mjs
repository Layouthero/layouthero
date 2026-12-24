import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "../../..");
const CORE_ENTRY = path.resolve(WEB_DIR, "../../packages/core/src/index.ts");

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_PATH || "playwright");
const chromiumExecutable = process.env.CHROMIUM_PATH;

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

async function getFreePort() {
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

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const viteBin = path.join(WEB_DIR, "node_modules/.bin/vite");

  const server = spawn(viteBin, ["--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: WEB_DIR,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let serverStderr = "";
  server.stderr.on("data", (chunk) => {
    serverStderr += chunk.toString();
  });

  let browser;
  try {
    await waitForServer(baseUrl);
    browser = await playwright.chromium.launch({
      ...(chromiumExecutable ? { executablePath: chromiumExecutable } : {}),
      headless: true,
    });

    const context = await browser.newContext();
    const pageA = await context.newPage();
    const pageB = await context.newPage();

    pageA.on("console", (msg) => {
      if (msg.type() === "error") console.error("[pageA console.error]", msg.text());
    });
    pageA.on("response", (res) => {
      const contentType = res.headers()["content-type"] || "";
      const isExpectedSpaRoute = res.url() === `${baseUrl}/` || res.url() === `${baseUrl}/projects`;
      if (res.status() >= 400 || (!isExpectedSpaRoute && contentType.includes("text/html"))) {
        console.error("[pageA http]", res.status(), contentType, res.url());
      }
    });

    await pageA.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await pageB.goto(baseUrl, { waitUntil: "domcontentloaded" });

    // Seed unrelated localStorage secret to verify recovery export never leaks it.
    await pageA.evaluate(() => {
      window.localStorage.setItem("unrelated_api_key", "sk-chromium-secret-99999999");
    });

    // 1. Create project in Tab A, apply real @layouthero/core DocumentStore batch, save.
    const created = await pageA.evaluate(async (coreFsUrl) => {
      const storage = await import("/src/storage/index.ts");
      const core = await import(coreFsUrl);
      const repo = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-a",
      });

      const res = await repo.createProject({
        projectId: "proj-e2e",
        documentId: "doc-e2e",
        title: "Chromium E2E Project",
      });
      if (!res.ok) return { ok: false, error: res.error.code };

      const store = new core.DocumentStore({
        document: res.value.document,
        defaultActor: core.createOwnerActor("local-owner"),
      });
      const applyRes = store.applyBatch({
        expected_revision: 1,
        operations: [
          {
            kind: "CreateNode",
            node: {
              id: core.parseId("frame-hero"),
              kind: "frame",
              name: "Hero Frame",
              parent_id: null,
              children: [],
              visible: true,
              locked: false,
              geometry: { x: 0, y: 0, width: 1200, height: 800, rotation: 0 },
              layout: { kind: "none" },
              size_mode: ["fixed", "fixed"],
              min: [0, 0],
              max: [2000, 2000],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              asset_ref: null,
              component_ref: null,
              overrides: {},
              semantic_role: null,
            },
          },
        ],
      });
      if (!applyRes.ok) return { ok: false, error: applyRes.error.code };

      const saveRes = await repo.save({
        projectId: "proj-e2e",
        expectedRevision: 1,
        document: store.getDocument(),
      });
      await repo.close();
      return saveRes.ok
        ? { ok: true, revision: saveRes.value.revision }
        : { ok: false, error: saveRes.error.code };
    }, `/@fs${CORE_ENTRY}`);
    assert.deepEqual(created, { ok: true, revision: 2 });

    // 2. Real page.reload() on Tab A -> reopen verifies persisted IndexedDB data.
    await pageA.reload({ waitUntil: "domcontentloaded" });
    const reopenedAfterReload = await pageA.evaluate(async () => {
      const storage = await import("/src/storage/index.ts");
      const repo = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-a-reloaded",
      });
      const loaded = await repo.reopen("proj-e2e");
      await repo.close();
      if (!loaded.ok) return { ok: false, error: loaded.error.code };
      return {
        ok: true,
        revision: loaded.value.revision,
        title: loaded.value.title,
        nodeNames: loaded.value.document.manifest.pages[0].nodes.map((n) => n.name),
      };
    });
    assert.deepEqual(reopenedAfterReload, {
      ok: true,
      revision: 2,
      title: "Chromium E2E Project",
      nodeNames: ["Hero Frame"],
    });

    // 3. Two-tab conflict + BroadcastChannel notification + concurrent Promise.all race across Tab A and Tab B.
    await pageB.evaluate(async () => {
      const storage = await import("/src/storage/index.ts");
      const repoB = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-b",
      });
      const notifications = [];
      repoB.subscribeConflicts((ev) => notifications.push(ev));
      const openB = await repoB.open("proj-e2e");
      window.__e2eB = { repoB, openB, notifications };
    });

    const commitA3 = await pageA.evaluate(async () => {
      const storage = await import("/src/storage/index.ts");
      const repoA = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-a-2",
      });
      const openA = await repoA.open("proj-e2e");
      if (!openA.ok) return { ok: false, error: openA.error.code };

      const nextDoc = structuredClone(openA.value.document);
      nextDoc.manifest.title = "Tab A Rev 3";
      nextDoc.manifest.revision += 1;

      const saveA = await repoA.commit({
        projectId: "proj-e2e",
        expectedRevision: 2,
        document: nextDoc,
      });

      // Same-tab stale revision check (Tab A passes 2 instead of 3).
      const staleSameTab = await repoA.commit({
        projectId: "proj-e2e",
        expectedRevision: 2,
        document: nextDoc,
      });
      window.__e2eA = { repoA, doc: nextDoc };
      return {
        saveA: saveA.ok ? { ok: true, rev: saveA.value.revision } : { ok: false, code: saveA.error.code },
        staleSameTab: staleSameTab.ok ? { ok: true } : { ok: false, code: staleSameTab.error.code },
      };
    });
    assert.deepEqual(commitA3, {
      saveA: { ok: true, rev: 3 },
      staleSameTab: { ok: false, code: "REVISION_CONFLICT" },
    });

    // Give BroadcastChannel a moment to deliver across pages, then attempt stale commit in Tab B.
    await pageB.waitForTimeout(100);
    const conflictInB = await pageB.evaluate(async () => {
      const { repoB, openB, notifications } = window.__e2eB;
      const docB = structuredClone(openB.value.document);
      docB.manifest.title = "Tab B Conflicting Edit";
      docB.manifest.revision += 1;
      const res = await repoB.commit({
        projectId: "proj-e2e",
        expectedRevision: 2,
        document: docB,
      });
      return {
        notifications: notifications.map((n) => ({
          type: n.type,
          revision: n.revision,
          writerTabId: n.writerTabId,
        })),
        commitCode: res.ok ? "OK" : res.error.code,
        details: res.ok ? null : res.error.details,
      };
    });
    assert.equal(conflictInB.commitCode, "TAB_CONFLICT");
    assert.equal(conflictInB.details.currentRevision, 3);
    assert.equal(conflictInB.details.currentWriterTabId, "chromium-tab-a-2");
    assert.equal(conflictInB.notifications.length >= 1, true);
    assert.equal(conflictInB.notifications[0].revision, 3);

    // Concurrent race at revision 3 between Tab A and Tab B.
    const [raceA, raceB] = await Promise.all([
      pageA.evaluate(async () => {
        const { repoA, doc } = window.__e2eA;
        const d = structuredClone(doc);
        d.manifest.title = "Race Winner A";
        d.manifest.revision += 1;
        const res = await repoA.commit({ projectId: "proj-e2e", expectedRevision: 3, document: d });
        return res.ok ? { ok: true, rev: res.value.revision } : { ok: false, code: res.error.code };
      }),
      pageB.evaluate(async () => {
        const { repoB, openB } = window.__e2eB;
        const refreshed = await repoB.open("proj-e2e");
        const d = structuredClone((refreshed.ok ? refreshed : openB).value.document);
        d.manifest.title = "Race Winner B";
        d.manifest.revision += 1;
        const res = await repoB.commit({ projectId: "proj-e2e", expectedRevision: 3, document: d });
        return res.ok ? { ok: true, rev: res.value.revision } : { ok: false, code: res.error.code };
      }),
    ]);
    const raceResults = [raceA, raceB];
    assert.equal(raceResults.filter((r) => r.ok).length, 1);
    assert.equal(raceResults.filter((r) => !r.ok).length, 1);
    const loser = raceResults.find((r) => !r.ok);
    assert.equal(loser.code, "TAB_CONFLICT");

    // 4. Native Blink IDBTransaction abort rollback + reload verification.
    const abortTest = await pageA.evaluate(async () => {
      const storage = await import("/src/storage/index.ts");
      let abortNext = true;
      const repo = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-abort",
        onBeforeCommit: ({ transaction }) => {
          if (abortNext) {
            abortNext = false;
            transaction.abort();
          }
        },
      });
      const current = await repo.open("proj-e2e");
      if (!current.ok) return { ok: false };
      const prevRev = current.value.revision;
      const prevTitle = current.value.title;

      const nextDoc = structuredClone(current.value.document);
      nextDoc.manifest.title = "Should Roll Back Completely";
      nextDoc.manifest.revision += 1;

      const aborted = await repo.commit({
        projectId: "proj-e2e",
        expectedRevision: prevRev,
        document: nextDoc,
      });
      await repo.close();
      return {
        prevRev,
        prevTitle,
        abortedCode: aborted.ok ? "OK" : aborted.error.code,
      };
    });
    assert.equal(abortTest.abortedCode, "TRANSACTION_ABORTED");

    await pageA.reload({ waitUntil: "domcontentloaded" });
    const afterAbortReload = await pageA.evaluate(async () => {
      const storage = await import("/src/storage/index.ts");
      const repo = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-post-abort",
      });
      const loaded = await repo.reopen("proj-e2e");
      await repo.close();
      return loaded.ok ? { rev: loaded.value.revision, title: loaded.value.title } : null;
    });
    assert.deepEqual(afterAbortReload, {
      rev: abortTest.prevRev,
      title: abortTest.prevTitle,
    });

    // 5. QuotaExceededError fault injection on real Chromium session + recovery export without losing snapshots.
    const quotaResult = await pageA.evaluate(async () => {
      const storage = await import("/src/storage/index.ts");
      // Second unrelated project to prove recovery export only exports target project.
      const repo = storage.createCheckpointRepository({
        dbName: "layouthero-chromium-e2e",
        tabId: "chromium-tab-quota",
        onBeforeCommit: ({ projectId }) => {
          if (projectId === "proj-e2e") {
            throw new DOMException("Simulated Chromium QuotaExceededError", "QuotaExceededError");
          }
        },
      });
      await repo.createProject({
        projectId: "proj-other",
        documentId: "doc-other",
        title: "Unrelated Other Project",
      });
      const loaded = await repo.open("proj-e2e");
      if (!loaded.ok) return { ok: false };

      const session = storage.createProjectSession({
        repository: repo,
        projectId: "proj-e2e",
        initialProject: loaded.value,
        autosaveDebounceMs: null,
      });

      const unsaved = structuredClone(loaded.value.document);
      unsaved.manifest.title = "Unsaved During Quota Failure";
      unsaved.manifest.revision += 1;
      session.markDirty(unsaved);

      const saveRes = await session.save();
      const stateAfterFail = session.getState();
      const backupRes = await session.exportRecovery("quota-exceeded");
      const stateAfterExport = session.getState();
      const committedStillIntact = await repo.reopen("proj-e2e");

      let importedNewProject = null;
      if (backupRes.ok) {
        const cleanRepo = storage.createCheckpointRepository({
          dbName: "layouthero-chromium-e2e",
          tabId: "chromium-tab-import",
        });
        const imp = await cleanRepo.importRecovery({
          bundleOrJson: backupRes.value.json,
          mode: "save_as_new",
          newProjectId: "proj-e2e-recovered",
          newDocumentId: "doc-e2e-recovered",
        });
        await cleanRepo.close();
        if (imp.ok) {
          importedNewProject = {
            projectId: imp.value.projectId,
            title: imp.value.title,
            revision: imp.value.revision,
          };
        }
      }

      session.dispose();
      await repo.close();

      return {
        saveCode: saveRes.ok ? "OK" : saveRes.error.code,
        dirtyAfterFail: stateAfterFail?.dirty,
        statusAfterFail: stateAfterFail?.status,
        backupOk: backupRes.ok,
        backupJson: backupRes.ok ? backupRes.value.json : "",
        inMemoryTitleStillIntact: stateAfterExport?.document.manifest.title,
        committedTitleStillIntact: committedStillIntact.ok ? committedStillIntact.value.title : null,
        importedNewProject,
      };
    });

    assert.equal(quotaResult.saveCode, "QUOTA_EXCEEDED");
    assert.equal(quotaResult.dirtyAfterFail, true);
    assert.equal(quotaResult.statusAfterFail, "error");
    assert.equal(quotaResult.backupOk, true);
    assert.equal(quotaResult.inMemoryTitleStillIntact, "Unsaved During Quota Failure");
    assert.equal(quotaResult.committedTitleStillIntact, abortTest.prevTitle);
    assert.deepEqual(quotaResult.importedNewProject, {
      projectId: "proj-e2e-recovered",
      title: "Unsaved During Quota Failure",
      revision: 1,
    });
    assert.equal(quotaResult.backupJson.includes("Unsaved During Quota Failure"), true);
    assert.equal(quotaResult.backupJson.includes("proj-other"), false);
    assert.equal(quotaResult.backupJson.includes("Unrelated Other Project"), false);
    assert.equal(quotaResult.backupJson.includes("sk-chromium-secret"), false);
    assert.equal(quotaResult.backupJson.includes("unrelated_api_key"), false);

    console.log(
      JSON.stringify(
        {
          status: "PASS",
          browser: "chromium_headless_shell",
          checks: {
            saveAndReload: reopenedAfterReload,
            twoTabConflict: {
              commitCode: conflictInB.commitCode,
              staleSameTab: commitA3.staleSameTab.code,
              broadcastReceived: conflictInB.notifications.length >= 1,
              concurrentRaceWinnerCount: 1,
            },
            abortedTransactionRollback: {
              abortedCode: abortTest.abortedCode,
              preservedRevision: afterAbortReload.rev,
              preservedTitle: afterAbortReload.title,
            },
            quotaFailureAndRecoveryExport: {
              saveCode: quotaResult.saveCode,
              dirtyAfterFail: quotaResult.dirtyAfterFail,
              statusAfterFail: quotaResult.statusAfterFail,
              inMemoryTitleStillIntact: quotaResult.inMemoryTitleStillIntact,
              committedTitleStillIntact: quotaResult.committedTitleStillIntact,
              isolatedSingleProjectOnly: true,
              noSecretsOrLocalStorageCopied: true,
            },
          },
        },
        null,
        2
      )
    );

    await context.close();
  } finally {
    if (browser) {
      await browser.close();
    }
    server.kill("SIGTERM");
    if (serverStderr.trim().length > 0) {
      // Only surface stderr if process exited abnormally before tests finished
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
