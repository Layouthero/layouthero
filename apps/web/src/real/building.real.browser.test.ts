/**
 * @vitest-environment node
 *
 * Building a screen on the canvas (P1-B-05 to P1-B-08): the built app, the real engine, a real mouse and keyboard,
 * and the layer tree that IndexedDB holds afterwards.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, nodesOf, pack, pointAt, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
type At = [number, number];
const idOf = (value: unknown) => (value && typeof value === "object" ? (value as { value: string }).value : (value as string | null));
const nodes = async (page: Page, id: string) => nodesOf((await storedProject(page, id)).document);
const byName = (all: StoredNode[], name: string) => all.find((node) => node.name === name)!;
/** The name of the parent and the names of its layers, back to front. */
const parentOf = (all: StoredNode[], name: string) => all.find((node) => idOf(node.id) === idOf(byName(all, name).parent_id))?.name ?? null;
const inside = (all: StoredNode[], name: string) => byName(all, name).children.map((child) => all.find((node) => idOf(node.id) === idOf(child))!.name);
const tree = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document.manifest.pages);
/** SHOTS=<folder> keeps pictures of the steps for the evidence. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};

async function inApp(run: (page: Page) => Promise<void>, clipboard = false): Promise<void> {
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
  const context = await app.context();
  if (clipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.base });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}
const open = async (page: Page, title: string, layers: Node[]) => {
  const id = await importFile(page, app.base, await pack(documentOf(title, [layers])));
  await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
  return id;
};

async function drag(page: Page, from: At, to: At, between?: () => Promise<void>): Promise<void> {
  const [ax, ay] = await pointAt(page, ...from);
  const [bx, by] = await pointAt(page, ...to);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 3 });
  await page.mouse.move(bx, by, { steps: 3 });
  await between?.();
  await page.mouse.up();
}
const near = async (page: Page, at: At, colour: number[], what: string) =>
  until(async () => (await coloursAt(page, [at]))[0]!, (seen) => close(seen, colour, 12), what);

const RED = [200, 40, 40];
const BLUE = [40, 80, 200];
const WHITE = [255, 255, 255];
const board = () => [
  layer("frame", "Board", [0, 0, 600, 400], { rgb: [255, 255, 255] }),
  layer("frame", "Card", [40, 40, 240, 200], { inside: "Board", rgb: [230, 230, 240] }),
  layer("rect", "Dot", [20, 20, 60, 60], { inside: "Card", rgb: [200, 40, 40] }),
  layer("rect", "Loose", [660, 40, 80, 60], { rgb: [40, 80, 200] }),
  layer("rect", "Other", [660, 140, 80, 60], { rgb: [40, 160, 80] }),
];

describe("P1-B-05 layers dragged on the canvas", () => {
  it("go into the frame under the pointer and out of it; the engine shows it during the drag; undo and redo give the same tree", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Drag", board());
      const before = await tree(page, id);
      await drag(page, [700, 70], [220, 180], async () => {
        // The layer itself follows the pointer, inside the frame that will take it, and that frame shows itself.
        await near(page, [220, 180], BLUE, "the layer is drawn under the pointer");
        // Three points, because one can lie on a dot of the grid of the canvas.
        const left = async () => (await coloursAt(page, [[690, 62], [700, 70], [711, 81]])).filter((seen) => close(seen, [236, 238, 245], 12)).length;
        await until(left, (count) => count >= 2, "nothing is left behind");
        expect(await page.getByTestId("canvas-drop").getAttribute("data-drop-target")).toBe("Card");
        expect(await tree(page, id)).toBe(before);
        await shot(page, "drag-into-frame");
      });
      const after = nodesOf(await storedWhen(page, id, (all) => parentOf(all, "Loose") === "Card", "the layer is in the card"));
      expect(inside(after, "Card")).toEqual(["Dot", "Loose"]);
      expect(byName(after, "Loose").geometry).toMatchObject({ x: 140, y: 110, width: 80, height: 60 });
      await near(page, [220, 180], BLUE, "it stays where it was let go");
      expect(await page.getByTestId("canvas-drop").count()).toBe(0);
      const taken = await tree(page, id);

      await drag(page, [220, 180], [700, 320]);
      const out = nodesOf(await storedWhen(page, id, (all) => parentOf(all, "Loose") === null, "the layer is out"));
      expect(byName(out, "Loose").geometry).toMatchObject({ x: 660, y: 290 });
      expect(inside(out, "Card")).toEqual(["Dot"]);

      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === taken, "one undo puts it back in the card");
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "a second one gives the first tree");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await until(() => tree(page, id), (now) => now === taken, "redo");
    }));

  it("go together when several are selected; a click without a drag selects one; Escape gives the drag up", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Several", board());
      const before = await tree(page, id);
      await select(page, "Loose", "Other");
      await drag(page, [700, 70], [470, 120], async () => {
        await near(page, [470, 220], [40, 160, 80], "the second one goes along");
        await shot(page, "drag-two");
        await page.keyboard.press("Escape");
        await near(page, [700, 70], BLUE, "Escape puts the picture back");
        await near(page, [470, 220], WHITE, "and nothing stays");
      });
      expect(await tree(page, id)).toBe(before);

      await drag(page, [700, 70], [470, 120]);
      const after = nodesOf(await storedWhen(page, id, (all) => parentOf(all, "Loose") === "Board" && parentOf(all, "Other") === "Board", "both are on the board"));
      expect(inside(after, "Board")).toEqual(["Card", "Loose", "Other"]);
      const [first, second] = [byName(after, "Loose").geometry, byName(after, "Other").geometry];
      expect([second.x - first.x, second.y - first.y]).toEqual([0, 100]);

      const [x, y] = await pointAt(page, 470, 120);
      await page.mouse.click(x, y);
      await until(
        () => page.getByRole("tree", { name: "Layers" }).locator('[role=treeitem][aria-selected="true"]').count(),
        (count) => count === 1,
        "a click on one of them selects it alone",
      );
    }));

  it("get the place under the pointer in a frame that puts its layers in order", T, () =>
    inApp(async (page) => {
      const layout = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } as unknown as Node["layout"];
      const id = await open(page, "Row", [
        layer("frame", "Row", [0, 0, 400, 100], { rgb: [255, 255, 255], layout }),
        layer("rect", "A", [0, 0, 60, 60], { inside: "Row", rgb: [200, 40, 40] }),
        layer("rect", "B", [0, 0, 60, 60], { inside: "Row", rgb: [40, 160, 80] }),
        layer("rect", "Loose", [100, 200, 60, 60], { rgb: [40, 80, 200] }),
      ]);
      await drag(page, [130, 230], [76, 40], async () => {
        await until(() => page.locator(".lh-canvas-drop-line").count(), (count) => count === 1, "a line shows the place");
        await near(page, [76, 60], BLUE, "it follows the pointer on top of the row");
        await shot(page, "drag-into-row");
      });
      const taken = nodesOf(await storedWhen(page, id, (all) => parentOf(all, "Loose") === "Row", "it is in the row"));
      expect(inside(taken, "Row")).toEqual(["A", "Loose", "B"]);
      await near(page, [110, 40], BLUE, "the row puts it second");
      await drag(page, [40, 40], [260, 40]);
      const ordered = nodesOf(await storedWhen(page, id, (all) => inside(all, "Row")[2] === "A", "A is the last one"));
      expect(inside(ordered, "Row")).toEqual(["Loose", "B", "A"]);
    }));
});

describe("P1-B-08 a drag with Alt", () => {
  it("copies the layer in the frame and leaves the original; one undo removes the copy", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Alt", board());
      const before = await tree(page, id);
      await select(page, "Dot");
      await page.keyboard.down("Alt");
      await drag(page, [90, 90], [190, 170], async () => {
        await near(page, [190, 170], RED, "the copy follows the pointer");
        await near(page, [90, 90], RED, "the original stays");
        await shot(page, "alt-drag");
      });
      await page.keyboard.up("Alt");
      const after = nodesOf(await storedWhen(page, id, (all) => all.length === 6, "one more layer"));
      expect(inside(after, "Card")).toEqual(["Dot", "Dot"]);
      const dots = after.filter((node) => node.name === "Dot");
      expect(new Set(dots.map((node) => idOf(node.id))).size).toBe(2);
      expect(dots.map((node) => [node.geometry.x, node.geometry.y])).toEqual([[20, 20], [120, 100]]);
      const copied = await tree(page, id);
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "undo");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await until(() => tree(page, id), (now) => now === copied, "redo");
    }));
});

/** Presses the tool key and draws from corner to corner, in document px. */
const drawAt = async (page: Page, key: string, from: At, to: At, between?: () => Promise<void>) => {
  await canvasOf(page).focus();
  await page.keyboard.press(key);
  await drag(page, from, to, between);
};
const toolIs = (page: Page, name: string) =>
  until(() => page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed"), (pressed) => pressed === "true", `the tool is ${name}`);
const editorOf = (page: Page) => page.locator("[data-inline-editor] textarea");
const clickAt = async (page: Page, at: At) => page.mouse.click(...(await pointAt(page, ...at)));
const undo = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
};
/** How well two colours can be told apart (WCAG contrast). */
const contrast = (a: number[], b: number[]) => {
  const light = (colour: number[]) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, share, index) => {
      const value = colour[index]! / 255;
      return sum + share * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    }, 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

describe("P1-B-05, P1-B-06 new layers", () => {
  it("belong to the innermost frame they are drawn in, one undo each, and the tool goes back to Select", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Draw", board());
      const before = await tree(page, id);
      await drawAt(page, "r", [140, 120], [220, 180], async () => {
        expect(await page.getByTestId("canvas-drop").getAttribute("data-drop-target")).toBe("Card");
        await shot(page, "draw-in-frame");
      });
      const first = nodesOf(await storedWhen(page, id, (all) => all.length === 6, "a rectangle"));
      const [made] = first.filter((node) => !["Board", "Card", "Dot", "Loose", "Other"].includes(node.name));
      expect(parentOf(first, made!.name)).toBe("Card");
      // Firefox and WebKit give the mouse whole pixels, so there an edge can be 1 px off. Chromium has to be exact.
      const by = app.engine === "chromium" ? 0 : 1;
      for (const [key, wanted] of Object.entries({ x: 100, y: 80, width: 80, height: 60 })) {
        expect(Math.abs((made!.geometry as Record<string, number>)[key]! - wanted), `${key} of ${JSON.stringify(made!.geometry)}`).toBeLessThanOrEqual(by);
      }
      await toolIs(page, "Select (V)");
      const drawn = await tree(page, id);
      await undo(page);
      await until(() => tree(page, id), (now) => now === before, "one undo removes it");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await until(() => tree(page, id), (now) => now === drawn, "redo");

      // A drawing that begins on the bare page stays on the page, also when it covers a frame.
      await drawAt(page, "o", [640, 300], [500, 200]);
      const second = nodesOf(await storedWhen(page, id, (all) => all.length === 7, "an ellipse"));
      expect(second.filter((node) => node.kind === "ellipse").map((node) => node.parent_id)).toEqual([null]);

      // A new frame takes the next drawing.
      await drawAt(page, "f", [320, 40], [560, 160]);
      await drawAt(page, "r", [340, 60], [400, 100]);
      const third = nodesOf(await storedWhen(page, id, (all) => all.length === 9, "a frame with a rectangle in it"));
      const frame = third.find((node) => node.kind === "frame" && !["Board", "Card"].includes(node.name))!;
      expect(parentOf(third, frame.name)).toBe("Board");
      expect(inside(third, frame.name)).toHaveLength(1);
    }));

  it("get their place in a frame that puts its layers in order", T, () =>
    inApp(async (page) => {
      const layout = { kind: "row", gap: 10, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } as unknown as Node["layout"];
      const id = await open(page, "Draw in a row", [
        layer("frame", "Row", [0, 0, 400, 100], { rgb: [255, 255, 255], layout }),
        layer("rect", "A", [0, 0, 60, 60], { inside: "Row", rgb: [200, 40, 40] }),
        layer("rect", "B", [0, 0, 60, 60], { inside: "Row", rgb: [40, 160, 80] }),
      ]);
      await drawAt(page, "r", [74, 20], [114, 60], async () => expect(await page.locator(".lh-canvas-drop-line").count()).toBe(1));
      const all = nodesOf(await storedWhen(page, id, (list) => list.length === 4, "a third layer"));
      const names = inside(all, "Row");
      expect([names[0], names[2]]).toEqual(["A", "B"]);
      await undo(page);
      await storedWhen(page, id, (list) => list.length === 3, "one undo removes the layer and its place");
    }));

  it("can be seen on light, dark and middle frames", T, () =>
    inApp(async (page) => {
      const grounds: Array<[string, [number, number, number]]> = [["White", [255, 255, 255]], ["Grey", [217, 217, 227]], ["Middle", [128, 128, 128]], ["Black", [12, 12, 16]]];
      const id = await open(page, "Colours", grounds.map(([name, rgb], index) => layer("frame", name, [index * 220, 0, 200, 200], { rgb })));
      for (const [index, [name, rgb]] of grounds.entries()) {
        for (const [at, key] of ["r", "o", "f"].entries()) {
          await drawAt(page, key, [index * 220 + 20, 12 + at * 60], [index * 220 + 80, 60 + at * 60]);
          await storedWhen(page, id, (all) => all.length === grounds.length + index * 3 + at + 1, `${key} on ${name}`);
          const seen = await until(async () => (await coloursAt(page, [[index * 220 + 50, 36 + at * 60]]))[0]!, (colour) => contrast(colour, rgb) >= 1.25, `${key} can be told from ${name}`);
          expect(seen).toHaveLength(3);
        }
      }
      await page.keyboard.press("Escape");
      await shot(page, "new-layer-colours");
    }));
});

describe("P1-B-07 the text tool", () => {
  it("T and a click take typing at once, letters of tools are letters, the engine draws the text there, one undo removes it", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Type", board());
      const before = await tree(page, id);
      await canvasOf(page).focus();
      await page.keyboard.press("t");
      await clickAt(page, [140, 100]);
      await page.keyboard.type("vrt of hand");
      expect(await editorOf(page).inputValue()).toBe("vrt of hand");
      const field = (await editorOf(page).boundingBox())!;
      await shot(page, "typing");
      expect(await tree(page, id), "nothing is made before the text is there").toBe(before);
      // The list of layers and the inspector already know it: chosen, with its text and its size.
      const chosen = page.getByRole("tree", { name: "Layers" }).locator('[role=treeitem][aria-selected="true"]');
      expect(await chosen.count()).toBe(1);
      const panel = page.locator('aside[data-panel="inspector"]');
      await until(() => panel.getByLabel("Text content").inputValue(), (text) => text === "vrt of hand", "the text in the inspector");
      expect(Number(await panel.getByLabel("Font size").inputValue())).toBeGreaterThan(0);
      const typing = Number(await panel.getByLabel("Width", { exact: true }).inputValue());
      await toolIs(page, "Select (V)");
      await page.keyboard.press("ControlOrMeta+Enter");
      const all = nodesOf(await storedWhen(page, id, (list) => list.length === 6, "the text"));
      const text = all.find((node) => node.kind === "text")!;
      expect((text.text as { characters: string }).characters).toBe("vrt of hand");
      expect(parentOf(all, text.name)).toBe("Card");
      expect(text.size_mode).toEqual(["hug", "hug"]);
      expect(text.geometry.x).toBe(100);
      expect(text.geometry.width).toBeGreaterThan(60);
      expect(text.geometry.width).toBeLessThan(120);
      expect(Math.abs(typing - (text.geometry.width as number)), "the width shown while typing").toBeLessThanOrEqual(3);
      // The letters stay where they were typed.
      const [left, top] = await pointAt(page, 40 + text.geometry.x, 40 + text.geometry.y);
      expect(Math.abs(field.x - left)).toBeLessThanOrEqual(1);
      expect(Math.abs(field.y - top)).toBeLessThanOrEqual(1);
      await shot(page, "typed");
      const written = await tree(page, id);
      await undo(page);
      await until(() => tree(page, id), (now) => now === before, "one undo");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await until(() => tree(page, id), (now) => now === written, "redo");
    }));

  it("a drawn box keeps its width and the text wraps in it; a click elsewhere finishes; on dark the letters are light", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Box", [layer("frame", "Night", [0, 0, 400, 300], { rgb: [16, 16, 24] })]);
      await drawAt(page, "t", [20, 20], [140, 60]);
      await page.keyboard.type("several words that need more than one line");
      await clickAt(page, [300, 250]);
      const all = nodesOf(await storedWhen(page, id, (list) => list.length === 2, "the text"));
      const text = all.find((node) => node.kind === "text")!;
      expect(text.size_mode).toEqual(["fixed", "hug"]);
      expect(text.geometry).toMatchObject({ x: 20, y: 20, width: 120 });
      expect(text.geometry.height).toBeGreaterThan(50);
      expect((text.paint as { r: number }).r).toBe(255);
      await shot(page, "text-box-on-dark");
    }));

  it("Escape and an empty text leave nothing; Escape gives the tool back without touching the selection", T, () =>
    inApp(async (page) => {
      const id = await open(page, "Escape", board());
      const before = await tree(page, id);
      await canvasOf(page).focus();
      await page.keyboard.press("t");
      await clickAt(page, [140, 100]);
      await page.keyboard.type("gone");
      const rows = page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { selected: true });
      await until(() => rows.count(), (count) => count === 1, "the layer that is written is in the list");
      await page.keyboard.press("Escape");
      await until(() => rows.count(), (count) => count === 0, "and goes away with its text");
      expect(await editorOf(page).count()).toBe(0);
      expect(await canvasOf(page).evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
      await page.keyboard.press("t");
      await clickAt(page, [140, 100]);
      await editorOf(page).waitFor();
      await clickAt(page, [340, 330]);
      expect(await editorOf(page).count()).toBe(0);
      expect(await tree(page, id)).toBe(before);
      expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(true);

      await select(page, "Dot");
      await canvasOf(page).focus();
      await page.keyboard.press("r");
      await toolIs(page, "Rectangle (R)");
      await page.keyboard.press("Escape");
      await toolIs(page, "Select (V)");
      expect(await page.getByRole("tree", { name: "Layers" }).locator('[role=treeitem][aria-selected="true"]').count()).toBe(1);
      expect(await tree(page, id)).toBe(before);
    }));
});
