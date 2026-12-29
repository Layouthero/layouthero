/**
 * @vitest-environment node
 *
 * P1-B-01, P1-B-03: the canvas has the pixels of the screen. The built app in a real Chromium, on screens
 * with 1, 1.5 and 2 device pixels for a CSS px. What is measured is the raw bitmap of the canvas and the
 * screenshot of the same place, against shapes whose coverage can be worked out.
 */
import { closeStorageNotice, openDeliverPart } from "../test/browserApp.ts";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { canvasOf, cutOffByNextPage, downloadOf, importFile, pack, projectIdOf, select, startRealApp, takePictures, until, type RealApp } from "../test/realApp.ts";

const OUT = process.env.P1B01_WRITE ? path.resolve("../../docs/production-plan/evidence/P1-B-01", process.env.P1B01_WRITE) : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (!OUT) return;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "scene.lhproj"), await pack(scene()));
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const PAPER = [250, 250, 250];
const INK = [20, 30, 60];
const FAR = [200, 40, 40];

/**
 * A frame with a box, a disk, a round card, a turned box and texts, one frame far to the right and below and
 * one left of and above the origin.
 */
function scene(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const layer = (id: string, kind: string, name: string, parent: string | null, [x, y, width, height]: number[], [r, g, b]: number[], extra: object = {}): Node =>
    ({
      ...structuredClone(page.nodes[0]!), id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: [], layout: { kind: "none" },
      paint: { kind: "solid", r, g, b, a: 255 }, geometry: { x, y, width, height, rotation: 0 }, ...extra,
    }) as unknown as Node;
  const text = (characters: string, font_size: number) => ({ text: { characters, font_size, font_id: "inter-regular-4.0" } });
  const main = layer("main", "frame", "Main", null, [0, 0, 600, 400], PAPER);
  const inside = [
    layer("box", "rect", "Box", "main", [40, 40, 100, 60], INK),
    layer("disk", "ellipse", "Disk", "main", [180, 40, 90, 90], INK),
    layer("card", "rect", "Card", "main", [300, 40, 120, 80], INK, { surface: { corners: { radii: [20, 20, 20, 20], smooth: 0, proportion_lock: false } } }),
    layer("turned", "rect", "Turned", "main", [460, 50, 90, 50], INK, { geometry: { x: 460, y: 50, width: 90, height: 50, rotation: 30 } }),
    layer("big", "text", "Big", "main", [40, 160, 520, 80], INK, text("Ilustracja żółta", 48)),
    layer("small", "text", "Small", "main", [40, 260, 520, 60], INK, text("Zażółć gęślą jaźń 0123456789, opis pod zdjęciem", 14)),
  ];
  main.children = inside.map((node) => node.id);
  page.nodes = [main, ...inside, layer("far", "frame", "Far", null, [5200, 3300, 900, 700], FAR), layer("minus", "frame", "Minus", null, [-1500, -900, 700, 500], FAR)];
  page.ordered_root_ids = [parseId("main"), parseId("far"), parseId("minus")];
  return document;
}

interface Raster { scale: number; x: number; y: number; width: number; height: number; left: number; top: number; screenWidth: number; screenHeight: number }

/** The bitmap: where it is on the page and, in device px, where it is on the screen. */
async function rasterOf(page: Page): Promise<Raster> {
  return canvasOf(page).evaluate((view) => {
    const bitmap = view.querySelector<HTMLCanvasElement>(".lh-canvas-bitmap")!;
    const [x, y] = view.getAttribute("data-render-window")!.split(",").map(Number) as [number, number];
    const box = bitmap.getBoundingClientRect();
    const dpr = window.devicePixelRatio;
    return {
      scale: Number(view.getAttribute("data-render-scale")), x, y, width: bitmap.width, height: bitmap.height,
      left: box.left * dpr, top: box.top * dpr, screenWidth: box.width * dpr, screenHeight: box.height * dpr,
    };
  });
}

/** Waits until the bitmap has the pixels of the screen for this camera. */
async function settled(page: Page): Promise<Raster> {
  const dpr = await page.evaluate(() => window.devicePixelRatio);
  return until(() => rasterOf(page), (raster) => Math.abs(raster.screenWidth - raster.width) < 0.01 && Number.isFinite(raster.scale), `the page is drawn at the scale of the screen (${dpr})`, 5_000);
}

/** The red channel of a part of the bitmap, in page px, one row of numbers per bitmap row. */
async function redOf(page: Page, raster: Raster, [x, y, width, height]: number[]): Promise<{ rows: number[][]; x: number; y: number }> {
  const at = [Math.floor((x! - raster.x) * raster.scale + 1e-3), Math.floor((y! - raster.y) * raster.scale + 1e-3), Math.ceil(width! * raster.scale), Math.ceil(height! * raster.scale)] as const;
  const flat = await canvasOf(page).evaluate((view, [left, top, w, h]) => {
    const { data } = view.querySelector<HTMLCanvasElement>(".lh-canvas-bitmap")!.getContext("2d")!.getImageData(left, top, w, h);
    return Array.from({ length: w * h }, (_, i) => data[i * 4]!);
  }, at);
  return { rows: Array.from({ length: at[3] }, (_, row) => flat.slice(row * at[2], (row + 1) * at[2])), x: raster.x + at[0] / raster.scale, y: raster.y + at[1] / raster.scale };
}

/** Puts the page point in the middle of the view at the zoom, with the wheel of the mouse only. */
async function lookAt(page: Page, x: number, y: number, zoom: number): Promise<void> {
  const canvas = canvasOf(page);
  const camera = async () => (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
  const box = (await canvas.boundingBox())!;
  const middle: [number, number] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(...middle);
  for (let turn = 0; turn < 80; turn += 1) {
    const now = (await camera())[2];
    if (Math.abs(now / zoom - 1) < 0.002) break;
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, Math.max(-60, Math.min(60, Math.log(now / zoom) * 100)));
    await page.keyboard.up("Control");
    await page.waitForTimeout(25);
  }
  for (let turn = 0; turn < 40; turn += 1) {
    const [cx, cy, now] = await camera();
    const [dx, dy] = [(x - cx) * now - box.width / 2, (y - cy) * now - box.height / 2];
    if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) return;
    await page.mouse.wheel(Math.max(-400, Math.min(400, dx)), Math.max(-400, Math.min(400, dy)));
    await page.waitForTimeout(25);
  }
}

async function opened(density: number, run: (page: Page, errors: string[]) => Promise<void>): Promise<void> {
  const context = await app.context({ deviceScaleFactor: density, viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    await importFile(page, app.base, await pack(scene()));
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
    await page.getByRole("button", { name: "Skip tutorial" }).click();
    await closeStorageNotice(page);
    await run(page, errors);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

/**
 * Share of the pixel at column, row (bitmap px) inside a shape given in page px. 16 x 16 points find the pixels on
 * an edge, 64 x 64 measure them: with 16 the share beside a straight edge is off by up to 1/32, the same for the
 * whole edge, which is more than the limit below.
 */
function share(raster: Raster, left: number, top: number, column: number, row: number, inside: (x: number, y: number) => boolean): number {
  const by = (side: number) => {
    let hits = 0;
    for (let i = 0; i < side * side; i += 1) {
      if (inside(left + (column + ((i % side) + 0.5) / side) / raster.scale, top + (row + (Math.floor(i / side) + 0.5) / side) / raster.scale)) hits += 1;
    }
    return hits / (side * side);
  };
  const rough = by(16);
  return rough === 0 || rough === 1 ? rough : by(64);
}

const CASES = [1, 1.5, 2].flatMap((density) => [0.5, 1, 2, 4].map((zoom) => [density, zoom] as const));

describe("P1-B-01 the bitmap has the pixels of the screen", () => {
  for (const density of [1, 1.5, 2]) {
    it(`${density} device px for a CSS px: 50, 100, 200 and 400%`, { timeout: 180_000 }, () =>
      opened(density, async (page) => {
        const report: string[] = [];
        for (const [, zoom] of CASES.filter(([d]) => d === density)) {
          await lookAt(page, 230, 90, zoom);
          await page.waitForTimeout(200);
          const raster = await settled(page);
          const name = `${density}x-${zoom * 100}`;
          // WebKit rounds the steps of the wheel to whole px, so it stops a little beside the round number.
          const reached = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
          expect(reached / zoom, `${name}: the zoom`).toBeCloseTo(1, 1);
          expect(raster.scale / (reached * density), `${name}: bitmap px for a page px`).toBeCloseTo(1, 2);
          expect(raster.width * raster.height).toBeLessThanOrEqual(4096 * 2048);
          // On whole device pixels, so nothing is smeared on the way to the screen.
          for (const at of [raster.left, raster.top]) expect(Math.abs(at - Math.round(at)), `${name}: bitmap at ${raster.left}, ${raster.top}`).toBeLessThan(0.01);

          // The screen shows the bitmap as it is.
          const canvas = canvasOf(page);
          const shown = await canvas.screenshot();
          if (OUT) fs.writeFileSync(path.join(OUT, `${name}.png`), shown);
          const off = await canvas.evaluate(async (view, [data, dpr]) => {
            const shot = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
            const context = new OffscreenCanvas(shot.width, shot.height).getContext("2d")!;
            context.drawImage(shot, 0, 0);
            const bitmap = view.querySelector<HTMLCanvasElement>(".lh-canvas-bitmap")!;
            const [box, own] = [view.getBoundingClientRect(), bitmap.getBoundingClientRect()];
            const [dx, dy] = [Math.round((box.left - own.left) * dpr), Math.round((box.top - own.top) * dpr)];
            // A part in the middle of the view, away from the tools that lie over the canvas.
            const [w, h] = [Math.round(shot.width * 0.4), Math.round(shot.height * 0.3)];
            const [x, y] = [Math.round(shot.width * 0.3), Math.round(shot.height * 0.35)];
            const screen = context.getImageData(x, y, w, h).data;
            const drawn = bitmap.getContext("2d")!.getImageData(x + dx, y + dy, w, h).data;
            let most = 0;
            let ink = 0;
            for (let i = 0; i < screen.length; i += 4) {
              if (drawn[i + 3] !== 255) continue;
              ink += 1;
              for (let c = 0; c < 3; c += 1) most = Math.max(most, Math.abs(screen[i + c]! - drawn[i + c]!));
            }
            return { most, ink };
          }, [shown.toString("base64"), density] as const);
          expect(off.ink, `${name}: the part that is compared has artwork`).toBeGreaterThan(10_000);
          expect(off.most, `${name}: difference between the screen and the bitmap`).toBeLessThanOrEqual(2);

          // Disk, round card and turned box: every pixel is mixed by the share of it that is covered.
          const ratio = (value: number) => (PAPER[0]! - value) / (PAPER[0]! - INK[0]!);
          const corner = (x: number, y: number) => {
            const [dx, dy] = [Math.max(320 - x, x - 400, 0), Math.max(60 - y, y - 100, 0)];
            return dx * dx + dy * dy <= 400;
          };
          const turn = (x: number, y: number) => {
            const [dx, dy, a] = [x - 505, y - 75, Math.PI / 6];
            return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= 45 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= 25;
          };
          for (const [shape, area, inside] of [
            ["disk", [178, 38, 94, 94], (x: number, y: number) => (x - 225) ** 2 + (y - 85) ** 2 <= 45 ** 2],
            ["card", [298, 38, 124, 84], corner],
            ["turned", [450, 26, 110, 98], turn],
          ] as const) {
            const visible = area[0] >= raster.x && area[0] + area[2] <= raster.x + raster.width / raster.scale && area[1] >= raster.y && area[1] + area[3] <= raster.y + raster.height / raster.scale;
            if (!visible) continue;
            const part = await redOf(page, raster, [...area]);
            let [mixed, worst, sum] = [0, 0, 0];
            part.rows.forEach((row, r) => row.forEach((value, c) => {
              const want = share(raster, part.x, part.y, c, r, inside);
              if (want === 0 || want === 1) return;
              mixed += 1;
              const wrong = Math.abs(ratio(value) - want);
              worst = Math.max(worst, wrong);
              sum += wrong;
            }));
            report.push(`${name} ${shape}: ${mixed} mixed pixels, off by ${(sum / mixed).toFixed(3)} on average, ${worst.toFixed(3)} at most`);
            expect(mixed, `${name} ${shape}`).toBeGreaterThan(40);
            expect(sum / mixed, `${name} ${shape}: average error of the coverage`).toBeLessThan(0.02);
            expect(worst, `${name} ${shape}: largest error of the coverage`).toBeLessThan(0.16);
          }

          // A box on whole page px has a hard edge where the scale is whole: paper, then ink.
          if (Number.isInteger(raster.scale)) {
            const row = (await redOf(page, raster, [36, 70, 8, 1])).rows[0]!;
            expect(new Set(row), `${name}: across the edge of the box`).toEqual(new Set([PAPER[0], INK[0]]));
          }
          // The stem of the "l" goes from paper to ink within two pixels, and has solid ink inside.
          if (zoom >= 2) {
            await lookAt(page, 120, 200, zoom);
            await page.waitForTimeout(200);
            const now = await settled(page);
            const { rows } = await redOf(page, now, [40, 195, 60, 1]);
            const cover = rows[0]!.map(ratio);
            const soft: number[] = [];
            for (let i = 1, start = -1; i < cover.length; i += 1) {
              if (start < 0 && cover[i - 1]! < 0.05 && cover[i]! >= 0.05) start = i;
              if (start >= 0 && cover[i]! > 0.95) { soft.push(i - start); start = -1; }
              if (start >= 0 && cover[i]! < 0.05) start = -1;
            }
            report.push(`${name} letters: soft pixels before solid ink ${soft.join(", ")}`);
            expect(soft.length, `${name}: stems across the first letters`).toBeGreaterThan(1);
            expect(Math.min(...soft)).toBeLessThanOrEqual(1);
          }
        }
        if (OUT) fs.writeFileSync(path.join(OUT, `coverage-${density}x.txt`), `${report.join("\n")}\n`);
      }));
  }

  it("the handles lie on the drawn edges at every zoom", { timeout: 120_000 }, () =>
    opened(2, async (page) => {
      await select(page, "Box");
      const report: string[] = [];
      for (const zoom of [0.31, 0.77, 1, 1.63, 3.3, 8]) {
        await lookAt(page, 40, 40, zoom);
        await page.waitForTimeout(200);
        const raster = await settled(page);
        // The corner of the box on the screen, from the bitmap: where the ink begins.
        const across = await redOf(page, raster, [36, 60, 8, 1]);
        const down = await redOf(page, raster, [60, 36, 1, 8]);
        const begin = (cells: number[]) => cells.reduce((sum, value) => sum + (value - INK[0]!) / (PAPER[0]! - INK[0]!), 0);
        const edge = {
          x: raster.left + (across.x - raster.x) * raster.scale + begin(across.rows[0]!),
          y: raster.top + (down.y - raster.y) * raster.scale + begin(down.rows.map((row) => row[0]!)),
        };
        const handle = await canvasOf(page).locator('[data-handle="nw"]').first().evaluate((node) => {
          const box = node.getBoundingClientRect();
          return { x: (box.left + box.width / 2) * window.devicePixelRatio, y: (box.top + box.height / 2) * window.devicePixelRatio };
        });
        report.push(`zoom ${zoom}: corner at ${edge.x.toFixed(2)}, ${edge.y.toFixed(2)}; handle at ${handle.x.toFixed(2)}, ${handle.y.toFixed(2)}`);
        // Handles of a side under 24 px stand 4 px outside the box, so that a small layer can still be taken in its middle.
        const out = 60 * zoom < 24 ? 4 * 2 : 0;
        expect(Math.hypot(handle.x - (edge.x - out), handle.y - (edge.y - out)), report.at(-1)).toBeLessThan(1);
      }
      if (OUT) fs.writeFileSync(path.join(OUT, "handles.txt"), `${report.join("\n")}\n`);
    }));
});

describe("P1-B-01 the PNG file has the pixels of its own scale", () => {
  it("1x and 2x files have smooth edges and do not depend on the screen", { timeout: 180_000 }, async () => {
    const files: Record<string, Buffer> = {};
    const report: string[] = [];
    for (const density of [1, 2]) {
      await opened(density, async (page) => {
        await page.goto(`${app.base}/p/${projectIdOf(page)}/deliver`);
        await openDeliverPart(page, "export-areas");
        const card = page.getByTestId("export-areas-card");
        await card.waitFor();
        const own = card.locator("details.lh-export-single");
        if (!(await own.evaluate((node) => (node as HTMLDetailsElement).open))) await own.locator("summary").click();
        await card.getByLabel("Area name").fill("Main");
        for (const [label, value] of Object.entries({ X: 0, Y: 0, Width: 600, Height: 400 })) await card.getByLabel(label, { exact: true }).fill(String(value));
        await card.getByRole("button", { name: "Add area" }).click();
        const file = card.getByRole("button", { name: /^Download .*\.png$/ });
        for (const scale of [1, 2]) {
          await card.getByLabel("Scale").selectOption(String(scale));
          await takePictures(page, card, 1);
          await file.first().waitFor();
          // The file of the last scale stays on the list until the new one is there.
          const { bytes } = await until(() => downloadOf(page, () => file.first().click()), (got) => got.bytes.readUInt32BE(16) === 600 * scale, `the ${scale}x file`);
          files[`${scale}x on ${density}`] = bytes;
          if (density !== 1) continue;
          if (OUT) fs.writeFileSync(path.join(OUT, `file-${scale}x.png`), bytes);

          expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([600 * scale, 400 * scale]);
          const red = await page.evaluate(async (data) => {
            const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
            const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
            context.drawImage(bitmap, 0, 0);
            const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
            return Array.from({ length: bitmap.width * bitmap.height }, (_, i) => pixels[i * 4]!);
          }, bytes.toString("base64"));
          const cover = (column: number, row: number) => (PAPER[0]! - red[row * 600 * scale + column]!) / (PAPER[0]! - INK[0]!);
          const raster = { scale } as Raster;
          let [mixed, sum, worst] = [0, 0, 0];
          for (let row = 38 * scale; row < 132 * scale; row += 1) {
            for (let column = 178 * scale; column < 272 * scale; column += 1) {
              const want = share(raster, 0, 0, column, row, (x, y) => (x - 225) ** 2 + (y - 85) ** 2 <= 45 ** 2);
              const wrong = Math.abs(cover(column, row) - want);
              if (want === 0 || want === 1) expect(wrong, `pixel ${column}, ${row}`).toBeLessThan(0.02);
              else [mixed, sum, worst] = [mixed + 1, sum + wrong, Math.max(worst, wrong)];
            }
          }
          let letters = 0;
          for (let row = 260 * scale; row < 290 * scale; row += 1) {
            for (let column = 40 * scale; column < 560 * scale; column += 1) {
              const part = cover(column, row);
              if (part > 0.1 && part < 0.9) letters += 1;
            }
          }
          report.push(`file ${scale}x: disk ${mixed} mixed pixels, off by ${(sum / mixed).toFixed(3)} on average, ${worst.toFixed(3)} at most; 14 px text ${letters} mixed pixels`);
          expect(mixed).toBeGreaterThan(200);
          expect(sum / mixed, report.at(-1)).toBeLessThan(0.02);
          expect(worst, report.at(-1)).toBeLessThan(0.16);
          expect(letters).toBeGreaterThan(500);
        }
      });
    }
    for (const scale of [1, 2]) expect(files[`${scale}x on 2`]!.equals(files[`${scale}x on 1`]!), `${scale}x: the same file from both screens`).toBe(true);
    if (OUT) fs.writeFileSync(path.join(OUT, "files.txt"), `${report.join("\n")}\n`);
  });
});

describe("P1-B-03 everything in view is drawn", () => {
  it("at 10% with the page off centre, and while the view moves", { timeout: 120_000 }, () =>
    opened(2, async (page) => {
      const frames = { main: [0, 0, 600, 400], far: [5200, 3300, 900, 700], minus: [-1500, -900, 700, 500] } as const;
      for (const [x, y] of [[2300, 1500], [5600, 2000], [-1200, 1200], [1200, -800]] as const) {
        await lookAt(page, x, y, 0.1);
        await page.waitForTimeout(200);
        const raster = await settled(page);
        const box = (await canvasOf(page).boundingBox())!;
        const view = { x: x - box.width / 0.2, y: y - box.height / 0.2, width: box.width * 10, height: box.height * 10 };
        expect(raster.x).toBeLessThanOrEqual(view.x + 5);
        expect(raster.y).toBeLessThanOrEqual(view.y + 5);
        expect(raster.x + raster.width / raster.scale).toBeGreaterThanOrEqual(view.x + view.width - 5);
        expect(raster.y + raster.height / raster.scale).toBeGreaterThanOrEqual(view.y + view.height - 5);
        let seen = 0;
        for (const [name, [fx, fy, width, height]] of Object.entries(frames)) {
          const colour = name === "main" ? PAPER : FAR;
          for (const [px, py] of [[fx + 20, fy + 20], [fx + width - 20, fy + 20], [fx + 20, fy + height - 20], [fx + width - 20, fy + height - 20]] as const) {
            if (px < view.x + 20 || py < view.y + 20 || px > view.x + view.width - 20 || py > view.y + view.height - 20) continue;
            seen += 1;
            expect((await redOf(page, raster, [px, py, 1, 1])).rows[0]![0], `${name} at ${px}, ${py}, seen from ${x}, ${y}`).toBe(colour[0]);
          }
        }
        expect(seen, "corners of frames in view").toBeGreaterThan(3);
      }
      await expect(page.getByText(/not drawn/).count()).resolves.toBe(0);
      if (OUT) await page.screenshot({ path: path.join(OUT, "far-out.png") });
      // A pan is followed at once: no frame shows a gap in the page.
      await lookAt(page, 300, 200, 2);
      const canvas = canvasOf(page);
      for (let step = 0; step < 30; step += 1) {
        await page.mouse.wheel(90, 40);
        const gap = await canvas.evaluate((view) => new Promise<number>((resolve) => requestAnimationFrame(() => {
          const [outer, bitmap] = [view.getBoundingClientRect(), view.querySelector(".lh-canvas-bitmap")!.getBoundingClientRect()];
          resolve(Math.max(bitmap.left - outer.left, bitmap.top - outer.top, outer.right - bitmap.right, outer.bottom - bitmap.bottom));
        })));
        expect(gap, `step ${step}`).toBeLessThanOrEqual(0.5);
      }
    }));
});
