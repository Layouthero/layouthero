#!/usr/bin/env node
/**
 * PF04: what one canvas edit costs on the path the app uses, from the input event to the next frame.
 *
 * `<Design>` with a real document store and the product WASM runs in Chromium. On a 500-layer page one
 * layer is nudged with the arrow keys, dragged and dropped, a text is typed and confirmed, and boxes
 * are drawn. Mouse and keys are the browser's own input. The engine calls, JSON, text encoding and
 * putImageData are timed from outside; the app's code is not changed. Half of the edits ask the
 * engine for layout and pixels in two calls (`"raster": false`, then `lh_raster`) to tell the two
 * apart; the other half runs untouched and shows what the split itself costs.
 *
 * One edit has its patch damaged on the way in, so the engine refuses it and the app opens a new
 * session. It is written down as a failed sample and stays out of the medians.
 *
 * A drag and the letters typed before the text is confirmed ask nothing of the engine: they move a
 * box and fill a text field above the canvas. Their time ends with the frame that shows that.
 *
 *   node apps/web/scripts/pf04-product-profile.mjs             prints, writes to the temp folder
 *   PF04_ACTIONS=nudge,drag,type,add node ...                  only these
 *   PF04_ROUNDS=<n> node ...                                   a quick look, not evidence
 *   PF04_WASM=<file> node ...                                  another engine build, for before and after
 *   PF04_WRITE=<name>.json node ...                            writes a new evidence file
 *
 * A time holds for this machine only.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import react from "@vitejs/plugin-react";
import { build, preview } from "vite";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = process.env.PF04_WASM ?? path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const EDITS = 120;
const WARMUP = 10;
const FAILED_EDIT = 40;
/** Rounds of the other actions: a drag is 3 moves and a drop, a text is 3 letters and a confirmation. */
const ROUNDS = Number(process.env.PF04_ROUNDS ?? 40);
const ROUNDS_WARMUP = 3;
const ACTIONS = (process.env.PF04_ACTIONS ?? "nudge,drag,type,add").split(",");

let reportPath = path.join(os.tmpdir(), `pf04-product-${process.pid}.json`);
if (process.env.PF04_WRITE) {
  reportPath = path.join(repoDir, "docs/production-plan/evidence/PF04", path.basename(process.env.PF04_WRITE));
  if (fs.existsSync(reportPath)) throw new Error(`${reportPath} exists; measurements are not overwritten`);
}

/** A frame with 499 layers in it, all inside 1440 x 900: boxes, labels and round cards with a soft shadow. */
function pageOf500() {
  const id = (value) => value;
  const base = { visible: true, locked: false, layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], asset_ref: null, component_ref: null, overrides: {}, semantic_role: null };
  const solid = (r, g, b) => ({ solid: { r, g, b, a: 255 } });
  const kinds = { rect: 0, text: 0, card: 0 };
  const layers = Array.from({ length: 499 }, (_, i) => {
    const what = i % 10 === 9 ? "card" : i % 3 === 1 ? "text" : "rect";
    kinds[what] += 1;
    return {
      ...base,
      id: id(`layer-${i}`),
      kind: what === "text" ? "text" : "rect",
      name: `Item ${i + 1}`,
      parent_id: "canvas",
      children: [],
      geometry: { x: 20 + (i % 25) * 56, y: 20 + Math.floor(i / 25) * 43, width: 48, height: 32, rotation: 0 },
      paint: what === "text" ? solid(20, 20, 20) : what === "card" ? solid(255, 255, 255) : solid(40 + ((i * 23) % 180), 70 + ((i * 41) % 160), 120 + ((i * 17) % 120)),
      ...(what === "text" ? { text: { characters: `Pole ${i}`, font_id: "inter-regular-4.0", font_size: 13 } } : {}),
      ...(what === "card"
        ? {
            surface: {
              corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false },
              shadows: [{ id: "s", visible: true, kind: "outer", blur: 12, spread: 0, offset_x: 0, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 80 } }],
            },
          }
        : {}),
    };
  });
  const frame = { ...base, id: "canvas", kind: "frame", name: "Canvas", parent_id: null, children: layers.map((l) => l.id), geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 }, paint: solid(245, 246, 248) };
  const json = JSON.stringify({
    manifest: {
      format_version: 1, document_id: "pf04-doc", project_id: "pf04-proj", title: "PF04", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
      pages: [{ id: "page-1", name: "Page 1", nodes: [frame, ...layers], ordered_root_ids: ["canvas"] }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  });
  return { json, kinds: { frame: 1, ...kinds } };
}

const MAIN = `import * as React from "react";
import { createRoot } from "react-dom/client";
import { DocumentStore, fromJson } from "@layouthero/core";
import ${JSON.stringify(path.join(webDir, "src/index.css"))};
import { loadCanvasRenderer } from ${JSON.stringify(path.join(webDir, "src/canvas/wasmArtifact.ts"))};
import { applyCanvasCommand, previewCanvasCommand } from ${JSON.stringify(path.join(webDir, "src/canvas/connectCanvas.ts"))};
import { Design } from ${JSON.stringify(path.join(webDir, "src/routes/Design.tsx"))};

const read = (store: DocumentStore) => store.getSnapshot() as ReturnType<DocumentStore["getDocument"]>;
function Harness({ text }: { text: string }) {
  const [store] = React.useState(() => new DocumentStore({ document: fromJson(text) }));
  const [doc, setDoc] = React.useState(() => read(store));
  // The app's own shell gives the editor the height of the window; without it the canvas is as tall
  // as the layer list and the page lies below the visible part.
  return (
    <div className="lh-shell"><main className="lh-main"><Design
      document={doc}
      pageId="page-1"
      loadRenderer={loadCanvasRenderer}
      onPreview={(batch) => previewCanvasCommand(store, batch)}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(read(store));
        return result;
      }}
    /></main></div>
  );
}
fetch("/doc.json").then((r) => r.text()).then((text) => createRoot(document.getElementById("root")!).render(<Harness text={text} />));
`;

/** Runs in the page before the app: writes [name, start, end, bytes?] of every step into window.__log. */
function instrument() {
  const log = [];
  const state = { split: false, damage: false };
  window.__log = log;
  window.__probe = state;
  const now = () => performance.now();
  const stringify = JSON.stringify;
  JSON.stringify = function (value, ...rest) {
    const start = now();
    const out = stringify.call(this, value, ...rest);
    if (value && typeof value === "object" && ("baseRevision" in value || "manifest" in value)) log.push(["json", start, now()]);
    return out;
  };
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (image, ...rest) {
    const start = now();
    put.call(this, image, ...rest);
    const [w, h] = rest.length >= 6 ? [rest[4], rest[5]] : [image.width, image.height];
    log.push(["put", start, now(), w * h * 4]);
  };
  const instantiate = WebAssembly.instantiate;
  WebAssembly.instantiate = async function (...args) {
    const made = await instantiate.apply(this, args);
    const raw = (made instanceof WebAssembly.Instance ? made : made.instance).exports;
    if (typeof raw.lh_patch !== "function") return made;
    const timed = (name, call, bytes) => {
      const start = now();
      const code = call();
      log.push([name, start, now(), bytes]);
      return code;
    };
    const view = () => new DataView(raw.memory.buffer);
    const outBytes = (outLen) => view().getUint32(outLen, true);
    const exports = {
      ...raw,
      lh_alloc: (len) => {
        const start = now();
        const ptr = raw.lh_alloc(len);
        log.push(["alloc", start, now(), len]);
        return ptr;
      },
      lh_dealloc: (ptr, len) => {
        raw.lh_dealloc(ptr, len);
        log.push(["dealloc", now(), now(), len]);
      },
      lh_project: (...args) => edited("project", raw.lh_project, ...args),
      lh_patch: (...args) => edited("patch", raw.lh_patch, ...args),
    };
    /** The call as the app made it, or asked for layout and pixels apart, or damaged. */
    function edited(name, engine, inPtr, inLen, outPtr, outLen) {
      const begin = now();
      let [ptr, len] = [inPtr, inLen];
      const { split } = state;
      const damage = state.damage && name === "patch";
      if (split || damage) {
        let text = new TextDecoder().decode(new Uint8Array(raw.memory.buffer, inPtr, inLen).slice());
        if (split) text = text.replace("{", '{"raster":false,');
        if (damage) text = text.replace('"baseRevision":', '"baseRevision":9');
        if (damage) state.damage = false;
        const bytes = new TextEncoder().encode(text);
        len = bytes.length;
        ptr = raw.lh_alloc(len) >>> 0;
        new Uint8Array(raw.memory.buffer, ptr, len).set(bytes);
      }
      log.push(["probe", begin, now()], [`by-${name}`, now(), now()]);
      let code = timed(split ? "layout" : "engine", () => engine(ptr, len, outPtr, outLen), inLen);
      const middle = now();
      if (ptr !== inPtr) raw.lh_dealloc(ptr, len);
      if (split && code === 0) {
        raw.lh_dealloc(view().getUint32(outPtr, true), outBytes(outLen));
        log.push(["probe", middle, now()]);
        code = timed("raster", () => raw.lh_raster(outPtr, outLen));
      }
      log.push(["response", now(), now(), outBytes(outLen)]);
      if (code !== 0) log.push(["refused", now(), now(), inLen]);
      return code;
    }
    const instance = { exports };
    return made instanceof WebAssembly.Instance ? instance : { ...made, instance };
  };
}

/**
 * In the page: waits for the next event of `type`, then for the frame that shows what it did. With
 * `picture` that is the first frame after the engine's pixels were written, else the first one after
 * the page itself changed.
 */
async function sample({ type, picture, split, damage }) {
  const log = window.__log;
  log.length = 0;
  window.__probe.split = split;
  window.__probe.damage = damage;
  const afterTasks = () => new Promise((done) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = done;
    channel.port2.postMessage(0);
  });
  // Resolves once the frame is painted, and says whether the page had changed in time for it.
  const frame = () => new Promise((done) => requestAnimationFrame(() => {
    const inTime = changed > 0;
    void afterTasks().then(() => done(inTime));
  }));
  let start = 0;
  let changed = 0;
  const changes = new MutationObserver(() => {
    if (start > 0) changed = performance.now();
  });
  changes.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__armed = true;
  await new Promise((done, fail) => {
    window.addEventListener(type, () => {
      start = performance.now();
      done();
    }, { capture: true, once: true });
    setTimeout(() => fail(new Error(`no ${type} within 5 s`)), 5000);
  });
  let painted = false;
  if (picture) {
    const until = start + 5000;
    while (!log.some(([name]) => name === "put") && performance.now() < until) await new Promise((done) => setTimeout(done, 0));
  } else {
    await afterTasks();
    // The canvas puts a pointer move into the next frame; a text field shows its letter by itself.
    if (type === "pointermove") for (let i = 0; i < 10 && !painted; i += 1) painted = await frame();
    else changed = performance.now();
  }
  const worked = changed;
  if (!painted) await frame();
  const shown = performance.now();
  changes.disconnect();
  const entries = log.slice();
  await new Promise((done) => setTimeout(done, picture ? 150 : 40));
  return { start, shown, entries, worked };
}

/** An action without the engine: the app's own work and the frame. */
function lightStagesOf({ start, shown, entries, worked }) {
  if (worked === 0) return { ok: false, error: "the page did not change", totalMs: shown - start };
  if (entries.some(([name]) => name.startsWith("by-"))) return { ok: false, error: "the engine was asked", totalMs: shown - start };
  return { ok: true, totalMs: shown - start, stages: { app: worked - start, presentation: shown - worked } };
}

/** The steps of one edit, one after another without overlap. `by` is the engine call it has to make. */
function stagesOf({ start, shown, entries }, by) {
  const all = (name) => entries.filter((entry) => entry[0] === name);
  const sum = (list, at) => list.reduce((total, entry) => total + (at === undefined ? entry[2] - entry[1] : entry[at] ?? 0), 0);
  const json = all("json");
  const puts = all("put");
  const engine = entries.filter(([name]) => ["layout", "raster", "engine"].includes(name));
  const probe = sum(all("probe"));
  const bytes = { sent: sum([...all("layout"), ...all("engine")], 3), received: sum(all("response"), 3), drawn: sum(puts, 3) };
  const totalMs = shown - start - probe;
  const refused = all("refused");
  if (refused.length > 0 || puts.length === 0 || json.length === 0 || all(`by-${by}`).length !== 1) {
    const error = refused.length > 0 ? "the engine refused the patch; the app opened a new session" : puts.length === 0 ? "no picture within 5 s" : `the app did not ask the engine for one ${by}`;
    return { ok: false, error, totalMs, engineMs: sum(engine), refusedBytes: sum(refused, 3), bytes };
  }
  const engineStart = engine[0][1];
  const engineEnd = engine.at(-1)[2];
  // The input buffer is asked for once the text is encoded and given back once the answer is read.
  const inputAt = entries.findIndex((entry) => entry[0] === "alloc" && entry[1] >= json.at(-1)[2]);
  const read = entries.filter((entry) => entry[0] === "dealloc" && entry[1] >= engineEnd && entry[1] <= puts[0][1]).at(-1);
  return {
    ok: true,
    totalMs,
    bytes,
    stages: {
      edit: json[0][1] - start,
      encoding: entries[inputAt][1] - json[0][1],
      transferIn: engineStart - entries[inputAt][1] - sum(all("probe").slice(0, 1)),
      ...(all("raster").length > 0 ? { layout: sum(all("layout")), raster: sum(all("raster")) } : { engine: sum(engine) }),
      transferOut: read[2] - engineEnd,
      app: puts[0][1] - read[2],
      presentation: shown - puts[0][1],
    },
    putImageDataMs: sum(puts),
  };
}

const round = (value) => Number(value.toFixed(3));
function spread(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (part) => round(sorted[Math.max(0, Math.ceil(part * sorted.length) - 1)]);
  return { n: sorted.length, median: at(0.5), p95: at(0.95), min: at(0), max: at(1) };
}
function summary(samples) {
  const names = Object.keys(samples[0].stages);
  return {
    stagesMs: Object.fromEntries(names.map((name) => [name, spread(samples.map((s) => s.stages[name]))])),
    totalMs: spread(samples.map((s) => s.totalMs)),
    ...(samples[0].bytes ? pictureSummary(samples) : {}),
  };
}
/** `workMs`: the total without the wait for the screen refresh, from the event to the pixels in the canvas. */
function pictureSummary(samples) {
  return {
    putImageDataMs: spread(samples.map((s) => s.putImageDataMs)),
    workMs: spread(samples.map((s) => s.totalMs - s.stages.presentation + s.putImageDataMs)),
    bytes: Object.fromEntries(["sent", "received", "drawn"].map((name) => [name, spread(samples.map((s) => s.bytes[name]))])),
  };
}

const workDir = fs.mkdtempSync(path.join(webDir, "node_modules/.pf04-"));
let server;
let browser;
try {
  const { json, kinds } = pageOf500();
  fs.mkdirSync(path.join(workDir, "public"));
  fs.writeFileSync(path.join(workDir, "public/doc.json"), json);
  fs.copyFileSync(wasmPath, path.join(workDir, "public/lh_adapter.wasm"));
  fs.writeFileSync(path.join(workDir, "index.html"), '<!doctype html><html lang="en"><head><meta charset="utf-8" /><link rel="icon" href="data:," /><title>PF04</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>');
  fs.writeFileSync(path.join(workDir, "main.tsx"), MAIN);
  const config = {
    root: workDir,
    configFile: false,
    logLevel: "error",
    plugins: [react()],
    resolve: {
      alias: {
        "@layouthero/core": path.join(repoDir, "packages/core/src/index.ts"),
        "@layouthero/renderer": path.join(repoDir, "packages/renderer/src/index.ts"),
      },
    },
    worker: { format: "es" },
    build: { outDir: path.join(workDir, "dist"), target: "es2023" },
    // An isolated page has a clock of 5 microseconds instead of 100.
    preview: { port: 0, host: "127.0.0.1", headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } },
  };
  await build(config);
  server = await preview(config);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(instrument);
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByText(/The canvas is ready\.|Płótno gotowe\./).waitFor({ timeout: 30_000 });
  const select = async (item) => {
    await page.getByRole("treeitem", { name: new RegExp(`Item ${item}\\b`) }).first().click();
    await page.locator(".lh-canvas-selection").waitFor({ timeout: 10_000 });
  };
  /** Arms the sampler, then sends the input: the event must find it listening. */
  const take = async ({ by = "patch", ...what }, input) => {
    await page.evaluate(() => { window.__armed = false; });
    const pending = page.evaluate(sample, { picture: true, split: false, damage: false, ...what });
    await page.waitForFunction(() => window.__armed);
    await input();
    const raw = await pending;
    return what.picture === false ? lightStagesOf(raw) : stagesOf(raw, by);
  };
  /** Middle of the selected layer on the screen. */
  const middle = async () => {
    const box = await page.locator(".lh-canvas-selection").boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const canvas = page.locator("[data-camera]");
  const samples = [];
  const keep = (action, i, split, taken, more = {}) => {
    if (i >= 0) samples.push({ action, edit: i, split, ...more, ...taken });
  };
  const loadBefore = os.loadavg();

  if (ACTIONS.includes("nudge")) {
    await select(1);
    await canvas.focus();
    for (let i = -WARMUP; i < EDITS; i += 1) {
      // Pairs of edits go right and left, so both halves (split and not) see both directions.
      const run = { split: i % 2 === 0, damage: i === FAILED_EDIT };
      const key = i % 4 < 2 && i % 4 >= 0 ? "ArrowRight" : "ArrowLeft";
      keep("nudge", i, run.split, await take({ type: "keydown", ...run }, () => page.keyboard.press(key)), { damaged: run.damage });
    }
  }
  if (ACTIONS.includes("drag")) {
    await select(1);
    for (let i = -ROUNDS_WARMUP; i < ROUNDS; i += 1) {
      const [x, y] = await middle();
      const to = i % 2 === 0 ? 12 : -12;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + to / 2, y);
      await page.waitForTimeout(40);
      for (let step = 1; step <= 3; step += 1) keep("drag", i, false, await take({ type: "pointermove", picture: false }, () => page.mouse.move(x + to / 2 + (to / 6) * step, y + step)));
      const split = i % 4 < 2;
      keep("drop", i, split, await take({ type: "pointerup", split }, () => page.mouse.up()));
    }
  }
  if (ACTIONS.includes("type")) {
    await select(2);
    for (let i = -ROUNDS_WARMUP; i < ROUNDS; i += 1) {
      await canvas.focus();
      await page.keyboard.press("Enter");
      const field = page.locator("[data-inline-editor] textarea");
      await field.waitFor();
      await field.press("ControlOrMeta+a");
      for (const letter of ["a", "b", String(Math.abs(i) % 10)]) keep("type", i, false, await take({ type: "input", picture: false }, () => page.keyboard.press(letter)));
      const split = i % 2 === 0;
      await page.keyboard.down("ControlOrMeta");
      keep("typeConfirm", i, split, await take({ type: "keydown", split }, () => page.keyboard.press("Enter")));
      await page.keyboard.up("ControlOrMeta");
    }
  }
  if (ACTIONS.includes("add")) {
    await select(1);
    const [x, y] = await middle();
    for (let i = -ROUNDS_WARMUP; i < ROUNDS; i += 1) {
      await canvas.focus();
      await page.keyboard.press("r");
      const left = x + 30 * (Math.abs(i) % 20);
      await page.mouse.move(left, y + 60);
      await page.mouse.down();
      await page.mouse.move(left + 10, y + 70);
      await page.mouse.move(left + 24 + (Math.abs(i) % 5), y + 90);
      await page.waitForTimeout(40);
      const split = i % 2 === 0;
      keep("add", i, split, await take({ type: "pointerup", split, by: "project" }, () => page.mouse.up()));
    }
  }
  const loadAfter = os.loadavg();
  const good = samples.filter((s) => s.ok);
  const kindsOfAction = [...new Set(good.map((s) => s.action))];
  const halves = (action) => {
    const mine = good.filter((s) => s.action === action);
    const [split, untouched] = [mine.filter((s) => s.split), mine.filter((s) => !s.split)];
    return { ...(split.length > 0 ? { split: summary(split) } : {}), untouched: summary(untouched) };
  };
  const git = (...args) => execFileSync("git", args, { cwd: repoDir, encoding: "utf8" }).trim();
  const report = {
    what: "one edit in <Design>, input event to the next frame that shows it",
    enginePath: "RendererSync: lh_patch per edit; lh_project for an added layer and after a refused patch",
    layers: kinds,
    frame: "1440x900",
    commit: git("rev-parse", "HEAD"),
    uncommittedChanges: git("status", "--porcelain", "--untracked-files=no") !== "",
    host: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, platform: `${os.type()} ${os.release()} ${os.arch()}`, memoryMiB: Math.round(os.totalmem() / 2 ** 20), node: process.version, chromium: browser.version(), loadBefore: loadBefore.map(round), loadAfter: loadAfter.map(round) },
    documentBytes: json.length,
    actions: Object.fromEntries(kindsOfAction.map((action) => [action, halves(action)])),
    failed: samples.filter((s) => !s.ok),
    pageErrors: errors,
    samples: good.map((s) => ({ ...s, totalMs: round(s.totalMs), ...(s.bytes ? { putImageDataMs: round(s.putImageDataMs) } : {}), stages: Object.fromEntries(Object.entries(s.stages).map(([k, v]) => [k, round(v)])) })),
  };
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 1)}\n`);
  const line = (name, s) => console.log(`${name.padEnd(14)} median ${s.median.toFixed(2).padStart(9)}  p95 ${s.p95.toFixed(2).padStart(9)}  (${s.n})`);
  for (const [action, both] of Object.entries(report.actions)) {
    for (const [half, sums] of Object.entries(both)) {
      console.log(`\n${action}, ${half}, ms`);
      for (const [name, s] of Object.entries(sums.stagesMs)) line(name, s);
      line("total", sums.totalMs);
      if (sums.workMs) line("event to pixels", sums.workMs);
      for (const [name, s] of Object.entries(sums.bytes ?? {})) line(`bytes ${name}`, s);
    }
  }
  console.log("\nfailed:", JSON.stringify(report.failed));
  console.log(`load ${report.host.loadBefore} -> ${report.host.loadAfter}\n${reportPath}`);
} finally {
  await browser?.close();
  await server?.close();
  fs.rmSync(workDir, { recursive: true, force: true });
}
