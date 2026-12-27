/**
 * @vitest-environment node
 *
 * AI13 in a real browser (headless Chromium, production build, loopback only) on a 5,000-layer page:
 * the longest main-thread block after an edit, with the edit audit and with the same edit when the
 * audit worker cannot start. The numbers are printed; the assertions are about behaviour, because a
 * time limit would depend on the machine.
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
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { packFixture } from "./go14.browserFixtures.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const wasmPath = path.resolve(webDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const EDITS = 5;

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
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai13-dist-"));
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
    skipReason = `browser or build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

/** 100 frames of 49 layers: 5,000 layers, every third one a text. */
function largeDocument(): Document {
  const layer = (id: string, parent: string | null, kind: Node["kind"], g: [number, number, number, number]): Node => ({
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: g[0], y: g[1], width: g[2], height: g[3], rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [5000, 5000], paint: { kind: "solid", r: 20, g: 20, b: 20, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hello text", font_size: 14, font_id: "inter-regular-4.0" } } : {}),
  });
  const nodes: Node[] = [];
  const roots: Node[] = [];
  for (let f = 0; f < 100; f += 1) {
    const frame = layer(`f${f}`, null, "frame", [(f % 20) * 420, Math.floor(f / 20) * 420, 400, 400]);
    frame.paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
    for (let k = 0; k < 49; k += 1) {
      const child = layer(`n${f}-${k}`, `f${f}`, k % 3 ? "rect" : "text", [(k % 7) * 50, Math.floor(k / 7) * 50, 40, 40]);
      frame.children.push(child.id);
      // Faint texts give the audit something to report: 1,700 findings.
      if (child.kind === "text") child.paint = { kind: "solid", r: 200, g: 200, b: 200, a: 255 };
      nodes.push(child);
    }
    nodes.push(frame);
    roots.push(frame);
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-ai13-large"), project_id: parseId("proj-ai13-large"),
      title: "Large", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: parseId("page-large"), name: "Large", nodes, ordered_root_ids: roots.map((frame) => frame.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  } as Document;
}

interface Sample {
  /** Longest gap between two main-thread turns, per edit, in ms. */
  blocks: number[];
  diff: number;
  send: number;
  firstSend: number;
  audit: number[];
}

async function measure(withWorker: boolean, openPanel: boolean, windows?: number[]): Promise<Sample> {
  const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pl-PL", serviceWorkers: "block" });
  context.setDefaultTimeout(120_000);
  try {
    if (!withWorker) await context.route(/editAudit\.worker/, (route) => route.abort());
    const page = await context.newPage();
    await page.goto(`${base}/projects`);
    await page.getByLabel("Plik archiwum .lhproj").setInputFiles({
      name: "large.lhproj",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(await packFixture(largeDocument())),
    });
    await page.waitForURL(/\/p\/[^/]+\/design\/[^/]+/);
    const canvas = page.locator('[role="application"][aria-label*="Płótno projektu"]:not([aria-busy])');
    await canvas.waitFor();
    const panel = page.locator("[data-edit-audit]");
    const toggle = page.getByTestId("edit-audit-toggle");
    // With a worker: the first audit shows its count. Without: the panel says it is unavailable.
    await expect.poll(() => toggle.textContent(), { timeout: 120_000 }).toMatch(withWorker ? /: 1700$/ : /niedostępny/);
    if (openPanel) await toggle.click();
    // The list is virtual and begins with the layer on top; the first rectangle in it is this one.
    await page.getByText("n99-47", { exact: true }).first().click();
    await page.waitForTimeout(3000);

    // The first run copies the whole document to the worker, in pieces.
    const firstSend = await page.evaluate(() =>
      Math.max(0, ...performance.getEntriesByName("lh:edit-audit-send").map((entry) => entry.duration)),
    );
    const sample: Sample = { blocks: [], diff: 0, send: 0, firstSend, audit: [] };
    for (let edit = 0; edit < EDITS; edit += 1) {
      await page.evaluate(() => {
        const state = { last: performance.now(), longest: 0, on: true };
        (window as unknown as { beat: typeof state }).beat = state;
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const now = performance.now();
          state.longest = Math.max(state.longest, now - state.last);
          state.last = now;
          if (state.on) setTimeout(() => channel.port2.postMessage(0), 0);
        };
        channel.port2.postMessage(0);
      });
      const revision = () => page.getByText(/^Wersja \d+$/).textContent();
      const before = await revision();
      const started = Date.now();
      await canvas.focus();
      await page.keyboard.press("ArrowRight");
      if (withWorker) {
        await page.locator('[data-edit-audit="pending"]').waitFor({ state: "attached" });
        await expect.poll(() => panel.getAttribute("data-edit-audit"), { interval: 20, timeout: 120_000 }).toBe("ready");
        sample.audit.push(Date.now() - started);
        await page.waitForTimeout(300);
      } else {
        // The same length of time as the matching edit with the audit.
        await page.waitForTimeout(windows![edit]!);
      }
      sample.blocks.push(
        await page.evaluate(() => {
          const state = (window as unknown as { beat: { longest: number; on: boolean } }).beat;
          state.on = false;
          return Math.round(state.longest);
        }),
      );
      expect(await revision(), "the key press edited the document").not.toBe(before);
    }
    const measured = await page.evaluate(() => {
      const longest = (name: string) => Math.max(0, ...performance.getEntriesByName(name).slice(-5).map((entry) => entry.duration));
      return { diff: longest("lh:edit-audit-diff"), send: longest("lh:edit-audit-send") };
    });
    return { ...sample, ...measured };
  } finally {
    await context.close();
  }
}

describe("AI13 browser: a 5,000-layer page", () => {
  it("audits an edit in the worker; reports the main-thread block with and without the audit", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    for (const openPanel of [false, true]) {
      const audited = await measure(true, openPanel);
      const control = await measure(false, openPanel, audited.audit.map((ms) => ms + 300));
      console.log(
        `AI13 5000 layers, panel ${openPanel ? "open" : "closed"}: longest block per edit with audit ${audited.blocks.join("/")} ms, ` +
          `without ${control.blocks.join("/")} ms; audit shown after ${audited.audit.join("/")} ms; ` +
          `main-thread diff ${audited.diff.toFixed(1)} ms, one message ${audited.send.toFixed(1)} ms ` +
          `(first full copy: largest message ${audited.firstSend.toFixed(1)} ms)`,
      );
      expect(audited.audit).toHaveLength(EDITS);
    }
  }, 900_000);
});
