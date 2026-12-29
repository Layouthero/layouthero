/**
 * @vitest-environment node
 *
 * V5-F08, guides and grids: a project with guides of the page and of a frame, rows and columns, in the built app. The
 * canvas draws them; Play and the exported page are, pixel for pixel, those of the same project without them.
 * Then the card: a guide dragged from a ruler, given to a frame, locked and set exactly, a row grid and a square grid,
 * and the controls at 1440, 1100 and 390 px, light and dark. `V5F08_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, unpackArchiveBytes, type Document } from "@layouthero/core";
import { exportedPicture, meanApart, playPicture } from "../test/comparePictures.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, saved, select, startRealApp, storedWhen, unknownSettings, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

const OUT = process.env.V5F08_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F08") : null;
const FIXTURE = path.resolve("../../packages/core/src/__fixtures__/v41-guides");
const SIZE = { width: 360, height: 360 };
const ALL = { page: [0, 0, 360, 360] } as const;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** The project of the fixture with its guides and grids taken away, under ids of its own. */
async function without(name = "without"): Promise<Buffer> {
  const unpacked = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(path.join(FIXTURE, "guides.lhproj"))));
  if (!unpacked.ok || !unpacked.archive) throw new Error(unpacked.errors.join("; "));
  const document = unpacked.archive.document as Document;
  document.manifest.document_id = parseId(`doc-${name}`);
  document.manifest.project_id = parseId(`proj-${name}`);
  const page = document.manifest.pages[0]!;
  delete page.guides;
  for (const node of page.nodes) {
    delete node.guides;
    delete node.layout_grids;
    delete node.baseline_grid;
  }
  return pack(document);
}

const drawn = (page: Page, selector: string) => page.locator(selector).evaluateAll((elements) => elements.map((element) => Object.assign({}, (element as HTMLElement | SVGElement).dataset)));

/** What the page reports as an error. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

/** A frame with a text whose emoji the project has not switched on, so the canvas says so in a notice. */
async function withNotice(): Promise<Buffer> {
  const document = makeInspectDocument();
  const base = document.manifest.pages[0]!.nodes[0]!;
  const layer = (id: string, kind: string, name: string, parent: string | null, extra: object) =>
    ({
      ...structuredClone(base), id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: [], layout: { kind: "none" },
      size_mode: ["fixed", "fixed"], paint: { kind: "solid", r: 20, g: 20, b: 24, a: 255 }, ...extra,
    }) as unknown as typeof base;
  const frame = layer("root", "frame", "frame", null, { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, geometry: { x: 0, y: 0, width: 360, height: 360, rotation: 0 } });
  const text = layer("note", "text", "note", "root", { geometry: { x: 24, y: 24, width: 300, height: 48, rotation: 0 }, text: { characters: "Go \u{1F680}", font_size: 28, font_id: "inter-regular-4.0" } });
  frame.children = [text.id];
  const page = document.manifest.pages[0]!;
  page.nodes = [frame, text];
  page.ordered_root_ids = [frame.id];
  return pack(document);
}

type Box = { x: number; y: number; width: number; height: number };
const covers = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("the rulers, the notice on the canvas and the zoom controls", () => {
  it("do not cover each other, at 390, 1024, 1100, 1180 and 1279 px", { timeout: 600_000 }, async () => {
    for (const width of [390, 1024, 1100, 1180, 1279]) {
      const phone = width < 1000;
      const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, ...(phone && app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      try {
        await page.goto(`${app.base}/projects`);
        await page.getByLabel(".lhproj archive file").setInputFiles({ name: "notice.lhproj", mimeType: "application/octet-stream", buffer: await withNotice() });
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        const note = page.getByTestId("canvas-missing-glyphs");
        await note.waitFor();
        if (phone) {
          await page.locator(".lh-bar-more").click();
          await page.getByRole("menuitem", { name: "View" }).click();
        } else {
          await page.getByRole("button", { name: "View", exact: true }).click();
        }
        await page.getByRole("button", { name: "Rulers" }).click();
        await page.keyboard.press("Escape");
        await page.getByTestId("canvas-rulers").waitFor();
        if (OUT) await page.screenshot({ path: path.join(OUT, `part2-notice-rulers-${width}-${app.engine}.png`) });
        const rulers = (await page.getByTestId("canvas-rulers").boundingBox())!;
        const box = (await note.boundingBox())!;
        expect(box.y, `${width}: under the top ruler`).toBeGreaterThanOrEqual(rulers.y + 20);
        expect(box.x, `${width}: beside the left ruler`).toBeGreaterThanOrEqual(rulers.x + 20);
        expect(box.x + box.width, `${width}: on the screen`).toBeLessThanOrEqual(width);
        // On a phone the zoom is in the menu and the bar holds what is left.
        const zoom = await page.locator(".lh-canvas-zoom-group").boundingBox();
        if (zoom) {
          const top = { x: rulers.x, y: rulers.y, width: rulers.width, height: 20 };
          const left = { x: rulers.x, y: rulers.y, width: 20, height: rulers.height };
          expect(covers(zoom, box), `${width}: the zoom controls and the notice ${JSON.stringify({ zoom, box })}`).toBe(false);
          expect(covers(zoom, top), `${width}: the zoom controls and the top ruler ${JSON.stringify({ zoom, rulers })}`).toBe(false);
          expect(covers(zoom, left), `${width}: the zoom controls and the left ruler`).toBe(false);
          expect(zoom.x + zoom.width, `${width}: the zoom controls on the screen`).toBeLessThanOrEqual(width);
        }
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });
});

describe("the numbers on the rulers", () => {
  it("can be read in the light and in the dark theme", { timeout: 600_000 }, async () => {
    for (const theme of ["light", "dark"] as const) {
      const context = await app.context({ colorScheme: theme });
      const page = await context.newPage();
      try {
        await importFile(page, app.base, await withNotice());
        await page.getByRole("button", { name: "View", exact: true }).click();
        await page.getByRole("button", { name: "Rulers" }).click();
        await page.keyboard.press("Escape");
        await page.locator(".lh-canvas-rulers text").first().waitFor({ state: "attached" });
        const ratio = await page.getByTestId("canvas-rulers").evaluate((rulers) => {
          const light = (colour: string) => {
            const [r, g, b] = colour.match(/[\d.]+/g)!.slice(0, 3).map((part) => {
              const value = Number(part) / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            }) as [number, number, number];
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const ground = light(getComputedStyle(rulers.querySelector(".lh-canvas-ruler-bg")!).fill);
          const ink = light(getComputedStyle(rulers.querySelector("text")!).color);
          return (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
        });
        expect(ratio, theme).toBeGreaterThanOrEqual(4.5);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }
  });
});

describe("guides and grids", () => {
  it("are drawn on the canvas, and Play and the exported page hold none of them", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const helped = await importFile(page, app.base, path.join(FIXTURE, "guides.lhproj"));
      await page.locator("[data-guide-id]").first().waitFor({ state: "attached" });
      expect(await unknownSettings(page)).toBe("");
      const guides = await drawn(page, "[data-guide-id]");
      expect(guides.map((guide) => `${guide.guideOwner}/${guide.guideId} ${guide.guideAxis}=${guide.guidePosition}`)).toEqual([
        "/left x=-40", "/top y=180", "frame/left x=40", "frame/base y=136.5",
      ]);
      // The square grid of the fixture is hidden, so only columns and rows are drawn.
      expect((await drawn(page, "[data-layout-grid-id]")).map((grid) => grid.layoutGridKind)).toEqual(["columns", "rows"]);
      expect(await page.locator("[data-layout-grid-row]").count()).toBe(3);
      if (OUT) await page.locator(".lh-canvas-overlay").first().screenshot({ path: path.join(OUT, `part1-editor-${app.engine}.png`) });

      const played = await playPicture(app, page, helped);
      const exported = await exportedPicture(app, page, helped, SIZE);
      if (OUT) {
        fs.writeFileSync(path.join(OUT, `part1-play-${app.engine}.png`), played);
        fs.writeFileSync(path.join(OUT, `part1-export-html-${app.engine}.png`), exported);
      }
      const plain = await importFile(page, app.base, await without());
      expect(await page.locator("[data-guide-id]").count()).toBe(0);
      expect((await meanApart(page, played, await playPicture(app, page, plain), ALL, SIZE)).page).toBe(0);
      expect((await meanApart(page, exported, await exportedPicture(app, page, plain, SIZE), ALL, SIZE)).page).toBe(0);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});

const inspectorOf = (page: Page) => page.locator("aside[data-panel=inspector]");
type Stored = { guides?: Array<{ axis: string; position: number; locked?: boolean }>; layout_grids?: Array<Record<string, unknown>> };
const pageOf = (document: StoredDocument) => document.manifest.pages[0]! as unknown as Stored;
const frameIn = (document: StoredDocument) => nodesOf(document).find((node) => node.name === "frame")! as unknown as Stored;
const places = (holder: Stored) => (holder.guides ?? []).map((guide) => `${guide.axis}=${guide.position}${guide.locked ? " locked" : ""}`).join(", ");

/** Drags with the mouse from a point of the window to another. */
async function dragMouse(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 8 });
  await page.mouse.up();
}

describe("the card: guides and grids by hand", () => {
  it("drags a guide from a ruler, gives it to a frame, locks it, sets it exactly and adds rows and squares", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await without("card"));
      const inspector = inspectorOf(page);
      const chosen = inspector.getByRole("region", { name: "Selected guide" });
      const is = (what: string, ok: (document: StoredDocument) => boolean) => storedWhen(page, id, (_, document) => ok(document), what);
      // The switches of the canvas are in the View menu.
      await page.getByRole("button", { name: "View", exact: true }).click();
      await page.getByRole("button", { name: "Rulers" }).click();
      await page.keyboard.press("Escape");
      const canvas = (await canvasOf(page).boundingBox())!;
      const ruler = (y: number): [number, number] => [canvas.x + 6, y];

      // From the left ruler to the empty canvas beside the frame: a guide of the page.
      const beside = await pointAt(page, 420, 100);
      await dragMouse(page, ruler(beside[1]), beside);
      await is("a page guide at 420", (document) => places(pageOf(document)) === "x=420");

      // Given to the frame in the inspector, then set exactly and locked.
      await chosen.getByLabel("Vertical guide 1: belongs to").selectOption({ label: "frame" });
      await is("the frame has it", (document) => places(frameIn(document)) === "x=420" && places(pageOf(document)) === "");
      await chosen.getByLabel("Vertical guide 1: X position").fill("200");
      await chosen.getByLabel("Vertical guide 1: X position").press("Enter");
      await chosen.getByLabel("Vertical guide 1: locked on the canvas").check({ force: true });
      await is("exact and locked", (document) => places(frameIn(document)) === "x=200 locked");

      // A locked guide stays under a drag.
      const on = await pointAt(page, 200, 300);
      await dragMouse(page, on, [on[0] + 80, on[1]]);
      expect(await page.getByRole("status").filter({ hasText: "This guide is locked" }).count()).toBeGreaterThan(0);

      // From the top ruler over the frame: the frame's own guide, moved and then dragged back to the ruler.
      const inside = await pointAt(page, 180, 120);
      await dragMouse(page, [inside[0], canvas.y + 6], inside);
      await is("a horizontal guide of the frame", (document) => places(frameIn(document)) === "x=200 locked, y=120");
      const lower = await pointAt(page, 180, 160);
      await dragMouse(page, inside, lower);
      await is("moved", (document) => places(frameIn(document)) === "x=200 locked, y=160");
      await page.keyboard.press("Shift+ArrowDown");
      await is("moved by the arrows", (document) => places(frameIn(document)) === "x=200 locked, y=170");
      const at = await pointAt(page, 180, 170);
      await dragMouse(page, at, [at[0], canvas.y + 6]);
      await is("removed", (document) => places(frameIn(document)) === "x=200 locked");

      // Rows and squares in the inspector of the frame.
      await select(page, "frame");
      const grids = inspector.getByRole("region", { name: "Layout grids" });
      // A frame without grids keeps them in the part of its rarer settings.
      await inspector.locator('[data-section="more"] > summary').click();
      await inspector.locator('[data-section="grids"] > summary').click();
      await grids.getByLabel("New grid").selectOption("rows");
      await grids.getByRole("button", { name: "Save layout grid" }).click();
      await grids.getByLabel("New grid").selectOption("square");
      await grids.getByLabel("Square size (px)").fill("24");
      await grids.getByRole("button", { name: "Save layout grid" }).click();
      await is("rows and squares", (document) => (frameIn(document).layout_grids ?? []).map((grid) => grid.kind).join() === "rows,square");
      expect(await page.locator('[data-layout-grid-kind="rows"]').count()).toBe(1);
      expect(await page.locator('[data-layout-grid-kind="square"]').count()).toBe(1);

      // A drag of the box takes the guide of the frame: its left edge ends on 200.
      await select(page, "box");
      const grab = await pointAt(page, 100, 96);
      const near = await pointAt(page, 257, 96);
      await dragMouse(page, grab, near);
      await is("the box snapped to the guide", (document) => (nodesOf(document).find((node) => node.name === "box") as unknown as { geometry: { x: number } }).geometry.x === 200);
      await page.keyboard.press("ControlOrMeta+z");

      // Zoom and the turn of the frame move nothing that is stored.
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Zoom in" }).click();
      expect(await page.locator("[data-guide-id]").getAttribute("data-guide-position")).toBe("200");
      await select(page, "frame");
      await inspector.getByLabel("Rotation (°)").fill("15");
      await inspector.getByLabel("Rotation (°)").press("Enter");
      await is("the frame turned, the guide as it was", (document) => places(frameIn(document)) === "x=200 locked");
      expect(await page.locator("[data-guide-id]").getAttribute("transform")).toContain("rotate(15");
      // Every grid of the turned frame is turned with it.
      const turns = await page.locator("[data-layout-grid-id]").evaluateAll((all) => all.map((element) => (element as HTMLElement).style.transform));
      expect(turns).toEqual(["rotate(15deg)", "rotate(15deg)"]);
      if (OUT) await page.screenshot({ path: path.join(OUT, `part2-turned-${app.engine}.png`) });
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("turned back", (document) => (nodesOf(document).find((node) => node.name === "frame") as unknown as { geometry: { rotation: number } }).geometry.rotation === 0);

      // None of it is in Play or in the exported page. Leaving the editor before the project is saved would ask about it.
      await saved(page);
      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      const plain = await importFile(page, app.base, await without("card-plain"));
      expect((await meanApart(page, played, await playPicture(app, page, plain), ALL, SIZE)).page).toBe(0);
      expect((await meanApart(page, exported, await exportedPicture(app, page, plain, SIZE), ALL, SIZE)).page).toBe(0);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("show their controls at 1440, 1100 and 390 px, light and dark, without one off the screen", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const measure = async (controls: ReturnType<Page["locator"]>, where: string) => {
          const rects = await controls.evaluateAll((elements) =>
            elements.map((element) => {
              const box = (element.closest("label.lh-inspector-flag") ?? element).getBoundingClientRect();
              return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: box.left, right: box.right, height: box.height };
            }),
          );
          expect(rects.length, `${width} ${theme} ${where}`).toBeGreaterThan(2);
          for (const rect of rects) {
            if (rect.height === 0) continue;
            if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme} ${where}: ${rect.name} is off the screen`);
            if (touch && rect.height < 43.5) problems.push(`${width} ${theme} ${where}: ${rect.name} is ${rect.height} px high`);
          }
        };
        const shot = async (name: string) => {
          if (OUT) await page.screenshot({ path: path.join(OUT, `part2-${name}-${width}-${theme}.png`) });
        };
        const panel = () => (phone ? page.getByRole("dialog") : inspectorOf(page));
        const openPanel = async (which: number) => {
          if (phone) await page.locator(".lh-design-panel-controls button").nth(which).click();
        };
        const close = async () => {
          if (phone) await page.keyboard.press("Escape");
        };
        try {
          // On a phone the list of projects has no side bar for importFile to wait for.
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles(path.join(FIXTURE, "guides.lhproj"));
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          await page.locator("[data-guide-id]").first().waitFor({ state: "attached" });
          await shot("canvas");
          if (phone) {
            await page.locator(".lh-bar-more").click();
            await page.getByRole("menuitem", { name: "View" }).click();
          } else {
            await page.getByRole("button", { name: "View", exact: true }).click();
          }
          await page.locator(".lh-canvas-toolbar").waitFor();
          await measure(page.locator(".lh-canvas-toolbar button:visible"), "view menu");
          await shot("view-menu");
          await close();

          // Nothing selected: the guides of the page, and the form that needs no ruler.
          await openPanel(2);
          const pageGuides = panel().getByRole("region", { name: "Page guides" });
          await pageGuides.getByRole("button", { name: "Add guide" }).scrollIntoViewIfNeeded();
          await measure(pageGuides.locator(":is(input, select, button, summary):visible"), "page guides");
          await shot("page-guides");
          await close();

          await openPanel(0);
          await select(page, "frame");
          await close();
          await openPanel(2);
          const guides = panel().getByRole("region", { name: "Guides", exact: true });
          await guides.getByRole("button", { name: "Add guide" }).scrollIntoViewIfNeeded();
          await guides.locator("summary").first().click();
          await guides.locator("[data-guide-row]").first().scrollIntoViewIfNeeded();
          await measure(guides.locator(":is(input, select, button, summary):visible"), "frame guides");
          await shot("frame-guides");
          const grids = panel().getByRole("region", { name: "Layout grids" });
          await grids.locator("[data-grid-id]").first().scrollIntoViewIfNeeded();
          await measure(grids.locator(":is(input, select, button):visible"), "grids");
          await shot("grids");
          await grids.getByRole("button", { name: "Use for new frames" }).scrollIntoViewIfNeeded();
          await shot("grids-form");
          await close();

          if (!phone) {
            // The guide chosen on the canvas.
            await canvasOf(page).focus();
            await page.keyboard.press("Escape");
            await dragMouse(page, await pointAt(page, 40, 300), await pointAt(page, 40, 300));
            const chosen = inspectorOf(page).getByRole("region", { name: "Selected guide" });
            await chosen.waitFor();
            await measure(chosen.locator(":is(input, select, button):visible"), "chosen guide");
            await shot("chosen-guide");
          }
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
