/**
 * @vitest-environment node
 *
 * The rulers in the built app: their numbers can be read in both themes, and the notice on the canvas and the zoom
 * controls stand beside them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { importFile, pack, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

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
