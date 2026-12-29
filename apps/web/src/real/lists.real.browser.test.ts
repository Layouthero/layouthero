/**
 * @vitest-environment node
 *
 * V5-F03, part 2: lists in the built app. A list is made in the inspector and on the canvas, and the editor,
 * Play and the exported page put its letters and markers at the same place. The judge is the stored document, the
 * picture of Play and the page the export wrote. `V5F03_WRITE=1` keeps the pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Document, Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { cutOffByNextPage, importFile, nodesOf, pack, pointAt, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { exportedPage, playPicture, unmatched, wordBoxes } from "../test/textWalk.ts";

const OUT = process.env.V5F03_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F03") : null;
const WIDTH = 480;
const HEIGHT = 560;
const ARABIC = "اغسل التفاح جيدا\nقشره بالسكين\nقطعه إلى شرائح";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** One white frame with four texts: steps, notes, a text with hanging bullets and an Arabic one. */
function design(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const [frame, first, second] = [page.nodes.find((node) => node.kind === "frame")!, ...page.nodes.filter((node) => node.kind === "text")] as Node[];
  const dark = { kind: "solid" as const, r: 20, g: 20, b: 30, a: 255 };
  Object.assign(frame!, { geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 }, layout: { kind: "none" } });
  const text = (node: Node, id: string | null, name: string, box: [number, number, number, number], fields: object) => {
    if (id) node.id = { value: id };
    return Object.assign(node, {
      name,
      paint: dark,
      geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 },
      size_mode: ["fixed", "fixed"],
      semantic_role: null,
      text: { font_id: "inter-regular-4.0", font_size: 16, line_height: 24, ...fields },
    });
  };
  const hung = structuredClone(second!);
  const arabic = structuredClone(second!);
  text(first!, null, "Steps", [20, 16, 280, 210], {
    characters: "Wash the apples in cold water\nPeel them\nwith a small knife, slowly and with care for your fingers\nSlice",
  });
  text(second!, null, "Notes", [20, 240, 280, 130], { characters: "Intro" });
  text(hung, "v5f03-hung", "Hung", [56, 380, 200, 60], {
    characters: "Hung outside\nthe box",
    list_items: [{ paragraph: 0, kind: "bullet" }, { paragraph: 1, kind: "bullet" }],
    hanging_bullets: true,
  });
  text(arabic, "v5f03-arabic", "Arabic", [20, 450, 440, 90], {
    characters: ARABIC,
    list_items: [{ paragraph: 0, kind: "number" }, { paragraph: 1, kind: "bullet", level: 1 }, { paragraph: 2, kind: "number" }],
  });
  const all = [first!, second!, hung, arabic];
  frame!.children = all.map((node) => node.id);
  page.nodes = [frame!, ...all];
  page.ordered_root_ids = [frame!.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

/** The elements of every list of the page, indented, with what a reader of the markup needs. */
const listTrees = (site: Page) =>
  site.evaluate(() => {
    const lines: string[] = [];
    const walk = (element: Element, depth: number) => {
      const start = element.getAttribute("start");
      const marker = element.getAttribute("data-marker");
      const own = [...element.childNodes].filter((child) => child.nodeType === 3).map((child) => child.textContent).join("").trim();
      const attributes = `${element.getAttribute("role") ? ` role="${element.getAttribute("role")}"` : ""}${start ? ` start="${start}"` : ""}${marker !== null ? ` data-marker="${marker}"` : ""}`;
      lines.push(`${"  ".repeat(depth)}<${element.tagName.toLowerCase()}${attributes}>${own ? ` ${own}` : ""}`);
      for (const child of element.children) walk(child, depth + 1);
    };
    for (const list of document.querySelectorAll("ul, ol")) if (!list.parentElement!.closest("ul, ol")) walk(list, 0);
    return lines.join("\n");
  });

const storedNodes = async (page: Page, id: string) => nodesOf((await storedProject(page, id)).document);
const textOf = (nodes: StoredNode[], name: string) => (nodes.find((node) => node.name === name)?.text ?? {}) as Record<string, unknown>;
const itemsOf = (nodes: StoredNode[], name: string) => (textOf(nodes, name).list_items ?? []) as Record<string, unknown>[];
const editorOf = (page: Page) => page.locator(".lh-canvas-inline-textarea");
const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");
const bar = (page: Page) => page.locator("[data-text-style-bar]");
async function openEditor(page: Page, name: string): Promise<void> {
  await select(page, name);
  await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
  await page.keyboard.press("Enter");
  await editorOf(page).waitFor();
}
async function openParagraph(page: Page): Promise<void> {
  const part = page.locator("[data-text-paragraph-more]");
  if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator("summary").click();
}
async function fill(page: Page, label: string, value: string): Promise<void> {
  await inspector(page).getByLabel(label, { exact: true }).fill(value);
  await inspector(page).getByLabel(label, { exact: true }).press("Enter");
}
/** The caret at the end of the last line of the text being written. */
async function toEnd(page: Page): Promise<void> {
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
}

describe("lists of a text", () => {
  it("are made in the inspector and on the canvas, keep empty items and look the same in the editor, in Play and in the export", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(design()));

      // The whole layer a numbered list, from 9, with its own sign after the number and space between items.
      await select(page, "Steps");
      await openParagraph(page);
      await inspector(page).getByRole("radio", { name: "Numbered" }).click();
      await fill(page, "Start at", "9");
      await fill(page, "After number", ")");
      await fill(page, "Space between items", "6");
      await storedWhen(page, id, (nodes) => itemsOf(nodes, "Steps").length === 4 && itemsOf(nodes, "Steps").every((item) => item.kind === "number" && item.start === 9 && item.suffix === ")"), "a numbered list");
      // Each field is a change of its own, saved a moment later than the one before.
      await storedWhen(page, id, (nodes) => textOf(nodes, "Steps").list_spacing === 6, "the space between items");

      // The third line a level deeper with Tab, then a bullet with the bar over the text.
      await openEditor(page, "Steps");
      await page.keyboard.press("ControlOrMeta+a");
      for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Tab");
      // Within one line: macOS takes Shift+End to the end of the whole text.
      for (let i = 0; i < 4; i += 1) await page.keyboard.press("Shift+ArrowRight");
      await bar(page).getByRole("button", { name: "Bulleted" }).click();
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (nodes) => itemsOf(nodes, "Steps")[2]?.kind === "bullet" && itemsOf(nodes, "Steps")[2]?.level === 1, "a bullet one level down");

      // An empty item at the end stays after a reload.
      await openEditor(page, "Steps");
      await toEnd(page);
      await page.keyboard.press("Enter");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (nodes) => String(textOf(nodes, "Steps").characters).endsWith("Slice\n") && itemsOf(nodes, "Steps").length === 5, "an empty item");
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      const reloaded = await storedNodes(page, id);
      expect(itemsOf(reloaded, "Steps")[4]).toEqual({ paragraph: 4, kind: "number", start: 9, suffix: ")" });

      // "- " starts a list, Enter twice leaves it; "1. " undone gives the letters back.
      await openEditor(page, "Notes");
      await toEnd(page);
      await page.keyboard.press("Enter");
      await page.keyboard.type("- First");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await page.keyboard.type("1. ");
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.type("kept");
      await page.keyboard.press("ControlOrMeta+Enter");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Notes").characters === "Intro\nFirst\n1. kept", "the signs of the undone list are letters");
      expect(itemsOf(await storedNodes(page, id), "Notes")).toEqual([{ paragraph: 1, kind: "bullet" }]);

      // Where the editor writes words, in the px of the document. A layer with hanging bullets too.
      const measured: Record<string, { x: number; y: number; width: number; height: number }[]> = {};
      const words: Record<string, string[]> = { Steps: ["Wash", "Peel", "knife,", "fingers", "Slice"], Hung: ["Hung", "box"], Notes: ["Intro", "First", "kept"], Arabic: ["اغسل", "بالسكين", "شرائح"] };
      // At 100% a line is a whole number of px. At other zooms WebKit cuts the editor's line height to whole px.
      const zoomNow = async () => Number((await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').getAttribute("data-camera"))!.split(",")[2]);
      for (let i = 0; i < 4 && (await zoomNow()) > 1.001; i += 1) await page.getByRole("button", { name: "Zoom out" }).click();
      expect(await zoomNow()).toBe(1);
      for (const [name, wanted] of Object.entries(words)) {
        await openEditor(page, name);
        await page.evaluate(() => document.fonts.ready);
        const [originX, originY] = await pointAt(page, 0, 0);
        const zoom = await zoomNow();
        const boxes = await wordBoxes(page, ".lh-canvas-inline-textarea", wanted);
        measured[name] = boxes.map((box) => ({ x: (box.x - originX) / zoom, y: (box.y + box.height / 2 - originY) / zoom, width: box.width / zoom, height: box.height / zoom }));
        if (OUT && name === "Steps") {
          await page.keyboard.press("ControlOrMeta+a");
          await page.screenshot({ path: path.join(OUT, "part2-editor-1440.png") });
        }
        await page.keyboard.press("Escape");
      }

      const picture = await playPicture(app, page, id);
      if (OUT) fs.writeFileSync(path.join(OUT, "part2-play.png"), picture);

      await exportedPage(app, page, id, { width: WIDTH, height: HEIGHT }, async (site) => {
        const tree = await listTrees(site);
        if (OUT) fs.writeFileSync(path.join(OUT, "part2-export-tree.txt"), `${tree}\n`);
        // Real lists: the numbers from 9, the bullet list inside the second item, an empty last item.
        expect(await site.locator('ol[start="9"][role="list"]').count()).toBe(1);
        expect(await site.locator('ol[start="9"] > li > ul > li').count()).toBe(1);
        expect(await site.locator('ol[start="9"] > li').count()).toBe(4);
        expect(await site.locator('ol[start="9"] > li').last().innerHTML()).toBe("<br>");
        expect(await site.locator('ol[start="9"] > li').first().getAttribute("data-marker")).toBe("9)");

        const frame = (await site.locator(".lh-document > *").first().boundingBox())!;
        for (const [name, wanted] of Object.entries(words)) {
          const inPage = await wordBoxes(site, "body", wanted);
          wanted.forEach((word, index) => {
            expect(Math.abs(measured[name]![index]!.x - (inPage[index]!.x - frame.x)), `${name} ${word}: x`).toBeLessThan(2.5);
            expect(Math.abs(measured[name]![index]!.y - (inPage[index]!.y + inPage[index]!.height / 2 - frame.y)), `${name} ${word}: y`).toBeLessThan(3);
          });
        }

        const exported = await site.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT } });
        if (OUT) fs.writeFileSync(path.join(OUT, "part2-export-html.png"), exported);
        for (const [name, rows] of [["Steps", [0, 232]], ["Notes", [236, 374]], ["Hung", [376, 444]], ["Arabic", [446, HEIGHT]]] as const) {
          expect(await unmatched(page, picture, exported, WIDTH, rows), `${name}: ink of Play missing in the page`).toBeLessThan(0.08);
          expect(await unmatched(page, exported, picture, WIDTH, rows), `${name}: ink of the page missing in Play`).toBeLessThan(0.08);
        }
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("show their controls at 1440, 1100 and 390 px, light and dark, without one off the screen", { timeout: 400_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        const measure = async (selector: ReturnType<Page["locator"]>, where: string, more = 3) => {
          const rects = await selector.evaluateAll((elements) =>
            elements.map((element) => {
              const box = (element.closest("label") ?? element).getBoundingClientRect();
              return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: box.left, right: box.right, height: box.height };
            }),
          );
          expect(rects.length).toBeGreaterThan(more);
          for (const rect of rects) {
            if (rect.height === 0) continue;
            if (rect.left < 0 || rect.right > width) problems.push(`${width} ${theme} ${where}: ${rect.name} is off the screen`);
            if (touch && rect.height < 43.5) problems.push(`${width} ${theme} ${where}: ${rect.name} is ${rect.height} px high`);
          }
        };
        try {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(design()) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "Arabic");
          if (phone) {
            await page.keyboard.press("Escape");
            await page.locator(".lh-design-panel-controls button").nth(2).click();
          }
          const panel = phone ? page.getByRole("dialog") : inspector(page);
          const part = panel.locator("[data-text-paragraph-more]");
          await part.getByLabel("Start at", { exact: true }).waitFor();
          await part.getByLabel("Hanging bullets").scrollIntoViewIfNeeded();
          await measure(part.locator(":is(summary, input, button)"), "inspector");
          if (OUT) await page.screenshot({ path: path.join(OUT, `part2-inspector-${width}-${theme}.png`) });
          if (phone) await page.keyboard.press("Escape");

          // The bar over the text, with every letter selected.
          await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
          await page.keyboard.press("Enter");
          await editorOf(page).waitFor();
          await page.keyboard.press("ControlOrMeta+a");
          await bar(page).waitFor();
          if (!touch) await measure(bar(page).locator("button, select, input"), "bar");
          else {
            // With a finger the controls are one row that scrolls sideways, and the text stays in sight.
            const controls = bar(page).locator("button, select, input");
            for (let at = 0; at < (await controls.count()); at += 1) {
              await controls.nth(at).scrollIntoViewIfNeeded();
              await measure(controls.nth(at), "bar", 0);
            }
            const [barBox, textBox] = [(await bar(page).boundingBox())!, (await editorOf(page).boundingBox())!];
            if (barBox.x < 0 || barBox.x + barBox.width > width) problems.push(`${width} ${theme}: the bar is off the screen`);
            if (barBox.height > 112) problems.push(`${width} ${theme}: the bar is ${barBox.height} px high`);
            if (barBox.y < textBox.y + textBox.height && textBox.y < barBox.y + barBox.height) problems.push(`${width} ${theme}: the bar covers the text`);
            await controls.first().scrollIntoViewIfNeeded();
          }
          if (OUT) await page.screenshot({ path: path.join(OUT, `part2-bar-${width}-${theme}.png`) });
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
