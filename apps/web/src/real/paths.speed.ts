/**
 * @vitest-environment node
 *
 * V5-F07: a drag on a path of 2,000 points in the built app. Times, in the page, the frames while one point is pulled
 * with point editing on, the way from letting go to the next version, and entering point editing.
 *
 *   cd apps/web && npx vitest run --config vitest.speed.mts src/real/paths.speed
 */
import os from "node:os";
import { expect, it } from "vitest";
import type { CubicCurve } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { importFile, pack, pointAt, startRealApp } from "../test/realApp.ts";

const POINTS = 2000;
const MOVES = 40;

/** A closed wheel of 2,000 points with smooth curves. */
function design() {
  const board = layer("frame", "Board", [0, 0, 800, 800], { rgb: [255, 255, 255] });
  const at = (i: number) => {
    const angle = (i / POINTS) * Math.PI * 2;
    const radius = 320 + 30 * Math.sin(angle * 40);
    return { x: Math.round((370 + radius * Math.cos(angle)) * 1000) / 1000, y: Math.round((370 + radius * Math.sin(angle)) * 1000) / 1000 };
  };
  const curves: CubicCurve[] = Array.from({ length: POINTS }, (_, i) => {
    const [p0, p1] = [at(i), at((i + 1) % POINTS)];
    return { id: `c${i}`, p0, c1: p0, c2: p1, p1 };
  });
  const wheel = layer("rect", "Wheel", [30, 30, 740, 740], { inside: "Board" });
  wheel.paint = { kind: "none" };
  wheel.surface = { curves, strokes: [{ id: "stroke-1", visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 24, g: 27, b: 42, a: 255 } }] };
  return documentOf("Speed", [[board, wheel]]);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

it("times a drag on a path of 2,000 points", { timeout: 600_000 }, async () => {
  const app = await startRealApp();
  try {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await importFile(page, app.base, await pack(design()));
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
    // The point at 3 o'clock, at (30 + 370 + 320, 30 + 370).
    const [x, y] = await pointAt(page, 720, 400);
    const entered = Date.now();
    await page.mouse.dblclick(x - 1, y);
    await page.getByTestId("path-edit-overlay").waitFor();
    const enter = Date.now() - entered;

    // Each move is followed by two frames, and the time of the pair is what the page needed to show it.
    const frame = () => page.evaluate(() => new Promise<number>((resolve) => {
      const start = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start)));
    }));
    const idle: number[] = [];
    for (let i = 0; i < 10; i += 1) idle.push(await frame());
    await page.mouse.move(x, y);
    await page.mouse.down();
    const moves: number[] = [];
    for (let i = 1; i <= MOVES; i += 1) {
      const start = Date.now();
      await page.mouse.move(x + i, y + (i % 5));
      await frame();
      moves.push(Date.now() - start);
    }
    const before = await page.locator("[data-scene-revision]").first().getAttribute("data-scene-revision");
    const released = Date.now();
    await page.mouse.up();
    await page.waitForFunction((old) => document.querySelector("[data-scene-revision]")!.getAttribute("data-scene-revision") !== old, before);
    const commit = Date.now() - released;
    expect(await page.getByTestId("path-edit-overlay").locator("rect[data-anchor-index]").count()).toBe(POINTS);
    console.log(
      `${app.engine}: ${POINTS} points; enter ${enter} ms; a move with two frames: median ${median(moves)} ms, worst ${Math.max(...moves)} ms ` +
        `(two frames at rest ${median(idle).toFixed(0)} ms); let go to the new version ${commit} ms; load ${os.loadavg()[0]!.toFixed(1)} on ${os.cpus().length} cores`,
    );
  } finally {
    await app.close();
  }
});
