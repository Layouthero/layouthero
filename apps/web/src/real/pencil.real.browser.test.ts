/**
 * @vitest-environment node
 *
 * V5-F07 "Pencil" in the built app: real mouse strokes, a closed circle, Escape, one undo step,
 * a resize that stretches the drawing, a finger on Chromium, and the smoothing choice.
 * `V5F07_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import {
  canvasOf,
  createBlank,
  cutOffByNextPage,
  nodesOf,
  select,
  startRealApp,
  storedJsonWhen,
  unknownSettings,
  withScreen,
  type RealApp,
  type StoredNode,
} from "../test/realApp.ts";

const OUT = process.env.V5F07_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F07/pencil") : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function watch(page: Page): string[] {
  const errors: string[] = [];
  const note = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => note(String(error)));
  page.on("console", (message) => void (message.type() === "error" && note(message.text())));
  return errors;
}

type PencilNode = StoredNode & { surface?: { curves?: unknown[]; path_open?: boolean; path_box?: { width: number; height: number } } };

async function storedPencil(page: Page, id: string, name: string, ok: (node: PencilNode | undefined) => boolean, what: string): Promise<PencilNode> {
  const document = await storedJsonWhen(page, id, (nodes) => ok(nodes.find((node) => node.name === name) as PencilNode | undefined), what);
  return nodesOf(document).find((node) => node.name === name) as PencilNode;
}

/** The card in the middle of an empty page takes the first press; close it before drawing. */
async function closeEmptyCard(page: Page): Promise<void> {
  for (const name of ["Close", "Zamknij"]) {
    const close = page.getByRole("button", { name, exact: true });
    if (await close.waitFor({ state: "visible", timeout: 1_500 }).then(() => true).catch(() => false)) {
      await close.click().catch(() => undefined);
      return;
    }
  }
}

async function choosePencil(page: Page, name = "Pencil"): Promise<void> {
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByTestId("pencil-smoothing").waitFor();
}

/** The canvas, by its role: its accessible name follows the language. */
const view = (page: Page) => page.locator('[role="application"]').first();

/** A wavy stroke in canvas-relative coordinates. */
async function wave(page: Page, from: [number, number], steps = 24, to?: [number, number]): Promise<void> {
  const box = (await view(page).boundingBox())!;
  const end: [number, number] = to ?? [from[0] + 300, from[1]];
  await page.mouse.move(box.x + from[0], box.y + from[1]);
  await page.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(box.x + from[0] + ((end[0] - from[0]) * i) / steps, box.y + from[1] + Math.sin((i / steps) * Math.PI * 2) * 30);
  }
  await page.mouse.up();
}

/** A closed circle in canvas-relative coordinates. */
async function circle(page: Page, centre: [number, number], radius: number): Promise<void> {
  const box = (await view(page).boundingBox())!;
  await page.mouse.move(box.x + centre[0] + radius, box.y + centre[1]);
  await page.mouse.down();
  for (let i = 1; i <= 48; i += 1) {
    const a = (i / 48) * Math.PI * 2;
    await page.mouse.move(box.x + centre[0] + radius * Math.cos(a), box.y + centre[1] + radius * Math.sin(a));
  }
  await page.mouse.up();
}

describe("pencil in the built app", () => {
  it("draws a stroke as one fitted path, keeps the tool, and undoes in one step", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await createBlank(page, app.base, "Pencil");
      await closeEmptyCard(page);
      await choosePencil(page);
      const bar = page.getByTestId("pencil-smoothing");
      expect(await bar.getByRole("button", { name: "Medium" }).getAttribute("aria-pressed")).toBe("true");
      await bar.getByRole("button", { name: "High" }).click();
      expect(await bar.getByRole("button", { name: "High" }).getAttribute("aria-pressed")).toBe("true");

      await wave(page, [120, 160]);
      const first = await storedPencil(page, id, "Pencil 1", (node) => (node?.surface?.curves?.length ?? 0) > 0, "a pencil stroke");
      expect(first.surface!.path_open).toBe(true);
      expect(first.surface!.path_box).toEqual({ width: first.geometry.width, height: first.geometry.height });
      expect(await page.getByRole("button", { name: "Pencil", exact: true }).getAttribute("aria-pressed")).toBe("true");

      // The tool stays on: the next stroke is another layer, not a return to Select.
      await wave(page, [120, 320]);
      await storedPencil(page, id, "Pencil 2", (node) => node !== undefined, "a second stroke");

      // One undo step takes the second stroke away, and the first stays.
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      const document = await storedJsonWhen(page, id, (nodes) => nodes.some((node) => node.name === "Pencil 1") && !nodes.some((node) => node.name === "Pencil 2"), "one undo step");
      expect(nodesOf(document).filter((node) => node.name.startsWith("Pencil"))).toHaveLength(1);

      expect(await unknownSettings(page)).toBe("");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("closes a circle, drops a stroke on Escape, and stretches on resize", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await createBlank(page, app.base, "Pencil closed");
      await closeEmptyCard(page);
      await choosePencil(page);

      // Escape while drawing drops the stroke: nothing is stored.
      const box = (await canvasOf(page).boundingBox())!;
      await page.mouse.move(box.x + 200, box.y + 200);
      await page.mouse.down();
      await page.mouse.move(box.x + 320, box.y + 240, { steps: 4 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      const before = await storedJsonWhen(page, id, (nodes) => nodes.length === 0, "no stroke after Escape");
      expect(nodesOf(before)).toHaveLength(0);

      await circle(page, [320, 300], 110);
      const ring = await storedPencil(page, id, "Pencil 1", (node) => (node?.surface?.curves?.length ?? 0) > 0, "a closed circle");
      expect(ring.surface!.path_open).toBeUndefined();
      expect(ring.surface!.path_box).toEqual({ width: ring.geometry.width, height: ring.geometry.height });

      // Resizing the layer stretches the drawing: the points and their box are not rewritten.
      await select(page, "Pencil 1");
      await page.getByLabel("Width", { exact: true }).fill(String(Math.round(ring.geometry.width * 1.5)));
      await page.getByLabel("Width", { exact: true }).press("Enter");
      const stretched = await storedPencil(page, id, "Pencil 1", (node) => Math.abs((node?.geometry.width ?? 0) - Math.round(ring.geometry.width * 1.5)) <= 1, "a stretched pencil path");
      expect(stretched.surface!.path_box).toEqual({ width: ring.geometry.width, height: ring.geometry.height });
      expect(stretched.surface!.curves).toEqual(ring.surface!.curves);

      if (OUT && app.engine === "chromium") await page.screenshot({ path: path.join(OUT, "pencil-closed-1440.png") });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("draws with a finger on a phone, with the smoothing choice above the bar", { timeout: 600_000 }, async () => {
    const touch = app.engine !== "firefox";
    const context = await app.context({ viewport: { width: 390, height: 844 }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await createBlank(page, app.base, "Pencil phone");
      await page.setViewportSize({ width: 390, height: 844 });
      await closeEmptyCard(page);
      if (touch) {
        // On a phone the drawing tools share one button, the pencil among them.
        await page.getByRole("button", { name: /^Shapes/ }).click();
        await page.getByRole("menuitem", { name: "Pencil", exact: true }).click();
      } else {
        // Firefox has no touch here: the tools stay in the pill.
        await page.getByRole("button", { name: "Pencil", exact: true }).click();
      }
      await page.getByTestId("pencil-smoothing").waitFor();
      const bar = page.getByTestId("pencil-smoothing");
      for (const name of ["Low", "Medium", "High"]) {
        const size = await bar.getByRole("button", { name }).boundingBox();
        if (touch) {
          expect(size!.height, name).toBeGreaterThanOrEqual(44);
          expect(size!.width, name).toBeGreaterThanOrEqual(44);
        }
      }
      await wave(page, [60, 200], 20, [300, 240]);
      await storedPencil(page, id, "Pencil 1", (node) => (node?.surface?.curves?.length ?? 0) > 0, "a phone stroke");
      if (OUT && app.engine === "chromium") await page.screenshot({ path: path.join(OUT, "pencil-390.png") });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("draws with a real touch in Chromium", { timeout: 600_000 }, async () => {
    if (app.engine !== "chromium") return;
    const context = await app.context({ viewport: { width: 1440, height: 900 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    const errors = watch(page);
    try {
      const id = await createBlank(page, app.base, "Pencil touch");
      await closeEmptyCard(page);
      await choosePencil(page);
      const box = (await view(page).boundingBox())!;
      const cdp = await context.newCDPSession(page);
      const point = (i: number) => ({ x: box.x + 150 + (i * 300) / 20, y: box.y + 200 + Math.sin((i / 20) * Math.PI * 2) * 30, id: 1, radiusX: 2, radiusY: 2, force: 1 });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point(0)] });
      for (let i = 1; i <= 20; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point(i)] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await storedPencil(page, id, "Pencil 1", (node) => (node?.surface?.curves?.length ?? 0) > 0, "a touch stroke");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("looks right at 1440 and 390, light and dark, in English and Polish", { timeout: 600_000 }, async () => {
    for (const [width, height, theme, locale, name] of [
      [1440, 900, "light", "en", "pencil-1440-light-en"],
      [1440, 900, "dark", "en", "pencil-1440-dark-en"],
      [1440, 900, "light", "pl", "pencil-1440-light-pl"],
      [1440, 900, "dark", "pl", "pencil-1440-dark-pl"],
      [390, 844, "light", "en", "pencil-390-light-en"],
      [390, 844, "dark", "en", "pencil-390-dark-en"],
      [390, 844, "light", "pl", "pencil-390-light-pl"],
      [390, 844, "dark", "pl", "pencil-390-dark-pl"],
    ] as const) {
      const context = await app.context({ viewport: { width, height }, colorScheme: theme, ...(width === 390 && app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      const errors = watch(page);
      try {
        const id = await createBlank(page, app.base, "Pencil pictures");
        // The new-project form is worked in English; a Polish picture switches language after it.
        if (locale === "pl") {
          await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
          await page.reload();
        }
        await closeEmptyCard(page);
        if (width === 390 && app.engine !== "firefox") {
          await page.setViewportSize({ width, height });
          await page.getByRole("button", { name: locale === "pl" ? /^Kształty/ : /^Shapes/ }).click();
          await page.getByRole("menuitem", { name: locale === "pl" ? "Ołówek" : "Pencil", exact: true }).click();
          await page.getByTestId("pencil-smoothing").waitFor();
        } else {
          await choosePencil(page, locale === "pl" ? "Ołówek" : "Pencil");
        }
        if (OUT) {
          const smoothing = page.getByTestId("pencil-smoothing");
          await smoothing.getByRole("button", { name: locale === "pl" ? "Małe" : "Low" }).waitFor({ state: "visible" });
          await page.screenshot({ path: path.join(OUT, `${name}.png`) });
        }
        await wave(page, [width === 390 ? 60 : 120, 200], 20, [width === 390 ? 300 : 420, 240]);
        await storedPencil(page, id, locale === "pl" ? "Ołówek 1" : "Pencil 1", (node) => (node?.surface?.curves?.length ?? 0) > 0, "a picture stroke");
        if (OUT) await page.screenshot({ path: path.join(OUT, `${name}-drawn.png`) });
        expect(errors).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });
});
