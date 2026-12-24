/**
 * @vitest-environment node
 */
// D16 browser check (real headless Chromium, production build, loopback only): create the vault,
// add a key, add an OpenAI-compatible profile with a key, reload -> locked (no key sent), unlock ->
// the profile reads the key from the vault and a loopback stub server receives it as Bearer.
// Nothing readable is left in localStorage or IndexedDB. Fake values only.
// Screenshots go to an OS temp dir, or to docs/production-plan/evidence/D16-SECRET-VAULT with
// D16_WRITE=1. Set D16_DEV_URL to drive an already running dev server instead of building.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";
import { openAddModel } from "../test/addModel.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const OUT =
  process.env.D16_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence/D16-SECRET-VAULT/browser")
    : fs.mkdtempSync(path.join(os.tmpdir(), "d16-browser-"));

const FAKE_KEY = "sk-test-FAKE-browser-0000000000000";
const PASS = "fake browser passphrase 123";

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let stub: http.Server | null = null;
let base = "";
let distDir = "";
let stubPort = 0;
const stubSeen: { method: string; authorization: string | undefined }[] = [];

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
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  // Loopback stub of an OpenAI-compatible server that requires the Bearer key.
  stub = http.createServer((req, res) => {
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors).end();
      return;
    }
    stubSeen.push({ method: req.method ?? "", authorization: req.headers.authorization });
    if (req.headers.authorization !== `Bearer ${FAKE_KEY}`) {
      res.writeHead(401, { ...cors, "content-type": "application/json" }).end("{}");
      return;
    }
    res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "stub-model" }] }));
  });
  await new Promise<void>((resolve) => stub!.listen(0, "127.0.0.1", () => resolve()));
  stubPort = (stub.address() as AddressInfo).port;

  if (process.env.D16_DEV_URL) {
    base = process.env.D16_DEV_URL;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "d16-dist-"));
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
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  await new Promise<void>((resolve) => (stub ? stub.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

describe("D16 browser: passphrase vault and AI profile key", () => {
  it("create, add a key, reload -> locked, unlock -> the profile reads the key", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1280, height: 1600 }, locale: "pl-PL" });
    context.setDefaultTimeout(30_000);
    await context.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      return host === "127.0.0.1" || host === "localhost" ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(String(error)));
    fs.mkdirSync(OUT, { recursive: true });
    const state = () => page.getByTestId("vault-state").getAttribute("data-state");
    const endpoint = `http://127.0.0.1:${stubPort}`;

    async function fillProfileHeader() {
      await page.getByTestId("connection-entry-model").click();
      await openAddModel(page);
      await page.getByLabel("Typ API serwera").selectOption("openai-chat");
      await page.getByLabel("Serwer lokalny").selectOption("custom");
      await page.getByLabel("Adres serwera modelu").fill(endpoint);
      await page.getByLabel("Nazwa na liście").fill("Stub z kluczem");
      await page.getByLabel("Model", { exact: true }).fill("stub-model");
    }

    try {
      await page.goto(`${base}/settings/connections#keys`);
      await page.getByTestId("vault-create").waitFor();
      expect(await state()).toBe("absent");
      expect(await page.getByTestId("vault-no-recovery").innerText()).toContain("Nie ma odzyskiwania hasła");
      await page.getByLabel("Hasło magazynu").fill(PASS);
      await page.getByLabel("Powtórz hasło").fill(PASS);
      await page.getByRole("button", { name: "Utwórz magazyn" }).click();
      await page.waitForFunction(() => document.querySelector('[data-testid="vault-state"]')?.getAttribute("data-state") === "unlocked");

      await page.getByLabel("Nazwa klucza").fill("Klucz ręczny");
      await page.getByLabel("Wartość klucza").fill(FAKE_KEY);
      await page.getByRole("button", { name: "Dodaj klucz" }).click();
      await page.getByTestId("vault-secret").waitFor();
      expect(await page.locator("body").innerText()).not.toContain(FAKE_KEY);

      await fillProfileHeader();
      await page.getByLabel("Klucz API (opcjonalnie)").fill(FAKE_KEY);
      await page.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }).click();
      await page.getByTestId("profile-key-tag").waitFor();
      await page.getByTestId("model-added").waitFor();
      expect(stubSeen.at(-1)).toEqual({ method: "GET", authorization: `Bearer ${FAKE_KEY}` });
      await page.screenshot({ path: path.join(OUT, "01-unlocked.png"), fullPage: true });

      // Reload: memory-only key is gone.
      await page.reload();
      await page.getByTestId("connection-entry-keys").click();
      await page.getByTestId("vault-prompt").waitFor();
      expect(await state()).toBe("locked");
      expect(await page.getByTestId("vault-secrets").count()).toBe(0);
      const stored = await page.evaluate(async () => {
        const dump: unknown[] = [JSON.stringify({ ...window.localStorage })];
        const db: IDBDatabase = await new Promise((resolve, reject) => {
          const request = indexedDB.open("layouthero-secret-vault", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        for (const name of Array.from(db.objectStoreNames)) {
          dump.push(
            await new Promise((resolve, reject) => {
              const request = db.transaction(name).objectStore(name).getAll();
              request.onsuccess = () => resolve(JSON.stringify(request.result));
              request.onerror = () => reject(request.error);
            }),
          );
        }
        db.close();
        return dump.join("\n");
      });
      expect(stored).toContain("Klucz ręczny"); // labels are the only readable field
      expect(stored).not.toContain(FAKE_KEY);
      expect(stored).not.toContain(PASS);

      // Locked: the profile cannot read the key, the server answers 401, no plaintext fallback.
      await fillProfileHeader();
      await page.getByRole("button", { name: "Pobierz listę modeli" }).click();
      await page.getByTestId("local-model-error").waitFor();
      expect(stubSeen.at(-1)).toEqual({ method: "GET", authorization: undefined });
      await page.screenshot({ path: path.join(OUT, "02-locked.png"), fullPage: true });

      // Unlock with the passphrase: the same profile now reads the key from the vault.
      await page.getByTestId("connection-entry-keys").click();
      await page.getByLabel("Hasło magazynu").fill(PASS);
      await page.getByRole("button", { name: "Odblokuj" }).click();
      await page.waitForFunction(() => document.querySelector('[data-testid="vault-state"]')?.getAttribute("data-state") === "unlocked");
      await fillProfileHeader();
      await page.getByRole("button", { name: "Pobierz listę modeli" }).click();
      await page.getByTestId("local-models").waitFor();
      expect(await page.getByTestId("local-models").innerText()).toContain("stub-model");
      expect(stubSeen.at(-1)).toEqual({ method: "GET", authorization: `Bearer ${FAKE_KEY}` });
      expect(await page.locator("body").innerHTML()).not.toContain(FAKE_KEY);
      await page.screenshot({ path: path.join(OUT, "03-unlocked-again.png"), fullPage: true });
      expect(problems).toEqual([]);
    } finally {
      await context.close();
    }
  }, 240_000);
});
