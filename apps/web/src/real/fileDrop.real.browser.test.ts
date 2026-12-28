/**
 * @vitest-environment node
 *
 * Files dragged from the computer onto the canvas of the built app. The browser gets the drag through the protocol
 * of Chromium with files on the disk, so it does what it does for a person: also when nothing takes the file.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, importFile, NEEDS_DEVTOOLS, nodesOf, pack, pointAt, readDb, startRealApp, storedProject, storedWhen, tempDir, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
let folder: string;
const png = (width: number, height: number, [r, g, b]: number[]) => encodePng(width, height, gridRgba(width, height, () => [r!, g!, b!, 255]));
const RED = [220, 30, 40];
const BLUE = [40, 80, 200];
const GREEN = [40, 160, 80];

beforeAll(async () => {
  app = await startRealApp();
  folder = tempDir("file-drop");
  fs.writeFileSync(path.join(folder, "red.png"), png(120, 80, RED));
  fs.writeFileSync(path.join(folder, "blue.png"), png(60, 60, BLUE));
  fs.writeFileSync(path.join(folder, "mark.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="#28a050"/></svg>');
  fs.writeFileSync(path.join(folder, "notes.txt"), "not a picture");
  fs.writeFileSync(path.join(folder, "shop.lhproj"), "PK");
}, 180_000);
afterAll(async () => {
  await app?.close();
  fs.rmSync(folder, { recursive: true, force: true });
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
type At = [number, number];
const idOf = (value: unknown) => (value && typeof value === "object" ? (value as { value: string }).value : (value as string | null));
const byName = (all: StoredNode[], name: string) => all.find((node) => node.name === name)!;
const parentOf = (all: StoredNode[], name: string) => all.find((node) => idOf(node.id) === idOf(byName(all, name).parent_id))?.name ?? null;
const tree = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document.manifest.pages);
/** SHOTS=<folder> keeps pictures of the steps for the evidence. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};

async function inBoard(run: (page: Page, id: string) => Promise<void>): Promise<void> {
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
  const context = await app.context();
  const page = await context.newPage();
  try {
    const board = documentOf("Drop", [[layer("frame", "Board", [0, 0, 600, 400], { rgb: [255, 255, 255] }), layer("rect", "Loose", [660, 40, 80, 60], { rgb: [120, 120, 120] })]]);
    const id = await importFile(page, app.base, await pack(board));
    await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
    await run(page, id);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

/** Drags files of the test folder to a point of the window and lets them go. */
async function dropFiles(page: Page, [x, y]: At, names: string[], between?: () => Promise<void>): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: names.map((name) => path.join(folder, name)), dragOperationsMask: 1 };
  await session.send("Input.dispatchDragEvent", { type: "dragEnter", x, y, data });
  await session.send("Input.dispatchDragEvent", { type: "dragOver", x, y, data });
  await between?.();
  await session.send("Input.dispatchDragEvent", { type: "drop", x, y, data });
  await session.detach();
}
const shows = (page: Page, at: At, colour: number[], what: string) =>
  until(async () => (await coloursAt(page, [at]))[0]!, (seen) => close(seen, colour, 12), what);
const alertOf = (page: Page) => page.getByRole("alert");

/** Two halves, red and blue, as the browser writes them in a format; `turned` adds the mark of a camera held on its side. */
async function halves(page: Page, name: string, type: string, turned = false): Promise<void> {
  const written = await page.evaluate(
    async ([mime, red, blue]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 80;
      const context = canvas.getContext("2d")!;
      context.fillStyle = `rgb(${(red as number[]).join()})`;
      context.fillRect(0, 0, 80, 80);
      context.fillStyle = `rgb(${(blue as number[]).join()})`;
      context.fillRect(80, 0, 80, 80);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), mime as string, 0.95));
      if (blob.type !== mime) throw new Error(`the browser wrote ${blob.type}`);
      return [...new Uint8Array(await blob.arrayBuffer())];
    },
    [type, RED, BLUE] as const,
  );
  const mark = [0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  fs.writeFileSync(path.join(folder, name), Buffer.from(turned ? [...written.slice(0, 2), ...mark, ...written.slice(2)] : written));
}
/** Two frames of one pixel, red and then blue. */
const ANIMATION = Buffer.from([
  ...Buffer.from("GIF89a"), 1, 0, 1, 0, 0x80, 0, 0, ...RED, ...BLUE,
  0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0,
  0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0, 0x3b,
]);

// Every walkthrough here drags the files with a DevTools session: nothing else gives a page a drag of real files.
beforeEach(({ skip }) => skip(app.engine !== "chromium", NEEDS_DEVTOOLS));

describe("files dropped on the canvas", () => {
  it("a WebP, a WebP named .jpg and a photo taken on its side come in as they look", T, () =>
    inBoard(async (page, id) => {
      await halves(page, "photo.webp", "image/webp");
      await halves(page, "saved.jpg", "image/webp");
      await halves(page, "phone.jpg", "image/jpeg", true);
      await dropFiles(page, await pointAt(page, 120, 200), ["photo.webp", "saved.jpg", "phone.jpg"]);
      const all = nodesOf(await storedWhen(page, id, (nodes) => nodes.length === 5, "three layers more"));
      expect(["photo", "saved", "phone"].map((name) => byName(all, name).geometry)).toMatchObject([
        { x: 40, y: 160, width: 160, height: 80 },
        { x: 224, y: 160, width: 160, height: 80 },
        // Held on its side: the file says 160 by 80, the picture is 80 by 160.
        { x: 408, y: 120, width: 80, height: 160 },
      ]);
      await shows(page, [80, 200], RED, "WebP, left half");
      await shows(page, [160, 200], BLUE, "WebP, right half");
      await shows(page, [264, 200], RED, "the wrongly named file");
      await shows(page, [448, 150], RED, "the photo: red is at the top");
      await shows(page, [448, 250], BLUE, "the photo: blue is at the bottom");
      const kept = (await readDb(page)).assetBlobs!.map((blob) => blob.mimeType).sort();
      expect(kept).toEqual(["image/jpeg", "image/png"]);
      expect(await alertOf(page).count()).toBe(0);
      await shot(page, "other-formats");
    }));

  it("an animation comes in as it is and keeps moving", T, () =>
    inBoard(async (page, id) => {
      fs.writeFileSync(path.join(folder, "moving.gif"), ANIMATION);
      await dropFiles(page, await pointAt(page, 300, 200), ["moving.gif"]);
      await storedWhen(page, id, (nodes) => nodes.length === 3, "the picture is a layer");
      const stored = (await storedProject(page, id)).document as unknown as { animated_pictures?: string[]; manifest: { pages: Array<{ nodes: Array<{ name: string; asset_ref?: string }> }> } };
      const picture = stored.manifest.pages.flatMap((item) => item.nodes).find((node) => node.name === "moving")!;
      expect(stored.animated_pictures).toEqual([picture.asset_ref]);
      expect((await page.getByRole("status").allInnerTexts()).join(" ")).not.toContain("first frame");
      await shot(page, "animation");
    }));

  it("a picture goes into the frame under the pointer, in its own size, in one step", T, () =>
    inBoard(async (page, id) => {
      const before = await tree(page, id);
      await dropFiles(page, await pointAt(page, 300, 200), ["red.png"], async () => {
        await until(() => page.getByTestId("canvas-drop").getAttribute("data-drop-target"), (name) => name === "Board", "the frame shows that it takes the file");
        await shot(page, "over-the-frame");
      });
      const all = nodesOf(await storedWhen(page, id, (nodes) => nodes.length === 3, "the picture is a layer"));
      expect(parentOf(all, "red")).toBe("Board");
      expect(byName(all, "red")).toMatchObject({ kind: "image", geometry: { x: 240, y: 160, width: 120, height: 80 } });
      await shows(page, [300, 200], RED, "the picture is drawn where it was let go");
      expect(await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { selected: true }).innerText()).toContain("red");
      expect(await page.getByTestId("canvas-drop").count()).toBe(0);
      await shot(page, "in-the-frame");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "one undo takes it away");
    }));

  it("several files stand side by side and are one undo step; a file that cannot come is named", T, () =>
    inBoard(async (page, id) => {
      const before = await tree(page, id);
      await dropFiles(page, await pointAt(page, 120, 200), ["red.png", "notes.txt", "blue.png", "mark.svg", "shop.lhproj"]);
      const all = nodesOf(await storedWhen(page, id, (nodes) => nodes.length >= 5, "three layers more"));
      expect(["red", "blue", "mark"].map((name) => byName(all, name).geometry)).toMatchObject([
        { x: 60, y: 160, width: 120, height: 80 },
        { x: 204, y: 170, width: 60, height: 60 },
        { x: 288, y: 175, width: 50, height: 50 },
      ]);
      expect(["red", "blue", "mark"].map((name) => parentOf(all, name))).toEqual(["Board", "Board", "Board"]);
      await shows(page, [120, 200], RED, "the first");
      await shows(page, [234, 200], BLUE, "the second");
      await shows(page, [313, 200], GREEN, "the third");
      const said = await alertOf(page).first().innerText();
      expect(said).toContain("notes.txt");
      expect(said).toContain("shop.lhproj");
      expect(said).not.toContain("red.png");
      await shot(page, "several-files");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "one undo takes all of them away");
    }));

  it("a file let go beside the canvas changes nothing and the project stays open", T, () =>
    inBoard(async (page, id) => {
      const before = await tree(page, id);
      const address = page.url();
      const layers = (await page.getByRole("tree", { name: "Layers" }).boundingBox())!;
      await dropFiles(page, [layers.x + 40, layers.y + 20], ["red.png"]);
      await page.waitForTimeout(1500);
      expect(page.url()).toBe(address);
      expect(page.context().pages()).toHaveLength(1);
      expect(await canvasOf(page).isVisible()).toBe(true);
      expect(await tree(page, id)).toBe(before);
    }));
});

describe("another picture for a layer", () => {
  it("takes the place of the old one in its own proportions, keeps the corrections, and is one undo step", T, () =>
    inBoard(async (page, id) => {
      await dropFiles(page, await pointAt(page, 300, 200), ["red.png"]);
      await storedWhen(page, id, (nodes) => nodes.length === 3, "the picture is a layer");
      const before = await tree(page, id);
      await halves(page, "tall.webp", "image/webp");
      await page.getByTestId("replace-picture-input").setInputFiles(path.join(folder, "tall.webp"));
      const all = nodesOf(await storedWhen(page, id, (nodes) => JSON.stringify(byName(nodes, "red").geometry).includes('"height":60'), "the new picture"));
      // 120 by 80 was the place, 160 by 80 is the picture: 120 by 60 about the same middle.
      expect(byName(all, "red").geometry).toMatchObject({ x: 240, y: 170, width: 120, height: 60 });
      await shows(page, [270, 200], RED, "left half of the new picture");
      await shows(page, [330, 200], BLUE, "right half of the new picture");
      await until(() => page.locator(".lh-statusbar-hint").innerText(), (text) => text === "red now shows the file tall.webp.", "the status bar says what changed");
      await shot(page, "replaced");
      await page.getByTestId("replace-picture-input").setInputFiles(path.join(folder, "notes.txt"));
      await until(() => page.getByRole("alert").allInnerTexts(), (texts) => texts.some((text) => text.includes("not supported")), "a file that is no picture is refused");
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await until(() => tree(page, id), (now) => now === before, "one undo brings the old picture back");
      await shows(page, [330, 200], RED, "the old picture");
    }));

  it("can be chosen in the drawer of a small window too, where the picture is seen", T, () =>
    inBoard(async (page, id) => {
      await dropFiles(page, await pointAt(page, 300, 200), ["red.png"]);
      await storedWhen(page, id, (nodes) => nodes.length === 3, "the picture is a layer");
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Inspector", exact: true }).click();
      const drawer = page.getByRole("dialog");
      await drawer.getByTestId("image-adjust-preview").waitFor();
      expect(await drawer.getByRole("button", { name: "Replace image…" }).isEnabled()).toBe(true);
      await shot(page, "replace-on-a-phone");
    }));
});
