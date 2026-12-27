/**
 * @vitest-environment node
 *
 * Inspector selection race (real headless Chromium, production build, loopback only): an inspector
 * edit made immediately after selecting another layer, with no wait for the inspector to catch up,
 * must land on the layer that was selected, never on the previous one. Writes nothing tracked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "inspector-race-dist-"));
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

async function treeNames(page: import("playwright").Page): Promise<string[]> {
  return page
    .getByRole("treeitem")
    .evaluateAll((items) => items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!.trim()));
}

describe("Inspector selection race (browser)", () => {
  it("renames the layer that was just selected, with no wait between click and edit", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pl-PL" });
    context.setDefaultTimeout(30_000);
    await context.route("**/*", (route) =>
      new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    try {
      await page.goto(`${base}/projects/new`);
      await page.getByLabel(/Nazwa projektu/i).fill("Wyścig inspektora");
      await page.getByTestId("starter-option-blank").click();
      await page.getByRole("button", { name: /Utwórz (pusty )?projekt/i }).click();
      await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
      const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
      await canvas.waitFor();

      for (const [i, tool] of (["Prostokąt (R)", "Elipsa (O)"] as const).entries()) {
        await page.getByRole("button", { name: tool, exact: true }).click();
        const box = (await canvas.boundingBox())!;
        const x = box.x + 120 + i * 320;
        await page.mouse.move(x, box.y + 160);
        await page.mouse.down();
        await page.mouse.move(x + 200, box.y + 340, { steps: 6 });
        await page.mouse.up();
      }
      await page.getByRole("treeitem").nth(1).waitFor();
      const original = await treeNames(page);
      expect(original.length).toBe(2);

      const rows = page.getByRole("treeitem");
      // Select layer 0 and rename it; the inspector now belongs to layer 0.
      await rows.nth(0).click();
      const nameField = page.getByLabel("Nazwa", { exact: true });
      await nameField.fill("Pierwsza");
      await nameField.press("Enter");

      // Hot loop: click the other layer's row, then edit the Name field 0..3 frames later, with no wait for the
      // inspector to show the new name first (that wait is exactly what hid the bug). Whatever the inspector
      // showed at the moment of typing is the layer that must receive the edit, and no other layer may change.
      for (let round = 0; round < 8; round += 1) {
        const target = round % 2 === 0 ? 1 : 0;
        const label = `Warstwa-${round}`;
        const before = await treeNames(page);
        const shown = await page.evaluate(
          async ([index, text, frames]) => {
            const row = document.querySelectorAll<HTMLElement>('[role="treeitem"]')[index as number]!;
            row.click();
            for (let i = 0; i < (frames as number); i += 1) {
              await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
            }
            const input = Array.from(document.querySelectorAll<HTMLInputElement>("input")).find(
              (el) => document.querySelector(`label[for="${el.id}"]`)?.textContent === "Nazwa",
            )!;
            const shownName = input.value;
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
            setter.call(input, text as string);
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new FocusEvent("blur"));
            input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
            return shownName;
          },
          [target, label, round % 4] as const,
        );
        await page.waitForTimeout(250);
        const after = await treeNames(page);
        const expected = before.map((name) => (name === shown ? label : name));
        expect(after, `round ${round}: field showed ${JSON.stringify(shown)}`).toEqual(expected);
      }
    } finally {
      await context.close();
    }
  }, 240_000);
});
