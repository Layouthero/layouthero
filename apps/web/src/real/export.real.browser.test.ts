/**
 * @vitest-environment node
 *
 * Exported pictures against the canvas, on the real path: files downloaded from the built app, compared pixel by
 * pixel with what the same page shows. Older tests of ED14, ED20 and ED21 check planned sizes, field values or a
 * renderer without the page.
 */
import { decodeArchiveBytes } from "@layouthero/core";
import { openDeliverPart } from "../test/browserApp.ts";
import { toggleView } from "../test/designBarPage.ts";
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Node } from "@layouthero/core";
import { readZip } from "../export/zip.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, coloursOf, cutOffByNextPage, downloadOf, importFile, nodesOf, pack, saved, select, settledProject, startRealApp, storedProject, storedWhen, takePictures, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
const RED: [number, number, number] = [210, 20, 30];
const BLUE: [number, number, number] = [20, 40, 200];
const WHITE: [number, number, number] = [255, 255, 255];
async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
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
const sizeOf = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const areas = async (page: Page, id: string) => {
  await page.waitForTimeout(700); // an edit is saved after 500 ms of rest
  await saved(page);
  await page.goto(`${app.base}/p/${id}/deliver`);
  await openDeliverPart(page, "export-areas");
  const card = page.getByTestId("export-areas-card");
  await card.waitFor();
  return card;
};
const add = async (card: ReturnType<Page["getByTestId"]>, name: string, rect: { X: number; Y: number; Width: number; Height: number }) => {
  // The form for an area of one's own is closed while the page has frames to choose from.
  const own = card.locator("details.lh-export-single");
  if (!(await own.evaluate((node) => (node as HTMLDetailsElement).open))) await own.locator("summary").click();
  await card.getByLabel("Area name").fill(name);
  for (const [label, value] of Object.entries(rect)) await card.getByLabel(label, { exact: true }).fill(String(value));
  await card.getByRole("button", { name: "Add area" }).click();
};
const files = (card: ReturnType<Page["getByTestId"]>) => card.getByRole("button", { name: /^Download .*\.png$/ });

/** A project with a public heading, a private text and a private red rectangle. */
async function privateDoc(): Promise<Buffer> {
  const page: Node[] = [
    layer("frame", "Board", [0, 0, 400, 300], { rgb: WHITE }),
    layer("text", "Public heading", [20, 20, 300, 40], { inside: "Board", rgb: [20, 20, 20], ...words("Public heading", 28) }),
    layer("text", "Secret heading", [20, 100, 300, 40], { inside: "Board", rgb: [20, 20, 20], semantic_role: "private", ...words("Top secret text", 28) }),
    layer("rect", "Secret red", [20, 180, 120, 80], { inside: "Board", rgb: RED, semantic_role: "private" }),
  ];
  return pack(documentOf("Private", [page]));
}

/** Tabs until the private-layers switch has focus, then the caller presses Space.
 *  Starting focus sits on the first button of the visible note, so Tab walks the list to the switch.
 *  `blur()` keeps the place where Tab goes on from, and headless Firefox stays on the last control of
 *  the page because it has no browser bar to tab through first. */
async function tabToCheckbox(page: Page): Promise<void> {
  const note = page.getByTestId("private-layers").filter({ visible: true }).first();
  await note.locator("button").first().focus();
  // Safari on a Mac skips controls with Tab unless the person asks for them; Option+Tab goes to every control.
  const key = app.engine === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  for (let i = 0; i < 10; i += 1) {
    if (await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "private-layers-include")) return;
    await page.keyboard.press(key);
  }
  throw new Error("the private-layers switch was not reached by Tab");
}

/** Text of every file inside a stored (uncompressed) zip. */
const zipText = (bytes: Buffer): string =>
  readZip(new Uint8Array(bytes)).map((entry) => new TextDecoder().decode(entry.bytes)).join("\n");

/** Text of every entry inside a .lhproj archive (a length-prefixed container, not a zip). */
function projectText(bytes: Buffer): string {
  const decoded = decodeArchiveBytes(new Uint8Array(bytes));
  if (!decoded.ok) throw new Error(decoded.errors.join("; "));
  return decoded.entries.map((entry) => new TextDecoder().decode(entry.data)).join("\n");
}

describe("private layers on the Deliver page", () => {
  it("the note names the left-out layers; the web package and PNG leave them out, the .lhproj keeps them, and the switch brings them back", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await privateDoc());
      await page.goto(`${app.base}/p/${id}/deliver`);
      const note = page.getByTestId("private-layers").first();
      await note.waitFor();
      expect(await note.getAttribute("data-included")).toBe("false");
      const noteText = await note.innerText();
      expect(noteText).toContain("Secret heading");
      expect(noteText).toContain("Secret red");
      expect(noteText).toContain("Page 1");
      expect(noteText).toContain("2 layers marked private or confidential are left out.");

      const filesView = page.getByTestId("export-files");
      await filesView.waitFor();
      const webZip = await downloadOf(page, () => filesView.locator('button[data-download$="-web-bundle.zip"]').first().click());
      const webText = zipText(webZip.bytes);
      expect(webText).not.toContain("Top secret text");
      expect(webText).not.toContain("Secret heading");
      expect(webText).not.toContain("Secret red");
      // The React file is no part of the website, so it is read on its own.
      await page.getByText(/^Single files/).click();
      const react = (await downloadOf(page, () => page.getByRole("button", { name: /^Download .*\.tsx$/ }).first().click())).bytes.toString("utf8");
      expect(react).toContain("export");
      for (const secret of ["Top secret text", "Secret heading", "Secret red"]) expect(react).not.toContain(secret);
      const projectFile = await downloadOf(page, () => filesView.locator('button[data-download$=".lhproj"]').first().click());
      const projectContents = projectText(projectFile.bytes);
      expect(projectContents).toContain("Top secret text");
      expect(projectContents).toContain("Secret heading");
      expect(projectContents).toContain("Secret red");

      const card = await areas(page, id);
      await add(card, "All", { X: 0, Y: 0, Width: 400, Height: 300 });
      await takePictures(page, card, 1);
      const first = await downloadOf(page, () => files(card).first().click());
      const offColours = await coloursOf(page, first.bytes, [[160, 440], [60, 380], [260, 500]]); // 2x pixels of the red rect
      expect(offColours.every((colour) => !close(colour, RED, 6))).toBe(true);

      // Keyboard only: Tab to the switch in the images view, Space to turn it on.
      await tabToCheckbox(page);
      await page.keyboard.press("Space");
      await until(() => page.getByTestId("private-layers").first().getAttribute("data-included"), (value) => value === "true", "the switch on");
      await until(() => page.getByTestId("export-files").locator("button[data-download]").first().isEnabled(), (enabled) => enabled, "the regenerated bundle");
      await takePictures(page, card, 1);
      const second = await downloadOf(page, () => files(card).first().click());
      const onColours = await coloursOf(page, second.bytes, [[160, 440], [60, 380], [260, 500]]);
      expect(onColours.every((colour) => close(colour, RED, 6))).toBe(true);
      expect((await note.innerText())).toContain("2 layers marked private or confidential are in these files.");
    }));

  it("the first download button does not move when the choice changes, at 390 and 1440 px in light and dark", T, async () => {
    for (const width of [390, 1440]) for (const theme of ["light", "dark"] as const) {
      const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 1000 }, colorScheme: theme });
      const page = await context.newPage();
      try {
        const file = await privateDoc();
        // On a phone the library sidebar is hidden, so importFile's wait for it never sees it.
        const id = width === 390
          ? await (async () => {
              await page.goto(`${app.base}/projects`);
              await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
              await page.waitForURL(/\/p\/[^/]+\/design\//);
              return page.url().split("/")[4]!;
            })()
          : await importFile(page, app.base, file);
        await page.goto(`${app.base}/p/${id}/deliver`);
        const note = page.getByTestId("private-layers").first();
        await note.waitFor();
        const firstButton = page.getByTestId("export-files").locator("button[data-download]").first();
        await firstButton.waitFor();
        if (process.env.LH_SHOTS) await note.screenshot({ path: `/tmp/private-note-${width}-${theme}-off.png` });
        // Document coordinates: Tab scrolls the switch into view, which must not count as a move.
        const place = () => firstButton.evaluate((element) => {
          let x = 0; let y = 0; let node: HTMLElement | null = element as HTMLElement;
          while (node) { x += node.offsetLeft; y += node.offsetTop; node = node.offsetParent as HTMLElement | null; }
          const rect = element.getBoundingClientRect();
          return { x, y, width: Math.round(rect.width), height: Math.round(rect.height) };
        });
        const before = await place();
        await tabToCheckbox(page);
        await page.keyboard.press("Space");
        await until(() => note.getAttribute("data-included"), (value) => value === "true", "the switch on");
        await until(() => firstButton.isEnabled(), (enabled) => enabled, "the regenerated bundle");
        if (process.env.LH_SHOTS) await note.screenshot({ path: `/tmp/private-note-${width}-${theme}-on.png` });
        expect(await place(), `${width} ${theme}`).toEqual(before);
      } finally {
        await context.close();
      }
    }
  });
});

describe("exported pictures on the real path", () => {
  it("ED20: 120×80 at 2× is a 240×160 file with that area only; two areas of one name give two files", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("ED20", [[
        layer("frame", "Board", [0, 0, 400, 300], { rgb: WHITE }),
        layer("rect", "Inside", [100, 100, 120, 80], { inside: "Board", rgb: RED }),
        layer("rect", "Outside", [220, 100, 100, 80], { inside: "Board", rgb: BLUE }),
      ]])));
      const card = await areas(page, id);
      await add(card, "Hero", { X: 100, Y: 100, Width: 120, Height: 80 });
      await add(card, "Hero", { X: 200, Y: 100, Width: 40, Height: 40 });
      await card.getByLabel("Scale").selectOption("2");
      const before = nodesOf((await storedProject(page, id)).document);
      await takePictures(page, card, 2);
      await until(() => files(card).count(), (count) => count === 2, "two files");
      const first = await downloadOf(page, () => files(card).nth(0).click());
      const second = await downloadOf(page, () => files(card).nth(1).click());
      expect(first.name).not.toBe(second.name);
      expect(sizeOf(first.bytes)).toEqual([240, 160]);
      expect(sizeOf(second.bytes)).toEqual([80, 80]);
      for (const colour of await coloursOf(page, first.bytes, [[1, 1], [238, 1], [120, 80], [1, 158], [238, 158]])) expect(close(colour, RED, 3)).toBe(true);
      const [left, right] = await coloursOf(page, second.bytes, [[10, 40], [70, 40]]);
      expect([close(left!, RED, 3), close(right!, BLUE, 3)]).toEqual([true, true]);
      await card.locator("summary", { hasText: "Technical details" }).click();
      const manifest = JSON.parse((await downloadOf(page, () => card.getByRole("button", { name: "Download manifest.json" }).click())).bytes.toString("utf8"));
      for (const file of [first.name, second.name]) expect(JSON.stringify(manifest)).toContain(file);
      expect(nodesOf((await storedProject(page, id)).document)).toEqual(before);
    }));

  it("the frames of the page are pictures; one press puts a frame on the list, the next takes it off", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("Frames", [[
        layer("frame", "Red board", [0, 0, 400, 300], { rgb: RED }),
        layer("frame", "Blue phone", [500, 0, 200, 400], { rgb: BLUE }),
      ]])));
      const card = await areas(page, id);
      const frames = card.getByTestId("export-area-frames");
      const pictures = frames.locator('[data-picture="ready"] > img');
      await until(() => pictures.count(), (count) => count === 2, "a picture of each frame");
      const middles = await pictures.evaluateAll((images) =>
        (images as HTMLImageElement[]).map((image) => {
          const context = new OffscreenCanvas(image.naturalWidth, image.naturalHeight).getContext("2d")!;
          context.drawImage(image, 0, 0);
          return { size: image.naturalWidth / image.naturalHeight, colour: [...context.getImageData(image.naturalWidth >> 1, image.naturalHeight >> 1, 1, 1).data].slice(0, 3) };
        }),
      );
      expect(middles.map(({ size }) => size.toFixed(2))).toEqual(["1.33", "0.50"]);
      expect([close(middles[0]!.colour, RED, 3), close(middles[1]!.colour, BLUE, 3)]).toEqual([true, true]);

      await frames.getByRole("button", { name: "Add the frame Blue phone" }).click();
      expect(await card.getByTestId("export-area-list").locator("li").allInnerTexts()).toEqual([expect.stringContaining("Blue phone")]);
      await frames.getByRole("button", { name: /^The frame Blue phone/ }).click();
      await card.getByTestId("export-area-empty").waitFor();
      await frames.getByRole("button", { name: "Add the frame Blue phone" }).waitFor();
    }));

  it("ED14: the pixel preview at 800% shows the pixels of the exported PNG, and a new scale drops the old picture", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("ED14", [[
        layer("frame", "Board", [0, 0, 48, 32], { rgb: WHITE }),
        layer("rect", "Hairline", [8.5, 12.25, 24, 1], { inside: "Board", rgb: RED }),
      ]])));
      const canvas = canvasOf(page);
      const zoom = async () => Number((await canvas.getAttribute("data-camera"))!.split(",")[2]);
      const shown: Record<string, number[][]> = {};
      /** The same places in both scales: the line starts at 8.5, which only 2× can show. */
      const fine: Record<string, number[][]> = {};
/** Pixels around the left end of the line, in the pixels of the export. */
      const points = (scale: number) => Array.from({ length: 10 * scale }, (_, y) => Array.from({ length: 12 * scale }, (_, x) => [2 * scale + x, 8 * scale + y] as [number, number])).flat();
      for (const scale of [1, 2]) {
        await toggleView(page, `Pixel preview: ${scale}×`);
        const box = (await canvas.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        for (let step = 0; step < 60 && Math.abs((await zoom()) - 8) > 0.01; step += 1) {
          const now = await zoom();
          await page.keyboard.down("ControlOrMeta");
          await page.mouse.wheel(0, now < 8 ? -Math.min(100, Math.log(8 / now) * 100) : Math.min(100, Math.log(now / 8) * 100));
          await page.keyboard.up("ControlOrMeta");
          await page.waitForTimeout(40);
        }
        expect(await zoom()).toBeGreaterThan(6);
        await page.waitForTimeout(600);
        fine[scale] = await coloursAt(page, points(2).map(([x, y]) => [(x + 0.5) / 2, (y + 0.5) / 2]));
        shown[scale] = await coloursAt(page, points(scale).map(([x, y]) => [(x + 0.5) / scale, (y + 0.5) / scale]));
      }
      expect(fine[1]).not.toEqual(fine[2]);
      const card = await areas(page, id);
      await add(card, "All", { X: 0, Y: 0, Width: 48, Height: 32 });
      for (const scale of [1, 2]) {
        await card.getByLabel("Scale").selectOption(String(scale));
        await takePictures(page, card, 1);
        await page.waitForTimeout(1_500);
        const file = await downloadOf(page, () => files(card).first().click());
        expect(sizeOf(file.bytes)).toEqual([48 * scale, 32 * scale]);
        const exported = await coloursOf(page, file.bytes, points(scale));
        const wrong = exported.filter((colour, index) => !close(colour, shown[scale]![index]!, 6));
        expect(wrong, `${scale}×`).toEqual([]);
        expect(exported.some((colour) => !close(colour, WHITE, 6))).toBe(true);
      }
    }));

  it("ED21: a gradient of three stops scales with its frame, the exported colours match, and one stop is refused in favour of a plain colour", T, () =>
    inContext(async (page) => {
      const stop = (id: string, offset: number, [r, g, b]: [number, number, number]) => ({ id, offset, color: { r, g, b, a: 255 } });
      const gradient = { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop("a", 0, RED), stop("b", 0.5, [20, 200, 40]), stop("c", 1, BLUE)] };
      const surface = { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient } }] };
      const id = await importFile(page, app.base, await pack(documentOf("ED21", [[layer("rect", "Banner", [0, 0, 200, 100], { surface } as unknown as Partial<Node>)]])));
      const samples = (width: number): Array<[number, number]> => [[3, 25], [width / 2, 25], [width - 3, 25]];
      const right = (colours: number[][]) => close(colours[0]!, RED, 14) && close(colours[1]!, [20, 200, 40], 14) && close(colours[2]!, BLUE, 14);
      await until(() => coloursAt(page, samples(200)), right, "three colours");
      await select(page, "Banner");
      const width = page.getByLabel("Width", { exact: true });
      await width.fill("300");
      await width.press("Enter");
      await storedWhen(page, id, (all) => all[0]!.geometry.width === 300, "wider");
      await page.getByRole("button", { name: "Fit page" }).first().click();
      await until(() => coloursAt(page, samples(300)), right, "the same colours at the new edges");

      await page.getByLabel("Gradient 1, stop 2: alpha (%)").fill("0");
      await page.getByLabel("Gradient 1, stop 2: alpha (%)").press("Tab");
      await storedWhen(page, id, (all) => /"a":0\b/.test(JSON.stringify(all[0]!.surface)), "a clear stop");
      await page.getByRole("button", { name: /^Undo/ }).first().click();
      await until(() => coloursAt(page, samples(300)), right, "undo");
      const card = await areas(page, id);
      await add(card, "Banner", { X: 0, Y: 0, Width: 300, Height: 100 });
      await card.getByLabel("Scale").selectOption("1");
      await takePictures(page, card, 1);
      await until(() => files(card).count(), (count) => count === 1, "the file");
      const file = await downloadOf(page, () => files(card).first().click());
      expect(right(await coloursOf(page, file.bytes, samples(300)))).toBe(true);

      await page.waitForTimeout(700); // the area is saved after 500 ms of rest
      await saved(page);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await canvasOf(page).waitFor();
      await select(page, "Banner");
      await page.getByRole("button", { name: "Gradient 1: remove stop 3" }).click();
      await storedWhen(page, id, (all) => (JSON.stringify(all[0]!.surface).match(/"offset"/g) ?? []).length === 2, "two stops");
      const last = page.getByRole("button", { name: "Gradient 1: remove stop 2" });
      const before = (await storedProject(page, id)).document;
      await last.click();
      await page.getByRole("alert").first().waitFor();
      await page.waitForTimeout(900);
      expect((await settledProject(page, id)).document).toEqual(before);
      await page.getByLabel("Fill 1: type").selectOption({ label: "Solid" });
      await storedWhen(page, id, (all) => !JSON.stringify(all[0]!.surface).includes("gradient"), "a plain colour by choice");
    }));

  it("P2-B-12: a 1440×960 frame gives a package with 1×, 2× and 3×; the 4320×2880 picture is complete and has no seams", T, () =>
    inContext(async (page) => {
      const stop = (id: string, offset: number, [r, g, b]: [number, number, number]) => ({ id, offset, color: { r, g, b, a: 255 } });
      const paint = { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop("a", 0, RED), stop("b", 1, BLUE)] } };
      const shade = { id: "s", visible: true, kind: "outer", blur: 40, spread: 0, offset_x: 0, offset_y: 20, color: { r: 0, g: 0, b: 0, a: 120 } };
      const id = await importFile(page, app.base, await pack(documentOf("Landing", [[
        layer("frame", "Landing", [0, 0, 1440, 960], { rgb: WHITE }),
        layer("rect", "Band", [0, 100, 1440, 300], { inside: "Landing", surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint }] } } as unknown as Partial<Node> & { inside: string }),
        layer("rect", "Card", [560, 500, 320, 360], { inside: "Landing", rgb: [240, 240, 240], surface: { shadows: [shade] } } as unknown as Partial<Node> & { inside: string }),
        layer("text", "Title", [420, 600, 700, 80], { inside: "Landing", rgb: [20, 20, 20], ...words("A headline across the middle", 48) }),
        layer("rect", "Corner", [1430, 950, 10, 10], { inside: "Landing", rgb: BLUE }),
      ]])));
      const card = await areas(page, id);
      await add(card, "Landing", { X: 0, Y: 0, Width: 1440, Height: 960 });
      // Said only while the export runs.
      const runner = card.getByTestId("export-area-runner").getAttribute("data-runner");
      const pack3 = await downloadOf(page, () => card.getByTestId("export-area-package").click());
      expect(await card.getByTestId("export-area-status").innerText()).toBe("Downloaded a package: 3 images.");
      expect(await runner).toBe("worker");
      const pictures = readZip(new Uint8Array(pack3.bytes)).map((entry) => ({ path: entry.path, png: Buffer.from(entry.bytes) }));
      expect(pictures.map(({ path, png }) => [path, ...sizeOf(png)])).toEqual([["Landing@1x.png", 1440, 960], ["Landing@2x.png", 2880, 1920], ["Landing@3x.png", 4320, 2880]]);
      if (process.env.LH_SHOTS) for (const { path, png } of pictures) fs.writeFileSync(`${process.env.LH_SHOTS}/${path}`, png);
      const large = pictures[2]!.png;
      const [corner, paper] = await coloursOf(page, large, [[4319, 2879], [4000, 2700]]);
      expect([corner, paper]).toEqual([BLUE, WHITE]);
      // The same picture as 1×: the browser scales the large one down and the two are compared at every pixel.
      const same = await page.evaluate(async ([small, big]) => {
        const read = async (data: string) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        };
        const [one, three] = [await read(small), await read(big)];
        let off = 0;
        for (let y = 0; y < 960; y += 1) for (let x = 0; x < 1440; x += 1) for (let c = 0; c < 3; c += 1) {
          let sum = 0;
          for (let j = 0; j < 3; j += 1) for (let i = 0; i < 3; i += 1) sum += three[((y * 3 + j) * 4320 + x * 3 + i) * 4 + c]!;
          if (Math.abs(sum / 9 - one[(y * 1440 + x) * 4 + c]!) > 40) off += 1;
        }
        // Along a tile edge neighbours of an even colour change no more than elsewhere.
        const jump = (at: (i: number, side: number) => number, count: number) => {
          let worst = 0;
          for (let i = 0; i < count; i += 1) for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(three[at(i, 0) * 4 + c]! - three[at(i, 1) * 4 + c]!));
          return worst;
        };
        const across = (x: number) => jump((i, side) => (310 + i) * 4320 + x - 1 + side, 880);
        const down = (y: number) => jump((i, side) => (y - 1 + side) * 4320 + 100 + i, 1200);
        return { off, across: [2048, 4096].map(across), down: [2048].map(down) };
      }, [pictures[0]!.png.toString("base64"), large.toString("base64")] as const);
      expect(same.off).toBeLessThan(1440 * 960 * 3 * 0.002); // letters: another grid gives other soft edges
      expect(same.across.every((by) => by <= 1), JSON.stringify(same)).toBe(true);
      expect(same.down.every((by) => by <= 1), JSON.stringify(same)).toBe(true);
    }));
});
