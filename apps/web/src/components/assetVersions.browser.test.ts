/**
 * @vitest-environment node
 *
 * X.03 in real headless Chromium (production build, loopback only, no network): a smaller copy made
 * with the browser's own encoder, compared with the original by real size, used by the layer and
 * then switched back to the original SHA-256. Screenshots only with ASSET_VERSIONS_SHOTS=<dir>.
 */
import { fromProjectMenu } from "../test/designBarPage.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser, type Page } from "playwright";
import { FORMAT_VERSION, packArchive, parseId, type Document, type Node } from "@layouthero/core";
import { makeNode } from "../product/go14.browserFixtures";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const wasmPath = path.resolve(webDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const SHOTS = process.env.ASSET_VERSIONS_SHOTS;

let browser: Browser | null = null;
let server: http.Server | null = null;
let skipReason: string | null = null;
let base = "";
let distDir = "";
let externalRequests = 0;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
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
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), "asset-versions-dist-"));
  await build({ root: webDir, configFile: path.join(webDir, "vite.config.ts"), logLevel: "silent", build: { outDir: distDir, emptyOutDir: true } });
  server = http.createServer((req, res) => {
    let file = path.join(distDir, decodeURIComponent((req.url ?? "/").split("?")[0]!));
    if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(distDir, "index.html");
    res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

/** An RGB PNG with fine detail, so a smaller copy really is smaller. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      rows.set([(x * 7 + y * 3) % 256, (x * x + y) % 256, (y * 5) % 256], y * (width * 3 + 1) + 1 + x * 3);
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

async function archive(bytes: Buffer, width: number, height: number): Promise<{ file: Buffer; sha: string }> {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const iso = "2026-12-22T12:00:00.000Z";
  const picture: Node = makeNode({
    id: parseId("picture"), kind: "image", name: "Zdjęcie", asset_ref: sha,
    geometry: { x: 20, y: 20, width: 320, height: 200, rotation: 0 },
  });
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-versions"), project_id: parseId("proj-versions"), title: "Wersje",
      created_at: iso, updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Strona 1", nodes: [picture], ordered_root_ids: [parseId("picture")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const packed = await packArchive({
    document,
    assets: { [sha]: new Uint8Array(bytes) },
    manifest: { assets: { [sha]: { sha256: sha, mime_type: "image/png", byte_size: bytes.length, dimensions: { width, height }, license: "CC0-1.0", source: "drawn by this test" } } },
  });
  if (!packed.ok || !packed.bytes) throw new Error(packed.errors.join("; "));
  return { file: Buffer.from(packed.bytes), sha };
}

/** Stored assets and the asset each layer of the open project reads, straight from IndexedDB. */
async function storedAssets(page: Page): Promise<Array<{ sha256: string; byteSize: number; license: string | null; source: string | null; hashOfBytes: string }>> {
  return page.evaluate(async () => {
    const [info] = await indexedDB.databases();
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(info!.name!);
      request.onsuccess = () => resolve(request.result);
    });
    const records = await new Promise<Array<Record<string, unknown>>>((resolve) => {
      const request = db.transaction("assets").objectStore("assets").getAll();
      request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
    });
    db.close();
    return Promise.all(
      records.map(async (record) => ({
        sha256: record.sha256 as string,
        byteSize: record.byteSize as number,
        license: record.license as string | null,
        source: record.source as string | null,
        hashOfBytes: Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", (record.bytes as Uint8Array).slice())))
          .map((value) => value.toString(16).padStart(2, "0"))
          .join(""),
      })),
    );
  });
}

async function openAssets(width: number, height: number) {
  const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, locale: "pl-PL" });
  context.setDefaultTimeout(60_000);
  await context.route("**/*", (route) => {
    if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
    externalRequests += 1;
    return route.abort();
  });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  const bytes = png(width, height);
  const { file, sha } = await archive(bytes, width, height);
  await page.goto(`${base}/projects`);
  await page.getByLabel(/Plik archiwum \.lhproj/i).setInputFiles({ name: "v.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await fromProjectMenu(page, "Zasoby…");
  await page.getByRole("button", { name: /^Wersje zasobu/ }).click();
  await page.getByTestId("asset-versions").waitFor();
  return { context, page, problems, sha, size: bytes.length };
}

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

function skip(ctx: { skip: () => void }) {
  if (!skipReason) return;
  if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
  ctx.skip();
}

describe("asset versions in Chromium (X.03)", () => {
  it("compares real sizes, uses the smaller copy and goes back to the original hash", async (ctx) => {
    skip(ctx);
    const { context, page, problems, sha, size } = await openAssets(1600, 1000);
    try {
      await page.getByTestId("asset-version-side").selectOption("800");
      await page.getByTestId("asset-version-preview").click();
      await page.getByTestId("asset-compare-after").waitFor();
      expect(await page.getByTestId("asset-compare-before").innerText()).toContain("1600\u00a0×\u00a01000 px");
      expect(await page.getByTestId("asset-compare-after").innerText()).toContain("800\u00a0×\u00a0500 px");
      await shot(page, "asset-compare");
      // Comparing stores nothing.
      expect(await storedAssets(page)).toHaveLength(1);

      await page.getByTestId("asset-version-apply").click();
      await page.getByTestId("asset-version-message").filter({ hasText: "po zmianie: 1" }).waitFor();
      const stored = await storedAssets(page);
      expect(stored).toHaveLength(2);
      for (const record of stored) expect(record.hashOfBytes).toBe(record.sha256);
      const original = stored.find((record) => record.sha256 === sha)!;
      const copy = stored.find((record) => record.sha256 !== sha)!;
      expect(original.byteSize).toBe(size);
      expect(copy.byteSize).toBeLessThan(size);
      expect(copy.license).toBe("CC0-1.0");
      expect(copy.source).toBe(`derived-from:sha256:${sha} | drawn by this test`);

      const row = (value: string) => page.locator(`[data-testid="asset-version"][data-sha256="${value}"]`);
      expect(await row(sha).innerText()).toContain("Warstwy z tą wersją: 0");
      expect(await row(copy.sha256).innerText()).toContain("Warstwy z tą wersją: 1");
      await shot(page, "asset-versions");

      // Keyboard: back to the original.
      await row(sha).getByTestId("asset-version-use").focus();
      await page.keyboard.press("Enter");
      await row(sha).filter({ hasText: "Warstwy z tą wersją: 1" }).waitFor();
      expect(await row(copy.sha256).innerText()).toContain("Warstwy z tą wersją: 0");
      expect(problems).toEqual([]);
      expect(externalRequests).toBe(0);
    } finally {
      await context.close();
    }
  }, 180_000);

  it("saves nothing when the copy would not be smaller", async (ctx) => {
    skip(ctx);
    // A 2x2 picture: the browser's encoder cannot beat it.
    const { context, page, sha } = await openAssets(2, 2);
    try {
      await page.getByTestId("asset-version-preview").click();
      await page.getByTestId("asset-version-message").filter({ hasText: "nie jest mniejsza" }).waitFor();
      expect(await page.getByTestId("asset-version-apply").count()).toBe(0);
      expect((await storedAssets(page)).map((record) => record.sha256)).toEqual([sha]);
    } finally {
      await context.close();
    }
  }, 120_000);
});
