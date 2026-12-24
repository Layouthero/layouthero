#!/usr/bin/env node
/**
 * PF13: a page of 20,000 layers in the built app, with the browser's own mouse and keys.
 *
 * A generated project (cards with a box, a photo-like block, a title and a text each) is imported on
 * the project list, then its page is opened again and again. After every opening: zoom and pan with
 * the wheel, select a layer with a click, nudge it with the arrow keys, undo, duplicate, delete, and
 * fit the page. For each input the time runs from the event to the last change on the page that
 * followed it (a write to the canvas or to the DOM; after an edit that is the note that it was saved)
 * and to the last picture drawn, if one was. The longest main-thread task is written down too.
 *
 *   node apps/web/scripts/pf13-large-page.mjs                      builds the app and prints
 *   node apps/web/scripts/pf13-large-page.mjs before=<dist> after=<dist>   given builds, alternating
 *   PF13_LAYERS=5000 PF13_RUNS=2 node ...                          smaller or shorter
 *   PF13_HEIGHT=1000 node ...                                      another window height
 *   PF13_WRITE=<name>.json node ...                                writes a new evidence file
 *
 * A time holds for this machine only.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, runnerImport } from "vite";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const LAYERS = Number(process.env.PF13_LAYERS ?? 20_000);
const RUNS = Number(process.env.PF13_RUNS ?? 3);
/** Height of the browser window. Builds up to e3bbb674 lose the canvas at 900 (evidence/PF13). */
const HEIGHT = Number(process.env.PF13_HEIGHT ?? 900);
const evidence = process.env.PF13_WRITE && path.join(repoDir, "docs/production-plan/evidence/PF13", path.basename(process.env.PF13_WRITE));
if (evidence && fs.existsSync(evidence)) throw new Error(`${evidence} exists; measurements are not overwritten`);

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "pf13-"));
const builds = Object.fromEntries(process.argv.slice(2).map((arg) => arg.split("=")));
if (Object.keys(builds).length === 0) {
  builds.app = path.join(temporary, "dist");
  await build({ root: webDir, logLevel: "error", build: { outDir: builds.app } });
}
const { module: core } = await runnerImport("@layouthero/core", { root: webDir, configFile: false });

/** Rows of cards, four layers and a frame each, on one ground frame. */
async function archive() {
  const id = core.parseId;
  const solid = (r, g, b) => ({ kind: "solid", r, g, b, a: 255 });
  const layer = (name, parent, kind, [x, y, width, height], more) => ({
    id: id(name), kind, name, parent_id: parent && id(parent), children: [], visible: true, locked: false, geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [100_000, 100_000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
  });
  const text = (characters, font_size) => ({ paint: solid(25, 25, 30), text: { characters, font_id: "inter-regular-4.0", font_size } });
  const cards = Math.floor((LAYERS - 1) / 5);
  const columns = Math.ceil(Math.sqrt(cards));
  const nodes = [];
  const children = [];
  for (let i = 0; i < cards; i += 1) {
    const inside = [
      layer(`photo-${i}`, `card-${i}`, "rect", [8, 8, 184, 80], { paint: solid(40 + ((i * 19) % 180), 60 + ((i * 37) % 170), 100 + ((i * 23) % 140)) }),
      layer(`title-${i}`, `card-${i}`, "text", [8, 94, 184, 20], text(`Card ${i}`, 14)),
      layer(`body-${i}`, `card-${i}`, "text", [8, 116, 184, 18], text("Two or three words", 11)),
      layer(`dot-${i}`, `card-${i}`, "ellipse", [172, 118, 16, 16], { paint: solid(200, 60, 60) }),
    ];
    nodes.push(layer(`card-${i}`, "ground", "frame", [20 + (i % columns) * 216, 20 + Math.floor(i / columns) * 156, 200, 140], { paint: solid(255, 255, 255), children: inside.map((n) => n.id) }), ...inside);
    children.push(id(`card-${i}`));
  }
  const ground = layer("ground", null, "frame", [0, 0, 40 + columns * 216, 40 + Math.ceil(cards / columns) * 156], { paint: solid(236, 238, 242), children });
  const document = {
    manifest: {
      format_version: core.FORMAT_VERSION, document_id: id("pf13-doc"), project_id: id("pf13-proj"), title: "PF13", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [ground, ...nodes], ordered_root_ids: [ground.id] }], active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  };
  const packed = await core.packArchive({ document, assets: {}, manifest: { assets: {} } });
  if (!packed.ok) throw new Error(packed.errors.join("; "));
  return { buffer: Buffer.from(packed.bytes), layers: nodes.length + 1, documentBytes: core.toJson(document).length };
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml" };
function serve(directory) {
  const server = http.createServer((request, response) => {
    let file = path.join(directory, decodeURIComponent(request.url.split("?")[0]));
    if (!file.startsWith(directory) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(directory, "index.html");
    response.setHeader("content-type", TYPES[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((done) => server.listen(0, "127.0.0.1", () => done({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

/** In the page before the app: notes every write to a canvas, change of the DOM and long task. */
function watch() {
  const seen = { last: 0, picture: 0, puts: 0, tasks: [] };
  window.__seen = seen;
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (...args) {
    put.apply(this, args);
    seen.last = seen.picture = performance.now();
    seen.puts += 1;
  };
  new PerformanceObserver((list) => {
    for (const task of list.getEntries()) seen.tasks.push([task.startTime, task.duration]);
  }).observe({ type: "longtask", buffered: true });
  document.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(() => { seen.last = performance.now(); }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  for (const type of ["wheel", "pointerdown", "keydown"]) window.addEventListener(type, () => { seen.event ??= performance.now(); }, { capture: true });
}

/**
 * Resolves when nothing changed for a while: how long the last change came after the first event.
 * The while is counted in turns of a timer, not on the clock, so a long task is not taken for rest.
 */
async function settled(quiet) {
  const seen = window.__seen;
  const from = performance.now();
  for (let calm = 0, last = seen.last; calm * 20 < quiet || (seen.event === undefined && performance.now() - from < 5000); calm += 1) {
    await new Promise((done) => setTimeout(done, 20));
    if (seen.last !== last) [calm, last] = [-1, seen.last];
  }
  await new Promise((done) => setTimeout(done, 0));
  const start = seen.event ?? 0;
  const tasks = seen.tasks.filter(([at, length]) => at + length > start).map(([, length]) => Math.round(length));
  return { ms: Math.round(Math.max(0, seen.last - start)), picture: seen.puts > 0 ? Math.round(seen.picture - start) : null, longest: Math.max(0, ...tasks), blocked: tasks.reduce((sum, length) => sum + length, 0), puts: seen.puts };
}

const { buffer, layers, documentBytes } = await archive();
const loadBefore = os.loadavg();
const browser = await chromium.launch({ headless: true });
const sites = [];
const samples = [];
const errors = [];
try {
  for (const [name, directory] of Object.entries(builds)) {
    const { server, base } = await serve(path.resolve(directory));
    const context = await browser.newContext({ viewport: { width: 1440, height: HEIGHT }, locale: "en-US", serviceWorkers: "block" });
    await context.addInitScript(watch);
    const page = await context.newPage();
    await page.goto(`${base}/projects`);
    const started = Date.now();
    await page.locator('input[type="file"][accept=".lhproj"]').setInputFiles({ name: "large.lhproj", mimeType: "application/octet-stream", buffer });
    await page.waitForURL(/\/design\//, { timeout: 120_000 });
    await page.locator("[data-camera]").waitFor({ timeout: 120_000 });
    samples.push({ build: name, action: "import", ms: Date.now() - started, longest: 0, blocked: 0 });
    await page.getByRole("button", { name: /Pomiń samouczek|Skip tutorial/ }).click({ timeout: 120_000 });
    await page.evaluate(settled, 1500);
    sites.push({ name, server, context, url: page.url() });
    await page.close();
  }
  for (let run = 0; run < RUNS; run += 1) {
    for (const { name, context, url } of run % 2 ? [...sites].reverse() : sites) {
      const page = await context.newPage();
      page.on("pageerror", (error) => errors.push(`${name}: ${error.message}`));
      const note = async (action, quiet = 300) => samples.push({ build: name, action, run, ...(await page.evaluate(settled, quiet)) });
      const act = async (action, input, quiet = 600) => {
        await page.evaluate(() => { Object.assign(window.__seen, { event: undefined, last: 0, picture: 0, puts: 0, tasks: [] }); });
        await input();
        await note(action, quiet);
      };
      await page.goto(url, { waitUntil: "commit" });
      await page.evaluate(() => { window.__seen.event = 0; });
      await page.waitForFunction(() => window.__seen.puts > 0, null, { timeout: 120_000 });
      await note("open", 1200);
      const canvas = page.locator("[data-camera]");
      const box = await canvas.boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await page.mouse.move(x, y);
      // Close enough to read a card, as one works on it.
      await page.keyboard.down("ControlOrMeta");
      for (let i = 0; i < 6; i += 1) await act("zoom", () => page.mouse.wheel(0, i < 5 ? -120 : 120));
      await page.keyboard.up("ControlOrMeta");
      for (let i = 0; i < 6; i += 1) await act("pan", () => page.mouse.wheel(i % 2 ? 90 : 0, i % 2 ? 0 : 160));
      // Clicks on the coloured blocks of the two cards that show most of theirs.
      const [left, top, zoom] = (await canvas.getAttribute("data-camera")).split(",").map(Number);
      const shown = (step, from, length, start, size) => {
        const parts = Array.from({ length: 200 }, (_, i) => [Math.max(i * step + from, start), Math.min(i * step + from + length, start + size)]);
        return parts.sort((a, b) => b[1] - b[0] - (a[1] - a[0])).map(([a, b]) => (a + b) / 2);
      };
      const columnsShown = shown(216, 28, 184, left, box.width / zoom);
      // The toolbar covers the lowest 70 px of the canvas.
      const [row] = shown(156, 28, 80, top, (box.height - 70) / zoom);
      const places = columnsShown.slice(0, 2).map((column) => (column - left) * zoom);
      if (places.some((at) => at < 0 || at > box.width)) throw new Error("fewer than two cards are in view");
      for (let i = 0; i < 4; i += 1) await act("select", () => page.mouse.click(box.x + places[i % 2], box.y + (row - top) * zoom));
      if (process.env.PF13_SCREENSHOT) await page.screenshot({ path: process.env.PF13_SCREENSHOT });
      const bounds = await page.locator(".lh-canvas-selection").first().getAttribute("data-selection-bounds", { timeout: 5000 });
      const width = Number(bounds.split(",")[2]);
      if (width > 200) throw new Error(`the click selected ${bounds}, not a card or a layer in it`);
      for (let i = 0; i < 6; i += 1) await act("nudge", () => page.keyboard.press("ArrowRight"));
      await act("undo", () => page.keyboard.press("ControlOrMeta+z"));
      await act("duplicate", () => page.keyboard.press("ControlOrMeta+d"));
      await act("delete", () => page.keyboard.press("Delete"));
      // The app remembers the view: the next opening has to start with the whole page as well.
      await act("fit page", () => page.getByRole("button", { name: /^(Dopasuj stronę|Fit page)/ }).click(), 1200);
      // Leave only when the app has saved: otherwise the next opening rightly asks about the changes.
      await page.waitForFunction(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })), null, { timeout: 60_000, polling: 500 });
      await page.close();
    }
  }
} finally {
  await browser.close();
  for (const { server } of sites) server.close();
  fs.rmSync(temporary, { recursive: true, force: true });
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const table = [];
for (const action of [...new Set(samples.map((s) => s.action))]) {
  for (const name of Object.keys(builds)) {
    const mine = samples.filter((s) => s.action === action && s.build === name);
    if (mine.length === 0) continue;
    const pictures = mine.map((s) => s.picture).filter((ms) => typeof ms === "number");
    table.push({ action, build: name, n: mine.length, pictures: pictures.length, medianPicture: pictures.length ? median(pictures) : null, median: median(mine.map((s) => s.ms)), max: Math.max(...mine.map((s) => s.ms)), longestTask: Math.max(...mine.map((s) => s.longest)), medianBlocked: median(mine.map((s) => s.blocked)) });
  }
}
console.log(`${layers} layers, ${documentBytes} bytes, load ${loadBefore[0].toFixed(1)} -> ${os.loadavg()[0].toFixed(1)}`);
for (const row of table) console.log(`${row.action.padEnd(10)} ${row.build.padEnd(8)} median ${String(row.median).padStart(6)}  max ${String(row.max).padStart(6)}  longest task ${String(row.longestTask).padStart(6)}  blocked ${String(row.medianBlocked).padStart(6)}  (${row.n})  picture ${String(row.medianPicture ?? "-").padStart(6)} (${row.pictures})`);
if (errors.length > 0) console.log(`page errors: ${errors.join("; ")}`);
if (evidence) {
  const host = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, platform: `${os.type()} ${os.release()} ${os.arch()}`, memoryMiB: Math.round(os.totalmem() / 2 ** 20), node: process.version, chromium: browser.version(), loadBefore, loadAfter: os.loadavg() };
  fs.writeFileSync(evidence, `${JSON.stringify({ what: "input event to the last change on the page, ms", window: [1440, HEIGHT], layers, documentBytes, runs: RUNS, host, table, pageErrors: errors, samples }, null, 1)}\n`);
}
process.exit(0);
