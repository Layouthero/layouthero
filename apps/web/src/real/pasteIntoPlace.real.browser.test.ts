/**
 * @vitest-environment node
 *
 * V5-F11, 0.4.10 "Copying an appearance", paste into place in the built app: one badge into three screens at once, and
 * in place of a picture, with what it says, what follows it and what one undo brings back. The judge is the stored
 * document. `LH_SHOTS=<folder>` keeps pictures of the states.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { componentLayerId, componentLayersFrom, parseId, type Document } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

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
const BLUE = [40, 80, 200];
const SCREENS = [1, 2, 3, 4];

/** Four screens. A red badge lies in the first, a blue picture in each of the others. */
function design(): Document {
  return documentOf("Paste into place", [[
    ...SCREENS.map((n) => layer("frame", `Screen ${n}`, [(n - 1) * 360, 0, 320, 400], { rgb: [255, 255, 255] })),
    layer("rect", "Badge", [20, 30, 100, 40], { inside: "Screen 1", rgb: [200, 40, 40] }),
    ...SCREENS.slice(1).map((n) => layer("rect", `Picture ${n}`, [20, 100, 280, 160], { inside: `Screen ${n}`, rgb: [40, 80, 200] })),
  ]]);
}

const idOf = (value: unknown) => (value && typeof value === "object" ? (value as { value: string }).value : (value as string | null));
const parentOf = (all: StoredNode[], node: StoredNode) => all.find((item) => idOf(item.id) === idOf(node.parent_id))?.name ?? null;
const inside = (all: StoredNode[], screen: string) => all.filter((node) => parentOf(all, node) === screen).map((node) => node.name);
const tree = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document.manifest.pages);
const key = async (page: Page, keys: string) => {
  await canvasOf(page).focus();
  await page.keyboard.press(keys);
};
async function shot(page: Page, name: string): Promise<void> {
  if (!process.env.LH_SHOTS) return;
  fs.mkdirSync(process.env.LH_SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(process.env.LH_SHOTS, `${app.engine}-${name}.png`) });
}
const row = (page: Page, name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) });

async function inApp(document: Document, options: BrowserContextOptions, permissions: string[], run: (page: Page, id: string, before: string) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  if (permissions.length > 0) await context.grantPermissions(permissions, { origin: app.base });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    if (!cutOffByNextPage(app.engine, app.base, error.message)) errors.push(error.message);
  });
  try {
    const id = await importFile(page, app.base, await pack(document));
    await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
    await run(page, id, await tree(page, id));
    expect(errors).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

async function copyBadge(page: Page): Promise<void> {
  await select(page, "Badge");
  await key(page, "ControlOrMeta+c");
  await page.getByText(/Copied to the clipboard|The system clipboard is unavailable/).first().waitFor();
}

describe.each([
  // With the clipboard of the system, and without it, as in a browser that keeps it closed.
  ["the clipboard allowed", ["clipboard-read", "clipboard-write"]],
  ["the clipboard not allowed", []],
])("V5-F11 paste into place, %s", (_name, permissions) => {
  it("puts the badge into three chosen screens at once, and one undo takes all three back", T, () =>
    inApp(design(), {}, permissions, async (page, id, before) => {
      await copyBadge(page);
      await select(page, "Screen 2", "Screen 3", "Screen 4");
      await key(page, "ControlOrMeta+v");
      await page.getByText("Pasted into 3 frames.").first().waitFor();
      const all = nodesOf(await storedWhen(page, id, (list) => list.filter((node) => node.name === "Badge").length === 4, "three copies"));
      for (const n of [2, 3, 4]) expect(inside(all, `Screen ${n}`)).toEqual([`Picture ${n}`, "Badge"]);
      expect(all.filter((node) => node.name === "Badge").map((node) => [(node.geometry as { x: number }).x, (node.geometry as { y: number }).y])).toEqual(Array(4).fill([20, 30]));
      await until(async () => (await coloursAt(page, [[360 + 60, 50], [720 + 60, 50], [1080 + 60, 50]])), (seen) => seen.every((colour) => close(colour, RED, 12)), "drawn in all three");
      await shot(page, `1440-into-${permissions.length > 0 ? "allowed" : "closed"}`);
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "all three gone with one undo");
    }));

  it("replaces a picture by the badge from the menu of its row, and one undo brings it back", T, () =>
    inApp(design(), {}, permissions, async (page, id, before) => {
      await copyBadge(page);
      await select(page, "Picture 2");
      await row(page, "Picture 2").click({ button: "right" });
      const entry = page.getByRole("menuitem", { name: "Replace 1 layer" });
      await shot(page, "1440-replace-menu");
      await entry.click();
      await page.getByText("Replaced 1 layer.").first().waitFor();
      const all = nodesOf(await storedWhen(page, id, (list) => !list.some((node) => node.name === "Picture 2"), "replaced"));
      expect(inside(all, "Screen 2")).toEqual(["Badge"]);
      // The corner of the picture, the size of the badge.
      expect(all.find((node) => node.name === "Badge" && parentOf(all, node) === "Screen 2")!.geometry).toMatchObject({ x: 20, y: 100, width: 100, height: 40 });
      await until(async () => (await coloursAt(page, [[360 + 60, 120], [360 + 200, 200]])), ([badge, rest]) => close(badge!, RED, 12) && !close(rest!, BLUE, 12), "drawn");
      await key(page, "ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "the picture is back");
    }));
});

/** The picture of the second screen as the source of a component. */
function withSource(): Document {
  const document = design();
  const page = document.manifest.pages[0]!;
  const source = page.nodes.find((node) => node.name === "Picture 2")!;
  const id = source.id.value;
  document.components = [{ id: parseId("cmp"), name: "Hero", root_node_id: parseId(componentLayerId("cmp", id)), nodes: componentLayersFrom("cmp", page, source), overrides_whitelist: [] }];
  return document;
}

/** Every control of the part is at least 44 px high under a finger. */
async function fingerSized(page: Page, part: string): Promise<void> {
  const small = await page.locator(part).last().evaluate((root) =>
    Array.from(root.querySelectorAll<HTMLElement>("button, [role=menuitem]"))
      .filter((element) => element.getBoundingClientRect().height > 0 && element.getBoundingClientRect().height < 43.5)
      .map((element) => element.textContent),
  );
  expect(small).toEqual([]);
}

describe("V5-F11 paste into place on small and dark screens", () => {
  it.each([
    ["1440-dark", { viewport: { width: 1440, height: 1000 }, colorScheme: "dark" }],
    ["1100-light", { viewport: { width: 1100, height: 800 }, colorScheme: "light" }],
  ] as const)("asks before it replaces the source of a component, at %s", T, (name, options) =>
    inApp(withSource(), options, [], async (page, id, before) => {
      const layers = page.getByRole("tab", { name: "Layers", exact: true });
      if (await layers.isVisible()) await layers.click();
      await copyBadge(page);
      await select(page, "Picture 2");
      await row(page, "Picture 2").click({ button: "right" });
      await page.getByRole("menuitem", { name: "Replace 1 layer" }).click();
      const dialog = page.getByRole("dialog", { name: "Replace the source of a component?" });
      await dialog.getByText("Hero is made from this layer. Instances: 0.").waitFor();
      await shot(page, `${name}-replace-asks`);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      expect(await tree(page, id)).toBe(before);
    }));

  it.each(["light", "dark"] as const)("works on a phone with targets of 44 px, %s", T, (colorScheme) =>
    inApp(withSource(), { hasTouch: true, colorScheme }, [], async (page, id) => {
      await copyBadge(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(".lh-design-panel-controls").getByRole("button", { name: "Layers", exact: true }).click();
      const sheet = page.locator(".lh-drawer--sheet");
      await sheet.getByRole("treeitem", { name: /^Picture 2,/ }).click();
      await sheet.getByRole("treeitem", { name: /^Picture 2,/ }).click({ button: "right" });
      const entry = page.getByRole("menuitem", { name: "Replace 1 layer" });
      await entry.waitFor();
      await fingerSized(page, ".lh-menu-pop--context");
      await shot(page, `390-${colorScheme}-replace-menu`);
      await entry.tap();
      const dialog = page.getByRole("dialog", { name: "Replace the source of a component?" });
      await dialog.waitFor();
      await fingerSized(page, "dialog, [role=dialog]:not(.lh-drawer)");
      await shot(page, `390-${colorScheme}-replace-asks`);
      await dialog.getByRole("button", { name: "Replace", exact: true }).tap();
      await storedWhen(page, id, (list) => !list.some((node) => node.name === "Picture 2"), "replaced");
      await shot(page, `390-${colorScheme}-replaced`);
    }));
});
