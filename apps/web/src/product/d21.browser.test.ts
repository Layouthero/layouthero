/**
 * @vitest-environment node
 *
 * D21 browser check (real headless Chromium, production build, real IndexedDB, loopback only):
 * edit the brief in Plan → export .lhproj from Deliver → import it in a FRESH browser context
 * (clean profile, network switched off for the import) → the brief is equal, and the document
 * is unchanged (document.json hash identical before/after the brief edit; identical after the
 * round trip once the per-project identity fields are set aside). Also proves the brief is in
 * IndexedDB, not in localStorage. Skips with a reason when WASM/Chromium/build are missing.
 * Output goes to an OS temp dir, or to docs/production-plan/evidence/D21-BRIEF/browser with
 * D21_BROWSER_WRITE=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { unpackArchiveBytes } from "@layouthero/core";
import { exportProject } from "../test/realApp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.D21_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/D21-BRIEF/browser")
  : fs.mkdtempSync(path.join(os.tmpdir(), "d21-browser-"));

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";
let externalRequests = 0;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    fs.mkdirSync(OUT, { recursive: true });
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d21-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html");
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

async function newContext(): Promise<BrowserContext> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 1100 }, locale: "pl-PL", acceptDownloads: true });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  return context;
}

async function goToStage(page: Page, stage: "Plan" | "Design" | "Deliver"): Promise<void> {
  await page.getByRole("navigation", { name: "Etapy pracy" }).getByRole("link", { name: new RegExp(stage) }).click();
}

/** Open Deliver, wait for the bundle and return the downloaded .lhproj bytes. */
async function exportLhproj(page: Page): Promise<Uint8Array> {
  await goToStage(page, "Deliver");
  const row = page.getByTestId("export-file-lhproj");
  await row.waitFor();
  const [download] = await Promise.all([page.waitForEvent("download"), row.getByRole("button").click()]);
  const file = await download.path();
  return new Uint8Array(fs.readFileSync(file));
}

const sha256 = (data: Uint8Array | string): string => crypto.createHash("sha256").update(data).digest("hex");

async function readArchive(bytes: Uint8Array) {
  const unpacked = await unpackArchiveBytes(bytes);
  if (!unpacked.ok || !unpacked.archive) throw new Error(unpacked.errors.join("; "));
  return unpacked;
}

/** Hash of the document with per-project identity and timestamps set aside (they differ by design after an import). */
function contentHash(document: unknown): string {
  const copy = structuredClone(document) as { manifest: Record<string, unknown> };
  for (const key of ["project_id", "document_id", "created_at", "updated_at", "revision"]) delete copy.manifest[key];
  return sha256(JSON.stringify(copy));
}

describe("D21 browser: brief edit → .lhproj → fresh offline context", () => {
  it("keeps the brief equal and the document unchanged across export and import", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const shot = (p: Page, name: string) => p.screenshot({ path: path.join(OUT, `${name}.png`) });

    // ---- A: create a project, edit the brief in Plan, export ------------------------------
    const contextA = await newContext();
    const pageA = await contextA.newPage();
    let archiveBefore: Uint8Array;
    let archiveAfter: Uint8Array;
    let archiveFromDesign: Uint8Array;
    let briefVersionA = "";
    try {
      await pageA.goto(`${base}/projects/new`);
      await pageA.getByLabel(/Nazwa projektu/i).fill("D21 brief w archiwum");
      await pageA.getByTestId("starter-option-blank").click();
      await pageA.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await pageA.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const projectId = pageA.url().match(/\/p\/([^/]+)/)![1]!;

      archiveBefore = await exportLhproj(pageA); // brief still empty: no brief entry
      const before = await readArchive(archiveBefore);
      expect(before.archive!.brief).toBeUndefined();
      expect(before.archive!.manifest.brief).toBeUndefined();

      await goToStage(pageA, "Plan");
      await pageA.getByTestId("plan-mode-edit").click(); // Plan opens on Podgląd
      await pageA.getByTestId("brief-empty").waitFor();
      await pageA.getByTestId("audience-new-name").fill("Freelancerzy");
      await pageA.getByTestId("audience-add").click();
      await pageA.getByTestId("requirement-new-title").fill("Eksport briefu razem z projektem");
      await pageA.getByTestId("requirement-new-acceptance").fill("Po imporcie brief jest identyczny");
      await pageA.getByTestId("requirement-add").click();
      await pageA.getByTestId("requirement-title-req-1").waitFor();
      await shot(pageA, "01-plan-edited");

      // Persisted in the project: survives a reload, and localStorage holds no brief.
      await pageA.reload();
      await pageA.getByTestId("plan-mode-edit").click();
      await pageA.getByTestId("requirement-title-req-1").waitFor();
      expect(await pageA.getByTestId("requirement-title-req-1").inputValue()).toBe("Eksport briefu razem z projektem");
      const storageKeys = await pageA.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith("layouthero.brief.")));
      expect(storageKeys).toEqual([]);
      briefVersionA = await pageA.getByTestId("brief-version").innerText();

      archiveAfter = await exportLhproj(pageA);
      // The export of the editor packs the brief too (it used to export the document and assets only).
      await goToStage(pageA, "Design");
      // Deliver has the same export button in the same place: until Design stands, a press opens the menu of the page that goes.
      await pageA.locator(".lh-design").waitFor();
      archiveFromDesign = new Uint8Array((await exportProject(pageA)).bytes);
      expect(projectId.length).toBeGreaterThan(0);
    } finally {
      await contextA.close();
    }

    const beforeArchive = await readArchive(archiveBefore!);
    const afterArchive = await readArchive(archiveAfter!);
    // The brief is not inside the document: editing it left document.json byte-identical.
    expect(afterArchive.archive!.manifest.document!.sha256).toBe(beforeArchive.archive!.manifest.document!.sha256);
    expect(afterArchive.archive!.manifest.brief).toMatchObject({ entry: "brief.json", schema: "layouthero-brief-v1" });
    expect(afterArchive.archive!.manifest.required_features).toContain("brief.1");
    const designArchive = await readArchive(archiveFromDesign!);
    expect(designArchive.archive!.manifest.brief).toMatchObject({ entry: "brief.json", schema: "layouthero-brief-v1" });
    expect(designArchive.archive!.brief).toEqual(afterArchive.archive!.brief);
    const briefA = afterArchive.archive!.brief as { requirements: Array<{ title: string }>; audience: Array<{ name: string }> };
    expect(briefA.requirements[0]!.title).toBe("Eksport briefu razem z projektem");
    expect(briefA.audience[0]!.name).toBe("Freelancerzy");
    fs.writeFileSync(path.join(OUT, "exported.lhproj"), Buffer.from(archiveAfter!));

    // ---- B: FRESH context (clean profile), network off while importing ----------------------
    const contextB = await newContext();
    const pageB = await contextB.newPage();
    try {
      await pageB.goto(`${base}/projects`);
      await pageB.getByRole("heading", { level: 1 }).waitFor();
      expect(await pageB.getByTestId("project-card").count()).toBe(0);
      await contextB.setOffline(true);
      await pageB.getByLabel("Plik archiwum .lhproj").setInputFiles({
        name: "d21.lhproj",
        mimeType: "application/octet-stream",
        buffer: Buffer.from(archiveAfter!),
      });
      // D36: a clean import opens Design directly (it used to stay on the list).
      await pageB.waitForURL(/\/p\/[^/]+\/design\//);
      await goToStage(pageB, "Plan");
      await pageB.getByTestId("plan-mode-edit").click();
      await pageB.getByTestId("requirement-title-req-1").waitFor();
      expect(await pageB.getByTestId("requirement-title-req-1").inputValue()).toBe("Eksport briefu razem z projektem");
      expect(await pageB.getByTestId("audience-name-aud-1").inputValue()).toBe("Freelancerzy");
      expect(await pageB.getByTestId("brief-version").innerText()).toBe(briefVersionA);
      await shot(pageB, "02-plan-after-import-offline");

      const roundTrip = await readArchive(await exportLhproj(pageB));
      const briefB = roundTrip.archive!.brief;
      expect(briefB).toEqual(afterArchive.archive!.brief);
      expect(roundTrip.archive!.manifest.brief!.sha256).toBe(afterArchive.archive!.manifest.brief!.sha256);
      expect(contentHash(roundTrip.archive!.document)).toBe(contentHash(afterArchive.archive!.document));
      fs.writeFileSync(
        path.join(OUT, "result.json"),
        JSON.stringify(
          {
            briefSchema: afterArchive.archive!.manifest.brief!.schema,
            briefSha256: afterArchive.archive!.manifest.brief!.sha256,
            documentSha256BeforeBriefEdit: beforeArchive.archive!.manifest.document!.sha256,
            documentSha256AfterBriefEdit: afterArchive.archive!.manifest.document!.sha256,
            documentContentHashSource: contentHash(afterArchive.archive!.document),
            documentContentHashAfterImport: contentHash(roundTrip.archive!.document),
            briefEqualAfterImport: true,
            externalRequests,
          },
          null,
          2,
        ),
      );
    } finally {
      await contextB.close();
    }
    expect(externalRequests).toBe(0);
  }, 240_000);
});
