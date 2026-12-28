/**
 * @vitest-environment node
 *
 * Japanese and Korean on the built app (V5-E03, 0.3.10): the notice and its one click, Play beside the
 * exported page line by line, the language chosen by hand, typing with a composition, and a font that does
 * not arrive. It needs the fonts that are not in Git and is skipped without them: run
 * `node scripts/fonts/fetch-emoji-font.mts`. LH_ENGINE picks the browser, LH_SHOTS=<folder> keeps pictures.
 * A composition is made with synthetic events; a real input method is not part of this.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { CJK_FONTS, cjkFontFile, parseId, type Document } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, createBlank, cutOffByNextPage, importFile, ownServer, pack, pointAt, projectIdOf, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";
import { exportedPage, largestDifference, playPicture } from "../test/textWalk.ts";

const SHOTS = process.env.LH_SHOTS;
const FONTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/fonts");
const SIZE = { width: 480, height: 400 };
const LINE = 40;
const JAPANESE = "日本語のテキストは、世界の「いろいろ」な場所で読まれます。Abc 123";
const KOREAN = "한국어 글자는 세계의 여러 곳에서 읽습니다. 「안녕」 Abc 123";
const HEADING = "太字の見出し、かな";
/** The boxes of the texts in design px; each line is `LINE` high. */
const BOXES = { Japanese: [24, 16, 320, 160], Korean: [24, 192, 320, 120], Heading: [24, 336, 320, 40] } as const;

function design(cjk: "ja" | "ko" | undefined, texts: Array<[keyof typeof BOXES, string, string?]> = [["Japanese", JAPANESE], ["Korean", KOREAN], ["Heading", HEADING, "inter-bold-4.0"]]): Document {
  const layers = texts.map(([name, characters, font]) => {
    const made = layer("text", name, [...BOXES[name]], { inside: "Card", rgb: [24, 27, 42], ...words(characters, 26) });
    made.text = { ...made.text!, line_height: LINE, ...(font ? { font_id: font } : {}) };
    return made;
  });
  const document = documentOf("CJK", [[layer("frame", "Card", [0, 0, SIZE.width, SIZE.height], { rgb: [255, 255, 255] }), ...layers]]);
  const page = document.manifest.pages[0]!;
  page.prototype = { start_frame_id: parseId(page.nodes[0]!.id.value), links: [] };
  if (!cjk) return document;
  return { ...document, script_fonts: { cjk }, manifest: { ...document.manifest, required_features: ["text.cjk.1"] } } as Document;
}

const MISSING = CJK_FONTS.some((font) => !fs.existsSync(path.join(FONTS, cjkFontFile(font))));
let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/**
 * Waits until these fonts are in the browser's cache. WebKit reports a cache write that the next page cuts off as a page
 * error, although the app catches it, and the loading note is not there yet at the moment of the press.
 */
const fontsStored = (page: Page, languages: ReadonlyArray<readonly [string, number]>): Promise<unknown> =>
  page.waitForFunction(
    async (paths) => (await Promise.all(paths.map((path) => caches.match(path, { cacheName: "layouthero-fonts" })))).every(Boolean),
    CJK_FONTS.filter((font) => languages.some(([language, weight]) => font.language === language && font.weight === weight)).map((font) => `/fonts/${cjkFontFile(font)}`),
  );

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page, fonts: string[]) => Promise<void>, base = app.base): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  const problems: string[] = [];
  const fonts: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, base, String(error)) || problems.push(String(error))));
  context.on("request", (request) => void (request.url().includes("/fonts/cjk-") && fonts.push(path.basename(request.url()))));
  try {
    await run(page, fonts);
    expect(problems, problems.join("\n")).toEqual([]);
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
const designPage = async (page: Page, id: string): Promise<void> => {
  await page.goto(`${app.base}/p/${id}/design/page-1`);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
};
const notice = (page: Page) => page.getByTestId("canvas-missing-glyphs");
const loading = (page: Page) => page.getByTestId("canvas-cjk-missing");
const switchOf = async (page: Page, id: string): Promise<unknown> => (await storedProject(page, id)).document.script_fonts;
const textOf = async (page: Page, id: string, name: string): Promise<Record<string, unknown>> =>
  ((await storedProject(page, id)).document.manifest.pages[0]!.nodes.find((node) => node.name === name)?.text ?? {}) as Record<string, unknown>;

interface Ink {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Where the letters of each line of each text stand in a picture of the frame; null for a line without ink. */
async function lines(page: Page, png: Buffer): Promise<Record<string, Array<Ink | null>>> {
  return page.evaluate(
    async ([data, boxes, line]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const found: Record<string, Array<{ left: number; right: number; top: number; bottom: number } | null>> = {};
      for (const [name, [x, y, width, height]] of Object.entries(boxes as Record<string, number[]>)) {
        found[name] = Array.from({ length: height! / (line as number) }, (_, row) => {
          let ink: { left: number; right: number; top: number; bottom: number } | null = null;
          for (let py = y! + row * (line as number); py < y! + (row + 1) * (line as number); py += 1) {
            for (let px = x! - 4; px < x! + width! + 4; px += 1) {
              const i = (py * bitmap.width + px) * 4;
              if (Math.min(bytes[i]!, bytes[i + 1]!, bytes[i + 2]!) >= 160) continue;
              ink ??= { left: px, right: px, top: py, bottom: py };
              ink.left = Math.min(ink.left, px);
              ink.right = Math.max(ink.right, px);
              ink.bottom = py;
            }
          }
          return ink;
        });
      }
      return found;
    },
    [png.toString("base64"), BOXES, LINE] as const,
  );
}

/** The exported page of the project beside `expected`: the same lines, each as wide as the engine drew it, to 1 px. */
async function exportAgrees(page: Page, id: string, expected: Buffer, label: string): Promise<void> {
  await exportedPage(app, page, id, SIZE, async (site, html) => {
    expect(html).toContain('lang="ja"');
    expect(html).toContain('lang="ko"');
    const faces = await site.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((face) => face.family.includes("LayoutHero CJK")).map((face) => `${face.family.replaceAll('"', "")} ${face.weight} ${face.status}`);
    });
    // `check` alone says true for a family nobody declared, so the faces are read as well.
    expect(faces.length).toBeGreaterThanOrEqual(3);
    expect(faces.filter((face) => !face.endsWith("loaded"))).toEqual([]);
    expect(await site.evaluate(() => document.fonts.check('26px "LayoutHero CJK ja"', "日本") && document.fonts.check('26px "LayoutHero CJK ko"', "한"))).toBe(true);
    const exported = await site.screenshot({ clip: { x: 0, y: 0, ...SIZE } });
    keep(`export-${label}`, exported);
    const [engine, browser] = [await lines(page, expected), await lines(page, exported)];
    const widths = (all: Record<string, Array<Ink | null>>) => Object.fromEntries(Object.entries(all).map(([name, rows]) => [name, rows.map((ink) => (ink ? ink.right - ink.left + 1 : 0))]));
    console.log(`cjk line widths (${app.engine}, ${label}): engine ${JSON.stringify(widths(engine))} browser ${JSON.stringify(widths(browser))}`);
    for (const [name, rows] of Object.entries(engine)) {
      rows.forEach((ink, row) => {
        const other = browser[name]![row]!;
        expect(Boolean(other), `${name} line ${row + 1} has letters in both`).toBe(Boolean(ink));
        if (!ink) return;
        expect(Math.abs(ink.left - other.left), `${name} line ${row + 1} starts`).toBeLessThanOrEqual(1);
        expect(Math.abs(ink.right - other.right), `${name} line ${row + 1} ends`).toBeLessThanOrEqual(1);
      });
    }
  });
}

describe.skipIf(MISSING)("Japanese and Korean on the built app", () => {
  it("offers to draw them, one click does, a reload keeps it, undo takes it back, and the export agrees", { timeout: 600_000 }, async () => {
    await inContext({}, async (page, fonts) => {
      const id = await importFile(page, app.base, await pack(design(undefined)));
      const boxes = await playPicture(app, page, id);
      expect(fonts, "no font is read before it is asked for").toEqual([]);
      await designPage(page, id);
      await notice(page).waitFor();
      await shot(page, "offer");
      const started = Date.now();
      await notice(page).getByRole("button", { name: "Draw Japanese" }).click();
      await storedWhen(page, id, (_nodes, document) => document.script_fonts !== undefined, "Japanese is switched on");
      await notice(page).waitFor({ state: "hidden" });
      await fontsStored(page, [["ja", 400], ["ja", 700], ["ko", 400]]);
      await loading(page).waitFor({ state: "hidden" });
      console.log(`cjk first load (${app.engine}): ${Date.now() - started} ms from the click to the drawn letters, files ${[...new Set(fonts)].join(" ")}`);
      expect(await switchOf(page, id)).toEqual({ cjk: "ja" });
      // Korean letters take the Korean file by themselves, the bold heading the bold one.
      expect([...new Set(fonts)].map((name) => name.slice(0, 10)).sort()).toEqual(["cjk-ja-400", "cjk-ja-700", "cjk-ko-400"]);
      const drawn = await playPicture(app, page, id);
      keep("play", drawn);
      expect(drawn.equals(boxes)).toBe(false);
      const [before, after] = [await lines(page, boxes), await lines(page, drawn)];
      expect(after.Japanese!.filter(Boolean).length).toBeGreaterThanOrEqual(3);
      expect(after.Korean!.filter(Boolean).length).toBeGreaterThanOrEqual(2);
      expect(after).not.toEqual(before);

      await page.reload();
      expect((await playPicture(app, page, id)).equals(drawn)).toBe(true);
      await exportAgrees(page, id, drawn, "offered");

      await designPage(page, id);
      expect(await notice(page).count()).toBe(0);
    });

    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design(undefined)));
      await notice(page).getByRole("button", { name: "Draw Japanese" }).click();
      await storedWhen(page, id, (_nodes, document) => document.script_fonts !== undefined, "Japanese is switched on");
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
      await storedWhen(page, id, (_nodes, document) => document.script_fonts === undefined, "one undo");
      await notice(page).waitFor();
    });
  });

  it("takes the language chosen by hand: other shapes of the shared letters", { timeout: 300_000 }, async () => {
    await inContext({}, async (page, fonts) => {
      const id = await importFile(page, app.base, await pack(design("ja", [["Japanese", "直骨海角画 直骨海角画"]])));
      await fontsStored(page, [["ja", 400]]);
      const japanese = await playPicture(app, page, id);
      await designPage(page, id);
      await select(page, "Japanese");
      const part = page.locator("[data-text-paragraph-more]");
      await part.locator("summary").click();
      await part.getByLabel("Language of the letters").selectOption("ko");
      await storedWhen(page, id, (nodes) => nodes.some((node) => (node.text as Record<string, unknown> | undefined)?.language === "ko"), "the language is stored");
      await loading(page).waitFor({ state: "hidden" });
      expect((await textOf(page, id, "Japanese")).language).toBe("ko");
      await fontsStored(page, [["ko", 400]]);
      const korean = await playPicture(app, page, id);
      expect(korean.equals(japanese)).toBe(false);
      expect(fonts.some((name) => name.startsWith("cjk-ko-400"))).toBe(true);
    });
  });

  it("types with a composition that is neither switched on nor sent off halfway", { timeout: 300_000 }, async () => {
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
      const field = page.locator(".lh-canvas-inline-textarea");
      await field.evaluate((element: HTMLTextAreaElement) => {
        const write = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        element.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        for (const part of ["に", "にほん", "にほんご"]) {
          write.call(element, `Hi ${part}`);
          element.setSelectionRange(element.value.length, element.value.length);
          element.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: part }));
          element.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: part }));
        }
        // The key that ends a conversion belongs to the input method.
        for (const key of ["Escape", "Enter"]) element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key, isComposing: true, ...(key === "Enter" ? { ctrlKey: true, metaKey: true } : {}) }));
      });
      await page.waitForTimeout(500);
      expect(await field.count(), "the field stays open during a composition").toBe(1);
      expect(await switchOf(page, id), "nothing is switched on halfway").toBeUndefined();
      await field.evaluate((element: HTMLTextAreaElement) => {
        const write = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        write.call(element, "Hi 日本語のてがみ");
        element.setSelectionRange(element.value.length, element.value.length);
        element.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
        element.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "日本語のてがみ" }));
      });
      // Before the text is confirmed the field already shows the letters of the canvas.
      await expect.poll(() => page.locator(".lh-canvas-inline-editor").getAttribute("lang")).toBe("ja");
      await expect.poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.family.includes("CJK ja")).map((face) => face.status))).toContain("loaded");
      expect(await switchOf(page, id), "the document is switched on with the text, not before").toBeUndefined();
      await shot(page, "typed-composition");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (_nodes, document) => document.script_fonts !== undefined, "Japanese is switched on");
      expect(await switchOf(page, id)).toEqual({ cjk: "ja" });
      const stored = (await storedProject(page, id)).document.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!;
      expect((stored.text as { characters: string }).characters).toBe("Hi 日本語のてがみ");
      await loading(page).waitFor({ state: "hidden" });
      expect(await notice(page).count()).toBe(0);
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
      await storedWhen(page, id, (nodes, document) => document.script_fonts === undefined && nodes.every((node) => node.kind !== "text"), "one undo");
    });
  });

  it("says that a font did not arrive on the first visit, and reads it once the address answers", { timeout: 300_000 }, async () => {
    await inContext({ serviceWorkers: "block" }, async (page) => {
      const address = "**/fonts/cjk-*.otf";
      await page.route(address, (route) => route.abort("internetdisconnected"));
      const id = await importFile(page, app.base, await pack(design("ja")));
      await loading(page).getByRole("button", { name: "Try again" }).waitFor();
      expect(await loading(page).innerText()).toContain("font did not load");
      await shot(page, "not-loaded");
      // The document is kept as it is: only the drawing waits for the font.
      expect(await switchOf(page, id)).toEqual({ cjk: "ja" });
      await page.unroute(address);
      await loading(page).getByRole("button", { name: "Try again" }).click();
      await loading(page).waitFor({ state: "hidden" });
      await fontsStored(page, [["ja", 400], ["ja", 700], ["ko", 400]]);
      expect((await lines(page, await playPicture(app, page, id))).Japanese!.filter(Boolean).length).toBeGreaterThanOrEqual(3);
    });
  });

  it("reads no font for a project without such letters: the editor, Play and the exported page", { timeout: 600_000 }, async () => {
    for (const cjk of [undefined, "ja"] as const) {
      await inContext({}, async (page, fonts) => {
        const id = await importFile(page, app.base, await pack(design(cjk, [["Japanese", "Only Latin letters here, 123"]])));
        await designPage(page, id);
        await playPicture(app, page, id);
        await exportedPage(app, page, id, SIZE, async (site, html) => {
          expect(html).not.toContain("LayoutHero CJK");
          expect(await site.evaluate(() => [...document.fonts].filter((face) => face.family.includes("CJK")).length)).toBe(0);
        });
        await page.waitForTimeout(500);
        expect(fonts, `switch ${cjk ?? "off"}`).toEqual([]);
      });
    }
  });

  it("draws the same with no connection once the font was read", { timeout: 300_000 }, async () => {
    const served = await ownServer(app);
    const own: RealApp = { ...app, base: served.base };
    await inContext({}, async (page, fonts) => {
      const id = await importFile(page, own.base, await pack(design("ja")));
      await loading(page).waitFor({ state: "hidden" });
      await fontsStored(page, [["ja", 400], ["ja", 700], ["ko", 400]]);
      const online = await playPicture(own, page, id);
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
      await page.waitForTimeout(2_500); // the offline copy of the app is stored
      const before = fonts.length;
      await served.cut(page.context());
      await page.reload();
      expect((await playPicture(own, page, id)).equals(online)).toBe(true);
      expect(await page.getByTestId("play-font-missing").count()).toBe(0);
      expect(fonts.length, "the kept files are read, none is asked for again").toBe(before);
    }, served.base);
  });

  it("says in Play that a font did not arrive, and draws the letters once it does", { timeout: 300_000 }, async () => {
    await inContext({ serviceWorkers: "block" }, async (page) => {
      const address = "**/fonts/cjk-*.otf";
      await page.route(address, (route) => route.abort("internetdisconnected"));
      const id = await importFile(page, app.base, await pack(design("ja")));
      const bare = await playPicture(app, page, id);
      const note = page.getByTestId("play-font-missing");
      await note.waitFor();
      expect(await note.innerText()).toContain("font could not be loaded");
      await shot(page, "play-not-loaded");
      await page.unroute(address);
      await note.getByRole("button", { name: "Try again" }).click();
      await note.waitFor({ state: "hidden" });
      await fontsStored(page, [["ja", 400], ["ja", 700], ["ko", 400]]);
      expect((await playPicture(app, page, id)).equals(bare)).toBe(false);
    });
  });

  it("leaves no error behind when the page is left while a font is on its way", { timeout: 300_000 }, async () => {
    await inContext({ serviceWorkers: "block" }, async (page) => {
      const seen: string[] = [];
      page.on("pageerror", (error) => void seen.push(String(error)));
      let asked = 0;
      let release = (): void => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route("**/fonts/cjk-*.otf", async (route) => {
        asked += 1;
        await held;
        await route.continue().catch(() => {});
      });
      const id = await importFile(page, app.base, await pack(design("ja")));
      for (const leave of [() => page.reload(), () => page.goto(`${app.base}/p/${id}/play`), () => page.goto(`${app.base}/p/${id}/deliver`), () => page.goto(`${app.base}/projects`)]) {
        const before = asked;
        await designPage(page, id);
        await expect.poll(() => asked).toBeGreaterThan(before);
        await leave();
        await page.waitForTimeout(500);
      }
      release();
      await page.waitForTimeout(1000);
      console.log(`cjk page errors when left while loading (${app.engine}): ${asked} requests, ${seen.length} errors`);
      // WebKit reports a fetch the next page cut off as a page error although it was caught; nothing else may stand here.
      expect(seen.filter((error) => !cutOffByNextPage(app.engine, app.base, error))).toEqual([]);
    });
  });

  it("changes the language of the letters inside an instance", { timeout: 300_000 }, async () => {
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design("ja", [["Japanese", "直骨海角画 直骨海角画"]])));
      await loading(page).waitFor({ state: "hidden" });
      const nodes = async () => (await storedProject(page, id)).document.manifest.pages[0]!.nodes;
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedWhen(page, id, (all) => all.some((node) => node.name === "Card Instance"), "an instance");
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card Instance/ }).click();
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^Japanese/ }).click();
      const language = page.getByTestId("instance-look").getByLabel("Language of the letters");
      expect(await language.inputValue(), "it follows the component until chosen").toBe("");
      await page.getByRole("button", { name: "Fit page", exact: true }).click();
      await page.waitForTimeout(800);
      // The line of each text by itself: the frame of the component and, 480 px and a gap to its right, the instance's.
      // The clip holds letters only, so no button, outline or note can make two pictures differ.
      const line = async (left: number): Promise<Buffer> => {
        const [x, y] = await pointAt(page, left + 26, 20);
        const [right, bottom] = await pointAt(page, left + 296, 54);
        return page.screenshot({ clip: { x, y, width: right - x, height: bottom - y } });
      };
      const gap = async (): Promise<number> => Math.min(...(await nodes()).filter((node) => node.name === "Card Instance").map((node) => (node.geometry as { x: number }).x));
      const offset = await gap();
      const [component, instance] = [await line(0), await line(offset)];
      await language.selectOption("ko");
      await storedWhen(page, id, (all) => all.some((node) => Object.entries((node.overrides ?? {}) as Record<string, unknown>).some(([key, value]) => key.endsWith(".text.language") && value === "ko")), "Korean on the instance");
      await loading(page).waitFor({ state: "hidden" });
      // Other shapes of the shared letters are far apart in colour; a soft edge may differ by one step of a colour.
      await expect.poll(async () => largestDifference(page, instance, await line(offset)), { message: "the instance is drawn with the other shapes" }).toBeGreaterThan(60);
      expect(await largestDifference(page, component, await line(0)), "the component keeps its shapes").toBeLessThanOrEqual(2);
      await language.scrollIntoViewIfNeeded();
      await shot(page, "instance-language");
      // The component keeps its own letters: only the instance holds the choice.
      expect((await nodes()).filter((node) => (node.text as Record<string, unknown> | undefined)?.language !== undefined)).toEqual([]);
    });
  });

  // The pictures kept as evidence: each width, theme and language of the interface of the list.
  it("shows the notice, the inspector and typing at 1440 and 390 px", { timeout: 600_000 }, async () => {
    for (const [width, height, colorScheme, locale] of [[1440, 900, "light", "en"], [1440, 900, "dark", "pl"], [390, 844, "light", "en"]] as const) {
      const phone = width < 1000;
      const label = `${width}-${locale}-${colorScheme}`;
      await inContext({ viewport: { width, height }, colorScheme, ...(phone && app.engine !== "firefox" ? { hasTouch: true } : {}) }, async (page) => {
        const open = async (document: Document): Promise<string> => {
          // The import is walked in English; the pictures are taken in the language of the list.
          if (page.url().startsWith(app.base)) await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "en"));
          // A phone shows no sidebar, so the file goes to the field itself.
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(document) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          const id = projectIdOf(page);
          await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
          if (document.script_fonts?.cjk) await fontsStored(page, [["ja", 400], ["ja", 700], ["ko", 400]]);
          await designPage(page, id);
          return id;
        };
        /** No control of the element stands off the screen. */
        const onScreen = async (selector: string): Promise<void> => {
          const off = await page.locator(selector).evaluateAll((elements, limit) => elements.map((element) => element.getBoundingClientRect()).filter((box) => box.width > 0 && (box.left < -0.5 || box.right > limit + 0.5)).length, width);
          expect(off, `${label}: ${selector}`).toBe(0);
        };

        await open(design(undefined));
        await notice(page).waitFor();
        await page.waitForTimeout(500);
        await onScreen('[data-testid="canvas-missing-glyphs"] button');
        // What is missing is read whole, not cut to a letter.
        expect(await notice(page).locator("p").first().evaluate((line) => line.scrollWidth - line.clientWidth), `${label}: the notice is not cut`).toBeLessThanOrEqual(0);
        await shot(page, `notice-${label}`);

        await open(design("ja"));
        await loading(page).waitFor({ state: "hidden" });
        if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
        await page.getByRole("tree").getByRole("treeitem", { name: /^Japanese,/ }).click();
        if (phone) {
          await page.keyboard.press("Escape");
          await page.locator(".lh-design-panel-controls button").nth(2).click();
        }
        const panel = phone ? page.getByRole("dialog") : page.locator("aside[data-panel=inspector]");
        const part = panel.locator("[data-text-paragraph-more]");
        await part.locator("summary").click();
        const language = part.getByLabel(locale === "pl" ? "Język znaków" : "Language of the letters");
        await language.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);
        await onScreen("[data-text-paragraph-more] select");
        await shot(page, `inspector-${label}`);
        if (phone) await page.keyboard.press("Escape");

        await page.getByRole("application").focus();
        await page.keyboard.press("Enter");
        const field = page.locator(".lh-canvas-inline-textarea");
        await field.waitFor();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.insertText("かなと漢字を入力しています。한글도 씁니다.");
        await page.waitForTimeout(800);
        await shot(page, `typing-${label}`);
      });
    }
  });
});
