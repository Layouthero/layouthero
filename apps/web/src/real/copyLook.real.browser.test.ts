/**
 * @vitest-environment node
 *
 * 0.4.10 "Copy the look": a layer with everything is copied and pasted onto a box, a text and an instance, and the
 * drawn pixels of source and target are compared; "Paste parts…" from the menu of the canvas; one shadow from the
 * inspector; undo. In the built app, with the engine, a real mouse and keyboard.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Component, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, nodesOf, pack, pointAt, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const corners = { radii: [30, 30, 30, 30] as [number, number, number, number], smooth: 0, proportion_lock: true };
const gradient = { id: "g", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "g1", offset: 0, color: rgb(230, 20, 20) }, { id: "g2", offset: 1, color: rgb(20, 20, 230) }] } } };
const stroke = { id: "k", visible: true, thickness: 3, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(20, 140, 60) };
const shadow = { id: "d", visible: true, kind: "outer" as const, blur: 6, spread: 0, offset_x: 0, offset_y: 16, color: rgb(0, 0, 0, 160) };

const source = () => layer("rect", "Source", [40, 40, 160, 100], { inside: "Home", opacity: 0.6, surface: { fills: [gradient], strokes: [stroke], shadows: [shadow], corners } });
const layers = (): Node[] => [
  layer("frame", "Home", [0, 0, 660, 420], { rgb: [255, 255, 255] }),
  source(),
  layer("rect", "Box", [260, 40, 160, 100], { inside: "Home", rgb: [20, 180, 80] }),
  layer("instance", "Chip", [480, 40, 160, 100], { inside: "Home", component_ref: parseId("chip") }),
  layer("text", "Letters", [40, 200, 600, 200], { inside: "Home", rgb: [0, 0, 0], ...words("MMMM", 150) }),
];
const chip = (): Component => ({ id: parseId("chip"), name: "Chip part", root_node_id: parseId("chip-root"), nodes: [layer("rect", "chip-root", [0, 0, 160, 100], { rgb: [120, 120, 120] })], overrides_whitelist: ["chip-root.paint", "chip-root.radius"] });

const T = { timeout: 240_000 };
const tree = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document.manifest.pages);
const key = async (page: Page, keys: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(keys);
};
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${app.engine}-${name}.png`) });
};
const byName = (all: StoredNode[], name: string) => all.find((node) => node.name === name)! as StoredNode & { surface?: { fills?: unknown[]; shadows?: Array<{ id: string }> }; opacity?: number; paint: unknown; overrides?: Record<string, unknown> };

/** Points of a box of 160 by 100, from its corner: stroke, gradient, outside a round corner, shadow, paper. */
const PLACES: Array<[number, number]> = [[1, 50], [20, 50], [80, 50], [140, 50], [3, 3], [80, 108], [80, 140]];
const sample = (page: Page, left: number) => coloursAt(page, PLACES.map(([x, y]): [number, number] => [left + x, 40 + y]));
const sameAsSource = async (page: Page, left: number, what: string) => {
  const wanted = await sample(page, 40);
  await until(() => sample(page, left), (seen) => seen.every((colour, index) => close(colour, wanted[index]!, 6)), `${what}: ${JSON.stringify(wanted)}`);
};
/** How many points of the text are drawn in a red and a blue of the gradient, and in the green of the stroke. */
async function hues(page: Page): Promise<{ red: number; blue: number; green: number }> {
  const points: Array<[number, number]> = [];
  for (let x = 50; x < 600; x += 3) for (let y = 240; y < 330; y += 9) points.push([x, y]);
  const colours = await coloursAt(page, points);
  return { red: colours.filter(([r, , b]) => r! > 200 && b! < 190 && r! - b! > 60).length, blue: colours.filter(([r, , b]) => b! > 200 && r! < 190 && b! - r! > 60).length, green: colours.filter(([r, g, b]) => g! - r! > 40 && g! - b! > 30).length };
}

async function inApp(run: (page: Page, id: string) => Promise<void>): Promise<void> {
  const context = await app.context();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.base });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    const id = await importFile(page, app.base, await pack(documentOf("Looks", [layers()], [chip()])));
    await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
    await run(page, id);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const copySource = async (page: Page) => {
  await select(page, "Source");
  await key(page, "ControlOrMeta+Alt+c");
  await page.getByText("Style copied.").first().waitFor();
};
const pasteOn = async (page: Page, name: string) => {
  await select(page, name);
  await key(page, "ControlOrMeta+Alt+v");
};

describe("0.4.10 copy the look", () => {
  it("pastes onto a box, a text and an instance what the source shows; undo", T, () =>
    inApp(async (page, id) => {
      const before = await tree(page, id);
      expect(await hues(page)).toEqual({ red: 0, blue: 0, green: 0 });
      await copySource(page);

      await pasteOn(page, "Box");
      await page.getByText("Style pasted.", { exact: true }).first().waitFor();
      await key(page, "Escape");
      await sameAsSource(page, 260, "the box");

      await pasteOn(page, "Letters");
      await page.getByText("Style pasted. Not taken: corners.").first().waitFor();
      await key(page, "Escape");
      await until(() => hues(page), ({ red, blue, green }) => red > 5 && blue > 5 && green > 5, "the letters take the gradient and the stroke");
      await shot(page, "letters");

      await pasteOn(page, "Chip");
      await page.getByText("Style pasted.", { exact: true }).first().waitFor();
      await key(page, "Escape");
      await sameAsSource(page, 480, "the instance");
      await shot(page, "pasted");

      await storedWhen(page, id, (all) => byName(all, "Chip").overrides?.["chip-root.paint"] !== undefined, "the three pastes, stored");
      expect(await tree(page, id)).not.toBe(before);
      for (let step = 0; step < 3; step += 1) await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "three undos");
    }));

  it("pastes the ticked parts, then one shadow on top, each one step", T, () =>
    inApp(async (page, id) => {
      const box = async () => byName(nodesOf((await storedProject(page, id)).document), "Box");
      const before = await tree(page, id);
      await copySource(page);
      await select(page, "Box");
      await page.mouse.click(...(await pointAt(page, 340, 90)), { button: "right" });
      await page.getByRole("menuitem", { name: "Paste parts…" }).click();
      const dialog = page.getByRole("dialog", { name: "Paste parts" });
      await dialog.waitFor();
      await shot(page, "paste-parts");
      for (const part of ["Fill", "Stroke", "Corners", "Opacity"]) await dialog.getByRole("checkbox", { name: part, exact: true }).uncheck();
      await dialog.getByRole("button", { name: "Paste", exact: true }).click();
      await storedWhen(page, id, (all) => byName(all, "Box").surface?.shadows?.length === 1, "the shadow");
      expect((await box()).paint).toEqual({ kind: "solid", r: 20, g: 180, b: 80, a: 255 });
      expect((await box()).surface?.fills).toBeUndefined();
      expect((await box()).opacity ?? 1).toBe(1);
      const parts = await tree(page, id);

      await select(page, "Source");
      await page.getByRole("button", { name: "Copy shadow 1" }).click();
      await page.getByText("Copied. Use Paste style.").first().waitFor();
      await pasteOn(page, "Box");
      await storedWhen(page, id, (all) => byName(all, "Box").surface?.shadows?.length === 2, "two shadows");
      expect((await box()).surface?.shadows?.map((item) => item.id)).toEqual(["d", "d-2"]);
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === parts, "one undo");
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "and one for the parts");
    }));

  it("keeps the first row of a fill, a stroke and a shadow on one line, with a mouse and with a finger", T, async () => {
    // With a mouse the fill is a colour with its code, the widest it can be. With a finger it is a gradient: the row
    // of a solid colour takes two lines there with no copy button at all.
    for (const [width, height, touch, solidFill] of [[1440, 900, false, true], [1024, 768, true, false]] as const) {
      const context = await app.context({ viewport: { width: 1440, height: 900 }, hasTouch: touch });
      const page = await context.newPage();
      try {
        const shown = layers();
        if (solidFill) shown[1]!.surface!.fills = [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(230, 20, 20) } }];
        await importFile(page, app.base, await pack(documentOf("Rows", [shown], [chip()])));
        await select(page, "Source");
        await page.setViewportSize({ width, height });
        await page.locator("li[data-shadow-id] >> visible=true").first().waitFor();
        const rows = () => page.evaluate(() => [...document.querySelectorAll("li[data-fill-id], li[data-stroke-id], li[data-shadow-id]")].map((item) => {
          // A choice of a token takes a line of its own, by design.
          const parts = [...item.querySelector(".lh-surface-row")!.children].filter((child) => !child.classList.contains("lh-item-token"));
          const middles = parts.map((child) => child.getBoundingClientRect()).map((box) => box.y + box.height / 2);
          return Math.round(Math.max(...middles) - Math.min(...middles));
        }));
        await until(rows, (spread) => spread.length === 3 && spread.every((by) => by <= 4), `one line each at ${width}`);
      } finally {
        await context.close();
      }
    }
  });
});
