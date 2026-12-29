/**
 * @vitest-environment node
 *
 * Working with what is there (P1-B-05 pasting and inserting, P2-B-01, P2-B-02): the built app, the real engine, the
 * clipboard of the browser, a real mouse and keyboard, and the layer tree that IndexedDB holds afterwards.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { sha256Hex, type Node } from "@layouthero/core";
import { encodePng } from "../test/pngFixture.ts";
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
const BOTH = ["clipboard-read", "clipboard-write"];
const idOf = (value: unknown) => (value && typeof value === "object" ? (value as { value: string }).value : (value as string | null));
const parentOf = (all: StoredNode[], node: StoredNode) => all.find((item) => idOf(item.id) === idOf(node.parent_id))?.name ?? null;
const named = (all: StoredNode[], name: string) => all.filter((node) => node.name === name);
const tree = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document.manifest.pages);
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
const selected = (page: Page) => page.getByRole("tree", { name: "Layers" }).locator('[role=treeitem][aria-selected="true"]').count();
const key = async (page: Page, keys: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(keys);
};
const near = async (page: Page, at: [number, number], colour: number[], what: string) =>
  until(async () => (await coloursAt(page, [at]))[0]!, (seen) => close(seen, colour, 12), what);

async function inApp(layers: Node[], permissions: string[], run: (page: Page, id: string, before: string) => Promise<void>, images: Uint8Array[] = []): Promise<void> {
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
  const context = await app.context();
  if (permissions.length > 0) await context.grantPermissions(permissions, { origin: app.base });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    const id = await importFile(page, app.base, await pack(documentOf("Work", [layers]), images));
    await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
    await run(page, id, await tree(page, id));
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const RED = [200, 40, 40];
const screens = () => [
  layer("frame", "Home", [0, 0, 320, 400], { rgb: [255, 255, 255] }),
  layer("rect", "Header", [20, 30, 200, 40], { inside: "Home", rgb: [200, 40, 40] }),
  layer("rect", "Card", [20, 100, 280, 120], { inside: "Home", rgb: [40, 80, 200] }),
  layer("frame", "Detail", [400, 0, 320, 400], { rgb: [255, 255, 255] }),
];

describe("P1-B-05 pasting and inserting", () => {
  it("pastes into the selected frame, to the same place there; undo and redo", T, () =>
    inApp(screens(), BOTH, async (page, id, before) => {
      await select(page, "Header");
      await key(page, "ControlOrMeta+c");
      await page.getByText("Copied to the clipboard.").first().waitFor();
      await select(page, "Detail");
      await key(page, "ControlOrMeta+v");
      const all = nodesOf(await storedWhen(page, id, (list) => named(list, "Header").length === 2, "the copy"));
      const copy = named(all, "Header").find((node) => parentOf(all, node) === "Detail")!;
      expect(copy.geometry).toMatchObject({ x: 20, y: 30, width: 200, height: 40 });
      await near(page, [440, 50], RED, "it is drawn in the second screen");
      await shot(page, "paste-into-frame");
      const pasted = await tree(page, id);
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "undo");
      await key(page, "ControlOrMeta+Shift+z");
      await until(() => tree(page, id), (now) => now === pasted, "redo");
    }));

  it("shows what was pasted although the place of the original is out of sight", T, () =>
    inApp([...screens(), layer("rect", "Far", [6000, 5000, 100, 80], { rgb: [40, 160, 80] })], BOTH, async (page, id) => {
      await select(page, "Far");
      await key(page, "ControlOrMeta+c");
      await page.getByText("Copied to the clipboard.").first().waitFor();
      await select(page, "Home");
      await key(page, "Shift+2");
      await key(page, "Escape");
      await until(() => selected(page), (count) => count === 0, "nothing is selected");
      await key(page, "ControlOrMeta+v");
      const all = nodesOf(await storedWhen(page, id, (list) => named(list, "Far").length === 2, "the copy"));
      const copy = named(all, "Far").at(-1)!;
      expect(parentOf(all, copy)).toBe("Home");
      const { x, y, width, height } = copy.geometry;
      const [left, top] = await pointAt(page, x + width / 2, y + height / 2);
      const view = (await canvasOf(page).boundingBox())!;
      expect(left > view.x && left < view.x + view.width && top > view.y && top < view.y + view.height).toBe(true);
    }));

  it("pastes what was copied last although the paste follows at once, in a project with many pictures", T, async () => {
    // Noise cannot be packed smaller, so each file has about 3 MB.
    const images = Array.from({ length: 10 }, () => encodePng(1000, 800, new Uint8Array(randomBytes(1000 * 800 * 4))));
    const photos = await Promise.all(images.map(async (bytes, index) => layer("image", `Photo ${index + 1}`, [index * 60, 600, 50, 40], { asset_ref: await sha256Hex(bytes) })));
    await inApp([...screens(), ...photos], BOTH, async (page, id) => {
      const all = async () => (await storedProject(page, id)).document.manifest.pages[0]!.nodes;
      const added = async (what: string, start: readonly StoredNode[]) => {
        const known = new Set(start.map((node) => idOf(node.id)));
        const now = nodesOf(await storedWhen(page, id, (list) => list.length > start.length, what));
        return now.filter((node) => !known.has(idOf(node.id))).map((node) => node.name);
      };
      for (const [first, second] of [["Header", "Card"], ["Card", "Photo 3"], ["Photo 3", "Header"], ["Header", "Card"]] as const) {
        await select(page, first);
        await key(page, "ControlOrMeta+c");
        await page.waitForTimeout(700);
        await select(page, second);
        const start = await all();
        await key(page, "ControlOrMeta+c");
        await page.keyboard.press("ControlOrMeta+v");
        const names = await added(`${second} after ${first}`, start);
        expect(names, `${second} after ${first}`).toHaveLength(1);
        expect(names[0]).toMatch(new RegExp(`^${second}`));
        await key(page, "ControlOrMeta+z");
        await storedWhen(page, id, (list) => list.length === start.length, "undo");
      }
      // A cut and its paste at once: the layer moves, and there is still one.
      await select(page, "Photo 5");
      const start = await all();
      await key(page, "ControlOrMeta+x");
      await page.keyboard.press("ControlOrMeta+v");
      const old = start.find((node) => node.name === "Photo 5")!;
      const moved = nodesOf(await storedWhen(page, id, (list) => named(list, "Photo 5").some((node) => idOf(node.id) !== idOf(old.id)), "the photo is back"));
      expect(named(moved, "Photo 5")).toHaveLength(1);
      expect(moved).toHaveLength(start.length);
    }, images);
  });

  it("pastes the style that was copied last, also when that was in another tab", T, () =>
    inApp([...screens(), layer("rect", "Plain", [20, 260, 100, 60], { inside: "Home", rgb: [120, 120, 120] })], BOTH, async (page, id) => {
      const colour = async (view: Page) => ((await storedProject(view, id)).document.manifest.pages[0]!.nodes.find((node) => node.name === "Plain")!.paint as { b: number }).b;
      await select(page, "Header");
      await key(page, "ControlOrMeta+Alt+c");
      await page.getByText(/style.*copied|copied.*style/i).first().waitFor();
      const other = await page.context().newPage();
      await importFile(other, app.base, await pack(documentOf("Other", [[layer("rect", "Blue", [0, 0, 100, 80], { rgb: [10, 20, 250] })]])));
      await select(other, "Blue");
      await key(other, "ControlOrMeta+Alt+c");
      await other.getByText(/style.*copied|copied.*style/i).first().waitFor();
      await page.bringToFront();
      await select(page, "Plain");
      await key(page, "ControlOrMeta+Alt+v");
      await until(() => colour(page), (blue) => blue !== 120, "the style is pasted");
      expect(await colour(page)).toBe(250);
      await other.close();
    }));

  it("puts a component in a free place, over nothing", T, () =>
    inApp(screens(), [], async (page, id) => {
      await select(page, "Header");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByRole("button", { name: "Create component", exact: true }).click();
      await storedWhen(page, id, (_, document) => (document as unknown as { components: unknown[] }).components.length === 1, "the component");
      await canvasOf(page).focus();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Insert instance" }).first().click();
      const all = nodesOf(await storedWhen(page, id, (list) => list.some((node) => node.kind === "instance"), "the instance"));
      const made = all.find((node) => node.kind === "instance")!;
      const box = (node: StoredNode): { x: number; y: number; width: number; height: number } => {
        const parent = all.find((item) => idOf(item.id) === idOf(node.parent_id));
        const { x, y, width, height } = node.geometry;
        return { x: x + (parent?.geometry.x ?? 0), y: y + (parent?.geometry.y ?? 0), width, height };
      };
      const a = box(made);
      for (const other of all.filter((node) => node !== made && node.kind === "rect")) {
        const b = box(other);
        expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height, other.name).toBe(false);
      }
      expect([a.x, a.y]).not.toEqual([0, 0]);
      await shot(page, "insert-component");
    }));
});

describe("P2-B-02 commands that were missing", () => {
  it("cuts in one step, and leaves the original when the browser refuses the clipboard", T, async () => {
    await inApp(screens(), BOTH, async (page, id, before) => {
      await select(page, "Header");
      await key(page, "ControlOrMeta+x");
      await storedWhen(page, id, (list) => named(list, "Header").length === 0, "the layer is cut");
      await select(page, "Detail");
      await key(page, "ControlOrMeta+v");
      const all = nodesOf(await storedWhen(page, id, (list) => named(list, "Header").length === 1, "it is pasted"));
      expect(parentOf(all, named(all, "Header")[0]!)).toBe("Detail");
      await key(page, "ControlOrMeta+z");
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "two undos");
    });
    await inApp(screens(), [], async (page, id, before) => {
      await page.evaluate(() => {
        const refuse = () => Promise.reject(new DOMException("no", "NotAllowedError"));
        Object.assign(navigator.clipboard, { write: refuse, writeText: refuse, readText: refuse, read: refuse });
      });
      await select(page, "Header");
      await key(page, "ControlOrMeta+x");
      await page.getByRole("alert").filter({ hasText: /nothing was cut/ }).waitFor();
      expect(await tree(page, id)).toBe(before);
      await shot(page, "cut-refused");
    });
  });

  it("selects all layers beside the selected one, not the text of the page", T, () =>
    inApp(screens(), [], async (page) => {
      await key(page, "ControlOrMeta+a");
      await until(() => selected(page), (count) => count === 2, "both screens");
      await select(page, "Header");
      await key(page, "ControlOrMeta+a");
      await until(() => selected(page), (count) => count === 2, "the header and the card");
      expect(await page.getByRole("treeitem", { name: /Card/ }).getAttribute("aria-selected")).toBe("true");
      expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
    }));

  it("opens a menu at the pointer and from the keyboard, and runs its commands", T, () =>
    inApp(screens(), BOTH, async (page, id) => {
      const menu = page.getByRole("menu", { name: "Canvas menu" });
      await page.mouse.click(...(await pointAt(page, 160, 160)), { button: "right" });
      await menu.waitFor();
      expect(await page.getByRole("treeitem", { name: /Card/ }).getAttribute("aria-selected")).toBe("true");
      await shot(page, "canvas-menu");
      await menu.getByRole("menuitem", { name: /Duplicate/ }).click();
      await storedWhen(page, id, (list) => list.length === 5, "the duplicate");
      expect(await canvasOf(page).evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
      await page.keyboard.press("Shift+F10");
      await menu.waitFor();
      await page.keyboard.press("End");
      await page.keyboard.press("Home");
      await page.keyboard.press("Escape");
      expect(await menu.count()).toBe(0);
      expect(await canvasOf(page).evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
      // On the bare page the menu is that of the page.
      await page.mouse.click(...(await pointAt(page, 360, 200)), { button: "right" });
      await menu.waitFor();
      expect((await menu.getByRole("menuitem").allInnerTexts()).map((text) => text.split("\n")[0])).toEqual(["Paste", "Paste in place", "Select all", "Select…", "Fit page"]);
    }));

  it("cuts and pastes from the menu of a row in the layer list", T, () =>
    inApp(screens(), BOTH, async (page, id) => {
      const row = (name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name}, `) });
      await row("Card").click({ button: "right" });
      const menu = page.getByRole("menu").first();
      expect(await menu.getByRole("menuitem").evaluateAll((items) => items.slice(0, 5).map((item) => [...item.childNodes].find((part) => part.textContent)!.textContent))).toEqual(["Rename", "Cut", "Copy", "Paste", "Duplicate"]);
      await shot(page, "layer-menu");
      await page.getByTestId("layer-menu-cut").click();
      await storedWhen(page, id, (list) => named(list, "Card").length === 0, "the card is cut");
      await row("Detail").click({ button: "right" });
      await page.getByTestId("layer-menu-paste").click();
      const all = nodesOf(await storedWhen(page, id, (list) => named(list, "Card").length === 1, "the card is pasted"));
      expect(parentOf(all, named(all, "Card")[0]!)).toBe("Detail");
    }));

  it("counts a sum in a field of the inspector, once", T, () =>
    inApp(screens(), [], async (page, id, before) => {
      await select(page, "Card");
      const width = page.locator('[data-geometry-field="width"]').first();
      await width.fill("(320-2*24)/2");
      await width.press("Enter");
      const all = nodesOf(await storedWhen(page, id, (list) => named(list, "Card")[0]!.geometry.width === 136, "the width"));
      expect(named(all, "Card")[0]!.geometry.height).toBe(120);
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "one undo");
    }));
});

describe("P2-B-01 a boolean shape from a selection", () => {
  it("joins two selected shapes in one step from the menu of the canvas", T, () =>
    inApp(
      [
        layer("frame", "Home", [0, 0, 320, 400], { rgb: [255, 255, 255] }),
        layer("ellipse", "Left", [40, 60, 120, 120], { inside: "Home", rgb: [40, 80, 200] }),
        layer("ellipse", "Right", [120, 60, 120, 120], { inside: "Home", rgb: [200, 40, 40] }),
      ],
      [],
      async (page, id, before) => {
        await select(page, "Left", "Right");
        await page.mouse.click(...(await pointAt(page, 140, 120)), { button: "right" });
        await page.getByRole("menuitem", { name: /union/i }).click();
        const all = nodesOf(await storedWhen(page, id, (list) => list.length === 4, "the shape"));
        const shape = all.find((node) => node.kind === "group")!;
        expect(parentOf(all, shape)).toBe("Home");
        expect(shape.children).toHaveLength(2);
        for (const at of [[60, 120], [140, 120], [220, 120]] as Array<[number, number]>) await near(page, at, RED, "one shape of one colour");
        await near(page, [44, 64], [255, 255, 255], "and not a box");
        await shot(page, "union");
        await key(page, "ControlOrMeta+z");
        await until(() => tree(page, id), (now) => now === before, "one undo");
      },
    ));
});
