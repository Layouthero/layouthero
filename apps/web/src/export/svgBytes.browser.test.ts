/**
 * @vitest-environment node
 *
 * V5-F14: one design gives one SVG, to the byte: in Chromium, in Firefox, and in Node, which the command line
 * and MCP write with. Every design of the comparison, pictures inside included, with letters as outlines and
 * as text with layer names.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { chromium, firefox, type Browser, type Page } from "playwright";
import { readPictureRequest, type Document, type SvgSettings } from "@layouthero/core";
import { pictureFile } from "@layouthero/export";
import { encodePng } from "@layouthero/export/src/tiles";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { FIXTURES, IMAGE } from "./svgPicture.fixtures.test.util.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wasmPath = path.resolve(webDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const ready = fs.existsSync(wasmPath) || process.env.CI;

const SETTINGS: readonly Partial<SvgSettings>[] = [{}, { text: "text", layer_ids: true }];

(ready ? describe : describe.skip)("the bytes of an SVG", () => {
  let server: ViteDevServer;
  const browsers: Browser[] = [];
  const pages: [string, Page][] = [];
  let renderer: RustRenderer;
  let png: Uint8Array;
  let sha: string;

  beforeAll(async () => {
    server = await createServer({ root: webDir, configFile: path.join(webDir, "vite.config.ts"), logLevel: "silent", server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === "string") throw new Error("no dev server address");
    // Chromium is always there. Firefox is in the CI job that installs it, and on most computers of a developer.
    for (const engine of [chromium, firefox].filter((type) => type === chromium || fs.existsSync(type.executablePath()))) {
      const browser = await engine.launch({ headless: true });
      browsers.push(browser);
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${address.port}/src/test/browser/svgBytes.html`, { waitUntil: "load" });
      await page.waitForFunction(() => "__svgBytes" in window, null, { timeout: 120_000 });
      pages.push([engine.name(), page]);
    }
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    async function* rows() {
      const rgba = new Uint8Array(8 * 8 * 4);
      for (let pixel = 0; pixel < 64; pixel += 1) rgba.set([pixel * 4, 255 - pixel * 4, 90, 255], pixel * 4);
      yield rgba;
    }
    png = await encodePng(8, 8, rows());
    sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", png as Uint8Array<ArrayBuffer>))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    expect(renderer.registerAsset!(sha, png).ok).toBe(true);
  }, 300_000);
  afterAll(async () => {
    renderer?.dispose();
    for (const browser of browsers) await browser.close();
    await server?.close();
  });

  it("are the same in Chromium, in Firefox and in Node", { timeout: 600_000 }, async () => {
    const differs: string[] = [];
    let pictures = 0;
    let texts = 0;
    for (const fixture of FIXTURES) {
      const json = JSON.stringify(fixture.document()).replaceAll(`"${IMAGE}"`, `"${sha}"`);
      const document = JSON.parse(json) as Document;
      for (const svg of SETTINGS) {
        const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, format: "svg", outside: false, svg });
        if (!read.ok) throw new Error(read.message);
        const file = await pictureFile({ document, renderer, imageProblem: () => null, originals: { [sha]: png }, request: read.request });
        if (!file.ok) throw new Error(`${fixture.name}: ${file.message}`);
        const node = new TextDecoder().decode(file.bytes);
        if (node.includes("data:image/png")) pictures += 1;
        if (node.includes("<text ")) texts += 1;
        for (const [name, page] of pages) {
          const made = await page.evaluate(
            ([json, images, svg]) => (window as unknown as { __svgBytes: (...args: unknown[]) => Promise<string> }).__svgBytes(json, images, svg),
            [json, { [sha]: Buffer.from(png).toString("base64") }, svg] as const,
          );
          if (made !== node) differs.push(`${fixture.name} ${JSON.stringify(svg)} in ${name}`);
        }
      }
    }
    expect(differs).toEqual([]);
    // The comparison reaches what it is meant to: files with pictures inside and files with text.
    expect(pictures).toBeGreaterThan(5);
    expect(texts).toBeGreaterThan(0);
  });
});
