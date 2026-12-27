/**
 * @vitest-environment node
 *
 * What a designer's hands know from other tools (P2-B-02): the order of layers by key and by menu, Shift and Alt while
 * drawing and resizing, and a click that places a shape. The built app, the real engine, mouse and keyboard.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Node } from "@layouthero/core";
import { fromHsv, toHsv } from "../components/colour.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, layerNames, pack, pointAt, select, startRealApp, storedJson as storedProject, storedJsonWhen as storedWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
const RED = [200, 40, 40];
const GREEN = [40, 160, 80];
const BLUE = [40, 80, 200];
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
const colourAt = (page: Page, at: [number, number], colour: number[], what: string) =>
  until(async () => (await coloursAt(page, [at]))[0]!, (seen) => close(seen, colour, 12), what);
const key = async (page: Page, keys: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(keys);
};
const orderOf = (document: StoredDocument) => {
  const first = document.manifest.pages[0]!;
  return first.ordered_root_ids.map((id) => first.nodes.find((node) => node.id === id)?.name).join(" ");
};
const inOrder = (page: Page, id: string, order: string) => storedWhen(page, id, (_, document) => orderOf(document) === order, order);
const boxOf = (node: StoredNode | undefined) => (node ? [node.geometry.x, node.geometry.y, node.geometry.width, node.geometry.height] : []);

async function inApp(layers: Node[], run: (page: Page, id: string) => Promise<void>): Promise<void> {
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
  const context = await app.context();
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    const id = await importFile(page, app.base, await pack(documentOf("Work", [layers])));
    await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
    await run(page, id);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** Three squares that lie over each other around (150, 150). */
const pile = () => [
  layer("rect", "Red", [0, 0, 200, 200], { rgb: RED as [number, number, number] }),
  layer("rect", "Green", [60, 60, 200, 200], { rgb: GREEN as [number, number, number] }),
  layer("rect", "Blue", [120, 120, 200, 200], { rgb: BLUE as [number, number, number] }),
];

describe("the order of layers", () => {
  it("changes by key and by both menus, is seen at once and is one undo step", T, () =>
    inApp(pile(), async (page, id) => {
      const middle: [number, number] = [150, 150];
      expect(await layerNames(page), "the list begins with the layer on top").toEqual(["Blue", "Green", "Red"]);
      expect(orderOf((await storedProject(page, id)).document)).toBe("Red Green Blue");
      await colourAt(page, middle, BLUE, "blue lies on top");
      await select(page, "Red");
      await key(page, "]");
      await inOrder(page, id, "Green Blue Red");
      await colourAt(page, middle, RED, "red lies on top");
      expect(await layerNames(page)).toEqual(["Red", "Blue", "Green"]);
      await shot(page, "bring-to-front");
      await key(page, "ControlOrMeta+[");
      await inOrder(page, id, "Green Red Blue");
      await colourAt(page, middle, BLUE, "blue lies on top again");
      await key(page, "ControlOrMeta+]");
      await inOrder(page, id, "Green Blue Red");
      await key(page, "[");
      await inOrder(page, id, "Red Green Blue");
      await key(page, "[");
      await page.getByText("Red is already at the back.").first().waitFor();
      await key(page, "ControlOrMeta+z");
      await inOrder(page, id, "Green Blue Red");
      await key(page, "ControlOrMeta+z");
      await inOrder(page, id, "Green Red Blue");

      const [x, y] = await pointAt(page, 290, 290);
      await page.mouse.click(x, y, { button: "right" });
      await shot(page, "canvas-menu");
      await page.getByRole("menuitem", { name: /^Send to back/ }).click();
      await inOrder(page, id, "Blue Green Red");
      await colourAt(page, middle, RED, "red lies on top after the menu");
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Blue,/ }).click({ button: "right" });
      await shot(page, "layer-menu");
      await page.getByRole("menuitem", { name: /^Bring forward/ }).click();
      await inOrder(page, id, "Green Blue Red");

      // A row that is dropped above another one lies in front of it.
      const row = (name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) });
      const above = (await row("Red").boundingBox())!;
      const from = (await row("Green").boundingBox())!;
      await page.mouse.move(from.x + 60, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(above.x + 60, above.y + 3, { steps: 8 });
      await page.mouse.up();
      await inOrder(page, id, "Blue Red Green");
      expect(await layerNames(page)).toEqual(["Green", "Red", "Blue"]);
      await colourAt(page, middle, GREEN, "green lies on top after the drop");
    }));
});

describe("drawing and resizing with the keys held", () => {
  const drawn = (page: Page, id: string, count: number) => storedWhen(page, id, (nodes) => nodes.length === count, `${count} layers`);
  const last = async (page: Page, id: string, count: number) => (await drawn(page, id, count)).manifest.pages[0]!.nodes.at(-1);

  it("Shift draws a square, Alt draws from the centre, a click places a shape of 100 by 100", T, () =>
    inApp([layer("rect", "Red", [0, 0, 600, 400], { rgb: RED as [number, number, number] })], async (page, id) => {
      const from = async (tool: string, a: [number, number], b: [number, number], held: string[]) => {
        await key(page, tool);
        for (const name of held) await page.keyboard.down(name);
        await page.mouse.move(...(await pointAt(page, ...a)));
        await page.mouse.down();
        await page.mouse.move(...(await pointAt(page, ...b)), { steps: 6 });
      };
      const letGo = async (held: string[]) => {
        await page.mouse.up();
        for (const name of held) await page.keyboard.up(name);
      };
      await from("r", [50, 50], [130, 80], ["Shift"]);
      await letGo(["Shift"]);
      expect(boxOf(await last(page, id, 2))).toEqual([50, 50, 80, 80]);

      await from("o", [300, 200], [340, 220], ["Alt"]);
      await letGo(["Alt"]);
      expect(boxOf(await last(page, id, 3))).toEqual([260, 180, 80, 40]);

      // A key that goes down while the mouse rests counts at once. WebKit and Firefox report a pointer in whole pixels
      // and the square below starts near the middle of one, so it is pressed on whole pixels and the camera says which
      // points of the document those are.
      const view = canvasOf(page);
      const [cameraX, cameraY, zoom] = (await view.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
      const corner = (await view.boundingBox())!;
      const onPixel = async (x: number, y: number) => {
        const screen = (await pointAt(page, x, y)).map(Math.round) as [number, number];
        return { screen, x: cameraX + (screen[0] - corner.x) / zoom, y: cameraY + (screen[1] - corner.y) / zoom };
      };
      const [start, end] = [await onPixel(450, 200), await onPixel(480, 210)];
      await key(page, "r");
      await page.mouse.move(...start.screen);
      await page.mouse.down();
      await page.mouse.move(...end.screen, { steps: 6 });
      await page.keyboard.down("Shift");
      await page.keyboard.down("Alt");
      const preview = (await page.locator(".lh-canvas-draft").boundingBox())!;
      expect(Math.abs(preview.width - preview.height)).toBeLessThan(0.6);
      await shot(page, "square-from-centre");
      await letGo(["Alt", "Shift"]);
      const half = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
      expect(boxOf(await last(page, id, 4))).toEqual([start.x - half, start.y - half, 2 * half, 2 * half].map(Math.round));

      await key(page, "r");
      await page.mouse.click(...(await pointAt(page, 100, 250)));
      expect(boxOf(await last(page, id, 5))).toEqual([100, 250, 100, 100]);
    }));

  it("Alt resizes from the centre, and a drag puts the list of layers under the cursor away", T, () =>
    inApp(pile(), async (page, id) => {
      const list = page.getByRole("group", { name: "Objects under cursor" });
      // With nothing selected Alt takes the layer on top, and shows what lies under it.
      const spot = await pointAt(page, 150, 150);
      await page.keyboard.down("Alt");
      await page.mouse.click(...spot);
      await page.keyboard.up("Alt");
      await list.waitFor();
      // The list lies to the right of the pointer, so the other corner is taken.
      const handle = (await page.locator('[data-handle="nw"]').boundingBox())!;
      const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2];
      const [ax] = await pointAt(page, 0, 0);
      const [bx] = await pointAt(page, 40, 0);
      const by = bx - ax;
      await page.mouse.move(x, y);
      await page.keyboard.down("Alt");
      await page.mouse.down();
      await page.mouse.move(x - by, y - by, { steps: 6 });
      expect(await list.count()).toBe(0);
      await shot(page, "resize-from-centre");
      await page.mouse.up();
      await page.keyboard.up("Alt");
      const stored = await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Blue")!.geometry.width > 250, "a wider layer");
      const [bx0, by0, width, height] = boxOf(stored.manifest.pages[0]!.nodes.find((node) => node.name === "Blue")) as [number, number, number, number];
      expect([bx0 + width / 2, by0 + height / 2]).toEqual([220, 220]);
      expect(Math.abs(width - 280)).toBeLessThanOrEqual(2 * 6);
      expect(width).toBe(height);
    }));
});

describe("frames, layout and the axis of a drag", () => {
  const parts = () => [
    layer("rect", "Icon", [40, 60, 40, 40], { rgb: RED as [number, number, number] }),
    layer("rect", "Title", [96, 60, 160, 40], { rgb: GREEN as [number, number, number] }),
    layer("rect", "Badge", [272, 60, 60, 40], { rgb: BLUE as [number, number, number] }),
  ];
  const named = (document: StoredDocument, name: string) => document.manifest.pages[0]!.nodes.find((node) => node.name === name)!;

  it("Shift+A makes a row of the selection and nothing jumps; a longer layer pushes the next one", T, () =>
    inApp(parts(), async (page, id) => {
      await key(page, "ControlOrMeta+a");
      await key(page, "Shift+A");
      const stored = await storedWhen(page, id, (nodes) => nodes.length === 4, "the new frame");
      const frame = named(stored, "Frame 1");
      expect(frame).toMatchObject({ kind: "frame", layout: { row: { gap: 16, align: "start" } }, size_mode: ["hug", "hug"] });
      expect(boxOf(frame)).toEqual([40, 60, 292, 40]);
      await colourAt(page, [60, 80], RED, "the icon has not moved");
      await colourAt(page, [300, 80], BLUE, "the badge has not moved");
      expect(await layerNames(page), "a layout is listed from its first layer").toEqual(["Frame 1", "Icon", "Title", "Badge"]);
      await shot(page, "auto-layout");
      await select(page, "Title");
      const width = page.locator('[data-geometry-field="width"]');
      await width.fill("200");
      await width.press("Enter");
      await colourAt(page, [318, 80], BLUE, "the badge gave way");
      await key(page, "ControlOrMeta+z");
      await key(page, "ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.length === 3, "one step back takes the frame away");
    }));

  it("frames a selection, goes in with Enter and out with Shift+Enter, hides and locks by key, 100% by key", T, () =>
    inApp(parts(), async (page, id) => {
      const picked = () => page.getByRole("tree", { name: "Layers" }).locator('[role=treeitem][aria-selected="true"]').evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")!.split(",")[0]).join(" "));
      await select(page, "Icon", "Title");
      await key(page, "ControlOrMeta+Alt+g");
      const framed = named(await storedWhen(page, id, (nodes) => nodes.some((node) => node.kind === "frame"), "a frame"), "Frame 1");
      expect(boxOf(framed)).toEqual([40, 60, 216, 40]);
      await until(picked, (names) => names === "Frame 1", "the frame is selected");
      await key(page, "Enter");
      await until(picked, (names) => names === "Title Icon", "its layers are selected");
      await key(page, "Shift+Enter");
      await until(picked, (names) => names === "Frame 1", "the frame again");

      await key(page, "ControlOrMeta+Shift+h");
      await storedWhen(page, id, (_, document) => named(document, "Frame 1").visible === false, "hidden");
      await key(page, "ControlOrMeta+Shift+h");
      await storedWhen(page, id, (_, document) => named(document, "Frame 1").visible === true, "shown again");
      await key(page, "ControlOrMeta+Shift+l");
      await storedWhen(page, id, (_, document) => named(document, "Frame 1").locked === true, "locked");
      await key(page, "ControlOrMeta+Shift+l");
      await storedWhen(page, id, (_, document) => named(document, "Frame 1").locked === false, "unlocked");

      await key(page, "Shift+0");
      await page.getByText("Zoom 100%").waitFor();
    }));

  it("Shift keeps a drag on one axis", T, () =>
    inApp(parts(), async (page, id) => {
      await page.mouse.move(...(await pointAt(page, 300, 80)));
      await page.mouse.down();
      await page.mouse.move(...(await pointAt(page, 400, 110)), { steps: 5 });
      await page.keyboard.down("Shift");
      await shot(page, "drag-on-one-axis");
      await page.mouse.up();
      await page.keyboard.up("Shift");
      const badge = named(await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Badge")!.geometry.x > 300, "the badge moved"), "Badge");
      expect(badge.geometry.y).toBe(60);
      expect(Math.abs(badge.geometry.x - 372)).toBeLessThanOrEqual(8);
    }));
});

describe("handles for several layers, groups and turning", () => {
  const two = () => [
    layer("rect", "Red", [0, 0, 100, 100], { rgb: RED as [number, number, number] }),
    layer("rect", "Blue", [200, 100, 100, 100], { rgb: BLUE as [number, number, number] }),
  ];
  const grouped = () => [
    layer("group", "Pair", [0, 0, 300, 200]),
    layer("rect", "Red", [0, 0, 100, 100], { inside: "Pair", rgb: RED as [number, number, number] }),
    layer("rect", "Blue", [200, 100, 100, 100], { inside: "Pair", rgb: BLUE as [number, number, number] }),
  ];
  const named = (document: StoredDocument, name: string) => document.manifest.pages[0]!.nodes.find((node) => node.name === name)!;
  const drag = async (page: Page, from: [number, number], to: [number, number], held?: () => Promise<void>) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 8 });
    await held?.();
    await page.mouse.up();
  };

  it("one box around the selection resizes all of it, in one undo step", T, () =>
    inApp(two(), async (page, id) => {
      await key(page, "ControlOrMeta+a");
      await page.locator("[data-selection-common]").waitFor();
      expect(await page.locator(".lh-canvas-handle").count(), "only the common box has handles").toBe(8);
      await drag(page, await pointAt(page, 300, 200), await pointAt(page, 150, 100), () => shot(page, "resize-several"));
      const stored = await storedWhen(page, id, (nodes) => nodes[0]!.geometry.width < 90, "smaller layers");
      for (const [name, wanted] of [["Red", [0, 0, 50, 50]], ["Blue", [100, 50, 50, 50]]] as const) {
        boxOf(named(stored, name)).forEach((value, index) => expect(Math.abs(value - wanted[index]!), `${name} ${index}`).toBeLessThanOrEqual(3));
      }
      await colourAt(page, [130, 80], BLUE, "the blue one is drawn where it is stored");
      await key(page, "ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.every((node) => node.geometry.width === 100), "one step back");
    }));

  it("the numbers in the inspector follow a drag, and Escape takes them back", T, () =>
    inApp(two(), async (page, id) => {
      await select(page, "Red");
      const number = async (field: string) => Number(await page.locator(`[data-geometry-field="${field}"]`).inputValue());
      const { revision } = (await storedProject(page, id)).document.manifest;
      await page.mouse.move(...(await pointAt(page, 50, 50)));
      await page.mouse.down();
      await page.mouse.move(...(await pointAt(page, 90, 75)), { steps: 6 });
      await until(() => number("x"), (x) => x > 25, "X while the layer is dragged");
      await page.keyboard.press("Escape");
      await until(() => number("x"), (x) => x === 0, "X after Escape");
      await page.mouse.up();
      expect((await storedProject(page, id)).document.manifest.revision).toBe(revision);
      await drag(page, await pointAt(page, 100, 100), await pointAt(page, 160, 130), async () => {
        await until(() => number("width"), (width) => width > 140, "W while a corner is dragged");
        await shot(page, "numbers-follow");
      });
      const shown = [await number("width"), await number("height")];
      const stored = named(await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Red")!.geometry.width > 140, "a larger layer"), "Red");
      expect([stored.geometry.width, stored.geometry.height]).toEqual(shown);
    }));

  it("a group stretches what lies in it, and follows a layer that leaves its box", T, () =>
    inApp(grouped(), async (page, id) => {
      await select(page, "Pair");
      await drag(page, await pointAt(page, 300, 200), await pointAt(page, 150, 100), () => shot(page, "resize-group"));
      const small = await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Blue")!.geometry.width < 90, "a smaller layer in the group");
      expect(Math.abs(named(small, "Blue").geometry.x - 100)).toBeLessThanOrEqual(3);
      await key(page, "ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Blue")!.geometry.width === 100, "one step back");

      await select(page, "Blue");
      await drag(page, await pointAt(page, 250, 150), await pointAt(page, 350, 150));
      const wide = await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Pair")!.geometry.width > 350, "a wider group");
      expect(named(wide, "Blue").parent_id, "it stays in the group").toBe("Pair");
      expect(named(wide, "Pair").geometry.width).toBe(named(wide, "Blue").geometry.x + 100);
    }));

  it("a drag beside a corner turns the layer, with Shift in steps of 15 degrees; a click there selects", T, () =>
    inApp(two(), async (page, id) => {
      await select(page, "Red");
      const [x, y] = await pointAt(page, 100, 0);
      const [cx, cy] = await pointAt(page, 50, 50);
      const beside: [number, number] = [x + 12, y - 12];
      const at = (degrees: number): [number, number] => {
        const angle = Math.atan2(beside[1] - cy, beside[0] - cx) + (degrees * Math.PI) / 180;
        const reach = Math.hypot(beside[0] - cx, beside[1] - cy);
        return [cx + reach * Math.cos(angle), cy + reach * Math.sin(angle)];
      };
      await drag(page, beside, at(33), async () => {
        await page.getByTestId("selection-chip").getByText("33°").waitFor();
        await shot(page, "turn");
      });
      expect(named(await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Red")!.geometry.rotation !== 0, "turned"), "Red").geometry).toMatchObject({ x: 0, y: 0, rotation: 33 });
      await key(page, "ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Red")!.geometry.rotation === 0, "upright again");

      await page.keyboard.down("Shift");
      await drag(page, beside, at(41));
      await page.keyboard.up("Shift");
      await storedWhen(page, id, (nodes) => nodes.find((node) => node.name === "Red")!.geometry.rotation === 45, "45 degrees");
      await page.keyboard.press("Escape");
    }));
});

describe("colour", () => {
  const card = () => [
    layer("rect", "Red", [0, 0, 100, 100], { rgb: RED as [number, number, number] }),
    layer("rect", "Blue", [140, 0, 100, 100], { rgb: BLUE as [number, number, number] }),
  ];
  const paintOf = (document: StoredDocument, name: string) => document.manifest.pages[0]!.nodes.find((node) => node.name === name)!.paint;
  const revision = async (page: Page, id: string) => (await storedProject(page, id)).document.manifest.revision;

  it("the picker shows a colour on the canvas while it is dragged, and stores it once", T, () =>
    inApp(card(), async (page, id) => {
      await select(page, "Red");
      const before = await revision(page, id);
      await page.getByRole("button", { name: "Fill: choose a color" }).click();
      const picker = page.getByRole("dialog", { name: "Color: Fill" });
      const hue = (await picker.getByRole("slider", { name: "Hue" }).boundingBox())!;
      await page.mouse.move(hue.x + 4, hue.y + hue.height / 2);
      await page.mouse.down();
      // On a whole pixel, which is all that WebKit and Firefox report of a pointer. The color is the one of that pixel.
      const stop = Math.round(hue.x + hue.width / 3);
      const green = fromHsv({ ...toHsv({ r: 200, g: 40, b: 40 }), h: ((stop - hue.x) / hue.width) * 360 });
      await page.mouse.move(stop, hue.y + hue.height / 2, { steps: 12 });
      await until(async () => (await coloursAt(page, [[50, 50]]))[0]!, ([r, g, b]) => g! > 150 && r! < 90 && b! < 90, "green on the canvas while the button is held");
      expect(await revision(page, id), "nothing is stored yet").toBe(before);
      await shot(page, "colour-picker");
      await page.mouse.up();
      const stored = await storedWhen(page, id, (_, document) => document.manifest.revision > before, "the new colour");
      expect(paintOf(stored, "Red")).toMatchObject({ solid: green });
      expect(stored.manifest.revision, "one edit").toBe(before + 1);
      await page.keyboard.press("Escape");
      expect(await picker.count()).toBe(0);
      await key(page, "ControlOrMeta+z");
      await colourAt(page, [50, 50], RED, "one step back");
    }));

  it("one code colours all selected layers, and Escape in the picker leaves everything as it was", T, () =>
    inApp(card(), async (page, id) => {
      await key(page, "ControlOrMeta+a");
      const code = page.getByLabel("Fill", { exact: true });
      expect(await code.getAttribute("placeholder")).toBe("Mixed");
      const before = await revision(page, id);
      await code.fill("#28a050");
      await code.press("Enter");
      await colourAt(page, [50, 50], GREEN, "the first layer");
      await colourAt(page, [190, 50], GREEN, "the second layer");
      const after = (await storedWhen(page, id, (_, document) => document.manifest.revision > before, "the new colour")).manifest.revision;
      await page.getByRole("button", { name: "Fill: choose a color" }).click();
      const area = page.getByRole("slider", { name: "Saturation and brightness" });
      await page.keyboard.down("ArrowDown");
      await page.keyboard.down("ArrowDown");
      expect(await area.getAttribute("aria-valuetext")).toContain("brightness 6");
      await page.keyboard.press("Escape");
      await colourAt(page, [50, 50], GREEN, "the colour is back");
      expect(await revision(page, id)).toBe(after);
      await page.keyboard.up("ArrowDown");
    }));

  it("a number that is scrubbed is shown as it goes", T, () =>
    inApp(card(), async (page, id) => {
      await select(page, "Blue");
      const before = await revision(page, id);
      const label = (await page.locator('.lh-inspector-field[data-short="W"] label').boundingBox())!;
      await page.mouse.move(label.x + 8, label.y + label.height / 2);
      await page.mouse.down();
      await page.mouse.move(label.x - 72, label.y + label.height / 2, { steps: 10 });
      await until(async () => (await coloursAt(page, [[230, 50]]))[0]!, ([r]) => r! > 200, "the layer is narrower while the label is dragged");
      await colourAt(page, [150, 50], BLUE, "its left part is still there");
      expect(await revision(page, id)).toBe(before);
      await page.mouse.up();
      await storedWhen(page, id, (_, document) => document.manifest.revision === before + 1, "one edit");
    }));
});
