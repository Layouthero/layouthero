/**
 * @vitest-environment node
 *
 * The "Check against the design system" window on the built app: one hand-written color on ten layers
 * and in a component, linked in one batch with the picture unchanged, undone and redone, and accepted
 * as it is across a reload.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, coloursAt, importFile, pack, saved, startRealApp, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const RED: [number, number, number] = [200, 30, 40];

/** Only when LH_SHOTS is set: pictures go to /tmp, like the other walkthroughs. */
const SHOTS = Boolean(process.env.LH_SHOTS);

const badge = (): Component => ({
  id: parseId("comp-badge"),
  name: "Badge",
  root_node_id: parseId("badge-root"),
  nodes: [layer("frame", "badge-root", [0, 0, 120, 48], { rgb: RED })],
  overrides_whitelist: [],
});

const fixture = () => {
  const rows: Node[] = [layer("frame", "Home", [0, 0, 320, 400], { rgb: [255, 255, 255] })];
  for (let i = 0; i < 10; i += 1) {
    rows.push(layer("rect", `Red${i + 1}`, [20, 20 + i * 36, 80, 24], { inside: "Home", rgb: RED }));
  }
  return documentOf("Design system", [rows], [badge()], [
    { id: parseId("Primary"), name: "Primary", kind: { kind: "color" }, value: { r: RED[0], g: RED[1], b: RED[2], a: 255 }, alias: null },
  ]);
};

/** Opens the window from the palette, by the keyboard only. */
async function openWindow(page: Page): Promise<void> {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search commands").first().fill("Check against the design system");
  await page.getByRole("option", { name: /Check against the design system/ }).first().press("Enter");
  await page.getByRole("dialog", { name: "Check against the design system" }).waitFor();
}

/** Wait until the camera attribute stops changing, so document points map to the picture as drawn. */
async function settleCamera(page: Page): Promise<void> {
  let camera = await canvasOf(page).getAttribute("data-camera");
  for (let i = 0; i < 10; i += 1) {
    await page.waitForTimeout(200);
    const next = await canvasOf(page).getAttribute("data-camera");
    if (next === camera) return;
    camera = next;
  }
}

/** The picture of the page at the middles of the ten layers and at the frame's background, through the camera. */
const pageGrid = async (page: Page) => {
  const points: Array<[number, number]> = [[10, 10], [310, 10], [10, 390], [310, 390]];
  for (let i = 0; i < 10; i += 1) points.push([60, 32 + i * 36]);
  return coloursAt(page, points);
};

async function open(run: (page: Page, id: string) => Promise<void>, viewport = { width: 1440, height: 1000 }, theme: "light" | "dark" = "light", doc = fixture()): Promise<void> {
  const phone = viewport.width < 1000;
  const context = await app.context({ viewport, colorScheme: theme, ...(phone && app.engine !== "firefox" ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage();
  try {
    // At phone and small desktop widths the project sidebar hides its trash link, so import straight through the file
    // input.
    const id = viewport.width < 1200
      ? await (async () => {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(doc) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await canvasOf(page).waitFor();
          return new URL(page.url()).pathname.split("/p/")[1]!.split("/")[0]!;
        })()
      : await importFile(page, app.base, await pack(doc));
    await run(page, id);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

describe("the design-system window on the built app", () => {
  it("links the ten layers and the component in one batch, picture unchanged; undo and redo", { timeout: 180_000 }, async () => {
    await open(async (page, id) => {
      await settleCamera(page);
      const before = await pageGrid(page);
      await openWindow(page);
      expect(await page.getByRole("checkbox", { name: "Link to Primary" }).isChecked()).toBe(true);
      expect(await page.getByText("11 places", { exact: true }).isVisible()).toBe(true);
      if (SHOTS) await page.screenshot({ path: "/tmp/design-window-1440-light.png" });
      // The keyboard alone applies it: tab to the apply button and press Enter.
      for (let i = 0; i < 30; i += 1) {
        const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
        if (focused === "Link 11 places") break;
        await page.keyboard.press("Tab");
      }
      await page.keyboard.press("Enter");
      const linked = await storedWhen(page, id, (nodes) => nodes.filter((node) => (node as { token_bindings?: { fill?: unknown } }).token_bindings?.fill).length === 10, "ten layers linked");
      expect((linked as unknown as { components: Array<{ nodes: Array<{ token_bindings?: { fill?: { value: string } } }> }> }).components[0]!.nodes[0]!.token_bindings!.fill!.value).toBe("Primary");
      await settleCamera(page);
      // Reloading clears the status note that shrinks the canvas; the bindings stay.
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await settleCamera(page);
      const after = await pageGrid(page);
      expect(after).toEqual(before);
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await storedWhen(page, id, (nodes) => !nodes.some((node) => (node as { token_bindings?: { fill?: unknown } }).token_bindings?.fill), "one undo takes all links back");
      await page.getByRole("button", { name: /^Redo/ }).first().click();
      await storedWhen(page, id, (nodes) => nodes.filter((node) => (node as { token_bindings?: { fill?: unknown } }).token_bindings?.fill).length === 10, "redo links them again");
    });
  });

  it("takes the keyboard when it opens: Escape closes it, and Tab stays inside", { timeout: 180_000 }, async () => {
    await open(async (page) => {
      await openWindow(page);
      const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
      await expect.poll(inside).toBe(true);
      await page.keyboard.press("Tab");
      expect(await inside()).toBe(true);
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "Check against the design system" }).waitFor({ state: "detached" });
    });
  });

  it("accepts a value as it is and the mark survives a reload", { timeout: 180_000 }, async () => {
    await open(async (page) => {
      await openWindow(page);
      await page.getByRole("button", { name: "Accept as it is" }).first().click();
      await expect.poll(async () => page.getByText("Accepted (1)").count()).toBe(1);
      if (SHOTS) await page.screenshot({ path: "/tmp/design-window-1440-light-accepted.png" });
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await openWindow(page);
      await expect.poll(async () => page.getByText("Accepted (1)").count()).toBe(1);
      expect(await page.getByRole("checkbox", { name: "Link to Primary" }).count()).toBe(0);
    });
  });

  /** Thirty colors without a token of their own: one group that scrolls, with rows of one height. */
  const many = () => documentOf("Design system", [[layer("frame", "Home", [0, 0, 320, 900], { rgb: [255, 255, 255] }),
    ...Array.from({ length: 30 }, (_, i) => layer("rect", `Color ${i}`, [20, 20 + i * 28, 80, 24], { inside: "Home", rgb: [10 + i * 7, 60, 220 - i * 5] }))]], [], [
    { id: parseId("Primary"), name: "Primary", kind: { kind: "color" }, value: { r: RED[0], g: RED[1], b: RED[2], a: 255 }, alias: null },
  ]);
  const scrolled = (page: Page) => page.evaluate(() => [...document.querySelectorAll('[role="dialog"], [role="dialog"] ul')].map((e) => Math.round(e.scrollTop)));
  const focused = (page: Page) => page.evaluate(() => ({
    key: document.activeElement?.closest("[data-design-value-key]")?.getAttribute("data-design-value-key"),
    words: document.activeElement?.textContent,
  }));

  it("keeps the scroll place when a value is left as it is, and a double click leaves one", { timeout: 180_000 }, async () => {
    await open(async (page, id) => {
      await openWindow(page);
      const dialog = page.getByRole("dialog", { name: "Check against the design system" });
      const rows = dialog.locator("[data-design-value-key]");
      const keys = await rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-design-value-key")));
      const button = rows.nth(12).getByRole("button", { name: "Accept as it is" });
      await button.scrollIntoViewIfNeeded();
      const box = (await button.boundingBox())!;
      const before = await scrolled(page);
      expect(before.some((top) => top > 0)).toBe(true);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await dialog.getByText("Accepted (1)").waitFor({ state: "attached" });
      await expect.poll(() => focused(page)).toEqual({ key: keys[13], words: "Accept as it is" });
      expect(await scrolled(page)).toEqual(before);
      const next = (await rows.nth(12).getByRole("button", { name: "Accept as it is" }).boundingBox())!;
      expect(Math.abs(next.y - box.y)).toBeLessThanOrEqual(1);
      await page.mouse.dblclick(next.x + next.width / 2, next.y + next.height / 2);
      await page.waitForTimeout(800);
      await saved(page);
      const marks = await storedWhen(page, id, () => true, "the marks");
      expect((marks as unknown as { quality_reviews: unknown[] }).quality_reviews).toHaveLength(2);
      expect(await dialog.getByText("Accepted (2)").count()).toBe(1);
    }, { width: 1440, height: 900 }, "light", many());
  });

  it.each([1440, 1024, 390])("wraps long names among the places at %i px: nothing scrolls sideways", { timeout: 180_000 }, async (width) => {
    const doc = documentOf("Design system", [[layer("frame", "Home screen of the shop with a very long name that does not fit in the window at all", [0, 0, 320, 400], { rgb: [255, 255, 255] }),
      layer("rect", "Navigation bar with a very long layer name that does not fit anywhere in the panel either", [20, 20, 80, 24], { inside: "Home screen of the shop with a very long name that does not fit in the window at all", rgb: RED }),
      layer("rect", `Name${"withoutasinglespace".repeat(6)}`, [20, 60, 80, 24], { inside: "Home screen of the shop with a very long name that does not fit in the window at all", rgb: RED })]], [], [
      { id: parseId("Primary"), name: "Primary", kind: { kind: "color" }, value: { r: RED[0], g: RED[1], b: RED[2], a: 255 }, alias: null },
    ]);
    await open(async (page) => {
      await openWindow(page);
      const dialog = page.getByRole("dialog", { name: "Check against the design system" });
      await dialog.getByText("Show the places").first().click();
      if (SHOTS) await page.screenshot({ path: `/tmp/design-window-${width}-places.png` });
      const wide = await dialog.evaluate((root) => [root, ...root.querySelectorAll("*")].flatMap((e) => {
        const over = e.scrollWidth - e.clientWidth;
        return e.clientWidth > 0 && over > 1 && /auto|scroll/.test(getComputedStyle(e).overflowX) ? [`${e.tagName}.${e.className} ${over}`] : [];
      }));
      expect(wide).toEqual([]);
    }, { width, height: 900 }, "light", doc);
  });

  it.each(["light", "dark"] as const)("draws the color of a value as a circle, not as a check box, in %s mode", { timeout: 180_000 }, async (theme) => {
    await open(async (page) => {
      await openWindow(page);
      const swatch = await page.locator("[data-design-value-key] .lh-library-swatch").first().evaluate((e) => {
        const style = getComputedStyle(e);
        const box = e.getBoundingClientRect();
        return { width: box.width, height: box.height, radius: style.borderTopLeftRadius, border: style.borderTopWidth };
      });
      expect(swatch).toEqual({ width: 16, height: 16, radius: "50%", border: "1px" });
    }, { width: 1440, height: 900 }, theme);
  });

  it.each([
    [390, "light"],
    [390, "dark"],
    [1440, "dark"],
    [1440, "light"],
  ] as const)("shows the window at %i px in %s mode, Make a token ticked", { timeout: 180_000 }, async (width, theme) => {
    // A blue layer with no variable of its own: ticking Make a token brings the name field.
    const doc = documentOf("Design system", [[layer("frame", "Home", [0, 0, 320, 400], { rgb: [255, 255, 255] }), layer("rect", "Blue1", [20, 20, 80, 24], { inside: "Home", rgb: [10, 60, 220] })]], [], [
      { id: parseId("Primary"), name: "Primary", kind: { kind: "color" }, value: { r: RED[0], g: RED[1], b: RED[2], a: 255 }, alias: null },
    ]);
    await open(async (page) => {
      await openWindow(page);
      await page.getByRole("checkbox", { name: "Make a token" }).first().check();
      expect(await page.getByLabel("Token name").isVisible()).toBe(true);
      if (SHOTS) await page.screenshot({ path: `/tmp/design-window-${width}-${theme}-make-variable.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }, { width, height: 900 }, theme, doc);
  });
});
