/**
 * @vitest-environment node
 *
 * The drawn range in the built app: a 390 px screen with a Phone range (0–600). Resizing a layer by its
 * south-east handle writes the new size into the Phone range only; the base geometry stays, and one undo
 * takes the range value back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { importFile, nodesOf, pack, pointAt, select, startRealApp, storedWhen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 300_000 };

async function file(): Promise<Buffer> {
  const document = documentOf("Range truth", [
    [
      layer("frame", "Screen", [0, 0, 390, 400], { rgb: [255, 255, 255] }),
      layer("rect", "Target", [10, 10, 40, 24], { inside: "Screen", rgb: [30, 34, 60], width_overrides: [{ range_ids: [parseId("range-phone")], set: { size: { width: 40, height: 24 } } }] }),
    ],
  ]);
  document.manifest.breakpoints = [{ id: parseId("range-phone"), name: "Phone", min_width: 0, max_width: 600 }];
  return pack(document);
}

describe("a resize at a width goes to the range that is drawn", () => {
  it("writes the size into the Phone range and leaves the base alone, and undo takes it back", T, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const projectId = await importFile(page, app.base, await file());
    await select(page, "Target");
    const handle = (await page.locator('[data-handle="se"]').boundingBox())!;
    // Whole pixels: Firefox cuts the fraction of a pointer position off, which made the drag one pixel short.
    const [hx, hy] = [Math.round(handle.x + handle.width / 2), Math.round(handle.y + handle.height / 2)];
    const [ax] = await pointAt(page, 0, 0);
    const [bx] = await pointAt(page, 24, 0);
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + Math.round(bx - ax), hy + Math.round(bx - ax), { steps: 6 });
    await page.mouse.up();

    const phoneSize = (target: { width_overrides?: unknown }): { width?: number; height?: number } | undefined =>
      ((target.width_overrides ?? []) as Array<{ range_ids?: Array<string | { value: string }>; set?: { size?: { width?: number; height?: number } } }>)
        .find((entry) => entry.range_ids?.some((id) => (typeof id === "string" ? id : id.value) === "range-phone"))?.set?.size;
    const grown = await storedWhen(page, projectId, (nodes) => {
      const target = nodes.find((node) => node.name === "Target")!;
      const size = phoneSize(target);
      return size?.width === 64 && size?.height === 48 && target.geometry.width === 40 && target.geometry.height === 24;
    }, "the resize is stored in the Phone range only");
    expect(nodesOf(grown).find((node) => node.name === "Target")!.geometry.width).toBe(40);

    await page.keyboard.press("ControlOrMeta+z");
    await storedWhen(page, projectId, (nodes) => {
      const target = nodes.find((node) => node.name === "Target")!;
      const size = phoneSize(target);
      return size?.width === 40 && size?.height === 24 && target.geometry.width === 40;
    }, "undo takes the range value back");
    await context.close();
  });
});
