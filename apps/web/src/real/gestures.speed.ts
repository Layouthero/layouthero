/**
 * @vitest-environment node
 *
 * P1-B-01, P1-B-03: how smooth the canvas of the built app is. Pan, zoom, drag and the commit of a drag, in
 * Chromium, on screens with 1 and 2 device px for a CSS px, with 500 layers, 2000 layers (with and without guides
 * and grids), 5200 layers and 60 pictures.
 *
 *   cd apps/web && SPEED_LABEL=<label> SPEED_OUT=<folder> npx vitest run --config vitest.speed.mts
 *
 * SPEED_SCENE="500 " takes one scene. SPEED_PROFILE=1 also writes a CPU profile of every gesture; the build
 * then keeps its names, so use the figures of a run without it.
 *
 * The events are sent in the page, one in each frame, as in pf12-k07-benchmark.mjs, and the figures mean the
 * same: commit to paint is from the event to the end of the last `putImageData` of its frame (or of the
 * event itself when that frame draws nothing); a missed frame is an interval longer than 1.5 x the period of
 * the screen. The commit of a drag is measured on its own: from the release of the button until the canvas shows the
 * new revision. The drag draws the same picture before that, so the commit itself may put no more pixels.
 * Headless Chromium shows no picture on a real screen, so this says nothing about a graphics card.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import type { Page } from "playwright";
import { it } from "vitest";
import { parseId, sha256Hex, type Document, type Node } from "@layouthero/core";
import { crc32 } from "../export/zip.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { canvasOf, importFile, pack, pointAt, startRealApp, until } from "../test/realApp.ts";

const label = process.env.SPEED_LABEL ?? "run";
const folder = process.env.SPEED_OUT ?? os.tmpdir();
const only = process.env.SPEED_SCENE;
const profiled = Boolean(process.env.SPEED_PROFILE);
const FRAMES = 60;

const base = makeInspectDocument().manifest.pages[0]!.nodes[0]!;
function layer(id: string, kind: string, parent: string | null, [x, y, width, height]: number[], [r, g, b]: number[], extra: object = {}): Node {
  return {
    ...structuredClone(base), id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], layout: { kind: "none" },
    paint: { kind: "solid", r, g, b, a: 255 }, geometry: { x, y, width, height, rotation: 0 }, ...extra,
  } as unknown as Node;
}

function documentOf(roots: Node[], inside: Node[] = []): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  page.nodes = [...roots, ...inside];
  page.ordered_root_ids = roots.map((node) => node.id);
  return document;
}

/** The layer that is dragged: on top of everything, in the part that is in view after opening. */
const grip = () => layer("grip", "rect", null, [300, 220, 160, 110], [220, 40, 90]);
const GRIP_MIDDLE = [380, 275] as const;

/** `frames` frames of 100 layers: boxes, round cards and a text in every fifth place. */
function boxes(frames: number, across: number): Document {
  const roots: Node[] = [];
  const inside: Node[] = [];
  for (let f = 0; f < frames; f += 1) {
    const frame = layer(`frame-${f}`, "frame", null, [(f % across) * 520, Math.floor(f / across) * 420, 480, 380], [246, 246, 248]);
    for (let i = 0; i < 100; i += 1) {
      const at = [12 + (i % 10) * 46, 12 + Math.floor(i / 10) * 36, 40, 28];
      const colour = [40 + ((i * 23) % 180), 70 + ((i * 41) % 160), 120 + ((i * 17) % 120)];
      const id = `layer-${f}-${i}`;
      const node =
        i % 5 === 4
          ? layer(id, "text", frame.name, at, [24, 24, 27], { text: { characters: `Nr ${i}`, font_size: 12, font_id: "inter-regular-4.0" } })
          : layer(id, "rect", frame.name, at, colour, i % 5 === 1 ? { surface: { corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: false } } } : {});
      frame.children.push(node.id);
      inside.push(node);
    }
    roots.push(frame);
  }
  return documentOf([...roots, grip()], inside);
}

/**
 * V5-F08: the same frames with 200 guides (half of the page, half of the frames) and columns and squares in every
 * frame, so that a drag has all of them to snap to.
 */
function helped(document: Document): Document {
  const page = document.manifest.pages[0]!;
  const guide = (id: string, i: number) => ({ id: parseId(id), axis: (i % 2 === 0 ? "x" : "y") as "x" | "y", position: 37 + i * 23 });
  page.guides = Array.from({ length: 100 }, (_, i) => guide(`page-${i}`, i));
  const frames = page.nodes.filter((node) => node.kind === "frame");
  for (const frame of frames) {
    frame.guides = Array.from({ length: 100 / frames.length }, (_, i) => guide(`guide-${i}`, i));
    frame.layout_grids = [
      { id: parseId("columns"), kind: "columns", count: 12, margin: 12, gutter: 8, visible: true },
      { id: parseId("squares"), kind: "square", size: 8, visible: true },
    ];
  }
  return document;
}

function png(width: number, height: number, seed: number): Uint8Array {
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * (1 + width * 3) + 1 + x * 3;
      rows[at] = (x * seed + y) & 255;
      rows[at + 1] = (y * 2 + seed * 37) & 255;
      rows[at + 2] = ((x ^ y) + seed * 11) & 255;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
}

/** 60 picture layers of 12 files, 1200 x 800 px each. */
async function pictures(): Promise<{ document: Document; images: Uint8Array[] }> {
  const images = Array.from({ length: 12 }, (_, i) => png(1200, 800, i + 1));
  const hashes = await Promise.all(images.map((image) => sha256Hex(image)));
  const roots = Array.from({ length: 60 }, (_, i) =>
    layer(`picture-${i}`, "image", null, [(i % 10) * 320, Math.floor(i / 10) * 220, 300, 200], [255, 255, 255], { paint: { kind: "none" }, asset_ref: hashes[i % 12] }));
  return { document: documentOf([...roots, grip()]), images };
}

/** The same page with the first frame, which is in view, and one more at half opacity (`paint.opacity.1`). */
function faded(document: Document): Document {
  for (const node of document.manifest.pages[0]!.nodes) if (node.name === "frame-0" || node.name === "frame-4") node.opacity = 0.5;
  return document;
}

interface Summary { n: number; p50: number; p95: number; max: number }
function summary(values: number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => +(sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0).toFixed(1);
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

interface Samples { paint: number[]; intervals: number[] }

/** Zooms in around the layer that is dragged until the page has about its own size. */
async function closeUp(page: Page): Promise<void> {
  const zoom = async () => Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
  for (let step = 0; step < 200; step += 1) {
    const now = await zoom();
    if (now > 0.9 && now < 1.1) return;
    await page.mouse.move(...(await pointAt(page, ...GRIP_MIDDLE)));
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, now < 1 ? -20 : 20);
    await page.keyboard.up("Control");
    await page.waitForTimeout(20);
  }
  throw new Error(`zoom of 100% not reached: ${await zoom()}`);
}

/** One event in each frame. `kind` says what the event is; see the head of the file for the figures. */
const gesture = (page: Page, kind: "pan" | "zoom" | "drag", at: [number, number], frames = FRAMES): Promise<Samples & { commit: number }> =>
  page.evaluate(
    async ([kind, [x, y], frames]) => {
      const view = document.querySelector("[data-camera]")!;
      const puts = (window as unknown as { __puts: Array<[number, number]> }).__puts;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const wheel = (deltaX: number, deltaY: number, ctrlKey: boolean) => view.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, clientY: y, deltaX, deltaY, ctrlKey }));
      const pointer = (type: string, dx: number, dy: number, buttons: number) => {
        const target = type === "pointerdown" ? (document.elementFromPoint(x, y) ?? view) : view;
        target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, clientX: x + dx, clientY: y + dy }));
      };
      const stamps: number[] = [];
      const paint: number[] = [];
      let running = true;
      const tick = (stamp: number) => {
        stamps.push(stamp);
        if (running) requestAnimationFrame(tick);
      };
      if (kind === "drag") {
        pointer("pointerdown", 0, 0, 1);
        await frame();
      }
      requestAnimationFrame(tick);
      for (let i = 0; i < frames; i += 1) {
        // There and back, so the gesture ends where it began.
        const way = Math.floor(i / (frames / 4)) % 2 === 0 ? 1 : -1;
        const from = performance.now();
        if (kind === "pan") wheel(60 * way, 24 * way, false);
        else if (kind === "zoom") wheel(0, -12 * way, true);
        else pointer("pointermove", (i + 1) * 3, (i + 1) * 2, 1);
        const own = performance.now() - from;
        await frame();
        const ends = puts.filter(([start]) => start >= from).map(([, end]) => end);
        paint.push(ends.length > 0 ? Math.max(...ends) - from : own);
      }
      running = false;
      let commit = 0;
      if (kind === "drag") {
        const shown = () => document.querySelector("[data-scene-revision]")!.getAttribute("data-scene-revision");
        const before = shown();
        let seen = 0;
        const watch = new MutationObserver(() => {
          if (shown() !== before && shown() !== "none") seen = performance.now();
        });
        watch.observe(view, { attributes: true, attributeFilter: ["data-scene-revision"] });
        const from = performance.now();
        pointer("pointerup", frames * 3, frames * 2, 0);
        // Until the picture of the new revision is on the canvas and nothing more follows.
        for (let quiet = 0, turn = 0; quiet < 4; turn += 1) {
          if (turn > 600) throw new Error("the canvas never showed the edit");
          const count = puts.length;
          await frame();
          quiet = puts.length === count && shown() !== before && shown() !== "none" ? quiet + 1 : 0;
        }
        const ends = puts.filter(([start]) => start >= from).map(([, end]) => end);
        watch.disconnect();
        commit = Math.max(seen, ...ends) - from;
      }
      return { paint, intervals: stamps.slice(1).map((stamp, i) => stamp - stamps[i]!), commit };
    },
    [kind, at, frames] as const,
  );

it("pan, zoom, drag and commit", { timeout: 3_600_000 }, async () => {
  const app = await startRealApp();
  const report: Record<string, unknown>[] = [];
  try {
    const image = await pictures();
    const scenes: Array<[string, Document, Uint8Array[]]> = [
      ["500 layers", boxes(5, 3), []],
      ["500 faded layers", faded(boxes(5, 3)), []],
      ["5200 layers", boxes(52, 13), []],
      ["2000 layers", boxes(20, 5), []],
      ["2000 layers with 200 guides", helped(boxes(20, 5)), []],
      ["60 pictures", image.document, image.images],
    ];
    for (const [scene, document, images] of scenes) {
      if (only && !scene.includes(only)) continue;
      const file = await pack(document, images);
      for (const density of [1, 2]) {
        const context = await app.context({ deviceScaleFactor: density, viewport: { width: 1440, height: 900 } });
        await context.addInitScript(() => {
          const puts: Array<[number, number]> = [];
          const memories: WebAssembly.Memory[] = [];
          Object.assign(window, { __puts: puts, __memories: memories });
          const put = CanvasRenderingContext2D.prototype.putImageData;
          CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
            const from = performance.now();
            (put as (...all: unknown[]) => void).apply(this, args);
            puts.push([from, performance.now()]);
          } as typeof put;
          const make = WebAssembly.instantiate;
          WebAssembly.instantiate = (async (...args: Parameters<typeof make>) => {
            const made = (await make(...args)) as unknown as { instance?: WebAssembly.Instance; exports?: WebAssembly.Exports };
            const memory = (made.instance?.exports ?? made.exports)?.memory;
            if (memory instanceof WebAssembly.Memory) memories.push(memory);
            return made;
          }) as unknown as typeof make;
        });
        const page = await context.newPage();
        const opened = Date.now();
        await importFile(page, app.base, file);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        const openMs = Date.now() - opened;
        await page.getByRole("button", { name: "Skip tutorial" }).click();
        const notice = page.locator(".lh-storage-notice-close");
        if (await notice.isVisible()) await notice.click();
        await page.waitForTimeout(1_500);

        const period = await page.evaluate(() => new Promise<number>((resolve) => {
          const stamps: number[] = [];
          const tick = (stamp: number) => (stamps.push(stamp) < 90 ? requestAnimationFrame(tick) : resolve(stamps.slice(1).map((v, i) => v - stamps[i]!).sort((a, b) => a - b)[44]!));
          requestAnimationFrame(tick);
        }));
        const box = (await canvasOf(page).boundingBox())!;
        const middle: [number, number] = [box.x + box.width / 2, box.y + box.height / 2];
        const note = (view: string, kind: string, samples: Samples) => {
          const missed = samples.intervals.filter((interval) => interval > period * 1.5).length;
          const row = {
            scene, density, view, gesture: kind, commitToPaintMs: summary(samples.paint), frameMs: summary(samples.intervals),
            missed, missedShare: +(missed / samples.intervals.length).toFixed(3), raw: { paint: samples.paint.map((v) => +v.toFixed(2)), intervals: samples.intervals.map((v) => +v.toFixed(2)) },
          };
          report.push(row);
          console.log(`${scene} | ${density}x | ${view} | ${kind} | ${row.commitToPaintMs.p50} / ${row.commitToPaintMs.p95} | ${row.frameMs.p95} | ${missed} of ${samples.intervals.length}`);
        };
        const devtools = await context.newCDPSession(page);
        if (profiled) {
          await devtools.send("Profiler.enable");
          await devtools.send("Profiler.setSamplingInterval", { interval: 200 });
        }
        const watched = async <T,>(name: string, work: () => Promise<T>): Promise<T> => {
          if (!profiled) return work();
          await devtools.send("Profiler.start");
          const result = await work();
          const { profile } = await devtools.send("Profiler.stop");
          fs.writeFileSync(path.join(folder, `${label}-${scene}-${density}x-${name}.cpuprofile`.replaceAll(" ", "_")), JSON.stringify(profile));
          return result;
        };
        for (const view of ["100%", "whole page"]) {
          if (view === "whole page") {
            await page.getByRole("button", { name: "Fit page" }).first().click();
            await page.waitForTimeout(1_000);
          } else {
            await closeUp(page);
            await page.waitForTimeout(700);
          }
          for (const kind of ["pan", "zoom"] as const) {
            await gesture(page, kind, middle, 8); // warm
            await page.waitForTimeout(500);
            note(view, kind, await watched(`${view}-${kind}`, () => gesture(page, kind, middle)));
            await page.waitForTimeout(700);
          }
          // The layer is taken where it lies now, in its middle or by its corner; every round is the same.
          type Node = { id: string; x: number; y: number; width: number; height: number };
          const place = () =>
            page.evaluate(() => (window.document.querySelector("[data-camera]") as unknown as { __lhProbe: () => { nodes: Node[] | null } }).__lhProbe().nodes?.find((node) => node.id === "grip") ?? null);
          for (const [kind, share] of [["drag", 0.5], ["resize", 1]] as const) {
            const commits: number[] = [];
            const samples: Samples = { paint: [], intervals: [] };
            for (let round = 0; round < 8; round += 1) {
              const from = (await until(place, (node) => node !== null, "the layer to drag"))!;
              await page.mouse.click(...(await pointAt(page, from.x + from.width / 2, from.y + from.height / 2)));
              await page.waitForTimeout(150);
              const point = await pointAt(page, from.x + from.width * share, from.y + from.height * share);
              const run = await watched(`${view}-${kind}`, () => gesture(page, "drag", point, 30));
              if (round > 0) {
                samples.paint.push(...run.paint);
                samples.intervals.push(...run.intervals);
                commits.push(run.commit);
              }
              await page.waitForTimeout(900);
              const to = (await place())!;
              const done = kind === "drag" ? to.x !== from.x && to.width === from.width : to.x === from.x && to.width !== from.width;
              if (!done) {
                // Said in the results instead of a figure: this version does something else with the same movement.
                console.log(`${scene} | ${density}x | ${view} | ${kind} | not possible: ${JSON.stringify([from, to])}`);
                report.push({ scene, density, view, gesture: kind, notPossible: [from, to] });
                commits.length = 0;
                await page.keyboard.press("ControlOrMeta+z");
                await page.waitForTimeout(700);
                break;
              }
              await page.keyboard.press("ControlOrMeta+z");
              await page.waitForTimeout(700);
            }
            if (commits.length === 0) continue;
            note(view, kind, samples);
            report.push({ scene, density, view, gesture: `commit of the ${kind}`, commitToPaintMs: summary(commits), raw: { paint: commits.map((v) => +v.toFixed(2)) } });
            console.log(`${scene} | ${density}x | ${view} | commit of the ${kind} | ${summary(commits).p50} / ${summary(commits).max}`);
          }
        }
        await devtools.send("HeapProfiler.collectGarbage");
        const heap = ((await devtools.send("Runtime.getHeapUsage")) as { usedSize: number }).usedSize;
        const engine = await page.evaluate(() => (window as unknown as { __memories: WebAssembly.Memory[] }).__memories.reduce((sum, memory) => sum + memory.buffer.byteLength, 0));
        const browser = await app.browser.newBrowserCDPSession();
        const { processInfo } = (await browser.send("SystemInfo.getProcessInfo")) as { processInfo: Array<{ type: string; id: number }> };
        const rss = processInfo.filter((process) => process.type === "renderer").map((process) => Number(execFileSync("ps", ["-o", "rss=", "-p", String(process.id)], { encoding: "utf8" }).trim()) / 1024);
        const megabytes = { heap: Math.round(heap / 2 ** 20), engine: Math.round(engine / 2 ** 20), process: Math.round(Math.max(...rss)) };
        report.push({ scene, density, openMs, periodMs: +period.toFixed(2), megabytes });
        console.log(`${scene} | ${density}x | opened in ${openMs} ms | MB: heap ${megabytes.heap}, engine ${megabytes.engine}, process ${megabytes.process}`);
        await context.close();
      }
    }
  } finally {
    await app.close();
  }
  const out = path.join(folder, `gestures-${label}.json`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify({ label, at: new Date().toISOString(), machine: `${os.cpus()[0]?.model}, ${os.platform()} ${os.release()}`, node: process.version, load: os.loadavg().map((v) => +v.toFixed(2)), results: report }, null, 1)}\n`);
  console.log(out);
});
