/**
 * @vitest-environment node
 *
 * V5-F03, part 3: a line limit with its ellipsis and the two ways of wrapping, in the built app. The limit and
 * the wrapping are set in the inspector, for one layer and for two at once. The judge is the stored document, the
 * picture of Play, which is the drawing of the canvas, and the page the export wrote, at four widths. The page also
 * holds the other items of the card (justification, vertical alignment, list levels), so that the pictures at four
 * widths show the whole acceptance text.
 * `V5F03_WRITE=1` keeps the pictures and the markup tree.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import type { Document, Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";
import { endsInEllipsis, exportedPage, inkOf, playPicture, unmatched } from "../test/textWalk.ts";

const OUT = process.env.V5F03_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F03") : null;
const WIDTH = 480;
const LINE = 24;
// Play shrinks a frame that is higher than its window: the frame stays this high.
const HEIGHT = 900;
const STORY = "https://example.com/story";
const TERMS = "https://example.com/terms";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const ONE = "Read the whole story about the orchard, the old press, the cellar and all that happened there, then the terms";
/** Each layer: its id, its name, the text and what the file says about it before the inspector is used. */
const LAYERS: [string, string, string, object][] = [
  ["cut", "Cut", "The apples are washed in cold water, peeled with a small knife and sliced thinly before they go into the pan with butter and a little sugar, where they stay until soft and golden at the edges.", {}],
  ["one", "One", ONE, { line_limit: 1, runs: [{ start: 0, end: 4, link: STORY }, { start: ONE.indexOf("terms"), end: ONE.length, link: TERMS }] }],
  ["paras", "Paras", "Short first paragraph.\nThe second one is long enough to wrap in this box, so that the limit cuts it in the middle of its words.\nA third one nobody sees.", { paragraph_spacing: 8, line_limit: 3 }],
  [
    "list",
    "List",
    "Wash the apples\nPeel them with care and patience, one by one, until the basket by the door is empty again and the bowl is full\nSlice",
    { line_limit: 2, list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "number" })) },
  ],
  // Justified and cut: nothing may be written after the sign.
  [
    "even",
    "Even",
    "The juice is strained through a cloth, poured into clean bottles and left in the dark until the next morning comes, when it is tasted again.",
    { justify: true, line_limit: 2 },
  ],
  // The limit falls where an item ends, on a line that is nearly full.
  [
    "ends",
    "Ends",
    "Wash the apples\nPeel them with care and patience, one by one, until the basket by the door is empty again and the bowl is full\nSlice",
    { line_limit: 3, list_items: [0, 1, 2].map((paragraph) => ({ paragraph, kind: "number" })) },
  ],
  ["balanced", "Balanced", "Everything you need to know about pressing apples at home in autumn", { font_size: 24, line_height: 32 }],
  ["pretty", "Pretty", "Press the pulp slowly, then let the juice rest in a cold place for one whole night", {}],
  ["feed", "Feed", "One line and a line feed\n", { line_limit: 1 }],
  ["arabic", "Arabic", "اغسل التفاح جيدا بالماء البارد ثم قشره بالسكين الصغيرة وقطعه إلى شرائح رقيقة قبل وضعه في المقلاة مع الزبدة والقليل من السكر", { line_limit: 1 }],
  [
    "justified",
    "Justified",
    "The juice is strained through a cloth, poured into clean bottles and left in the dark until the next morning comes.",
    { justify: true, paragraph_indent: 24 },
  ],
  [
    "levels",
    "Levels",
    "Fruit\nApples\nPears\nBottles",
    { list_items: [0, 1, 1, 0].map((level, paragraph) => ({ paragraph, kind: "bullet", ...(level ? { level } : {}) })) },
  ],
  // In a box three lines high, held at its foot.
  ["bottom", "Bottom", "Set at the foot of its box", { vertical_align: "bottom" }],
  // Cut and placed by their alignment: the sign is at the end of the placed line.
  ["middle", "Middle", "Pressed in the morning, bottled at noon and kept in the cellar until the first cold days of winter arrive", { align: "center", line_limit: 1 }],
  ["edge", "Edge", "Each bottle carries the name of the tree, the day it was pressed and the name of the one who pressed it", { align: "right", line_limit: 1 }],
  // Last: an empty text takes a line on the canvas and none on a page, which would move what is under it.
  ["empty", "Empty", "", { line_limit: 1 }],
];
/** Lines each layer with a limit shows. */
const SHOWN: Record<string, number> = { cut: 2, one: 1, paras: 3, list: 2, even: 2, ends: 3, feed: 1, empty: 1, arabic: 1, middle: 1, edge: 1 };
/** Px the items of the lists stand in from the side of their box: 1.6 em of 16 px, the marker ending 0.4 em before. */
const INDENT = 25.6;
/** Px of the box that are not lines: the space between the two paragraphs that are shown. */
const BETWEEN: Record<string, number> = { paras: 8 };
const heightOf = (name: string) => SHOWN[name]! * LINE + (BETWEEN[name] ?? 0);

/** A white frame as wide as the window, its texts one under the other. */
function design(): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const frame = page.nodes.find((node) => node.kind === "frame")!;
  const pattern = page.nodes.find((node) => node.kind === "text")!;
  const nodes = LAYERS.map(([id, name, characters, fields]) =>
    Object.assign(structuredClone(pattern) as Node, {
      id: { value: id },
      name,
      paint: { kind: "solid", r: 20, g: 20, b: 30, a: 255 },
      geometry: { x: 0, y: 0, width: 440, height: id === "bottom" ? 3 * LINE : LINE, rotation: 0 },
      size_mode: ["fill", id === "bottom" ? "fixed" : "hug"],
      semantic_role: null,
      text: { characters, font_id: "inter-regular-4.0", font_size: 16, line_height: LINE, ...fields },
    }),
  );
  Object.assign(frame, {
    geometry: { x: 0, y: 0, width: WIDTH, height: HEIGHT, rotation: 0 },
    size_mode: ["fill", "hug"],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    layout: { kind: "column", gap: 8, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start" },
    children: nodes.map((node) => node.id),
  });
  page.nodes = [frame, ...nodes];
  page.ordered_root_ids = [frame.id];
  delete (page as { prototype?: unknown }).prototype;
  return document;
}

const storedNodes = async (page: Page, id: string) => nodesOf((await storedProject(page, id)).document);
const textOf = (nodes: StoredNode[], name: string) => (nodes.find((node) => node.name === name)?.text ?? {}) as Record<string, unknown>;
const inspector = (page: Page) => page.locator("aside[data-panel=inspector]");
async function openParagraph(page: Page): Promise<void> {
  const part = page.locator("[data-text-paragraph-more]");
  if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator("summary").click();
}

/** Where each text stands on the exported page, in its px. */
const boxesOf = (site: Page) =>
  site.evaluate(
    (ids) =>
      Object.fromEntries(
        ids.map((id) => {
          const { x, y, width, height } = document.querySelector(`.lh-id-${id}`)!.getBoundingClientRect();
          return [id, { x, y: y + window.scrollY, width, height }];
        }),
      ),
    LAYERS.map(([id]) => id),
  );

/** The elements of the page, indented, with their classes and what a reader of the markup needs. */
const markupTree = (site: Page) =>
  site.evaluate(() => {
    const lines: string[] = [];
    const walk = (element: Element, depth: number) => {
      const own = [...element.childNodes].filter((child) => child.nodeType === 3).map((child) => child.textContent).join("").trim();
      const attributes = ["class", "role", "start", "data-marker", "dir", "href"]
        .flatMap((name) => (element.hasAttribute(name) ? [` ${name}="${element.getAttribute(name)}"`] : []))
        .join("");
      lines.push(`${"  ".repeat(depth)}<${element.tagName.toLowerCase()}${attributes}>${own ? ` ${own.replaceAll("\u00a0", "&nbsp;")}` : ""}`);
      for (const child of element.children) walk(child, depth + 1);
    };
    for (const child of document.body.children) walk(child, 0);
    return lines.join("\n");
  });

/** The leftmost and rightmost ink of one line of a picture, or null without ink. */
async function sides(page: Page, png: Buffer, top: number): Promise<[number, number] | null> {
  const ink = await inkOf(page, png);
  let [left, right] = [WIDTH, -1];
  for (let y = Math.ceil(top); y < Math.floor(top + LINE); y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      if (!ink[y * WIDTH + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  return right < 0 ? null : [left, right];
}

describe("a line limit and the way lines wrap", () => {
  it("are set in the inspector, end with an ellipsis in the same place in Play and in the export, and hold at four widths", { timeout: 400_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(design()));

      // A limit for one layer, then the wrapping of one, then both for two layers at once.
      await select(page, "Cut");
      await openParagraph(page);
      // The box follows every change: the same letters in the same width were measured before, with another limit.
      for (const lines of [1, 2]) {
        await inspector(page).getByLabel("Line limit", { exact: true }).fill(String(lines));
        await inspector(page).getByLabel("Line limit", { exact: true }).press("Enter");
        await storedWhen(page, id, (nodes) => textOf(nodes, "Cut").line_limit === lines, `a limit of ${lines} lines`);
        await expect.poll(() => inspector(page).getByLabel("Height", { exact: true }).inputValue(), { message: `height with a limit of ${lines}` }).toBe(String(lines * LINE));
      }
      await select(page, "Balanced");
      await openParagraph(page);
      await inspector(page).getByLabel("Wrapping", { exact: true }).selectOption("balance");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Balanced").wrap === "balance", "balanced");
      await select(page, "Pretty", "Feed");
      await openParagraph(page);
      await inspector(page).getByLabel("Wrapping", { exact: true }).selectOption("pretty");
      await storedWhen(page, id, (nodes) => textOf(nodes, "Pretty").wrap === "pretty" && textOf(nodes, "Feed").wrap === "pretty", "two layers at once");

      // Nothing is lost by saving: the empty text and the letters past a limit are all there.
      await page.reload();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      // The engine draws every setting of these texts, so the canvas warns about none of them.
      expect((await page.getByTestId("canvas-notes").allTextContents()).join(" ")).not.toMatch(/UNSUPPORTED_FIELD|do not change the drawing/);
      const stored = await storedNodes(page, id);
      for (const [, name, characters] of LAYERS) expect(textOf(stored, name).characters, name).toBe(characters);

      // In Play the link that is shown can be pressed; the one past the limit is neither an area nor in the list.
      const picture = await playPicture(app, page, id);
      expect(await page.getByTestId("play-text-links").getByRole("link").evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual([STORY]);
      const list = page.getByTestId("play-list-toggle");
      expect(await list.locator(".lh-play-count").innerText()).toBe("1");
      await list.click();
      expect(await page.getByTestId("play-weblink-list").getByRole("link").allInnerTexts()).toEqual([STORY]);
      if (OUT) fs.writeFileSync(path.join(OUT, "part3-play.png"), picture);

      await exportedPage(app, page, id, { width: WIDTH, height: HEIGHT }, async (site) => {
        const boxes = await boxesOf(site);
        // "Feed" is in blocks since it wraps without a lone word: its line feed makes an empty paragraph.
        // An empty element is no line high on a page, with a limit or without one.
        for (const name of Object.keys(SHOWN)) expect(boxes[name]!.height, `${name}: height`).toBeCloseTo(name === "empty" ? 0 : heightOf(name), 0);
        const frame = (await site.locator(".lh-document > *").first().boundingBox())!;
        const height = Math.round(frame.height);
        const exported = await site.screenshot({ clip: { x: 0, y: 0, width: WIDTH, height } });
        if (OUT) fs.writeFileSync(path.join(OUT, "part3-export-html.png"), exported);
        for (const [name, lines] of Object.entries(SHOWN)) {
          if (name === "empty") continue;
          const box = boxes[name]!;
          const last = box.y - frame.y + (lines - 1) * LINE + (BETWEEN[name] ?? 0);
          const rows = [Math.floor(box.y - frame.y), Math.ceil(box.y - frame.y + box.height)] as const;
          // WebKit does not justify a limited text in the export: it would write past the ellipsis. There only the
          // end of the line is judged.
          const ragged = name === "even" && app.engine === "webkit";
          // A browser does not place a cut line that is centred or right-aligned to the pixel where the canvas
          // does: Chromium places it as if it had no ellipsis, Firefox cuts a letter more. Its end is judged below.
          const placed = name === "middle" || name === "edge";
          if (!ragged && !placed) {
            expect(await unmatched(page, picture, exported, WIDTH, rows), `${name}: ink of Play missing in the page`).toBeLessThan(0.1);
            expect(await unmatched(page, exported, picture, WIDTH, rows), `${name}: ink of the page missing in Play`).toBeLessThan(0.1);
          }
          // Both end in an ellipsis, on the left for text that runs from the right, with nothing after it.
          const line = [Math.round(last), Math.round(last) + LINE] as const;
          const side = name === "arabic" ? "left" : "right";
          expect(await endsInEllipsis(page, picture, WIDTH, line, side), `${name}: Play does not end in an ellipsis on the ${side}`).toBe(true);
          expect(await endsInEllipsis(page, exported, WIDTH, line, side), `${name}: the page does not end in an ellipsis on the ${side}`).toBe(true);
          if (name === "list" || name === "ends") {
            // The markers are the same, and nothing is written between them and their items.
            const left = Math.round(box.x - frame.x);
            const column = [left, left + Math.floor(INDENT) - 3] as const;
            expect(await unmatched(page, picture, exported, WIDTH, rows, column, 10), `${name}: markers of Play missing in the page`).toBeLessThan(0.1);
            expect(await unmatched(page, exported, picture, WIDTH, rows, column, 10), `${name}: markers of the page missing in Play`).toBeLessThan(0.1);
            const ink = await inkOf(page, exported);
            const between = ink.filter((dot, i) => {
              const [x, y] = [i % WIDTH, Math.floor(i / WIDTH)];
              return dot && y >= rows[0] && y < rows[1] && x >= left + Math.ceil(INDENT) - 5 && x < left + Math.floor(INDENT);
            });
            expect(between.length, `${name}: ink between the markers and their items`).toBe(0);
          }
          // The line with the ellipsis ends at the same place, within a short word.
          const [inPlay, inPage] = [await sides(page, picture, last), await sides(page, exported, last)];
          expect(inPlay, `${name}: no last line in Play`).not.toBeNull();
          expect(inPage, `${name}: no last line in the page`).not.toBeNull();
          if (ragged) continue;
          const end = name === "arabic" ? 0 : 1;
          expect(Math.abs(inPlay![end] - inPage![end]), `${name}: where the ellipsis ends, Play ${inPlay![end]}, page ${inPage![end]}`).toBeLessThan(28);
        }
      });

      for (const width of [390, 768, 1100, 1440]) {
        await exportedPage(app, page, id, { width, height: 700 }, async (site) => {
          const boxes = await boxesOf(site);
          for (const name of Object.keys(SHOWN)) expect(boxes[name]!.height, `${name} at ${width}`).toBeLessThanOrEqual(heightOf(name) + 0.5);
          for (const [name, box] of Object.entries(boxes)) expect(box.x + box.width, `${name} at ${width}: off the window`).toBeLessThanOrEqual(width + 0.5);
          expect(await site.evaluate(() => document.documentElement.scrollWidth), `scrolls sideways at ${width}`).toBeLessThanOrEqual(width);
          expect(await site.locator(".lh-id-list ol > li").count()).toBe(3);
          expect(await site.locator(".lh-id-ends ol > li").count()).toBe(3);
          expect(await site.locator(".lh-id-levels ul ul > li").count()).toBe(2);
          expect(await site.locator(".lh-id-justified").evaluate((element) => getComputedStyle(element.querySelector("p") ?? element).textAlign)).toBe("justify");
          // The words stand in the lowest line of their box.
          const foot = await site.locator(".lh-id-bottom").evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const [box, words] = [element.getBoundingClientRect(), range.getClientRects()];
            return box.bottom - words[words.length - 1]!.bottom;
          });
          expect(foot, `bottom at ${width}`).toBeLessThan(LINE / 2);
          if (OUT) {
            await site.screenshot({ path: path.join(OUT, `part3-export-${width}.png`), fullPage: true });
            if (width === 1440) fs.writeFileSync(path.join(OUT, "part3-export-tree.txt"), `${await markupTree(site)}\n`);
          }
        });
      }
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("show their fields at 1440, 1100 and 390 px, light and dark, without one off the screen", { timeout: 400_000 }, async () => {
    const problems: string[] = [];
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        try {
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(design()) });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
          await select(page, "One");
          if (phone) {
            await page.keyboard.press("Escape");
            await page.locator(".lh-design-panel-controls button").nth(2).click();
          }
          const panel = phone ? page.getByRole("dialog") : inspector(page);
          const part = panel.locator("[data-text-paragraph-more]");
          const fields = [part.getByLabel("Line limit", { exact: true }), part.getByLabel("Wrapping", { exact: true })];
          await fields[1]!.scrollIntoViewIfNeeded();
          for (const field of fields) {
            const box = (await field.boundingBox())!;
            if (box.x < 0 || box.x + box.width > width) problems.push(`${width} ${theme}: ${await field.getAttribute("aria-label")} is off the screen`);
            if (touch && box.height < 43.5) problems.push(`${width} ${theme}: a field is ${box.height} px high`);
          }
          if (OUT) await page.screenshot({ path: path.join(OUT, `part3-inspector-${width}-${theme}.png`) });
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
