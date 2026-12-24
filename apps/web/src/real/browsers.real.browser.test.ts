/**
 * @vitest-environment node
 *
 * The main path of the built app in every engine that is installed here: Chromium, WebKit and Firefox. An engine that
 * is missing is skipped, and the name of its group says so (`npx playwright install webkit firefox`). WebKit of
 * Playwright is not Safari on an iPhone: it has no touch keyboard, no limits of iOS and no Safari around it.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, BrowserContextOptions, Page } from "playwright";
import { parseId, type Document } from "@layouthero/core";
import { readZip } from "../export/zip.ts";
import { openDeliverPart, serveApp, type ServedApp } from "../test/browserApp.ts";
import { fromProjectMenu } from "../test/designBarPage.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, coloursOf, createBlank, downloadOf, exportProject, importFile, isInstalled, layerNames, nodesOf, pack, pointAt, projectIdOf, saved, select, startRealApp, storedProject, storedWhen, takePictures, until, withScreen, type Engine, type RealApp, type StoredNode } from "../test/realApp.ts";

const RED: [number, number, number] = [210, 20, 30];
const BLUE: [number, number, number] = [20, 40, 200];
const GREEN: [number, number, number] = [10, 160, 60];
const WHITE: [number, number, number] = [255, 255, 255];
// WebKit may need many starts before a page opens (see realApp.ts); a part itself takes seconds.
const T = { timeout: 240_000 };
/** The last word is written with combining characters, as macOS gives it in names of files. */
const POLISH = `Zażółć gęślą jaźń ${"łódź".normalize("NFD")}`;
const PICTURES = path.resolve(import.meta.dirname, "../test/pictures");

/** 32 × 20, red and blue; made with sips and ffmpeg. The print file has CMYK colours and a profile. */
const FILES = [
  ["photo.heic", "image/heic", "HEIC"],
  ["photo.avif", "image/avif", "AVIF"],
  ["photo.webp", "image/webp", "WebP"],
  ["scan.tiff", "image/tiff", "TIFF"],
  ["plain.bmp", "image/bmp", "BMP"],
  ["moving.gif", "image/gif", "GIF"],
  ["print.jpg", "image/jpeg", "JPEG"],
] as const;

let served: ServedApp;
beforeAll(async () => {
  served = await serveApp();
}, 180_000);
afterAll(async () => served?.close());

const boxOf = (node: StoredNode) => [node.geometry.x, node.geometry.y, node.geometry.width, node.geometry.height];
/** Firefox and WebKit give the mouse whole pixels. */
const near = (got: number[], wanted: number[], by = 1) => got.forEach((value, index) => expect(Math.abs(value - wanted[index]!), `${got.join()} is ${wanted.join()}`).toBeLessThanOrEqual(by));
const zoomOf = async (page: Page) => Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
const colour = (page: Page, at: [number, number], wanted: number[], what: string) => until(async () => (await coloursAt(page, [at]))[0]!, (seen) => close(seen, wanted, 6), what);
const board = (...more: Parameters<typeof documentOf>[1][number]) => documentOf("Shop", [[layer("frame", "Board", [0, 0, 600, 400], { rgb: WHITE }), ...more]]);

async function drag(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await page.mouse.move(...(await pointAt(page, ...from)));
  await page.mouse.down();
  await page.mouse.move(...(await pointAt(page, ...to)), { steps: 6 });
  await page.mouse.up();
}

/** Gives files to the canvas as a paste or a drop does. Firefox leaves the data out of an event made by a script. */
const give = (page: Page, way: "paste" | "drop", files: Array<{ name: string; type: string; bytes: Uint8Array }>) =>
  canvasOf(page).evaluate(
    (canvas, [how, list]) => {
      const data = new DataTransfer();
      for (const { name, type, base64 } of list) data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type }));
      const box = canvas.getBoundingClientRect();
      const event = (kind: string) => {
        const init = { bubbles: true, cancelable: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
        const made = kind === "paste" ? new ClipboardEvent(kind, { ...init, clipboardData: data }) : new DragEvent(kind, { ...init, dataTransfer: data });
        const field = kind === "paste" ? "clipboardData" : "dataTransfer";
        if (!(made as unknown as Record<string, DataTransfer | null>)[field]?.files.length) Object.defineProperty(made, field, { value: data });
        canvas.dispatchEvent(made);
      };
      (canvas as HTMLElement).focus();
      for (const kind of how === "paste" ? ["paste"] : ["dragenter", "dragover", "drop"]) event(kind);
    },
    [way, files.map(({ bytes, ...file }) => ({ ...file, base64: Buffer.from(bytes).toString("base64") }))] as const,
  );

for (const engine of ["chromium", "webkit", "firefox"] satisfies Engine[]) {
  const here = isInstalled(engine);
  describe.skipIf(!here)(here ? engine : `${engine} is not installed on this machine: nothing of it was tested`, () => {
    let app: RealApp;
    beforeAll(async () => {
      app = await startRealApp(engine, served);
    }, 180_000);
    afterAll(async () => {
      await app?.close();
      expect(app?.outside ?? []).toEqual([]);
    });

    async function inContext(run: (page: Page, context: BrowserContext) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
      const context = await app.context(options);
      const page = await context.newPage();
      const problems: string[] = [];
      // WebKit reports a file of the app whose loading was cut off by the next page in these words.
      const cutOff = (text: string) => engine === "webkit" && text.includes(`/${new URL(app.base).host}/`) && text.endsWith("due to access control checks.");
      context.on("weberror", (error) => { if (!cutOff(String(error.error()))) problems.push(String(error.error())); });
      try {
        await run(page, context);
        expect(problems).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }

    it("a new project from an example: draw, drag, resize, undo and redo with the keys of the system, and open it again", T, () =>
      inContext(async (page) => {
        await page.goto(`${app.base}/projects/new`);
        await page.getByTestId("starter-option-example-first").click();
        await page.getByRole("button", { name: /Create (empty )?project/i }).click();
        await page.waitForURL(/\/design\//);
        const id = projectIdOf(page);
        await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== null && revision !== "none", "the example is drawn");
        expect((await layerNames(page)).length).toBeGreaterThan(1);

        await importFile(page, app.base, await pack(board()));
        const own = projectIdOf(page);
        expect(own).not.toBe(id);
        await canvasOf(page).focus();
        await page.keyboard.press("r");
        await drag(page, [100, 100], [220, 180]);
        const drawn = async (box: number[], what: string) => {
          const document = await storedWhen(page, own, (all) => all.length === 2 && boxOf(all.at(-1)!).every((value, index) => Math.abs(value - box[index]!) <= 1), what);
          return boxOf(nodesOf(document).at(-1)!);
        };
        await drawn([100, 100, 120, 80], "a rectangle where it was drawn");
        await drag(page, [160, 140], [260, 190]);
        const moved = await drawn([200, 150, 120, 80], "dragged");
        await drag(page, [moved[0]! + moved[2]!, moved[1]! + moved[3]!], [400, 300]);
        const resized = await drawn([200, 150, 200, 150], "resized by its corner");
        await page.keyboard.press("ControlOrMeta+z");
        expect(await drawn([200, 150, 120, 80], "undone")).toEqual(moved);
        await page.keyboard.press("ControlOrMeta+Shift+z");
        expect(await drawn([200, 150, 200, 150], "done again")).toEqual(resized);
        await saved(page);
        const before = (await storedProject(page, own)).document;
        await page.reload();
        await canvasOf(page).waitFor();
        await until(() => layerNames(page), (names) => names.length === 2, "the layers after opening it again");
        expect((await storedProject(page, own)).document).toEqual(before);
      }));

    it("the wheel with Ctrl or ⌘ and the keys zoom about the pointer; the picture follows", T, () =>
      inContext(async (page) => {
        await importFile(page, app.base, await pack(board(layer("rect", "Red", [200, 100, 100, 100], { inside: "Board", rgb: RED }))));
        const spot: [number, number] = [250, 150];
        const at = await pointAt(page, ...spot);
        await page.mouse.move(...at);
        const start = await zoomOf(page);
        for (const [key, way] of [["Control", -1], ["Meta", -1], ["Control", 1]] as const) {
          const from = await zoomOf(page);
          await page.keyboard.down(key);
          await page.mouse.wheel(0, way * 50);
          await page.keyboard.up(key);
          await until(() => zoomOf(page), (zoom) => (way < 0 ? zoom > from : zoom < from), `${key} and the wheel`);
          near(await pointAt(page, ...spot), at, 1.5);
        }
        await canvasOf(page).focus();
        await page.keyboard.press("Shift+0");
        await until(() => zoomOf(page), (zoom) => zoom === 1, "100%");
        await page.keyboard.press("+");
        await until(() => zoomOf(page), (zoom) => zoom > 1, "in by key");
        await page.keyboard.press("-");
        await until(() => zoomOf(page), (zoom) => Math.abs(zoom - 1) < 0.01, "out by key");
        await page.keyboard.press("Shift+1");
        await until(() => zoomOf(page), (zoom) => Math.abs(zoom - start) < 0.5, "the whole page");
        await colour(page, spot, RED, "the red layer under its place");
        // The page itself is never zoomed by the browser.
        expect(await page.evaluate(() => window.visualViewport?.scale)).toBe(1);
      }));

    it("Polish text with combining characters is written on the canvas in a box that follows it", T, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board()));
        await canvasOf(page).focus();
        await page.keyboard.press("t");
        await page.mouse.click(...(await pointAt(page, 60, 60)));
        const editor = page.locator(".lh-canvas-inline-textarea");
        await editor.waitFor();
        const widths: number[] = [];
        for (const part of POLISH.split(/(?<= )/)) {
          await page.keyboard.insertText(part);
          widths.push((await editor.boundingBox())!.width);
          expect(await editor.evaluate((field) => field.scrollWidth - field.clientWidth), `all of "${part}" is seen`).toBeLessThanOrEqual(1);
        }
        expect(widths, "the box grows with the text").toEqual([...widths].sort((a, b) => a - b));
        expect(widths.at(-1)! - widths[0]!).toBeGreaterThan(40);
        await page.keyboard.press("ControlOrMeta+Enter");
        const document = await storedWhen(page, id, (all) => all.length === 2, "the text is stored");
        const node = nodesOf(document).at(-1)!;
        expect((node.text as { characters: string }).characters).toBe(POLISH);
        expect(await page.getByText(/missing glyph|has no letter/i).count()).toBe(0);
        // Ink from the first to the last quarter of the layer: no letter is lost.
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
        const { x, y, width, height } = node.geometry;
        for (const quarter of [0, 1, 2, 3]) {
          const points = Array.from({ length: 300 }, (_, index) => [x + (width * (quarter + (index % 30) / 30)) / 4, y + (height * (Math.floor(index / 30) + 0.5)) / 10] as [number, number]);
          expect((await coloursAt(page, points)).some((seen) => !close(seen, WHITE, 60)), `letters in part ${quarter + 1}`).toBe(true);
        }
      }));

    it("a PNG and an SVG are pasted in their size; a script in an SVG is refused", T, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board()));
        const svg = (inside: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="50" height="40" viewBox="0 0 50 40">${inside}<rect width="50" height="40" fill="rgb(${GREEN})"/></svg>`);
        await give(page, "paste", [{ name: "bad.svg", type: "image/svg+xml", bytes: svg("<script>1</script>") }]);
        await page.getByText(/SVG refused/).first().waitFor();
        await give(page, "paste", [
          { name: "red.png", type: "image/png", bytes: encodePng(80, 60, gridRgba(80, 60, () => [...RED, 255])) },
          { name: "green.svg", type: "image/svg+xml", bytes: svg("") },
        ]);
        const all = nodesOf(await storedWhen(page, id, (nodes) => nodes.length === 3, "both are stored"));
        const [red, green] = ["red.png", "green.svg"].map((name) => all.find((node) => node.name === name)!);
        expect([red!, green!].map((node) => boxOf(node).slice(2))).toEqual([[80, 60], [50, 40]]);
        await page.keyboard.press("Escape");
        const place = (node: StoredNode): [number, number] => [node.geometry.x, node.geometry.y];
        const [rx, ry] = place(red!);
        const [gx, gy] = place(green!);
        // The picture is shown where its layer is; the layers lie in the frame at 0, 0.
        await colour(page, [rx + 5, ry + 5], RED, "the PNG");
        await colour(page, [gx + 45, gy + 35], GREEN, "the SVG");
      }));

    it("other picture files: dropped, pasted and chosen, each becomes a layer or says in one sentence what to do", { timeout: 300_000 }, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board()));
        const count = async () => nodesOf((await storedProject(page, id)).document).length;
        // WebKit opens the formats of the system; Chromium and Firefox know neither HEIC nor TIFF.
        for (const [file, type, format] of FILES) {
          const bytes = fs.readFileSync(path.join(PICTURES, file));
          for (const way of ["drop", "paste", "choose"] as const) {
            const before = await count();
            const refused = page.getByText(new RegExp(`This browser cannot open ${format} files. Save the picture as PNG or JPEG and add it again.`)).first();
            if (way === "choose") {
              await fromProjectMenu(page, "Import…");
              const drawer = page.getByRole("dialog");
              await drawer.locator('input[type="file"]').setInputFiles(path.join(PICTURES, file));
              await drawer.locator('[role="status"], [role="alert"]').first().waitFor();
              if (!(await refused.isVisible())) await drawer.getByRole("button", { name: "Confirm import" }).click();
            } else await give(page, way, [{ name: file, type, bytes }]);
            const end = await until(async () => ((await count()) > before ? "layer" : (await refused.count()) > 0 ? "sentence" : ""), (seen) => seen !== "", `${way} of ${file}`);
            expect(end, `${way} of ${file}`).toBe(["HEIC", "TIFF"].includes(format) && engine !== "webkit" ? "sentence" : "layer");
            if (end === "sentence") {
              await page.keyboard.press("Escape");
              await page.reload();
              await canvasOf(page).waitFor();
              await until(() => layerNames(page), (names) => names.length > 0, "the layers");
              continue;
            }
            const node = nodesOf((await storedProject(page, id)).document).at(-1)!;
            expect(boxOf(node).slice(2), `${way} of ${file}`).toEqual([32, 20]);
            const { x, y } = node.geometry;
            await page.keyboard.press("Escape");
            // The left half is red and the right half blue; a print file is a little paler.
            await until(async () => coloursAt(page, [[x + 8, y + 10], [x + 24, y + 10]]), ([left, right]) => left![0]! > 180 && left![2]! < 90 && right![2]! > 130 && right![0]! < 90, `${way} of ${file}: its colours`);
            await canvasOf(page).focus();
            await page.keyboard.press("ControlOrMeta+z");
            await until(count, (now) => now === before, `${way} of ${file} is taken back`);
          }
        }
      }));

    it("without an eyedropper of the browser a colour is picked from the design: one press, one edit, nothing else is chosen", T, () =>
      inContext(async (page) => {
        // Chromium has its own; Firefox and WebKit have none.
        await page.addInitScript(() => Reflect.deleteProperty(window, "EyeDropper"));
        const id = await importFile(page, app.base, await pack(board(
          layer("rect", "Red", [50, 50, 100, 100], { inside: "Board", rgb: RED }),
          layer("rect", "Blue", [250, 50, 100, 100], { inside: "Board", rgb: BLUE }),
        )));
        await select(page, "Red");
        await page.getByRole("button", { name: "Fill: choose a color" }).click();
        const picker = page.getByRole("dialog", { name: "Color: Fill" });
        const dropper = picker.getByRole("button", { name: "Pick a color from the design (Escape ends)" });
        const { revision } = (await storedProject(page, id)).document.manifest;
        await dropper.click();
        expect(await dropper.getAttribute("aria-pressed")).toBe("true");
        await page.keyboard.press("Escape");
        await until(() => dropper.getAttribute("aria-pressed"), (pressed) => pressed === "false", "Escape ends the search, the picker stays");
        await dropper.click();
        await page.mouse.click(...(await pointAt(page, 300, 100)));
        const stored = await storedWhen(page, id, (_, document) => document.manifest.revision > revision, "the picked colour");
        const red = nodesOf(stored).find((node) => node.name === "Red")!;
        expect(red.paint).toMatchObject({ r: BLUE[0], g: BLUE[1], b: BLUE[2], a: 255 });
        expect(stored.manifest.revision).toBe(revision + 1);
        expect(await page.getByRole("treeitem", { selected: true }).getAttribute("aria-label")).toContain("Red");
        expect(await picker.isVisible()).toBe(true);
      }));

    it("390 px: the colour picker lies over the inspector, keeps the keyboard, and takes a colour from the design beside it", T, () =>
      inContext(async (page) => {
        await page.addInitScript(() => Reflect.deleteProperty(window, "EyeDropper"));
        const id = await importFile(page, app.base, await pack(board(layer("rect", "Red", [450, 50, 100, 100], { inside: "Board", rgb: RED }), layer("rect", "Blue", [0, 0, 200, 400], { inside: "Board", rgb: BLUE }))));
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(500);
        await page.mouse.click(...(await pointAt(page, 500, 100)));
        await page.getByRole("button", { name: "Inspector", exact: true }).click();
        await page.waitForTimeout(400);
        await page.getByRole("button", { name: "Fill: choose a color" }).click();
        const picker = page.getByRole("dialog", { name: "Color: Fill" });
        for (let press = 0; press < 12; press += 1) {
          await page.keyboard.press("Tab");
          expect(await picker.evaluate((dialog) => dialog.contains(document.activeElement)), `Tab ${press + 1} stays in the picker`).toBe(true);
        }
        await picker.getByRole("button", { name: /Pick a color from the design/ }).click();
        // The open panel moved the design into the part of the canvas that is left.
        await page.mouse.click(...(await pointAt(page, 40, 200)));
        const stored = await storedWhen(page, id, (all) => (all.find((node) => node.name === "Red")!.paint as { b: number }).b === BLUE[2], "the colour picked beside the drawer");
        expect(nodesOf(stored)).toHaveLength(3);
      }));

    it("a window with buttons alone keeps the keyboard, both ways", T, () =>
      inContext(async (page) => {
        await importFile(page, app.base, await pack(board()));
        await page.goto(`${app.base}/projects`);
        await page.getByRole("button", { name: /^(Actions|More)/ }).first().click();
        await page.getByRole("menuitem", { name: "Move to trash" }).click();
        const ask = page.getByRole("dialog");
        await ask.waitFor();
        const names: string[] = [];
        for (const key of ["Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
          await page.keyboard.press(key);
          names.push(await ask.evaluate((dialog) => (dialog.contains(document.activeElement) ? document.activeElement!.textContent!.trim() : "OUTSIDE")));
        }
        expect(names).not.toContain("OUTSIDE");
        // Every button is reached, in a browser that passes over buttons as well.
        expect(new Set(names).size).toBe(await ask.getByRole("button").count());
      }));

    it("the mouse works a switch of the View menu, and a closed window gives the focus back to its button", T, () =>
      inContext(async (page) => {
        await importFile(page, app.base, await pack(board()));
        const view = page.locator(".lh-design-bar").getByRole("button", { name: "View", exact: true });
        await view.click();
        const pixels = page.locator(".lh-canvas-toolbar, .lh-view-menu").getByRole("button", { name: "Snap to pixels" });
        const before = await pixels.getAttribute("aria-pressed");
        await pixels.click();
        await until(() => pixels.getAttribute("aria-pressed"), (now) => now !== null && now !== before, "the switch turns");
        expect(await page.locator(".lh-view-menu").isVisible()).toBe(true);
        await view.click();

        const commands = page.getByRole("button", { name: "Commands", exact: true });
        await commands.click();
        await page.getByRole("dialog").waitFor();
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "detached" });
        expect(await commands.evaluate((button) => button === document.activeElement)).toBe(true);
      }));

    it("a layer is copied with the keys into a project in another tab, and cut out of its own", T, () =>
      inContext(async (page, context) => {
        // Without a window Chromium asks for this; the others need nothing.
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        const source = await importFile(page, app.base, await pack(board(layer("rect", "Card", [100, 100, 100, 100], { inside: "Board", rgb: RED }))));
        const other = await context.newPage();
        const target = await importFile(other, app.base, await pack(documentOf("Target", [[layer("frame", "Wall", [0, 0, 600, 400], { rgb: WHITE })]])));
        const names = (all: StoredNode[]) => all.map((node) => node.name).sort();
        const press = async (on: Page, name: string, keys: string) => {
          await on.bringToFront();
          await select(on, name);
          await canvasOf(on).focus();
          await on.keyboard.press(keys);
        };
        await press(page, "Card", "ControlOrMeta+c");
        await page.getByText("Copied to the clipboard.").first().waitFor();
        await press(other, "Wall", "ControlOrMeta+v");
        expect(names(nodesOf(await storedWhen(other, target, (all) => all.length === 2, "the layer is in the other project")))).toEqual(["Card", "Wall"]);
        await press(page, "Card", "ControlOrMeta+x");
        expect(names(nodesOf(await storedWhen(page, source, (all) => all.length === 1, "the cut layer is gone")))).toEqual(["Board"]);
        await press(page, "Board", "ControlOrMeta+v");
        expect(names(nodesOf(await storedWhen(page, source, (all) => all.length === 2, "and comes back")))).toEqual(["Board", "Card"]);
      }));

    it("a double click stays on the layer that is clicked and does not take the one behind it", T, () =>
      inContext(async (page) => {
        await importFile(page, app.base, await pack(board(
          layer("rect", "Behind", [50, 50, 300, 300], { inside: "Board", rgb: BLUE }),
          layer("rect", "Card", [100, 100, 100, 100], { inside: "Board", rgb: RED }),
        )));
        await canvasOf(page).focus();
        await page.keyboard.press("Escape");
        const chosen = () => page.getByRole("treeitem", { selected: true }).evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")!.split(",")[0]));
        await page.mouse.dblclick(...(await pointAt(page, 150, 150)));
        await until(chosen, (names) => names.length > 0, "a layer is selected");
        await page.waitForTimeout(300);
        expect(await chosen()).toEqual(["Card"]);
      }));

    it("history: an earlier point is compared and brought back", T, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board(layer("rect", "Card", [100, 100, 100, 100], { inside: "Board", rgb: RED }))));
        const name = page.getByLabel("Name", { exact: true });
        for (const next of ["Second", "Third"]) {
          await select(page, next === "Second" ? "Card" : "Second");
          await name.fill(next);
          await storedWhen(page, id, (all) => all.some((node) => node.name === next), next);
          await saved(page);
        }
        await page.getByRole("button", { name: /^History/ }).first().click();
        const history = page.getByRole("dialog");
        const entries = history.getByRole("list", { name: "Versions" }).getByRole("button");
        await entries.last().click();
        await history.getByRole("status", { name: "Version comparison" }).filter({ hasText: /After restoring/ }).waitFor();
        await history.getByRole("button", { name: "Restore the selected point" }).click();
        await history.getByRole("button", { name: "Close history" }).click();
        await storedWhen(page, id, (all) => all.some((node) => node.name === "Card"), "the first name is back");
      }));

    it("two tabs: the second says that the first saved, cannot overwrite it, and has it after a reload", T, () =>
      inContext(async (first, context) => {
        const id = await importFile(first, app.base, await pack(board(layer("rect", "Card", [100, 100, 100, 100], { inside: "Board", rgb: RED }))));
        const second = await context.newPage();
        await second.goto(first.url());
        await until(() => layerNames(second), (names) => names.includes("Card"), "the project in the second tab");
        await select(first, "Card");
        await first.getByLabel("Name", { exact: true }).fill("From the first");
        await storedWhen(first, id, (all) => all.some((node) => node.name === "From the first"), "stored by the first");
        await second.getByText("Another tab saved a newer version of this project.").first().waitFor();
        await select(second, "Card");
        await second.getByLabel("Name", { exact: true }).fill("From the second");
        await second.getByTestId("save-failed").getByText("Another tab saved this project. Your changes are only in this tab.").waitFor();
        expect(nodesOf((await storedProject(first, id)).document).map(({ name }) => name)).toEqual(["Board", "From the first"]);
        second.on("dialog", (dialog) => void dialog.accept());
        await second.reload();
        await until(() => layerNames(second), (names) => names.includes("From the first"), "the second tab after a reload");
      }));

    it("Play goes through a link and comes back; the picture is the frame", T, () =>
      inContext(async (page) => {
        const document: Document = documentOf("Play", [[
          layer("frame", "Home", [0, 0, 390, 700], { rgb: RED }),
          layer("rect", "Button", [40, 300, 200, 60], { inside: "Home", rgb: WHITE }),
          layer("frame", "Details", [500, 0, 390, 700], { rgb: BLUE }),
        ]]);
        document.manifest.pages[0]!.prototype = {
          start_frame_id: parseId("Home"),
          links: [{ id: parseId("l1"), source_node_id: parseId("Button"), target_frame_id: parseId("Details"), trigger: "click" }],
        } as NonNullable<Document["manifest"]["pages"][number]["prototype"]>;
        await importFile(page, app.base, await pack(document));
        await saved(page);
        await page.getByTestId("open-prototype-preview").click();
        const shows = (rgb: number[], what: string) => until(async () => (await coloursOf(page, await page.getByTestId("play-frame-img").first().screenshot(), [[4, 4]]))[0]!, (seen) => close(seen, rgb, 6), what);
        await shows(RED, "the first frame");
        await page.getByTestId("play-hotspot-l1").click();
        await shows(BLUE, "the frame of the link");
        await page.getByTestId("play-back").click();
        await shows(RED, "back");
        await page.keyboard.press("Escape");
        await canvasOf(page).waitFor();
      }));

    it("every export is a whole file: websites, code, notes, the project, PNG and PDF", { timeout: 300_000 }, () =>
      inContext(async (editor, context) => {
        const id = await importFile(editor, app.base, await pack(board(
          layer("rect", "Red", [100, 100, 200, 100], { inside: "Board", rgb: RED }),
          layer("text", "Words", [100, 250, 400, 40], { inside: "Board", rgb: [0, 0, 0], ...words(POLISH, 24) }),
        )));
        const original = (await storedProject(editor, id)).document;
        const project = await exportProject(editor);
        // Chrome asks before the eleventh file of one page.
        let page = await context.newPage();
        await page.goto(`${app.base}/p/${id}/deliver`);
        const buttons = page.getByRole("button", { name: /^Download \S+\.(zip|json|html|css|tsx|lhproj)$/ });
        await buttons.first().waitFor();
        await page.getByText(/^Single files/).click();
        const names = await buttons.evaluateAll((all) => all.map((button) => button.getAttribute("aria-label")!.replace("Download ", "")));
        const seen: Record<string, number> = {};
        for (const name of names) {
          const file = await downloadOf(page, () => page.getByRole("button", { name: `Download ${name}`, exact: true }).click());
          expect(file.name).toBe(name);
          const kind = name.slice(name.lastIndexOf(".") + 1);
          seen[kind] = (seen[kind] ?? 0) + 1;
          const text = file.bytes.toString("utf8");
          if (kind === "zip") {
            const entries = readZip(new Uint8Array(file.bytes));
            const all = entries.map(({ bytes }) => Buffer.from(bytes).toString("utf8")).join("\n");
            expect(entries.length, name).toBeGreaterThan(2);
            expect(all.normalize("NFC"), `the words are in ${name}`).toContain(POLISH.normalize("NFC"));
          } else if (kind === "json") expect(Object.keys(JSON.parse(text)).length).toBeGreaterThan(1);
          else if (kind === "html") expect(text.normalize("NFC")).toContain(POLISH.normalize("NFC"));
          else expect(file.bytes.length).toBeGreaterThan(100);
        }
        expect(seen).toMatchObject({ zip: 3, html: 1, tsx: 1, lhproj: 1 });

        page = await context.newPage();
        await page.goto(`${app.base}/p/${id}/deliver`);
        await openDeliverPart(page, "export-areas");
        const card = page.getByTestId("export-areas-card");
        await card.getByRole("button", { name: "Add the frame Board" }).click();
        await card.locator("details.lh-export-single > summary").click();
        await card.getByLabel("Area name").fill(POLISH);
        for (const [label, value] of Object.entries({ X: 100, Y: 100, Width: 50, Height: 40 })) await card.getByLabel(label, { exact: true }).fill(String(value));
        await card.getByRole("button", { name: "Add area" }).click();
        await card.getByLabel("Scale").selectOption("2");
        await takePictures(page, card, 2);
        const named = await downloadOf(page, () => card.getByRole("button", { name: /^Download Za.*\.png$/ }).click());
        expect(named.name.normalize("NFC")).toBe("Zażółć_gęślą_jaźń_łódź.png");
        const png = await downloadOf(page, () => card.getByRole("button", { name: "Download Board.png" }).click());
        expect([png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)]).toEqual([1200, 800]);
        for (const [index, rgb] of (await coloursOf(page, png.bytes, [[400, 300], [10, 10]])).entries()) expect(close(rgb, [RED, WHITE][index]!, 3)).toBe(true);
        await card.getByTestId("export-area-format").getByRole("button", { name: "PDF" }).click();
        const pdf = await downloadOf(page, () => card.getByRole("button", { name: "Download a PDF, 2 pages" }).click());
        await card.getByTestId("export-area-format").getByRole("button", { name: "PNG" }).click();
        expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-");
        expect(pdf.bytes.subarray(-8).toString()).toContain("%%EOF");
        const scales = await downloadOf(page, () => card.getByRole("button", { name: /1×–3× package/ }).click());
        expect(readZip(new Uint8Array(scales.bytes)).filter(({ path: name }) => name.endsWith(".png")).length).toBe(6);

        // The project file goes back in and holds the same layers.
        const again = await importFile(page, app.base, project.bytes);
        expect(nodesOf((await storedProject(page, again)).document)).toEqual(nodesOf(original));
      }));

    it("without the server the app starts again, opens a project file, draws it and keeps a change", T, async () => {
      // A server of its own, really stopped: the switch of the test tools stops the service worker of Firefox as well.
      const dist = process.env.LH_DIST;
      process.env.LH_DIST = served.dist;
      const own = await serveApp();
      if (dist === undefined) delete process.env.LH_DIST;
      else process.env.LH_DIST = dist;
      let stopped = false;
      try {
        await inContext(async (page) => {
          await page.goto(`${own.base}/projects`);
          await page.evaluate(() => navigator.serviceWorker.ready);
          await page.reload();
          await until(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), Boolean, "the page is served by the service worker");
          await own.close();
          stopped = true;
          await page.reload();
          const id = await importFile(page, own.base, await pack(board(layer("rect", "Card", [100, 100, 100, 100], { inside: "Board", rgb: RED }))));
          await colour(page, [150, 150], RED, "the picture without the server");
          await select(page, "Card");
          await page.getByLabel("Name", { exact: true }).fill("Offline");
          await storedWhen(page, id, (all) => all.some((node) => node.name === "Offline"), "the change");
          await saved(page);
          await page.reload();
          await until(() => layerNames(page), (names) => names.includes("Offline"), "after another start");
        });
      } finally {
        if (!stopped) await own.close();
      }
    });

    it("dark, 390 px wide: a file comes in by its button, a layer is chosen on the canvas, and no page scrolls sideways", T, () =>
      inContext(async (page) => {
        await page.goto(`${app.base}/projects`);
        await page.getByRole("button", { name: "Import" }).first().waitFor();
        await page.getByLabel(".lhproj archive file").setInputFiles({ name: "shop.lhproj", mimeType: "application/octet-stream", buffer: await pack(board(layer("rect", "Card", [200, 100, 200, 200], { inside: "Board", rgb: RED }))) });
        await page.waitForURL(/\/design\//);
        const id = projectIdOf(page);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        await colour(page, [300, 200], RED, "the layer in its own colour");
        await page.touchscreen.tap(...(await pointAt(page, 300, 200)));
        await page.locator(".lh-canvas-selection, [data-selection-box], [data-testid*=selection]").first().waitFor();
        for (const route of [`/p/${id}/design`, "/projects", `/p/${id}/deliver`, `/p/${id}/play`]) {
          await page.goto(`${app.base}${route}`);
          await page.locator("main").first().waitFor();
          await page.waitForTimeout(500);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(0);
          expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe("dark");
          const [r, g, b] = (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).match(/\d+/g)!.map(Number);
          expect(Math.max(r!, g!, b!), `${route} is dark`).toBeLessThan(80);
        }
      }, { viewport: { width: 390, height: 844 }, colorScheme: "dark", hasTouch: true }));
  });
}
