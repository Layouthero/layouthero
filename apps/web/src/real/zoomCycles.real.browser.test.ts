/**
 * @vitest-environment node
 *
 * P1-B-02: zooming far out must not crash the canvas. A note that a part of the page is not drawn used to
 * take its height from the canvas; the lower canvas needed no note, the note went, the canvas grew, and React
 * stopped the loop with error #185. Since P1-B-01 the whole view is drawn at every zoom, so there is no note:
 * the tests check that the window covers the view at every stop. The built app in a real Chromium, a real
 * wheel and real panels.
 */
import { toggleView } from "../test/designBarPage.ts";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, pack, pointAt, projectIdOf, startRealApp, storedProject, until, type RealApp } from "../test/realApp.ts";
import { closeStorageNotice } from "../test/browserApp.ts";

const OUT = process.env.P1B02_WRITE ? path.resolve("../../docs/production-plan/evidence/P1-B-02", process.env.P1B02_WRITE) : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const DESKTOP = [245, 200, 90];
const MOBILE = [51, 102, 230];

/** The two frames of the audit's landing page: 1440x960 and, to the right of the fixed bitmap, 390x844. */
function landing(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const frame = (id: string, name: string, x: number, width: number, height: number, [r, g, b]: number[]): Node =>
    ({ ...structuredClone(page.nodes[0]!), id: parseId(id), name, parent_id: null, children: [], layout: { kind: "none" }, paint: { kind: "solid", r, g, b, a: 255 }, geometry: { x, y: 0, width, height, rotation: 0 } }) as unknown as Node;
  page.nodes = [frame("desk", "Desktop", 0, 1440, 960, DESKTOP), frame("mob", "Mobile", 1520, 390, 844, MOBILE)];
  page.ordered_root_ids = page.nodes.map((node) => node.id);
  return document;
}

const zoomOf = async (page: Page) => Number((await canvasOf(page).getAttribute("data-camera", { timeout: 3_000 }))!.split(",")[2]);

/** Ctrl + wheel at the point of the page until the zoom is reached, like a hand on a trackpad. */
async function wheelTo(page: Page, target: number, at: [number, number]): Promise<void> {
  await page.mouse.move(...at);
  for (let turn = 0; turn < 60; turn += 1) {
    const zoom = await zoomOf(page);
    if (Math.abs(zoom / target - 1) < 0.012) return;
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, Math.max(-60, Math.min(60, Math.log(zoom / target) * 100)));
    await page.keyboard.up("Control");
    await page.waitForTimeout(20);
  }
  throw new Error(`zoom ${target} not reached: ${await zoomOf(page)}`);
}

interface Seen { stops: string[]; gaps: string[]; resized: string[]; errors: string[] }

/** Whether the drawn part of the page holds everything in the view, up to the rounding of the attributes. */
function viewIsDrawn(drawn: string, camera: string, size: string): boolean {
  const [x, y, width, height] = drawn.split(",").map(Number) as [number, number, number, number];
  const [cx, cy, zoom] = camera.split(",").map(Number) as [number, number, number];
  const [vw, vh] = size.split("x").map(Number) as [number, number];
  const slack = 0.1 + 1 / zoom;
  // The zoom is written with three decimals.
  const span = (view: number) => view / (zoom + 0.0005);
  return x <= cx + slack && y <= cy + slack && x + width >= cx + span(vw) - slack && y + height >= cy + span(vh) - slack;
}

/** Stops at the zoom long enough for the drawing to end, and notes a canvas that changed its size there. */
async function stopAt(page: Page, zoom: number, at: [number, number], seen: Seen, label: string): Promise<void> {
  const canvas = canvasOf(page);
  const before = await canvas.getAttribute("data-view-size", { timeout: 3_000 });
  await wheelTo(page, zoom, at);
  await page.waitForTimeout(250);
  const after = await canvas.getAttribute("data-view-size", { timeout: 3_000 });
  const drawn = await canvas.getAttribute("data-render-window", { timeout: 3_000 });
  const camera = (await canvas.getAttribute("data-camera", { timeout: 3_000 }))!;
  seen.stops.push(`${label} zoom ${await zoomOf(page)} canvas ${after} drawn ${drawn}`);
  if (!viewIsDrawn(drawn!, camera, after!)) seen.gaps.push(`${label}, zoom ${zoom}: ${drawn} for ${camera} in ${after}`);
  if (after !== before) seen.resized.push(`${label}, zoom ${zoom}: ${before} became ${after}`);
}

/** The middle of both frames has its colour once they are in the middle of the view. */
async function pageIsDrawn(page: Page, what: string): Promise<void> {
  await page.getByRole("button", { name: "Fit page" }).first().click();
  await until(() => coloursAt(page, [[720, 480], [1715, 422]]), ([desk, mob]) => close(desk!, DESKTOP) && close(mob!, MOBILE), `both frames are drawn ${what}`, 6_000);
}

async function opened(width: number, height: number, name: string, run: (page: Page, seen: Seen) => Promise<void>): Promise<void> {
  const context = await app.context();
  const seen: Seen = { stops: [], gaps: [], resized: [], errors: [] };
  const log: string[] = [];
  try {
    const page = await context.newPage();
    await page.setViewportSize({ width, height });
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || seen.errors.push(String(error))));
    page.on("console", (message) => {
      log.push(`${message.type()}: ${message.text()}`);
      if (message.type() === "error") seen.errors.push(message.text());
    });
    await importFile(page, app.base, await pack(landing()));
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
    await page.getByRole("button", { name: "Skip tutorial" }).click();
    // On a busy computer the notice comes late, and one that goes by itself later on makes the canvas larger.
    await page.locator(".lh-storage-notice-close").waitFor({ timeout: 15_000 }).catch(() => undefined);
    await closeStorageNotice(page);
    // The canvas learns its new height a moment after the notice has gone; the stops are compared from then on.
    await page.waitForFunction(() => {
      const canvas = document.querySelector<HTMLElement>("[data-view-size]")!;
      const box = canvas.getBoundingClientRect();
      return canvas.dataset.viewSize === `${Math.round(box.width)}x${Math.round(box.height)}`;
    }, undefined, { timeout: 5_000 });
    const id = projectIdOf(page);
    const start = JSON.stringify((await storedProject(page, id)).document);
    try {
      await run(page, seen);
      expect(seen.resized, "the canvas keeps its size").toEqual([]);
      expect(seen.gaps, "the whole view is drawn").toEqual([]);
      expect(JSON.stringify((await storedProject(page, id)).document)).toBe(start);
      await pageIsDrawn(page, "at the end");
      // The canvas still works: a drag moves the frame and is stored.
      await page.keyboard.press("v");
      const from = await pointAt(page, 1715, 422);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(from[0] + 40, from[1] + 30, { steps: 6 });
      await page.mouse.up();
      await until(async () => (await storedProject(page, id)).document.manifest.pages[0]!.nodes.find((node) => node.name === "Mobile")!.geometry.x, (x) => x > 1520, "the dragged frame is stored", 6_000);
      expect(seen.errors).toEqual([]);
    } finally {
      if (OUT) {
        await page.screenshot({ path: path.join(OUT, `${name}-end.png`) }).catch(() => undefined);
        fs.writeFileSync(path.join(OUT, `${name}.txt`), [...seen.stops, "", `canvas resized: ${seen.resized.length}`, ...seen.resized, `view not drawn whole: ${seen.gaps.length}`, ...seen.gaps, `errors: ${seen.errors.length}`, ...seen.errors.map((line) => line.slice(0, 300)), "", "console:", ...log.map((line) => line.slice(0, 300)), ""].join("\n"));
      }
    }
  } finally {
    await context.close();
  }
}

const DOWN_AND_BACK = [0.35, 0.3, 0.25, 0.2, 0.18, 0.1, 0.18, 0.2, 0.25, 0.3, 0.35];
const EVERY_STOP = [0.4, 0.34, 0.3, 0.28, 0.27, 0.26, 0.25, 0.24, 0.23, 0.22, 0.21, 0.2, 0.18, 0.15, 0.12, 0.1];

describe("P1-B-02 zooming far out", () => {
  it("1440x900: ten times 35, 30, 25, 20, 18, 10% and back, with other panels each time", { timeout: 300_000 }, () =>
    opened(1440, 900, "cycles-1440x900", async (page, seen) => {
      const widths = new Set<string>();
      for (let cycle = 0; cycle < 10; cycle += 1) {
        // Panels: narrower and wider by the keyboard, then the layers and the inspector hidden and shown.
        if (cycle % 5 === 1) for (const label of [/layers.*width|width.*layers/i, /inspector.*width|width.*inspector/i]) {
          const handle = page.getByRole("separator", { name: label });
          await handle.focus();
          await page.keyboard.press(cycle < 5 ? "Home" : "End");
        }
        if (cycle % 5 === 2) await toggleView(page, "Hide layers panel");
        if (cycle % 5 === 3) await toggleView(page, "Hide inspector panel");
        if (cycle % 5 === 4) {
          await toggleView(page, "Show layers panel");
          await toggleView(page, "Show inspector panel");
        }
        await page.waitForTimeout(150);
        widths.add((await canvasOf(page).getAttribute("data-view-size"))!);
        // The audit's point, kept over the canvas when the inspector is at its widest.
        const box = (await canvasOf(page).boundingBox())!;
        const at: [number, number] = [Math.min(1000, box.x + box.width - 20), 480];
        for (const zoom of DOWN_AND_BACK) await stopAt(page, zoom, at, seen, `cycle ${cycle + 1}`);
        if (cycle === 0) await pageIsDrawn(page, "after the first cycle");
      }
      expect(widths.size).toBeGreaterThan(3);
    }));

  for (const [width, height] of [[1280, 800], [1366, 768], [1440, 880]] as const) {
    it(`${width}x${height}: a stop at each zoom from 40 to 10%`, { timeout: 120_000 }, () =>
      opened(width, height, `stops-${width}x${height}`, async (page, seen) => {
        const box = (await canvasOf(page).boundingBox())!;
        for (const zoom of EVERY_STOP) await stopAt(page, zoom, [box.x + box.width / 2, box.y + box.height / 2], seen, "stop");
        }));
  }
});
