/**
 * @vitest-environment node
 *
 * P0-B-01: text typed on the canvas must survive every way of leaving the editor. The built app in a real
 * Chromium, a mouse and a keyboard; the judge is the document in IndexedDB, not the text on the screen.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { NEEDS_DEVTOOLS, canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, projectIdOf, startRealApp, storedProject, tempDir, until, type RealApp } from "../test/realApp.ts";

const TYPED = "Zażółć gęślą jaźń 42";
const OUT = process.env.P0B01_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/P0-B-01") : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** A frame with three texts and a box, and a second page with a text of its own. */
function twoPages(): Document {
  const document = makeInspectDocument();
  const first = document.manifest.pages[0]!;
  // Only what is painted can be hit: white paper, dark letters.
  for (const node of first.nodes) node.paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
  for (const node of first.nodes) if (node.kind === "text") node.paint = { kind: "solid", r: 30, g: 30, b: 40, a: 255 };
  const text = first.nodes.find((node) => node.kind === "text")!;
  // Clear of the first two: the open editor is larger than its layer.
  first.nodes.find((node) => node.name === "Dziwne id")!.geometry.y = 150;
  const box = { ...structuredClone(text), id: parseId("box"), kind: "rect", name: "Panel", paint: { kind: "solid", r: 51, g: 102, b: 230, a: 255 }, geometry: { x: 40, y: 210, width: 200, height: 60, rotation: 0 } } as unknown as Node;
  delete (box as { text?: unknown }).text;
  first.nodes.push(box);
  first.nodes[0]!.children.push(box.id);
  const other = { ...structuredClone(text), id: parseId("other-page-text"), name: "Druga strona", parent_id: null, text: { ...text.text!, characters: "Nietykalny" } } as Node;
  document.manifest.pages.push({ ...structuredClone(first), id: parseId("page-2"), name: "Page 2", nodes: [other], ordered_root_ids: [other.id] });
  return document;
}

const editorOf = (page: Page) => page.locator(".lh-canvas-inline-textarea");
const row = (page: Page, name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) });
const selected = (page: Page) => page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) => items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!));
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
const redo = (page: Page) => page.keyboard.press("ControlOrMeta+Shift+z");

async function textsOf(page: Page, id = projectIdOf(page)): Promise<Record<string, string>> {
  const { document } = await storedProject(page, id);
  return Object.fromEntries(nodesOf(document).filter((node) => node.kind === "text").map((node) => [node.name, (node.text as { characters: string }).characters]));
}
const revisionOf = async (page: Page) => (await storedProject(page, projectIdOf(page))).document.manifest.revision;
const ORIGINAL = { Nagłówek: "Pierwszy", Podtytuł: "Drugi", "Dziwne id": "Trzeci", "Druga strona": "Nietykalny" };
const storedText = (page: Page, name: string, text: string) => until(() => textsOf(page), (all) => all[name] === text, `the stored text of ${name} is ${JSON.stringify(text)}`, 6_000);

/** Double-clicks the text on the canvas and types over it. */
async function typeInto(page: Page, at: [number, number], text: string): Promise<void> {
  await page.mouse.dblclick(...(await pointAt(page, ...at)));
  await editorOf(page).waitFor();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  expect(await editorOf(page).inputValue()).toBe(text);
}

const drawn = (page: Page) => page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();

async function opened(run: (page: Page, start: number, context: BrowserContext) => Promise<void>): Promise<void> {
  const context = await app.context();
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    await importFile(page, app.base, await pack(twoPages()));
    await drawn(page);
    expect(await textsOf(page)).toEqual(ORIGINAL);
    await run(page, await revisionOf(page), context);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

const HEADING: [number, number] = [60, 24];
const SUBTITLE: [number, number] = [60, 64];
const THIRD: [number, number] = [60, 162];
const PANEL: [number, number] = [140, 240];

/** Ways to leave: what the user presses with the mouse, and what that press must do at once. */
const LEAVE: Record<string, { go: (page: Page) => Promise<void>; then: (page: Page) => Promise<void> }> = {
  "the empty canvas": {
    go: async (page) => {
      const box = (await canvasOf(page).boundingBox())!;
      await page.mouse.click(box.x + box.width - 30, box.y + box.height - 60);
    },
    then: async (page) => void (await until(() => selected(page), (names) => names.length === 0, "nothing is selected")),
  },
  "another layer on the canvas": {
    go: async (page) => page.mouse.click(...(await pointAt(page, ...PANEL))),
    then: async (page) => void (await until(() => selected(page), (names) => names.join() === "Panel", "the clicked layer is selected")),
  },
  "a row of the layer tree": {
    go: async (page) => row(page, "Podtytuł").click(),
    then: async (page) => void (await until(() => selected(page), (names) => names.join() === "Podtytuł", "the clicked row is selected")),
  },
  "a field of the inspector": {
    go: async (page) => page.getByLabel("Name", { exact: true }).click(),
    then: async (page) => {
      const field = page.getByLabel("Name", { exact: true });
      await page.waitForTimeout(300);
      expect(await field.evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
      expect(await selected(page)).toEqual(["Nagłówek"]);
    },
  },
};

describe("P0-B-01 text on the canvas survives leaving the editor", () => {
  for (const [name, { go, then }] of Object.entries(LEAVE)) {
    it(`click on ${name}: one revision, the click works at once, undo, redo and reopening`, { timeout: 120_000 }, () =>
      opened(async (page, start) => {
        await typeInto(page, HEADING, TYPED);
        if (OUT) await page.screenshot({ path: path.join(OUT, `${name.replaceAll(" ", "-")}-1-typed.png`) });
        await go(page);
        await then(page);
        expect(await editorOf(page).count()).toBe(0);
        await storedText(page, "Nagłówek", TYPED);
        expect(await textsOf(page)).toEqual({ ...ORIGINAL, Nagłówek: TYPED });
        expect(await revisionOf(page)).toBe(start + 1);
        if (OUT) await page.screenshot({ path: path.join(OUT, `${name.replaceAll(" ", "-")}-2-left.png`) });

        await canvasOf(page).focus();
        await undo(page);
        await storedText(page, "Nagłówek", "Pierwszy");
        await redo(page);
        await storedText(page, "Nagłówek", TYPED);

        await page.reload();
        await canvasOf(page).waitFor();
        await row(page, "Nagłówek").click();
        await until(() => page.getByLabel("Text content", { exact: true }).inputValue(), (value) => value === TYPED, "the reopened project shows the text");
        if (OUT) await page.screenshot({ path: path.join(OUT, `${name.replaceAll(" ", "-")}-3-reopened.png`) });
        expect(await textsOf(page)).toEqual({ ...ORIGINAL, Nagłówek: TYPED });
      }));
  }

  it("Escape and an unchanged text write nothing; Ctrl/Cmd+Enter writes once; Enter is a new line", { timeout: 120_000 }, () =>
    opened(async (page, start) => {
      await typeInto(page, HEADING, "Porzucone");
      await page.keyboard.press("Escape");
      expect(await editorOf(page).count()).toBe(0);
      await page.mouse.dblclick(...(await pointAt(page, ...HEADING)));
      await editorOf(page).waitFor();
      await LEAVE["the empty canvas"]!.go(page);
      await until(() => editorOf(page).count(), (count) => count === 0, "the editor closed");
      await page.waitForTimeout(1_200);
      expect(await textsOf(page)).toEqual(ORIGINAL);
      expect(await revisionOf(page)).toBe(start);

      await typeInto(page, HEADING, "Jeden");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Dwa");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedText(page, "Nagłówek", "Jeden\nDwa");
      expect(await revisionOf(page)).toBe(start + 1);
    }));

  it("the buttons of the editor come by keyboard only: Cancel drops the text, Commit writes it once", { timeout: 120_000 }, () =>
    opened(async (page, start) => {
      const buttons = page.locator("[data-inline-editor] button");
      const height = () => buttons.locator("xpath=..").evaluate((row) => row.getBoundingClientRect().height);
      await typeInto(page, HEADING, "Porzucone");
      // The text is written on the canvas itself: no label, no handles, no size and no visible buttons.
      expect(await height()).toBeLessThanOrEqual(1);
      expect(await page.locator(".lh-canvas-selection .lh-canvas-handle, .lh-canvas-selection .lh-canvas-chip").count()).toBe(0);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      expect(await height()).toBeGreaterThan(20);
      await buttons.nth(1).click();
      expect(await editorOf(page).count()).toBe(0);
      await page.waitForTimeout(1_200);
      expect(await revisionOf(page)).toBe(start);
      await typeInto(page, HEADING, TYPED);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await storedText(page, "Nagłówek", TYPED);
      expect(await revisionOf(page)).toBe(start + 1);
    }));

  it("the last character counts, and a double click on the next text opens it straight away", { timeout: 120_000 }, () =>
    opened(async (page, start) => {
      const next = await pointAt(page, ...THIRD);
      await typeInto(page, HEADING, "Bez końc");
      await page.keyboard.press("a");
      await page.mouse.dblclick(...next);
      await until(() => page.locator("[data-inline-editor]").getAttribute("data-inline-editor-id", { timeout: 5_000 }), (id) => id === "text.a:b", "the next text is open");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("Drugi raz");
      await LEAVE["a row of the layer tree"]!.go(page);
      await storedText(page, "Dziwne id", "Drugi raz");
      expect(await textsOf(page)).toEqual({ ...ORIGINAL, Nagłówek: "Bez końca", "Dziwne id": "Drugi raz" });
      expect(await revisionOf(page)).toBe(start + 2);
    }));

  it("a press in the text after the style bar puts the caret where it is, with the size left in its field or not", { timeout: 120_000 }, () =>
    opened(async (page) => {
      const field = page.locator(".lh-canvas-inline-textarea");
      const written = () => field.evaluate((element) => (element as HTMLTextAreaElement).value ?? (element as HTMLElement).innerText);
      const size = page.locator(".lh-text-bar-size");
      /** Letters `from` to `to`, by keyboard from the start of the text. */
      const choose = async (from: number, to: number) => {
        // Home does not move the caret on a Mac.
        for (let left = 0; left < 16; left += 1) await page.keyboard.press("ArrowLeft");
        for (let at = 0; at < from; at += 1) await page.keyboard.press("ArrowRight");
        for (let at = from; at < to; at += 1) await page.keyboard.press("Shift+ArrowRight");
      };
      /** A press behind the last letter of the line. */
      const pressEnd = async () => {
        const box = (await field.boundingBox())!;
        await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
      };
      await typeInto(page, HEADING, "aa bb cc");
      // The first style of the text: it changes the field in the middle of the press.
      await choose(3, 5);
      await size.click();
      await size.fill("14");
      await pressEnd();
      await page.keyboard.type("X");
      await until(written, (text) => text === "aa bb ccX", "the letter stands at the end, after a size not confirmed");
      expect(await page.locator(".lh-canvas-inline-rich span").allInnerTexts()).toEqual(["bb"]);
      // The field shows styles already.
      for (const how of ["Enter", "nothing", "left"] as const) {
        const before = await written();
        await choose(0, 2);
        await size.click();
        if (how !== "nothing") await size.fill(how === "Enter" ? "16" : "18");
        if (how === "Enter") await size.press("Enter");
        await pressEnd();
        await page.keyboard.type("Y");
        await until(written, (text) => text === `${before}Y`, `the letter stands at the end (${how})`);
        expect(await page.locator(".lh-canvas-inline-rich [data-marked]").count(), "nothing is shown as selected").toBe(0);
      }
      // By keyboard the selection is where it was left.
      await choose(0, 2);
      await size.click();
      // `field.focus()` of Playwright leaves the editor first.
      await field.evaluate((element) => (element as HTMLElement).focus());
      await page.keyboard.type("Z");
      await until(written, (text) => text === "Z bb ccXYYY", "what was selected is written over");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedText(page, "Nagłówek", "Z bb ccXYYY");
    }));

  it("a change of the page and of the stage keep the text in its own layer", { timeout: 120_000 }, () =>
    opened(async (page, start) => {
      await typeInto(page, HEADING, TYPED);
      await page.locator(".lh-page-tab", { hasText: "Page 2" }).click();
      await until(async () => row(page, "Druga strona").count(), (count) => count === 1, "the second page is open");
      await storedText(page, "Nagłówek", TYPED);
      expect(await textsOf(page)).toEqual({ ...ORIGINAL, Nagłówek: TYPED });
      expect(await revisionOf(page)).toBe(start + 1);

      await typeInto(page, HEADING, "Druga po zmianie");
      await page.getByRole("link", { name: /Review/ }).first().click();
      await page.waitForURL(/\/review/);
      await storedText(page, "Druga strona", "Druga po zmianie");
      expect(await textsOf(page)).toEqual({ ...ORIGINAL, Nagłówek: TYPED, "Druga strona": "Druga po zmianie" });

      await page.goBack();
      await canvasOf(page).waitFor();
      await page.locator(".lh-page-tab", { hasText: "Page 1" }).click();
      await row(page, "Podtytuł").waitFor();
      await typeInto(page, SUBTITLE, "Wstecz");
      await page.evaluate(() => history.back());
      await until(async () => (await canvasOf(page).count()) === 0 || (await row(page, "Podtytuł").count()) === 0, Boolean, "the browser went back");
      await storedText(page, "Podtytuł", "Wstecz");
    }));

  it("an unfinished composition is kept as it stands", { timeout: 120_000 }, ({ skip }) => {
    skip(app.engine !== "chromium", NEEDS_DEVTOOLS);
    return opened(async (page, start, context) => {
      const cdp = await context.newCDPSession(page);
      await typeInto(page, HEADING, "日");
      await cdp.send("Input.imeSetComposition", { text: "ほん", selectionStart: 2, selectionEnd: 2 });
      expect(await editorOf(page).inputValue()).toBe("日ほん");
      await LEAVE["the empty canvas"]!.go(page);
      await storedText(page, "Nagłówek", "日ほん");
      expect(await revisionOf(page)).toBe(start + 1);

      await typeInto(page, SUBTITLE, "é");
      await cdp.send("Input.imeSetComposition", { text: "ñ", selectionStart: 1, selectionEnd: 1 });
      await row(page, "Panel").click();
      await until(() => selected(page), (names) => names.join() === "Panel", "the clicked row is selected");
      await storedText(page, "Podtytuł", "éñ");
      expect(await revisionOf(page)).toBe(start + 2);
    });
  });

  it("a new text layer keeps what was typed into it", { timeout: 120_000 }, () =>
    opened(async (page) => {
      await canvasOf(page).focus();
      await page.keyboard.press("t");
      const from = await pointAt(page, 262, 20);
      const to = await pointAt(page, 390, 90);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(...to, { steps: 5 });
      await page.mouse.up();
      await editorOf(page).waitFor();
      await page.keyboard.type(TYPED);
      await row(page, "Panel").click();
      const written = await until(() => textsOf(page), (texts) => Object.values(texts).includes(TYPED), "the new text is stored");
      const name = Object.keys(written).find((key) => written[key] === TYPED);
      expect(await textsOf(page)).toEqual({ ...ORIGINAL, [name!]: TYPED });
    }));

  it("the field of the inspector follows the words while they are written, in a new layer and in an old one", { timeout: 120_000 }, () =>
    opened(async (page) => {
      const field = page.locator("aside[data-panel=inspector] .lh-inspector-textarea");
      const slowly = async (words: string) => {
        // Faster than the panel is drawn again, and without a rest at the end.
        for (const letter of words) await page.keyboard.type(letter, { delay: 60 });
        return field.inputValue();
      };
      await typeInto(page, HEADING, "Z");
      const old = await slowly("obacz nową kolekcję jesienną");
      expect("Zobacz nową kolekcję jesienną".startsWith(old) && old.length > 15, old).toBe(true);
      await until(() => field.inputValue(), (text) => text === "Zobacz nową kolekcję jesienną", "the whole text");
      await page.keyboard.press("Escape");
      await until(() => field.inputValue(), (text) => text === ORIGINAL.Nagłówek, "given up, the old words are back");

      await canvasOf(page).focus();
      await page.keyboard.press("t");
      await page.mouse.click(...(await pointAt(page, 262, 20)));
      await editorOf(page).waitFor();
      const fresh = await slowly("Napisane na nowej warstwie");
      expect("Napisane na nowej warstwie".startsWith(fresh) && fresh.length > 12, fresh).toBe(true);
    }));

  it("the editor writes with the letters of the canvas: the text keeps its width when the editing ends", { timeout: 120_000 }, () =>
    opened(async (page) => {
      await canvasOf(page).focus();
      await page.keyboard.press("t");
      await page.mouse.click(...(await pointAt(page, 262, 20)));
      await editorOf(page).waitFor();
      await page.keyboard.type("Hamburgefonstiv AVATAR 1234567890");
      await until(() => page.evaluate(() => document.fonts.check('16px "LayoutHero Inter"')), Boolean, "the face of the engine is loaded");
      const written = await editorOf(page).evaluate((area: HTMLTextAreaElement) => {
        const context = document.createElement("canvas").getContext("2d")!;
        const { fontFamily, fontSize } = getComputedStyle(area);
        context.font = `100px ${fontFamily}`;
        return { width: context.measureText(area.value).width / 100, drawn: area.getBoundingClientRect().width / parseFloat(fontSize) };
      });
      await page.keyboard.press("ControlOrMeta+Enter");
      const node = await until(
        async () => nodesOf((await storedProject(page, projectIdOf(page))).document).find((item) => item.text?.characters.startsWith("Hamburg")),
        (item) => item !== undefined,
        "the new text is stored",
      );
      await drawn(page);
      const [, , width] = (await page.locator("[data-selection-bounds]").first().getAttribute("data-selection-bounds"))!.split(",").map(Number);
      const engine = width! / node!.text!.font_size;
      // In multiples of the font size; a system font is off by 0.5 and more here.
      expect(Math.abs(written.width - engine)).toBeLessThan(0.08);
      expect(Math.abs(written.drawn - engine)).toBeLessThan(0.15);
    }));

  it("on a phone the notes about the canvas make room for the text field and its buttons", { timeout: 120_000 }, () =>
    opened(async (page) => {
      const document = documentOf("Phone", [[
        layer("frame", "Card", [0, 0, 360, 300], { rgb: [255, 255, 255] }),
        // Inter has no Arabic letters: the canvas has a note about them.
        layer("text", "Greeting", [20, 120, 320, 100], { inside: "Card", rgb: [20, 20, 30], ...words("مرحبا Abc", 24) }),
      ]]);
      await importFile(page, app.base, await pack(document));
      await row(page, "Greeting").click();
      await page.setViewportSize({ width: 390, height: 844 });
      const notes = page.getByTestId("canvas-notes");
      await notes.waitFor();
      await canvasOf(page).focus();
      await page.keyboard.press("Enter");
      await editorOf(page).waitFor();
      expect(await notes.isVisible()).toBe(false);
      await page.keyboard.press("Escape");
      await editorOf(page).waitFor({ state: "detached" });
      await notes.waitFor();
    }));

  it("closing the browser in the middle of typing: the next start still has the text", { timeout: 180_000 }, async () => {
    const dir = tempDir("p0b01");
    try {
      let context = await app.profile(dir);
      let page = context.pages()[0] ?? (await context.newPage());
      const id = await importFile(page, app.base, await pack(twoPages()));
      const address = page.url();
      await drawn(page);
      await typeInto(page, HEADING, TYPED);
      await LEAVE["the empty canvas"]!.go(page);
      await storedText(page, "Nagłówek", TYPED);
      await typeInto(page, SUBTITLE, "W trakcie pisania");
      await page.goto("about:blank").catch(() => undefined);
      await context.close();

      context = await app.profile(dir);
      page = context.pages()[0] ?? (await context.newPage());
      await page.goto(address);
      const restore = page.getByRole("button", { name: /Restore/i });
      await Promise.race([canvasOf(page).waitFor(), restore.first().waitFor()]);
      if ((await restore.count()) > 0) await restore.first().click();
      await canvasOf(page).waitFor();
      await until(() => textsOf(page, id), (all) => all["Podtytuł"] === "W trakcie pisania" && all["Nagłówek"] === TYPED, "both texts after a restart");
      await context.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
