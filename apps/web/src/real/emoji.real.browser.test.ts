/**
 * @vitest-environment node
 *
 * Color emoji on the built app (V5-E03): the offer, the first typed emoji, one undo, the picture of Play beside
 * the exported page, and a font that cannot be loaded. It needs the emoji font, which is not in Git:
 * `node scripts/fonts/fetch-emoji-font.mts`. LH_SHOTS=<folder> keeps pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { EMOJI_FONT_FILE, type Document } from "@layouthero/core";
import { differences } from "../test/comparePictures.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { createBlank, canvasOf, cutOffByNextPage, importFile, pack, pointAt, startRealApp, storedProject, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";
import { exportedPage, playPicture } from "../test/textWalk.ts";

const SHOTS = process.env.LH_SHOTS;
const FETCHED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/fonts", EMOJI_FONT_FILE);
const MISSING = !fs.existsSync(FETCHED);
const SIZE = { width: 480, height: 120 };
const SENTENCE = "Ship it 🚀 ❤️ 🇵🇱 👍🏽 ©";

function design(emoji: boolean, characters = SENTENCE): Document {
  const document = documentOf("Emoji", [[
    layer("frame", "Card", [0, 0, SIZE.width, SIZE.height], { rgb: [255, 255, 255] }),
    layer("text", "Line", [24, 40, 432, 40], { inside: "Card", rgb: [24, 27, 42], ...words(characters, 28) }),
  ]]);
  const page = document.manifest.pages[0]!;
  page.prototype = { start_frame_id: page.nodes[0]!.id, links: [] };
  if (!emoji) return document;
  return { ...document, script_fonts: { emoji: true }, manifest: { ...document.manifest, required_features: ["text.emoji.1"] } } as Document;
}

const SIZE2 = { width: 480, height: 160 };

/** One text with color emoji on, in a frame of its own; `rect` is its box in design coordinates. */
function designOf(characters: string, fields: Record<string, unknown>, rect: [number, number, number, number]): Document {
  const text = layer("text", "Line", rect, { inside: "Card", rgb: [24, 27, 42], ...words(characters, 28) });
  text.text = { ...text.text!, ...fields };
  const document = documentOf("Emoji", [[
    layer("frame", "Card", [0, 0, SIZE2.width, SIZE2.height], { rgb: [255, 255, 255] }),
    text,
  ]]);
  const page = document.manifest.pages[0]!;
  page.prototype = { start_frame_id: page.nodes[0]!.id, links: [] };
  return { ...document, script_fonts: { emoji: true }, manifest: { ...document.manifest, required_features: ["text.emoji.1"] } } as Document;
}

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context(options);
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

const keep = (name: string, bytes: Buffer): void => {
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}-${app.engine}.png`), bytes);
};
const shot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) keep(name, await page.screenshot());
};
const switchOf = async (page: Page, id: string): Promise<unknown> => (await storedProject(page, id)).document.script_fonts;
const offer = (page: Page) => page.getByTestId("canvas-missing-glyphs").getByRole("button", { name: /^(Draw emoji|Rysuj emoji)$/ });

/** Where the marks of a picture are: the first and last column and row that are not white. */
async function marks(page: Page, png: Buffer): Promise<{ left: number; top: number; right: number; bottom: number }> {
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const found = { left: bitmap.width, top: bitmap.height, right: 0, bottom: 0 };
    for (let i = 0; i < bytes.length / 4; i += 1) {
      if (Math.min(bytes[i * 4]!, bytes[i * 4 + 1]!, bytes[i * 4 + 2]!) >= 150) continue;
      const [x, y] = [i % bitmap.width, Math.floor(i / bitmap.width)];
      Object.assign(found, { left: Math.min(found.left, x), top: Math.min(found.top, y), right: Math.max(found.right, x), bottom: Math.max(found.bottom, y) });
    }
    return found;
  }, png.toString("base64"));
}

/** Pixels of a picture that have a color of their own: the letters are dark gray on white. */
async function coloured(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let count = 0;
    for (let i = 0; i < bytes.length; i += 4) if (Math.max(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!) - Math.min(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!) > 90) count += 1;
    return count;
  }, png.toString("base64"));
}

/**
 * Waits until the font is in the browser's cache. WebKit reports a cache write that the next page cuts off as a page
 * error, although the app catches it, so a case that leaves the page at once waits for the write first.
 */
const fontStored = (page: Page): Promise<unknown> =>
  page.waitForFunction(async (path) => Boolean(await caches.match(path, { cacheName: "layouthero-fonts" })), `/fonts/${EMOJI_FONT_FILE}`);

describe.skipIf(MISSING)("color emoji (needs the fetched emoji font: node scripts/fonts/fetch-emoji-font.mts)", () => {
  it("a document with emoji offers Draw emoji; Play and the exported page show the same; one undo takes it back", { timeout: 300_000 }, async () => {
    let expected: Buffer;
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design(true)));
      expected = await playPicture(app, page, id);
      keep("play", expected);
      expect(await coloured(page, expected)).toBeGreaterThan(400);

      await exportedPage(app, page, id, SIZE, async (site, html) => {
        expect(html).toContain('<span class="lh-emoji">🚀</span>');
        expect(await site.evaluate(() => [...document.fonts].filter((face) => face.family.includes("LayoutHero Emoji")).map((face) => face.status))).toEqual(["loaded"]);
        const exported = await site.screenshot({ clip: { x: 0, y: 0, ...SIZE } });
        keep("export", exported);
        const share = await differences(page, expected, exported, { line: [20, 36, 440, 50] }, SIZE);
        console.log(`emoji, Play beside the exported page (${app.engine}): ${share.line}`);
        expect(share.line).toBeLessThan(0.05);
      });
    });

    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design(false)));
      await offer(page).waitFor();
      await shot(page, "1440-light-en-offer");
      const before = await playPicture(app, page, id);
      expect(await coloured(page, before)).toBeLessThan(40);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await offer(page).click();
      await storedWhen(page, id, (_nodes, document) => document.script_fonts !== undefined, "emoji are switched on");
      await page.getByTestId("canvas-missing-glyphs").waitFor({ state: "hidden" });
      await shot(page, "1440-light-en-drawn");
      expect((await playPicture(app, page, id)).equals(expected)).toBe(true);

      expect(await switchOf(page, id)).toEqual({ emoji: true });
    });

    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design(false)));
      await offer(page).click();
      await storedWhen(page, id, (_nodes, document) => document.script_fonts !== undefined, "emoji are switched on");
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
      await storedWhen(page, id, (_nodes, document) => document.script_fonts === undefined, "one undo");
      await offer(page).waitFor();
    });
  });

  it("the text editor writes the signs the canvas draws, on the same line", { timeout: 300_000 }, async () => {
    // Signs a text font has too: with U+FE0F they are emoji, without it they stay letters of the text.
    await inContext({}, async (page) => {
      await importFile(page, app.base, await pack(design(true, "Love ❤️ ⚠️ ☀️ ©️ © ❤ ™")));
      const canvas = canvasOf(page);
      await expect.poll(async () => coloured(page, await canvas.screenshot())).toBeGreaterThan(400);
      /** The inside of the text box, clear of its outline. */
      const clip = async () => {
        const [left, top] = await pointAt(page, 28, 44);
        const [right, bottom] = await pointAt(page, 452, 76);
        return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
      };
      const frame = await clip();
      const drawn = await page.screenshot({ clip: frame });
      keep("canvas-signs", drawn);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Line,/ }).click();
      await canvas.focus();
      await page.keyboard.press("Enter");
      await page.locator(".lh-canvas-inline-textarea").waitFor();
      await page.keyboard.press("End");
      await page.waitForTimeout(200);
      // The canvas may refit while the editor opens, so the second picture takes its frame again, in the same
      // design coordinates, and is retaken until the field holds its place. The marks are then compared as
      // fractions of their own frames: 3 px of each frame.
      const on = await marks(page, drawn);
      const share = (value: number, size: number, other: number, otherSize: number) => Math.abs(value / size - other / otherSize);
      let editedFrame = await clip();
      let written = await page.screenshot({ clip: editedFrame, caret: "hide" });
      let edited = await marks(page, written);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (share(on.left, frame.width, edited.left, editedFrame.width) <= 3 / frame.width &&
            share(on.right, frame.width, edited.right, editedFrame.width) <= 3 / frame.width &&
            share(on.top, frame.height, edited.top, editedFrame.height) <= 3 / frame.height &&
            share(on.bottom, frame.height, edited.bottom, editedFrame.height) <= 3 / frame.height) break;
        await page.waitForTimeout(200);
        editedFrame = await clip();
        written = await page.screenshot({ clip: editedFrame, caret: "hide" });
        edited = await marks(page, written);
      }
      keep("editor-signs", written);
      console.log(`emoji, canvas and text editor (${app.engine}): ${JSON.stringify(on)} ${JSON.stringify(edited)} frames ${frame.width}x${frame.height} ${editedFrame.width}x${editedFrame.height}`);
      expect(share(on.left, frame.width, edited.left, editedFrame.width), "left").toBeLessThanOrEqual(3 / frame.width);
      expect(share(on.right, frame.width, edited.right, editedFrame.width), "right").toBeLessThanOrEqual(3 / frame.width);
      expect(share(on.top, frame.height, edited.top, editedFrame.height), "top").toBeLessThanOrEqual(3 / frame.height);
      expect(share(on.bottom, frame.height, edited.bottom, editedFrame.height), "bottom").toBeLessThanOrEqual(3 / frame.height);
      const [colors, colorsEdited] = [await coloured(page, drawn), await coloured(page, written)];
      expect(Math.abs(colors - colorsEdited) / colors).toBeLessThan(0.15);
    });
  });

  it("Play, the exported page and the text editor agree on other texts with emoji", { timeout: 600_000 }, async () => {
    // Each case at the present limits: Play beside the exported page shares less than 5% of the text's box, and
    // the editor's signs stand where the canvas draws them, to 3 px of each frame.
    const cases: Array<{ name: string; document: Document; rect: [number, number, number, number]; editor: boolean; limit?: number }> = [
      { name: "large", document: designOf("Ship 🚀 ❤️", { font_size: 56 }, [24, 24, 432, 80]), rect: [24, 24, 432, 80], editor: true },
      // The second line stands at a fractional height (33.6 px), which a page rounds a pixel either way.
      { name: "list", document: designOf("Ship 🚀\nLove ❤️", { list_items: [{ paragraph: 0, kind: "bullet" }, { paragraph: 1, kind: "bullet" }] }, [24, 24, 432, 112]), rect: [24, 24, 432, 112], editor: false, limit: 0.06 },
      // Opening the editor of a limited text fits the selection first, so its field is not yet in place to mark.
      { name: "limit", document: designOf("Ship it 🚀 ❤️ and love ⚠️ more than the line holds", { line_limit: 1 }, [24, 24, 432, 40]), rect: [24, 24, 432, 40], editor: false },
      { name: "centred", document: designOf("Love ❤️ ⚠️", { align: "center" }, [24, 24, 432, 40]), rect: [24, 24, 432, 40], editor: true },
      { name: "polish-hebrew", document: designOf("Kocham ❤️ שלום ⚠️", {}, [24, 24, 432, 40]), rect: [24, 24, 432, 40], editor: true },
      // Joined signs carry the variation selector inside them: a cut there loses the ligature of the joiner.
      // Two dense lines at a fractional height (33.6 px) round a pixel either way in WebKit, as the list above.
      { name: "joined", document: designOf("❤️‍🔥 🏳️‍🌈 👁️‍🗨️ 🧑‍⚕️\n🏃🏽‍♀️‍➡️ 1️⃣ #️⃣ ☺️ ❤️ ✈️", {}, [24, 24, 432, 80]), rect: [24, 24, 432, 80], editor: true, limit: 0.07 },
      // A digit is a letter of the text fonts too: the whole sign stays with the emoji font in every browser.
      { name: "keycaps", document: designOf("1️⃣ 2️⃣ 9️⃣ 0️⃣ #️⃣ *️⃣", { font_size: 40 }, [24, 24, 432, 72]), rect: [24, 24, 432, 72], editor: true },
    ];
    for (const { name, document, rect, editor, limit } of cases) {
      await inContext({}, async (page) => {
        const id = await importFile(page, app.base, await pack(document));
        await fontStored(page);
        const expected = await playPicture(app, page, id);
        keep(`play-${name}`, expected);
        expect(await coloured(page, expected), `${name}: Play draws color emoji`).toBeGreaterThan(400);
        await exportedPage(app, page, id, SIZE2, async (site, html) => {
          expect(html, `${name}: the exported page names the emoji font`).toContain('class="lh-emoji"');
          const exported = await site.screenshot({ clip: { x: 0, y: 0, ...SIZE2 } });
          keep(`export-${name}`, exported);
          const share = await differences(page, expected, exported, { line: rect }, SIZE2);
          console.log(`emoji, ${name}, Play beside the exported page (${app.engine}): ${share.line}`);
          expect(share.line, `${name}: Play beside the exported page`).toBeLessThan(limit ?? 0.05);
        });
        if (!editor) return;
        // The editor is checked from a fresh import: coming back from the exported page leaves the field
        // positioned against a camera that has not settled yet.
        await inContext({}, async (fresh) => {
          const id = await importFile(fresh, app.base, await pack(document));
          const page = fresh;
          await fontStored(page);
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          const canvas = canvasOf(page);
        await expect.poll(async () => coloured(page, await canvas.screenshot())).toBeGreaterThan(400);
        const clipOf = async () => {
          const [left, top] = await pointAt(page, rect[0] + 4, rect[1] + 4);
          const [right, bottom] = await pointAt(page, rect[0] + rect[2] - 4, rect[1] + rect[3] - 4);
          return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
        };
        // The camera may still settle while the editor opens: take the frame only once it stands still for good.
        // The camera may still move while the editor opens: take the picture and the frame together, and take
        // them again if the frame moved between reading it and the picture.
        const shotAt = async (caret: boolean) => {
          for (let attempt = 0; attempt < 8; attempt += 1) {
            const frame = await clipOf();
            const shot = await page.screenshot(caret ? { clip: frame, caret: "hide" } : { clip: frame });
            // The frame must still stand a moment later: the camera moves slowly while the editor opens.
            await page.waitForTimeout(300);
            if (JSON.stringify(await clipOf()) === JSON.stringify(frame)) return { frame, shot };
          }
          const frame = await clipOf();
          return { frame, shot: await page.screenshot(caret ? { clip: frame, caret: "hide" } : { clip: frame }) };
        };
        // Coming back from the exported page, the camera refits over a second or two: wait until it stands still.
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const before = await canvasOf(page).getAttribute("data-camera");
          await page.waitForTimeout(200);
          if ((await canvasOf(page).getAttribute("data-camera")) === before) break;
        }
        // The engine's picture arrives after the frame stands still: wait for ink, as the signs test does.
        await expect.poll(async () => coloured(page, await canvasOf(page).screenshot())).toBeGreaterThan(400);
        const { frame, shot: drawn } = await shotAt(false);
        keep(`canvas-${name}`, drawn);
        await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Line,/ }).click();
        await canvas.focus();
        await page.keyboard.press("Enter");
        await page.locator(".lh-canvas-inline-textarea").waitFor();
        await page.keyboard.press("End");
        await page.waitForTimeout(600);
        // The edited picture is framed from the field itself, not from the camera: coming back from the
        // exported page, the camera's numbers may still be settling when the editor opens.
        const zoom = Number((await canvasOf(page).getAttribute("data-camera"))!.split(",")[2]);
        const fieldFrame = async () => {
          const box = await page.locator(".lh-canvas-inline-rich").boundingBox();
          return {
            x: Math.round(box!.x + 4 * zoom),
            y: Math.round(box!.y + 4 * zoom),
            width: Math.round((rect[2] - 8) * zoom),
            height: Math.round((rect[3] - 8) * zoom),
          };
        };
        let editedFrame = await fieldFrame();
        let written = await page.screenshot({ clip: editedFrame, caret: "hide" });
        for (let attempt = 0; attempt < 8; attempt += 1) {
          await page.waitForTimeout(200);
          const next = await fieldFrame();
          if (JSON.stringify(next) === JSON.stringify(editedFrame)) break;
          editedFrame = next;
          written = await page.screenshot({ clip: editedFrame, caret: "hide" });
        }
        keep(`editor-${name}`, written);
        const [on, edited] = [await marks(page, drawn), await marks(page, written)];
        console.log(`emoji, ${name}, canvas and text editor (${app.engine}): ${JSON.stringify(on)} ${JSON.stringify(edited)}`);
        const share = (value: number, size: number, other: number, otherSize: number) => Math.abs(value / size - other / otherSize);
        expect(share(on.left, frame.width, edited.left, editedFrame.width), `${name} left`).toBeLessThanOrEqual(3 / frame.width);
        expect(share(on.right, frame.width, edited.right, editedFrame.width), `${name} right`).toBeLessThanOrEqual(3 / frame.width);
        expect(share(on.top, frame.height, edited.top, editedFrame.height), `${name} top`).toBeLessThanOrEqual(3 / frame.height);
        expect(share(on.bottom, frame.height, edited.bottom, editedFrame.height), `${name} bottom`).toBeLessThanOrEqual(3 / frame.height);
        const [colors, colorsEdited] = [await coloured(page, drawn), await coloured(page, written)];
        expect(Math.abs(colors - colorsEdited) / colors, `${name} colors`).toBeLessThan(0.15);
        });
      });
    }
  });

  it("the first emoji typed into a text switches color emoji on, and one undo takes the text and the switch", { timeout: 300_000 }, async () => {
    await inContext({}, async (page) => {
      const id = await createBlank(page, app.base, "Typed");
      const canvas = canvasOf(page);
      await canvas.focus();
      await page.keyboard.press("t");
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + 120, box.y + 120);
      await page.mouse.down();
      await page.mouse.move(box.x + 420, box.y + 200, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.type("Hi ");
      await page.keyboard.insertText("😀 👨‍👩‍👧");
      // The field shows the sign of the canvas before the text is confirmed.
      const signs = page.locator(".lh-canvas-inline-rich span", { hasText: "😀" });
      await signs.first().waitFor();
      expect(await signs.first().evaluate((span) => getComputedStyle(span).fontFamily)).toContain("LayoutHero Emoji");
      await expect.poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.family.includes("LayoutHero Emoji")).map((face) => face.status))).toEqual(["loaded"]);
      await page.keyboard.type(" you");
      expect(await page.locator(".lh-canvas-inline-rich").textContent()).toBe("Hi 😀 👨‍👩‍👧 you");
      await shot(page, "typing");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (_nodes, document) => document.script_fonts !== undefined, "emoji are switched on");
      expect(await switchOf(page, id)).toEqual({ emoji: true });
      expect(await page.getByTestId("canvas-missing-glyphs").count()).toBe(0);
      await shot(page, "typed");
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
      await storedWhen(page, id, (nodes, document) => document.script_fonts === undefined && nodes.every((node) => node.kind !== "text"), "one undo");
    });
  });

  it("fits narrower windows, light and dark, in both languages", { timeout: 600_000 }, async () => {
    for (const [width, height] of [[1440, 1000], [1100, 800], [390, 844]] as const) {
      for (const colorScheme of ["light", "dark"] as const) {
        for (const locale of ["en", "pl"] as const) {
          await inContext({ colorScheme, hasTouch: width === 390 }, async (page) => {
            const id = await importFile(page, app.base, await pack(design(false)));
            await page.setViewportSize({ width, height });
            await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
            await page.goto(`${app.base}/p/${id}/design/page-1`);
            await offer(page).waitFor();
            await shot(page, `${width}-${colorScheme}-${locale}-offer`);
            const button = (await offer(page).boundingBox())!;
            expect(button.x).toBeGreaterThanOrEqual(0);
            expect(button.x + button.width).toBeLessThanOrEqual(width);
            if (width === 390) expect(button.height).toBeGreaterThanOrEqual(44);
          });
        }
      }
    }
  });
});

describe("an emoji font that cannot be loaded", () => {
  it("says so, and Try again reads it once the address answers", { timeout: 300_000 }, async () => {
    await inContext({ serviceWorkers: "block" }, async (page) => {
      const address = `**/fonts/${EMOJI_FONT_FILE}`;
      await page.route(address, (route) => route.fulfill({ status: 404, body: "" }));
      const id = await importFile(page, app.base, await pack(design(true)));
      const note = page.getByTestId("canvas-emoji-missing");
      await note.waitFor();
      await shot(page, "not-loaded");
      // The document is kept as it is: only the drawing waits for the font.
      expect(await switchOf(page, id)).toEqual({ emoji: true });
      await page.unroute(address);
      if (MISSING) return;
      await note.getByRole("button", { name: "Try again" }).click();
      await note.waitFor({ state: "hidden" });
    });
  });
});
