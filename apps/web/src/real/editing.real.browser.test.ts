/**
 * @vitest-environment node
 *
 * Editing on the real path: the built app, the real engine, real pointer and key events, and what IndexedDB holds
 * afterwards. The older tests of these cards run in jsdom, where there is no layout, no canvas and no clipboard.
 */
import { closeViewMenu, fromPalette, fromProjectMenu, toggleView, viewSwitch } from "../test/designBarPage.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import type { Document } from "@layouthero/core";
import { sha256Hex } from "@layouthero/core";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, createBlank, cutOffByNextPage, draw, importFile, layerNames, nodesOf, pack, pointAt, readDb, saved, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
async function inContext(run: (page: Page, context: BrowserContext) => Promise<void>, clipboard = false): Promise<void> {
  const context = await app.context();
  if (clipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.base });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page, context);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}
const open = async (page: Page, document: Document, images: Uint8Array[] = []) => importFile(page, app.base, await pack(document, images));
const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const nodes = async (page: Page, id: string) => nodesOf((await storedProject(page, id)).document);
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });
const undo = (page: Page) => page.getByRole("button", { name: /^Undo/ }).first().click();
const selected = (page: Page) => page.getByRole("tree", { name: "Layers" }).locator('[role=treeitem][aria-selected="true"]').evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")!.split(",")[0]!).sort());
const keys = async (page: Page, ...combos: string[]) => {
  await canvasOf(page).focus();
  for (const combo of combos) {
    await page.keyboard.press(combo);
    // The browser writes the system clipboard in its own time; nobody presses paste in the same millisecond.
    if (combo.endsWith("+c")) await page.waitForTimeout(100);
  }
};
async function drag(page: Page, from: [number, number], to: [number, number], between?: () => Promise<void>): Promise<void> {
  const [ax, ay] = await pointAt(page, ...from);
  const [bx, by] = await pointAt(page, ...to);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 3 });
  await page.mouse.move(bx, by, { steps: 3 });
  await between?.();
  await page.mouse.up();
}
const zoomTo = async (page: Page, percent: number) => {
  // The wheel with Ctrl zooms around the pointer; the exact level is set by the zoom buttons' own steps.
  for (let step = 0; step < 40; step += 1) {
    const zoom = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
    if (Math.abs(zoom * 100 - percent) / percent < 0.15) return;
    await page.getByRole("button", { name: zoom * 100 < percent ? "Zoom in" : "Zoom out", exact: true }).first().click();
  }
  throw new Error(`zoom ${percent}% not reached`);
};

describe("editing on the real path", () => {
  it("P2-B-02: a round handle inside the selected layer rounds its corners while the picture follows; Alt takes one corner, Escape none", T, () =>
    inContext(async (page) => {
      const PAPER: [number, number, number] = [240, 240, 240];
      const RED: [number, number, number] = [200, 0, 0];
      const id = await open(page, documentOf("Rounding", [[
        layer("frame", "Board", [0, 0, 600, 400], { rgb: PAPER }),
        layer("rect", "Card", [100, 100, 300, 200], { inside: "Board", rgb: RED }),
        layer("rect", "Chip", [450, 100, 20, 20], { inside: "Board", rgb: RED }),
      ]]));
      const card = async () => byName(await nodes(page, id), "Card") as StoredNode & { surface?: { corners?: { radii: number[] } } };
      const handles = page.locator("[data-round]");
      const over = async (x: number, y: number) => page.mouse.move(...(await pointAt(page, x, y)));
      const grab = async (corner: number) => {
        const at = (await page.locator(`[data-round="${corner}"]`).boundingBox())!;
        await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
        await page.mouse.down();
      };
      const chip = () => page.getByTestId("selection-chip").innerText();

      await select(page, "Card");
      await over(550, 350);
      expect(await handles.count()).toBe(0); // at rest nothing lies on the design
      await over(250, 200);
      await expect.poll(() => handles.count()).toBe(4);

      // The radius follows the pointer, and so does the picture, before anything is stored.
      expect(close((await coloursAt(page, [[103, 103]]))[0]!, RED)).toBe(true);
      const from = (await page.locator('[data-round="0"]').boundingBox())!;
      const zoom = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
      await grab(0);
      await page.mouse.move(from.x + from.width / 2 + 40 * zoom, from.y + from.height / 2 + 40 * zoom, { steps: 5 });
      await until(chip, (text) => text === "Corners 40", "the chip says the radius");
      await until(() => coloursAt(page, [[103, 103], [397, 297], [250, 200]]), ([corner, other, middle]) => close(corner!, PAPER) && close(other!, PAPER) && close(middle!, RED), "the picture is round during the drag");
      expect((await card()).surface?.corners).toBeUndefined();
      await page.mouse.up();
      expect((await storedWhen(page, id, (all) => ((byName(all, "Card") as Awaited<ReturnType<typeof card>>).surface?.corners?.radii ?? []).join() === "40,40,40,40", "all corners are stored"))).toBeTruthy();
      expect(await field(page, "Corner radius").inputValue()).toBe("40");

      // Alt: this corner alone.
      await grab(2);
      await page.keyboard.down("Alt");
      const now = (await page.locator('[data-round="2"]').boundingBox())!;
      await page.mouse.move(now.x + now.width / 2 + 300, now.y + now.height / 2 + 300, { steps: 5 });
      expect(await chip()).toBe("Corners 40 · 40 · 0 · 40");
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await storedWhen(page, id, (all) => ((byName(all, "Card") as Awaited<ReturnType<typeof card>>).surface?.corners?.radii ?? []).join() === "40,40,0,40", "one corner is stored");

      // Escape gives the drag up; each drag was one step.
      await over(250, 200);
      await grab(1);
      await page.mouse.move(700, 500, { steps: 4 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      expect((await card()).surface?.corners?.radii).toEqual([40, 40, 0, 40]);
      await undo(page);
      await undo(page);
      await storedWhen(page, id, (all) => (byName(all, "Card") as Awaited<ReturnType<typeof card>>).surface?.corners === undefined, "two steps back the corners are square");

      // A small layer keeps its room.
      await select(page, "Chip");
      await over(460, 110);
      expect(await handles.count()).toBe(0);
    }));

  it("ED01, ED05: a copied group has new ids and the same layout, also when the system clipboard is refused; paste in place keeps 12,24", T, async () => {
    for (const granted of [true, false]) {
      await inContext(async (page) => {
        const id = await open(page, documentOf("ED01", [[
          layer("frame", "Left", [0, 0, 300, 300], { rgb: [240, 240, 240] }),
          layer("group", "Trio", [40, 50, 120, 60], { inside: "Left" }),
          layer("rect", "One", [0, 0, 30, 30], { inside: "Trio", rgb: [200, 0, 0] }),
          layer("rect", "Two", [40, 10, 30, 30], { inside: "Trio", rgb: [0, 200, 0] }),
          layer("rect", "Three", [80, 20, 40, 40], { inside: "Trio", rgb: [0, 0, 200] }),
          layer("rect", "Dot", [12, 24, 20, 20], { inside: "Left", rgb: [0, 0, 0] }),
          layer("frame", "Right", [400, 0, 300, 300], { rgb: [230, 230, 230] }),
          layer("frame", "Shut", [800, 0, 300, 300], { rgb: [220, 220, 220], locked: true }),
        ]]));
        await select(page, "Trio");
        await keys(page, "ControlOrMeta+c", "ControlOrMeta+v");
        const after = nodesOf(await storedWhen(page, id, (all) => all.length === 12, `the pasted group is stored, clipboard ${granted ? "allowed" : "refused"}`));
        const groups = after.filter((node) => node.kind === "group");
        expect(new Set(after.map((node) => node.id.value)).size).toBe(12);
        const shape = (group: StoredNode) => after.filter((node) => node.parent_id?.value === group.id.value).map((node) => [node.name, node.geometry, node.paint]);
        expect(shape(groups[1]!)).toEqual(shape(groups[0]!));

        await select(page, "Dot");
        await zoomTo(page, 25);
        await keys(page, "ControlOrMeta+c");
        await select(page, "Right");
        await zoomTo(page, 200);
        await keys(page, "ControlOrMeta+Shift+v");
        const dots = nodesOf(await storedWhen(page, id, (all) => all.length === 13, "pasted in place")).filter((node) => node.kind === "rect" && node.geometry.width === 20);
        expect(dots.map((node) => [node.parent_id?.value === "Left" ? "Left" : "other", node.geometry.x, node.geometry.y]).sort()).toEqual([["Left", 12, 24], ["other", 12, 24]]);
        const right = byName(await nodes(page, id), "Right").id.value;
        expect(dots.some((node) => node.parent_id?.value === right)).toBe(true);
      }, granted);
    }
  });

  it("ED02: two layers with one photo add one file to another project and leave the source as it was; a component with a taken name asks", T, () =>
    inContext(async (page, context) => {
      const photo = encodePng(8, 8, gridRgba(8, 8, () => [10, 120, 200, 255]));
      const sha = await sha256Hex(photo);
      const component = (label: string) => ({ id: { value: "comp" }, name: "Badge", root_node_id: { value: `root-${label}` }, overrides_whitelist: [], nodes: [layer("frame", `root-${label}`, [0, 0, 60, 30], { rgb: [9, 9, 9] })] }) as never;
      const source = await open(page, documentOf("Source", [[
        layer("frame", "Board", [0, 0, 300, 300], { rgb: [255, 255, 255] }),
        layer("image", "Photo A", [10, 10, 40, 40], { inside: "Board", asset_ref: sha }),
        layer("image", "Photo B", [60, 10, 40, 40], { inside: "Board", asset_ref: sha }),
        layer("instance", "Badge use", [10, 100, 60, 30], { component_ref: { value: "comp" } as never }),
      ]], [component("source")]), [photo]);
      const before = await storedProject(page, source);
      const other = await context.newPage();
      const target = await open(other, documentOf("Target", [[layer("frame", "Wall", [0, 0, 300, 300], { rgb: [255, 255, 255] })]], [component("target")]));
      await page.bringToFront();
      await select(page, "Photo A", "Photo B");
      await keys(page, "ControlOrMeta+c");
      await other.bringToFront();
      await select(other, "Wall");
      await keys(other, "ControlOrMeta+v");
      await storedWhen(other, target, (all) => all.filter((node) => node.kind === "image").length === 2, "both photos are pasted");
      const db = await readDb(other);
      const refs = (db.assetRefs ?? []).filter((row) => (row.projects as string[]).includes(target));
      expect(refs).toHaveLength(1);
      expect(JSON.stringify(refs)).toContain(sha);
      expect((db.assetBlobs ?? []).filter((row) => JSON.stringify(row).includes(sha))).toHaveLength(1);
      expect(await storedProject(page, source)).toEqual(before);

      await page.bringToFront();
      await select(page, "Badge use");
      await keys(page, "ControlOrMeta+c");
      await other.bringToFront();
      await keys(other, "ControlOrMeta+v");
      const dialog = other.getByRole("dialog", { name: "Component conflict" });
      await dialog.waitFor();
      const components = async () => (await storedProject(other, target)).document.components as Array<{ name: string; root_node_id: { value: string } }>;
      expect((await components()).map((item) => item.root_node_id.value)).toEqual(["root-target"]);
      await dialog.getByRole("button", { name: /^Keep both/ }).or(dialog.getByRole("radio", { name: /^Keep both/ })).first().click();
      await until(components, (all) => all.length === 2, "both components stay");
      expect((await components()).some((item) => item.root_node_id.value === "root-target")).toBe(true);
    }, true));

  it("ED03: PNG and SVG from outside keep size and order; an SVG with a script makes no layer and no request", T, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "ED03");
      const paste = (items: Array<{ type: string; data: string; name?: string }>) =>
        canvasOf(page).evaluate(async (canvas, list) => {
          const transfer = new DataTransfer();
          for (const item of list) {
            const bytes = Uint8Array.from(atob(item.data), (char) => char.charCodeAt(0));
            transfer.items.add(new File([bytes], item.name ?? "pasted", { type: item.type }));
          }
          (canvas as HTMLElement).focus();
          const made = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
          // Firefox leaves the data out of an event made by a script.
          if (!made.clipboardData?.files.length) Object.defineProperty(made, "clipboardData", { value: transfer });
          canvas.dispatchEvent(made);
        }, items);
      const png = Buffer.from(encodePng(30, 20, gridRgba(30, 20, () => [250, 10, 10, 255]))).toString("base64");
      const svg = (body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="50" height="40" viewBox="0 0 50 40">${body}</svg>`).toString("base64");
      const requests: string[] = [];
      page.on("request", (request) => requests.push(request.url()));
      await paste([{ type: "image/svg+xml", name: "bad.svg", data: svg('<script>fetch("https://evil.example.com/x")</script><image href="https://evil.example.com/y.png" width="5" height="5"/>') }]);
      await page.getByText(/reject|refused|unsafe/i).first().waitFor();
      await page.waitForTimeout(1_000);
      expect(await nodes(page, id)).toEqual([]);
      expect(requests.filter((url) => !url.startsWith(app.base) && !/^(blob|data):/.test(url))).toEqual([]);
      await paste([{ type: "image/png", name: "a.png", data: png }, { type: "image/svg+xml", name: "b.svg", data: svg('<rect width="50" height="40" fill="#00ff00"/>') }]);
      const all = nodesOf(await storedWhen(page, id, (items) => items.length >= 2, "both are stored"));
      const roots = (await storedProject(page, id)).document.manifest.pages[0]!.ordered_root_ids.map((root) => all.find((node) => node.id.value === root.value)!);
      expect(roots.map((node) => [node.geometry.width, node.geometry.height])).toEqual([[30, 20], [50, 40]]);
    }));

  it("ED04: a text style goes to two other texts, words and positions stay; fields of another kind are listed as skipped", T, () =>
    inContext(async (page) => {
      const text = (name: string, y: number, size: number, rgb: [number, number, number]) => layer("text", name, [10, y, 200, 40], { inside: "Board", rgb, ...words(`Words of ${name}`, size) });
      const id = await open(page, documentOf("ED04", [[layer("frame", "Board", [0, 0, 400, 400], { rgb: [255, 255, 255] }), text("Model", 10, 30, [200, 0, 0]), text("First", 80, 12, [0, 0, 0]), text("Second", 150, 14, [0, 0, 0]), layer("rect", "Box", [10, 220, 50, 50], { inside: "Board", rgb: [1, 2, 3] })]]));
      const before = await nodes(page, id);
      await select(page, "Model");
      await keys(page, "ControlOrMeta+Alt+c");
      await select(page, "First", "Second");
      await keys(page, "ControlOrMeta+Alt+v");
      const after = nodesOf(await storedWhen(page, id, (all) => (byName(all, "Second").text as { font_size: number }).font_size === 30, "the style is stored"));
      for (const name of ["First", "Second"]) {
        expect(byName(after, name).text).toMatchObject({ font_size: 30, characters: `Words of ${name}` });
        expect(byName(after, name).paint).toEqual(byName(before, "Model").paint);
        expect(byName(after, name).geometry).toEqual(byName(before, name).geometry);
      }
      await select(page, "Box");
      await keys(page, "ControlOrMeta+Alt+v");
      await page.getByText(/Not taken: .*text style/i).first().waitFor();
    }, true));

  it("ED06, ED07, ED08: duplicate steps 10, 34, 58, 82; rename and find-replace act once, skip locked layers and undo in one step", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("ED06", [[
        layer("rect", "Tile", [10, 10, 20, 20], { rgb: [0, 0, 200] }),
        layer("rect", "Other", [10, 100, 20, 20], { rgb: [200, 0, 0] }),
        layer("rect", "Lone", [300, 100, 20, 20], { rgb: [200, 0, 200] }),
        layer("text", "Zdanie A", [10, 200, 200, 30], { rgb: [0, 0, 0], ...words("Żółty kot", 18) }),
        layer("text", "Zdanie B", [10, 240, 200, 30], { rgb: [0, 0, 0], ...words("Żółty pies, żółty koń", 20) }),
        layer("text", "Zdanie C", [10, 280, 200, 30], { rgb: [0, 0, 0], locked: true, ...words("Żółty zamek", 22) }),
      ]]));
      await select(page, "Tile");
      await keys(page, "ControlOrMeta+d", "ControlOrMeta+d", "ControlOrMeta+d");
      const tiles = nodesOf(await storedWhen(page, id, (all) => all.length === 9, "three copies")).filter((node) => node.kind === "rect" && node.geometry.y === 10);
      expect(tiles.map((node) => node.geometry.x).sort((a, b) => a - b)).toEqual([10, 34, 58, 82]);
      await select(page, "Other");
      await keys(page, "ControlOrMeta+d");
      const others = nodesOf(await storedWhen(page, id, (all) => all.length === 10, "the other copy")).filter((node) => node.geometry.y === 100 && node.name === "Other");
      expect(others.map((node) => node.geometry.x).sort((a, b) => a - b)).toEqual([10, 34]);

      const names = async () => (await nodes(page, id)).map((node) => node.name);
      const oldNames = await names();
      const canvasHeight = async () => (await page.locator(".lh-canvas-view").boundingBox())!.height;
      const roomBefore = await canvasHeight();
      await select(page, "Zdanie A", "Zdanie B", "Lone");
      // For several layers the command stands in their menu.
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Rename layers…" }).click();
      const rename = page.getByRole("dialog", { name: "Rename layers" });
      await rename.getByLabel(/^Pattern/).fill("");
      expect(await rename.getByRole("button", { name: "Apply rename" }).isDisabled()).toBe(true);
      await rename.getByLabel(/^Pattern/).fill("Card-{n}");
      await rename.getByLabel("Start index").fill("8");
      await rename.getByLabel("Zero padding").fill("2");
      await rename.getByRole("button", { name: "Cancel" }).click();
      expect(await names()).toEqual(oldNames);
      await fromPalette(page, "Rename layers…");
      await rename.getByLabel(/^Pattern/).fill("Card-{n}");
      await rename.getByLabel("Start index").fill("8");
      await rename.getByLabel("Zero padding").fill("2");
      await rename.getByRole("button", { name: "Apply rename" }).click();
      await storedWhen(page, id, (all) => ["Card-08", "Card-09", "Card-10"].every((name) => all.some((node) => node.name === name)), "three new names");
      await page.getByText("Renamed 3 layers.", { exact: true }).waitFor();
      expect(await canvasHeight(), "the message takes no room from the canvas").toBe(roomBefore);
      await undo(page);
      await until(names, (all) => JSON.stringify(all) === JSON.stringify(oldNames), "one undo brings all names back");

      await fromProjectMenu(page, "Find & replace…");
      const find = page.getByRole("dialog", { name: "Find and replace" });
      await find.getByLabel("Search").fill("żółty");
      await find.getByLabel("Match case").uncheck();
      await find.getByLabel("Replace with").fill("Zielony");
      await find.getByText(/blocked: 1/).waitFor();
      const styles = (all: StoredNode[]) => all.filter((node) => node.kind === "text").map((node) => ({ ...(node.text as object), characters: "" }));
      const beforeStyles = styles(await nodes(page, id));
      await find.getByRole("button", { name: "Replace all" }).click();
      const replaced = nodesOf(await storedWhen(page, id, (all) => JSON.stringify(all).includes("Zielony pies"), "replaced"));
      expect(replaced.filter((node) => node.kind === "text").map((node) => (node.text as { characters: string }).characters)).toEqual(["Zielony kot", "Zielony pies, Zielony koń", "Żółty zamek"]);
      expect(styles(replaced)).toEqual(beforeStyles);
      await page.getByText("Replaced 3 matches.", { exact: true }).waitFor();
      expect(await canvasHeight(), "the message takes no room from the canvas").toBe(roomBefore);
    }));

  it("M1-08.02, ED11, ED12: selecting by click, Shift, area and depth on the real scene; locked layers stay put", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("Select", [[
        layer("group", "G1", [50, 50, 100, 100]),
        layer("rect", "Bottom", [0, 0, 100, 100], { inside: "G1", rgb: [200, 0, 0] }),
        layer("group", "G2", [60, 60, 100, 100]),
        layer("rect", "Middle", [0, 0, 100, 100], { inside: "G2", rgb: [0, 200, 0] }),
        layer("rect", "Ghost", [0, 0, 100, 100], { inside: "G2", rgb: [0, 0, 0], visible: false }),
        layer("group", "G3", [70, 70, 100, 100]),
        layer("rect", "Top", [0, 0, 100, 100], { inside: "G3", rgb: [0, 0, 200] }),
        layer("rect", "Fixed", [300, 50, 60, 60], { rgb: [90, 90, 90], locked: true }),
        layer("rect", "Free", [300, 200, 60, 60], { rgb: [120, 0, 120] }),
        layer("rect", "Turned", [450, 200, 100, 20], { rgb: [0, 120, 120], geometry: { x: 450, y: 200, width: 100, height: 20, rotation: 45 } }),
      ]]));
      const at = async (x: number, y: number, options: { modifiers?: Array<"Alt" | "Shift"> } = {}) => {
        const [px, py] = await pointAt(page, x, y);
        for (const key of options.modifiers ?? []) await page.keyboard.down(key);
        await page.mouse.click(px, py);
        for (const key of options.modifiers ?? []) await page.keyboard.up(key);
      };
      // Depth: Alt-click walks down through the three groups at one point; Esc goes back to the parent.
      await until(() => canvasOf(page).getAttribute("data-pixel-preview-state"), (state) => state === "ready", "the scene is drawn");
      await at(100, 100, { modifiers: ["Alt"] });
      const list = page.getByRole("group", { name: "Objects under cursor" });
      await list.waitFor();
      const under = await list.getByRole("button").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")!));
      expect(under.join("|")).toContain("Bottom");
      expect(under.join("|")).not.toContain("Ghost");
      await list.getByRole("button", { name: /^Bottom/ }).click();
      await until(() => selected(page), (names) => names.join() === "Bottom", "the covered layer is selected from the list");
      await keys(page, "Escape");
      await until(() => selected(page), (names) => names.join() === "G1", "Esc selects the parent");

      await at(330, 230);
      expect(await selected(page)).toEqual(["Free"]);
      await at(120, 160, { modifiers: ["Shift"] });
      expect(await selected(page)).toHaveLength(2);
      await at(330, 230, { modifiers: ["Shift"] });
      expect(await selected(page)).not.toContain("Free");
      const camera = await canvasOf(page).getAttribute("data-camera");
      await page.getByRole("button", { name: "Fit selection" }).first().click();
      await until(() => canvasOf(page).getAttribute("data-camera"), (value) => value !== camera, "the view fits the selection");
      await page.getByRole("button", { name: "Fit page" }).first().click();

      // A locked layer does not move under a drag; a free one does.
      await drag(page, [330, 80], [360, 110]);
      await drag(page, [330, 230], [350, 250]);
      const moved = nodesOf(await storedWhen(page, id, (all) => byName(all, "Free").geometry.x !== 300, "the free layer moved"));
      expect(byName(moved, "Fixed").geometry).toMatchObject({ x: 300, y: 50 });
      await undo(page);

      // An area over half of a layer: "intersect" takes it, "contain" does not. The turned layer counts by its real corners.
      const area = () => drag(page, [285, 185], [330, 275]);
      await keys(page, "Escape");
      await area();
      expect(await selected(page)).toEqual(["Free"]);
      await toggleView(page, /^Marquee:/);
      await area();
      expect(await selected(page)).toEqual([]);
      await toggleView(page, /^Marquee:/);
      await drag(page, [440, 150], [460, 172]);
      expect(await selected(page)).toEqual([]);
      await select(page, "Free");
      await drag(page, [285, 285], [200, 300], () => page.keyboard.press("Escape"));
      expect(await selected(page)).toEqual(["Free"]);
    }));

  it("M1-09.01-04: tree filter, mixed selection, text on the canvas and the four tools", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("M1-09", [[
        layer("frame", "Parent", [0, 0, 300, 300], { rgb: [240, 240, 240] }),
        layer("rect", "Row one", [10, 10, 40, 20], { inside: "Parent", rgb: [200, 0, 0] }),
        layer("rect", "Row two", [10, 50, 80, 20], { inside: "Parent", rgb: [0, 200, 0] }),
        layer("rect", "Plain", [10, 90, 80, 20], { inside: "Parent", rgb: [0, 0, 200] }),
        layer("text", "Copy", [10, 150, 250, 100], { inside: "Parent", rgb: [0, 0, 0], ...words("Start") }),
      ]]));
      const order = async () => byName(await nodes(page, id), "Parent").children as Array<{ value: string }>;
      const start = (await order()).map((item) => item.value);
      const filter = page.getByLabel("Filter layers");
      await filter.fill("Row");
      await until(() => layerNames(page), (names) => !names.includes("Plain"), "filtered");
      await page.getByRole("treeitem", { name: /^Row one,/ }).click();
      await page.keyboard.press("Alt+ArrowUp");
      await until(order, (now) => now.map((item) => item.value).join() !== start.join(), "moved by keyboard while filtered");
      expect((await order()).map((item) => item.value)).toEqual(["Row two", "Row one", "Plain", "Copy"]);
      await page.getByRole("button", { name: "Clear filter" }).first().click();
      // The list begins with the layer on top.
      expect((await layerNames(page)).filter((name) => /Row|Plain|Copy/.test(name))).toEqual(["Copy", "Plain", "Row one", "Row two"]);
      await undo(page);
      await select(page, "Parent");
      await page.getByRole("treeitem", { name: /^Parent,/ }).getByRole("button", { name: /^Lock/ }).click();
      const locked = await storedWhen(page, id, (all) => byName(all, "Parent").locked === true, "locked");
      await page.getByRole("treeitem", { name: /^Row one,/ }).click({ force: true }); // a row under a lock is aria-disabled
      await page.keyboard.press("Alt+ArrowUp");
      await page.waitForTimeout(900);
      expect((await storedProject(page, id)).document).toEqual(locked);
      await page.getByRole("treeitem", { name: /^Parent,/ }).getByRole("button", { name: /^Unlock/ }).click({ force: true });

      // Two widths: X changes for both, the widths stay, one undo.
      await select(page, "Row one", "Row two");
      expect(await field(page, "Width").getAttribute("placeholder").then((text) => text ?? field(page, "Width").inputValue())).toMatch(/Mixed/);
      await field(page, "X").fill("33");
      await field(page, "X").press("Enter");
      const both = nodesOf(await storedWhen(page, id, (all) => byName(all, "Row two").geometry.x === 33, "X of both"));
      expect(["Row one", "Row two"].map((name) => [byName(both, name).geometry.x, byName(both, name).geometry.width])).toEqual([[33, 40], [33, 80]]);
      await undo(page);
      await storedWhen(page, id, (all) => byName(all, "Row one").geometry.x === 10 && byName(all, "Row two").geometry.x === 10, "one undo for both");

      // Text on the canvas.
      const words2 = "Zażółć gęślą jaźń\n😀 emoji\nThird line";
      const characters = async () => (byName(await nodes(page, id), "Copy").text as { characters: string }).characters;
      const [tx, ty] = await pointAt(page, 30, 160);
      await page.mouse.dblclick(tx, ty);
      const editor = page.locator(".lh-canvas-inline-textarea");
      await editor.waitFor();
      await editor.fill("thrown away");
      await editor.press("Escape");
      await editor.waitFor({ state: "detached" });
      await page.mouse.dblclick(tx, ty);
      await editor.waitFor();
      expect(await editor.inputValue()).toBe("Start");
      await editor.press("ControlOrMeta+a");
      await editor.evaluate((area, value) => {
        const transfer = new DataTransfer();
        transfer.setData("text/plain", value);
        const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
        if (area.dispatchEvent(event)) document.execCommand("insertText", false, value);
      }, words2);
      await editor.press("ControlOrMeta+Enter");
      await until(characters, (value) => value === words2, "the text is stored");
      await page.reload();
      await canvasOf(page).waitFor();
      expect(await characters()).toBe(words2);

      // Tools: by key and by button; Esc while drawing leaves nothing.
      const count = (await nodes(page, id)).length;
      await page.getByRole("button", { name: "Fit page" }).first().click();
      const drawAt = async (from: [number, number], to: [number, number], cancel = false) => {
        const [ax, ay] = await pointAt(page, ...from);
        const [bx, by] = await pointAt(page, ...to);
        await page.mouse.move(ax, ay);
        await page.mouse.down();
        await page.mouse.move(bx, by, { steps: 4 });
        if (cancel) await page.keyboard.press("Escape");
        await page.mouse.up();
      };
      for (const key of ["f", "r", "o", "t"]) {
        await keys(page, key);
        await drawAt([310, 10], [340, 40], true);
      }
      await page.waitForTimeout(900);
      expect((await nodes(page, id)).length).toBe(count);
      for (const [index, name] of ["Frame (F)", "Rectangle (R)", "Ellipse (O)", "Text (T)"].entries()) {
        await page.getByRole("button", { name, exact: true }).first().click();
        await drawAt([310, 10 + index * 50], [340, 40 + index * 50]);
        if (name === "Text (T)") {
          await page.keyboard.type("frot");
          await page.keyboard.press("ControlOrMeta+Enter");
        }
        await storedWhen(page, id, (all) => all.length === count + index + 1, name);
      }
      expect((await nodes(page, id)).slice(count).map((node) => node.kind)).toEqual(["frame", "rect", "ellipse", "text"]);
    }));

  it("M1-10.01, PF11: T types in a field and picks the tool on the canvas; a drag released before the next frame ends exactly, in one step", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("M1-10", [[layer("rect", "Box", [100, 100, 60, 60], { rgb: [200, 0, 0] })]]));
      await select(page, "Box");
      await field(page, "Name").click();
      await page.keyboard.press("End");
      await page.keyboard.type("tT");
      expect(await field(page, "Name").inputValue()).toBe("BoxtT");
      const tool = page.getByRole("button", { name: "Text (T)", exact: true }).first();
      expect(await tool.getAttribute("aria-pressed")).toBe("false");
      await page.keyboard.press("Escape");
      await keys(page, "t");
      expect(await tool.getAttribute("aria-pressed")).toBe("true");
      await keys(page, "Escape", "v");
      await page.keyboard.press("ControlOrMeta+k");
      const search = page.getByRole("dialog").getByLabel("Search commands");
      await search.fill("ellipse");
      await page.keyboard.press("Escape");
      await search.waitFor({ state: "detached" });
      expect(await canvasOf(page).evaluate((element) => element === document.activeElement || element.contains(document.activeElement))).toBe(true);

      await saved(page);
      const revision = (await storedProject(page, id)).document.manifest.revision;
      const [ax, ay] = await pointAt(page, 130, 130);
      const zoom = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
      // All events of the drag arrive inside one task: no frame is drawn between the last move and the release.
      await canvasOf(page).evaluate((canvas, [x, y, scale]) => {
        const send = (type: string, dx: number, dy: number, buttons: number) =>
          document.elementFromPoint(x! + 1, y! + 1)!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, clientX: x! + dx * scale!, clientY: y! + dy * scale! }));
        const capture = Element.prototype.setPointerCapture;
        Element.prototype.setPointerCapture = () => undefined;
        send("pointerdown", 0, 0, 1);
        for (let step = 1; step <= 25; step += 1) send("pointermove", step * 2, step, 1);
        send("pointerup", 50, 25, 0);
        Element.prototype.setPointerCapture = capture;
        void canvas;
      }, [ax, ay, zoom]);
      const after = await storedWhen(page, id, (all) => all[0]!.geometry.x !== 100, "the drop is stored");
      expect(Math.abs(nodesOf(after)[0]!.geometry.x - 150)).toBeLessThanOrEqual(1);
      expect(Math.abs(nodesOf(after)[0]!.geometry.y - 125)).toBeLessThanOrEqual(1);
      expect(after.manifest.revision).toBe(revision + 1);
      // A lost pointer in the middle of a drag leaves the stored state.
      const now = await pointAt(page, 180, 155);
      await page.mouse.move(...now);
      await page.mouse.down();
      await page.mouse.move(now[0] + 40, now[1] + 40, { steps: 3 });
      await canvasOf(page).evaluate((canvas) => {
        for (const element of [canvas, ...canvas.querySelectorAll("*")]) element.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
      });
      await page.mouse.up();
      await page.waitForTimeout(900);
      expect((await storedProject(page, id)).document).toEqual(after);
    }));

  it("ED13, ED15: whole-pixel edges at two zoom levels; the outline view selects a covered layer and shows no hidden one", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("ED13", [[
        layer("rect", "Off grid", [10.4, 20, 40, 40], { rgb: [200, 0, 0] }),
        layer("rect", "Under", [200, 20, 60, 60], { rgb: [0, 200, 0] }),
        layer("rect", "Cover", [180, 0, 100, 100], { rgb: [0, 0, 200] }),
        layer("rect", "Hidden", [300, 20, 60, 60], { rgb: [0, 0, 0], visible: false }),
      ]]));
      const snap = await viewSwitch(page, "Snapping");
      if ((await snap.getAttribute("aria-pressed")) === "true") await snap.click();
      await closeViewMenu(page);
      for (const percent of [100, 400]) {
        await select(page, "Off grid");
        await page.getByRole("button", { name: "Fit selection" }).first().click();
        await zoomTo(page, percent);
        await toggleView(page, "Snap to pixels");
        await drag(page, [30, 40], [40, 40]);
        const moved = nodesOf(await storedWhen(page, id, (all) => byName(all, "Off grid").geometry.x !== 10.4, "moved"));
        expect(Number.isInteger(byName(moved, "Off grid").geometry.x), `${percent}%: ${byName(moved, "Off grid").geometry.x}`).toBe(true);
        expect(byName(moved, "Off grid").geometry.x).toBe(20);
        await undo(page);
        await storedWhen(page, id, (all) => byName(all, "Off grid").geometry.x === 10.4, "undo gives 10.4 back");
        await toggleView(page, "Snap to pixels");
      }
      await keys(page, "Escape");
      await page.getByRole("button", { name: "Fit page" }).first().click();
      const document = (await storedProject(page, id)).document;
      const full = await coloursAt(page, [[230, 50], [330, 50]]);
      expect(close(full[0]!, [0, 0, 200])).toBe(true);
      await toggleView(page, "Outlines");
      await until(async () => (await coloursAt(page, [[230, 50]]))[0]!, (colour) => !close(colour, [0, 0, 200]), "no fills in the outline view");
      const [ux, uy] = await pointAt(page, 200, 50);
      await page.mouse.click(ux, uy);
      expect(await selected(page)).toEqual(["Under"]);
      const [hx, hy] = await pointAt(page, 300, 50);
      await page.mouse.click(hx, hy);
      expect(await selected(page)).not.toContain("Hidden");
      await page.mouse.click(ux, uy);
      await toggleView(page, "Outlines");
      await until(async () => (await coloursAt(page, [[230, 50]]))[0]!, (colour) => close(colour, [0, 0, 200]), "the full view is back");
      expect(await selected(page)).toEqual(["Under"]);
      expect((await storedProject(page, id)).document).toEqual(document);
    }));

  it("ED16, ED17: twelve columns of 79 px and guides at 4, 12, 20 are drawn where they belong; a negative column is refused", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("ED16", [[layer("frame", "Wide", [0, 0, 1200, 400], { rgb: [255, 255, 255] })]]));
      await select(page, "Wide");
      for (const section of ["more", "grids", "baseline"]) await page.locator(`details[data-section="${section}"] > summary`).click();
      const grids = page.getByRole("region", { name: "Layout grids" });
      await grids.getByLabel("Grid column count").fill("12");
      await grids.getByLabel("Margins (px)").fill("900");
      await grids.getByLabel("Gap between columns (px)").fill("12");
      await grids.getByRole("button", { name: "Save layout grid" }).click();
      await grids.getByRole("alert").waitFor();
      expect((await nodes(page, id))[0]!.layout_grids ?? []).toEqual([]);
      await grids.getByLabel("Margins (px)").fill("60");
      expect(await grids.getByTestId("layout-grid-column-preview").innerText()).toContain("79 px");
      await grids.getByRole("button", { name: "Save layout grid" }).click();
      await storedWhen(page, id, (all) => (all[0]!.layout_grids as unknown[] | undefined)?.length === 1, "the grid is stored");
      await page.getByRole("button", { name: "Fit page" }).first().click();
      const zoom = async () => Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
      const columns = page.locator("[data-layout-grid-col]");
      const boxes = await until(() => columns.evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).filter((box) => box.width > 0).map((box) => box.width)), (all) => all.length >= 12, "columns on the canvas");
      const scale = await zoom();
      expect(boxes.filter((width) => Math.abs(width / scale - 79) < 0.5).length).toBe(12);

      const baseline = page.getByRole("region", { name: "Baseline grid" });
      await baseline.getByLabel("Start offset (px)").fill("4");
      await baseline.getByLabel("Baseline step (px)").fill("8");
      expect(await baseline.getByTestId("baseline-grid-preview").innerText()).toMatch(/4, 12, 20/);
      await baseline.getByRole("button", { name: "Apply baselines" }).click();
      await storedWhen(page, id, (all) => Boolean(all[0]!.baseline_grid), "the baselines are stored");
      for (const percent of [100, 200]) {
        await zoomTo(page, percent);
        const now = await zoom();
        // The drawing starts inside the 1 px border of the canvas.
        const top = (await pointAt(page, 0, 0))[1] + (await canvasOf(page).evaluate((element) => element.clientTop));
        const lines = await page.locator(".lh-canvas-baseline-line").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().y));
        const at = lines.map((y) => (y - top) / now).sort((a, b) => a - b).slice(0, 3);
        expect(at.map((y) => Math.round(y)), `${percent}%`).toEqual([4, 12, 20]);
      }
    }));

  it("ED18: page order and the active page survive a restart; deleting the last page leaves an empty safe one", T, () =>
    inContext(async (page) => {
      const id = await open(page, documentOf("ED18", [[layer("rect", "On one", [0, 0, 50, 50], { rgb: [1, 1, 1] })], [layer("rect", "On two", [0, 0, 50, 50], { rgb: [2, 2, 2] })]]));
      const bar = page.getByLabel("Project pages");
      const pages = async () => (await storedProject(page, id)).document.manifest.pages.map((item) => item.name);
      await bar.getByRole("tab", { name: /Page 2/ }).or(bar.getByRole("button", { name: /Page 2/ })).first().click();
      await until(() => layerNames(page), (names) => names.includes("On two"), "page two is open");
      const url = page.url();
      const press = async (name: string) => {
        const button = page.getByRole("button", { name, exact: true }).first();
        if (!(await button.isVisible())) await page.getByRole("button", { name: "Active page actions" }).first().click();
        await (await page.getByRole("menuitem", { name, exact: true }).count() ? page.getByRole("menuitem", { name, exact: true }) : button).first().click();
      };
      await press("Move page up");
      await until(pages, (names) => names.join() === "Page 2,Page 1", "the new order is stored");
      expect(page.url()).toBe(url);
      await page.reload();
      await until(() => layerNames(page), (names) => names.includes("On two"), "the same page after a restart");
      await press("Delete page");
      await until(pages, (names) => names.join() === "Page 1", "one page left");
      await press("Delete page");
      await until(async () => (await storedProject(page, id)).document.manifest.pages, (all) => all.length === 1 && all[0]!.nodes.length === 0, "an empty safe page");
      await draw(page, "r", [60, 60], [120, 120]);
      await storedWhen(page, id, (all) => all.length === 1, "the empty page can be used");
    }));

  it("a page deleted while it is open opens the next one and says so; an undo that takes the open page away opens the page seen before", T, () =>
    inContext(async (page) => {
      const pageOf = (name: string) => [layer("rect", name, [0, 0, 50, 50], { rgb: [1, 1, 1] })];
      const id = await open(page, documentOf("PagesLeft", [pageOf("One"), pageOf("Two"), pageOf("Three"), pageOf("Four")]));
      const bar = page.getByLabel("Project pages");
      const pageIds = (await storedProject(page, id)).document.manifest.pages.map((item) => item.id.value);
      const pageNames = async () => (await storedProject(page, id)).document.manifest.pages.map((item) => item.name);
      const isOpen = async (name: string, pageId?: string) => {
        await until(() => layerNames(page), (names) => names.join() === name, `${name || "the empty page"} is open`);
        if (pageId) await until(async () => page.url(), (url) => url.endsWith(`/design/${pageId}`), `the address of ${name}`);
      };
      const press = async (name: string) => {
        const button = page.getByRole("button", { name, exact: true }).first();
        if (!(await button.isVisible())) await page.getByRole("button", { name: "Active page actions" }).first().click();
        await (await page.getByRole("menuitem", { name, exact: true }).count() ? page.getByRole("menuitem", { name, exact: true }) : button).first().click();
      };
      const wrong = page.getByText("This page is not in the project", { exact: false });
      const back = async () => { await canvasOf(page).focus(); await page.keyboard.press("ControlOrMeta+z"); };
      const go = async (name: string) => bar.getByRole("button", { name, exact: true }).first().click();

      await go("Page 2");
      await isOpen("Two", pageIds[1]);
      await press("Delete page");
      await page.getByText("Deleted page Page 2.", { exact: true }).first().waitFor();
      await isOpen("Three", pageIds[2]);
      await until(pageNames, (names) => names.join() === "Page 1,Page 3,Page 4", "page two is gone");
      expect(await wrong.count()).toBe(0);
      await back();
      await until(pageNames, (names) => names.join() === "Page 1,Page 2,Page 3,Page 4", "page two is back");
      await isOpen("Three", pageIds[2]);

      // The last page of the list: its neighbor before it.
      await go("Page 4");
      await isOpen("Four", pageIds[3]);
      await press("Delete page");
      await isOpen("Three", pageIds[2]);

      // A new page that an undo takes away: the page seen before, with the words of the undo.
      await go("Page 1");
      await isOpen("One", pageIds[0]);
      await page.getByRole("button", { name: "New page" }).first().click();
      await isOpen("");
      await back();
      await isOpen("One", pageIds[0]);
      await page.waitForTimeout(500);
      expect(await wrong.count()).toBe(0);
      expect(await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^One,/ }).count()).toBe(1);

      // The same when the undo comes before the new page was drawn.
      await page.getByRole("button", { name: "New page" }).first().click();
      await until(async () => page.url(), (url) => !url.endsWith(pageIds[0]!), "the new page is open");
      await back();
      await isOpen("One", pageIds[0]);
      expect(await wrong.count()).toBe(0);

      // An address of a page that was never here still says so.
      await saved(page);
      await page.goto(page.url().replace(/[^/]*$/, "no-such-page"));
      await wrong.first().waitFor();
      await isOpen("One");
    }));

  it("PF14: the last of 5,000 layers by keyboard, with few rows in the page; collapsing moves the focus to the parent", T, () =>
    inContext(async (page) => {
      const list = [layer("frame", "All", [0, 0, 2000, 2000], { rgb: [255, 255, 255] })];
      for (let index = 1; index < 5000; index += 1) list.push(layer("rect", `L${index}`, [(index % 100) * 20, Math.floor(index / 100) * 20, 10, 10], { inside: "All", rgb: [index % 255, 80, 80] }));
      await open(page, documentOf("PF14", [list]));
      const tree = page.getByRole("tree", { name: "Layers" });
      await tree.getByRole("treeitem").first().click();
      await page.keyboard.press("End");
      const active = () => page.evaluate(() => {
        const element = document.activeElement!;
        const row = element.getAttribute("aria-activedescendant") ? document.getElementById(element.getAttribute("aria-activedescendant")!) : element.closest("[role=treeitem]");
        const box = row?.getBoundingClientRect();
        return { name: row?.getAttribute("aria-label")?.split(",")[0] ?? "", position: row?.getAttribute("aria-posinset"), inView: Boolean(box && box.height > 0 && box.bottom <= innerHeight && box.top >= 0) };
      });
      expect(await until(active, (row) => row.name === "L1" && row.inView, "the last row is active and in view")).toMatchObject({ position: "4999" });
      expect(await tree.getByRole("treeitem").count()).toBeLessThan(150);
      await page.keyboard.press("ArrowLeft");
      await until(active, (row) => row.name === "All" && row.inView, "the parent has the focus");
      await page.keyboard.press("ArrowLeft");
      await until(() => tree.getByRole("treeitem").count(), (count) => count === 1, "collapsed");
      expect((await active()).name).toBe("All");

      // By wheel: rows are drawn wherever the panel is scrolled to, not only around the active one.
      await page.keyboard.press("ArrowRight");
      await until(() => tree.getByRole("treeitem").count(), (count) => count > 1, "open again");
      const panel = (await page.locator("aside[data-panel=layers]").boundingBox())!;
      const middle: [number, number] = [panel.x + panel.width / 2, 700];
      await page.mouse.move(...middle);
      for (let turn = 0; turn < 5; turn += 1) {
        // Firefox moves one page at most for one turn of the wheel, so there the same way is made of small turns.
        if (app.engine !== "firefox") await page.mouse.wheel(0, 20_000);
        else for (let step = 0; step < 40; step += 1) await page.mouse.wheel(0, 500);
        await until(() => page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("[role=treeitem]")?.getAttribute("aria-posinset") ?? "", middle), (at) => Number(at) > 500 * (turn + 1), `rows after turn ${turn + 1}`);
      }
    }));

  it("the list of layers has rows wherever it is looked at, also for a layer picked on the canvas", T, () =>
    inContext(async (page) => {
      const list = [layer("frame", "All", [0, 0, 1000, 900], { rgb: [255, 255, 255] })];
      for (let index = 0; index < 80; index += 1) list.push(layer("rect", `L${index}`, [(index % 10) * 100, Math.floor(index / 10) * 100, 80, 80], { inside: "All", rgb: [90, 120, 200] }));
      await open(page, documentOf("Rows", [list]));
      const canvas = canvasOf(page);
      await canvas.focus();
      await page.keyboard.press("Shift+1");
      // Rows of the list that the panel shows, and the empty places between them.
      const list80 = () => page.evaluate(() => {
        const panel = document.querySelector("aside[data-panel=layers]")!.getBoundingClientRect();
        const tree = document.querySelector("[role=tree]")!.getBoundingClientRect();
        const top = Math.max(tree.top, document.querySelector(".lh-layer-filter")!.getBoundingClientRect().bottom + 9);
        let empty = 0;
        for (let y = top + 4; y < Math.min(panel.bottom, tree.bottom, innerHeight, document.querySelector(".lh-layer-foot")?.getBoundingClientRect().top ?? innerHeight) - 30; y += 10) {
          // Two points: one of them can be in the line between two rows.
          if (![y, y + 3].some((at) => document.elementFromPoint(panel.x + panel.width / 2, at)?.closest("[role=treeitem]"))) empty += 1;
        }
        const chosen = document.querySelector("[role=treeitem][aria-selected=true]");
        return { empty, chosen: chosen?.getAttribute("data-node-id") ?? null, inView: Boolean(chosen && chosen.getBoundingClientRect().bottom <= panel.bottom + 1 && chosen.getBoundingClientRect().top >= panel.top) };
      });
      for (const index of [79, 0, 45, 8, 60, 20, 35]) {
        await page.mouse.dblclick(...(await pointAt(page, (index % 10) * 100 + 40, Math.floor(index / 10) * 100 + 40)));
        await until(list80, (seen) => seen.inView && seen.empty === 0, `rows around layer ${index}`, 4000);
      }
      // A row picked at the lower edge of a list that was scrolled there.
      const panel = (await page.locator("aside[data-panel=layers]").boundingBox())!;
      // The button for a new section stays at the foot of the panel, under the last row in sight.
      const edge = (await page.locator(".lh-layer-foot").boundingBox())!.y - 14;
      for (const [turn, y] of [[-20_000, edge], [600, edge], [600, 420]] as const) {
        await page.mouse.move(panel.x + panel.width / 2, y);
        await page.mouse.wheel(0, turn);
        await page.waitForTimeout(400); // The browser scrolls in its own time.
        await until(list80, (seen) => seen.empty === 0, "rows after the wheel", 4000);
        await page.mouse.click(panel.x + panel.width / 2, y);
        await until(list80, (seen) => seen.inView && seen.empty === 0, `rows after a press at ${y}`, 4000);
      }
      // A layer comes on top while the list is scrolled away from the active one.
      await page.mouse.wheel(0, 20_000);
      await until(list80, (seen) => seen.empty === 0, "rows after the wheel", 4000);
      await draw(page, "r", [20, 200], [60, 240]);
      await until(list80, (seen) => seen.empty === 0, "rows after a new layer", 4000);
    }));

  it("what the list says after a layer is hidden can be read, under a short and a long list", T, () =>
    inContext(async (page) => {
      for (const count of [3, 80]) {
        const list = [layer("frame", "All", [0, 0, 1000, 900], { rgb: [255, 255, 255] })];
        for (let index = 0; index < count; index += 1) list.push(layer("rect", `L${index}`, [(index % 10) * 100, Math.floor(index / 10) * 100, 80, 80], { inside: "All", rgb: [90, 120, 200] }));
        await open(page, documentOf("Words", [list]));
        const hide = page.getByRole("button", { name: /^Hide L\d+$/ }).first();
        await hide.hover();
        await hide.click();
        const seen = () => page.evaluate(() => {
          const line = document.querySelector<HTMLElement>("aside[data-panel=layers] .lh-layer-status");
          if (!line?.textContent) return "no words";
          const box = line.getBoundingClientRect();
          if (box.bottom > document.querySelector("aside[data-panel=layers]")!.getBoundingClientRect().bottom) return "below the panel";
          // Nothing else lies over it, from its first line of pixels to its last.
          const over = [box.top + 1, (box.top + box.bottom) / 2, box.bottom - 1].map((y) => document.elementFromPoint(box.x + 8, y)).find((at) => at !== line);
          const above = line.previousElementSibling;
          const shade = above ? getComputedStyle(above).boxShadow : "none";
          return over ? `under ${over.className}` : shade === "none" ? line.textContent : `in the shade ${shade}`;
        });
        await until(seen, (words) => /^Hid L\d+\.$/.test(words), `the words under ${count} layers`, 4000);
      }
    }));
});
