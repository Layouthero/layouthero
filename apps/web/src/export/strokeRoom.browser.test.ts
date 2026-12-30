/**
 * @vitest-environment node
 * Release 0.5.1 "Space", strokes that take space, compared with real browsers: every case of
 * `layout-space-cases.json` that carries a document is solved by the real engine (lh_adapter.wasm),
 * exported as HTML and measured in Chromium, Firefox and WebKit. Every box of the case must be within
 * 1 px of the shared case, in the engine and in the browser. Skips with a reason when the wasm artifact
 * is missing (CI builds both).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { chromium, firefox, webkit, type Browser, type LaunchOptions, type Page } from "playwright";
import { openCanvasRenderer, type RustRenderer } from "../canvas/wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const casesPath = path.join(repoDir, "packages/core/src/__fixtures__/layout-space-cases.json");

interface Case {
  name: string;
  document?: unknown;
  boxes: Record<string, [number, number, number, number]>;
  viewport?: [number, number];
}

const cases = (JSON.parse(fs.readFileSync(casesPath, "utf8")) as Case[]).filter((entry) => entry.document);

const engines = [
  ["chromium", chromium],
  ["firefox", firefox],
  ["webkit", webkit],
] as const;

const pages = new Map<string, Page>();
const skipped = new Map<string, string>();
let renderer: RustRenderer | null = null;

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    for (const [name] of engines) skipped.set(name, "lh_adapter.wasm is not built");
    return;
  }
  renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  for (const [name, launch] of engines) {
    try {
      const browser: Browser = await launch.launch({ headless: true } as LaunchOptions);
      const page = await browser.newPage();
      page.on("close", () => void browser.close());
      pages.set(name, page);
    } catch (error) {
      skipped.set(name, `${name} cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
  }
}, 120_000);

afterAll(async () => {
  for (const page of pages.values()) await page.close().catch(() => undefined);
  renderer?.dispose();
});

const off = (got: readonly number[], want: readonly number[]) => got.some((value, i) => Math.abs(value - want[i]!) > 1);
const shown = (box: readonly number[]) => `(${box.map((value) => Number(value.toFixed(2))).join(", ")})`;

describe("strokes that take space: every shared case", () => {
  it("has the cases to compare", () => expect(cases.length).toBeGreaterThanOrEqual(18));

  it("the engine places every box as the case says", (ctx) => {
    if (!renderer) return ctx.skip("lh_adapter.wasm is not built");
    const wrong: string[] = [];
    for (const entry of cases) {
      const [width, height] = entry.viewport ?? [900, 900];
      const nodes = renderer.projectShapes(fromJson(JSON.stringify(entry.document)), width, height).nodes;
      for (const [id, want] of Object.entries(entry.boxes)) {
        const box = nodes.find((node) => node.id === id);
        const got = box ? [box.x, box.y, box.width, box.height] : [];
        if (!box || off(got, want)) wrong.push(`${entry.name} ${id}: engine ${shown(got)} vs ${shown(want)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  for (const [name] of engines) {
    it(`${name}: the exported page places every box as the case says`, async (ctx) => {
      const page = pages.get(name);
      if (!page) return ctx.skip(skipped.get(name) ?? "browser unavailable");
      const wrong: string[] = [];
      for (const entry of cases) {
        const [width, height] = entry.viewport ?? [900, 900];
        await page.setViewportSize({ width, height });
        const out = exportHtml(fromJson(JSON.stringify(entry.document)), { format: "html" });
        await page.setContent(out.files.find((file) => file.path.endsWith(".html"))!.content);
        const measured = await page.evaluate((ids) => {
          const origin = document.querySelector(".lh-document")!.getBoundingClientRect();
          return Object.fromEntries(ids.map((id) => {
            const element = document.querySelector(`.lh-id-${id}`);
            const r = element?.getBoundingClientRect();
            return [id, r ? [r.x - origin.x, r.y - origin.y, r.width, r.height] : []];
          }));
        }, Object.keys(entry.boxes));
        for (const [id, want] of Object.entries(entry.boxes)) {
          const got = measured[id]!;
          if (got.length === 0 || off(got, want)) wrong.push(`${entry.name} ${id}: ${name} ${shown(got)} vs ${shown(want)}`);
        }
      }
      expect(wrong).toEqual([]);
    }, 180_000);
  }
});
