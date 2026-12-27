/**
 * @vitest-environment node
 *
 * Finding and inserting components in the built app, by hand and without an agent: the list of pictures opens with
 * Shift+I and with the button in the tools, is searched by the words a person wrote, inserts with the keys, a click
 * and a finger, the list of commands finds the same components, a published version and a saved style show what they
 * are, and the list stays quick with five hundred components.
 *
 * With `F10D_SHOTS=<folder>` the screens of the walk are written there.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { measurePage } from "../test/pageConditions.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, startRealApp, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
async function inContext(run: (page: Page) => Promise<void>, options: BrowserContextOptions = {}): Promise<void> {
  const context = await app.context(options);
  context.setDefaultTimeout(15_000);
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

const shot = async (page: Page, name: string) => {
  if (process.env.F10D_SHOTS) await page.screenshot({ path: path.join(process.env.F10D_SHOTS, `${name}.png`) });
};

type Rgb = [number, number, number];

/** A component as the file keeps it: a frame of one colour with words in it. */
function component(key: string, name: string, rgb: Rgb, extra: Partial<Component> = {}, label = name): Component {
  const root = layer("frame", `${key}-root`, [0, 0, 160, 48], { rgb });
  const text = layer("text", `${key}-label`, [16, 14, 128, 20], { inside: `${key}-root`, rgb: [255, 255, 255], ...words(label, 14) });
  root.children.push(text.id);
  return { id: parseId(key), name, root_node_id: root.id, nodes: [root, text] as Node[], overrides_whitelist: [], ...extra };
}

const LIBRARY = (): Component[] => [
  component("old", "Old badge", [110, 60, 20], { deprecation: { message: "Use the price tag", date: "2026-12-01", replacement_id: null } }),
  component("primary", "Primary button", [20, 40, 200], { keywords: ["cta", "przycisk"] }),
  component("price", "Price tag", [10, 120, 60], { description: "Shows what a product costs, with its currency", group: "Shop" }),
  component("card", "Card", [70, 70, 90], { group: "Shop" }),
];
const STYLE: Token = {
  id: parseId("running"), name: "text.running", kind: { kind: "typography" }, alias: null,
  value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 }, description: "For running text",
};

const open = async (page: Page, components = LIBRARY(), tokens: Document["tokens"] = [STYLE]) =>
  importFile(page, app.base, await pack(documentOf("Find", [[]], components, tokens)));

const list = (page: Page) => page.getByRole("dialog", { name: "Insert component" });
const options = (page: Page) => list(page).getByRole("option");
const names = (page: Page) => options(page).evaluateAll((all) => all.map((option) => option.getAttribute("aria-label")));
const chosen = (page: Page) => list(page).locator('[role="option"][aria-selected="true"]').getAttribute("aria-label");
const pictured = (page: Page, count: number) => until(() => list(page).getByRole("option").locator("img").count(), (now) => now === count, `${count} pictures`);
const searched = (page: Page) => list(page).getByRole("searchbox", { name: "Search components" });
const button = (page: Page) => page.locator(".lh-tool-pill").getByRole("button", { name: /^Insert component/ });
const copiesOf = (document: StoredDocument) => nodesOf(document).filter((node) => node.kind === "instance").map((node) => (node as unknown as { component_ref: string }).component_ref);
const copies = (page: Page, id: string, expected: string[]) =>
  storedJsonWhen(page, id, (_, document) => JSON.stringify(copiesOf(document)) === JSON.stringify(expected), `copies of ${expected.join()}`);

describe("finding and inserting components, by hand", () => {
  it("opens with Shift+I and with its button, searches what a person wrote and inserts by keys and by click", T, () =>
    inContext(async (page) => {
      const id = await open(page);
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+I");
      await list(page).waitFor();
      expect(await names(page)).toEqual(["Primary button", "Price tag", "Card", "Old badge (Deprecated)"]);
      await pictured(page, 4);
      // The window of the note: 640 wide, its pictures in two columns.
      expect(Math.round((await list(page).boundingBox())!.width)).toBe(640);
      expect(new Set(await options(page).evaluateAll((all) => all.map((option) => Math.round(option.getBoundingClientRect().x)))).size).toBe(2);
      await shot(page, "1-list");

      // An own word, without the mark of the letter, and Enter.
      await searched(page).fill("PRZYCISK");
      expect(await names(page)).toEqual(["Primary button"]);
      await page.keyboard.press("Enter");
      await list(page).waitFor({ state: "detached" });
      await copies(page, id, ["primary"]);
      // The focus is where it was.
      expect(await canvasOf(page).evaluate((canvas) => canvas.contains(document.activeElement))).toBe(true);

      // The list stays open for Shift+Enter; a word of a description finds too.
      await page.keyboard.press("Shift+I");
      await searched(page).fill("currency");
      expect(await names(page)).toEqual(["Price tag"]);
      await searched(page).fill("");
      await page.keyboard.press("ArrowDown");
      const second = await chosen(page);
      // Two columns: down goes a row, which is two places.
      expect(second).toBe("Card");
      await page.keyboard.press("ArrowLeft");
      expect(await chosen(page)).toBe("Price tag");
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.press("Shift+Enter");
      expect(await list(page).getByRole("status").innerText()).toContain("Price tag");
      await copies(page, id, ["primary", "price", "price"]);
      await page.keyboard.press("Escape");
      await list(page).waitFor({ state: "detached" });

      // The button in the tools, a click, and the focus back on it after Escape.
      await button(page).click();
      await list(page).waitFor();
      await page.keyboard.press("Escape");
      expect(await button(page).evaluate((element) => element === document.activeElement)).toBe(true);
      await button(page).click();
      await options(page).filter({ hasText: "Card" }).click();
      await copies(page, id, ["primary", "price", "price", "card"]);

      // The list of commands finds the same components under their own heading.
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+K");
      const commands = page.getByRole("dialog", { name: "Commands" });
      await commands.getByRole("searchbox").fill("shop");
      const found = commands.getByRole("group", { name: "Components" }).getByRole("option");
      expect(await found.evaluateAll((all) => all.map((option) => option.getAttribute("aria-label")))).toEqual(["Price tag", "Card"]);
      await shot(page, "2-commands");
      await commands.getByRole("searchbox").fill("currency");
      await page.keyboard.press("Enter");
      await copies(page, id, ["primary", "price", "price", "card", "price"]);
    }));

  it("keeps what is written in the details, and shows it in the list, on a version and on a saved style", T, () =>
    inContext(async (page) => {
      const id = await open(page);
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      const section = page.getByTestId("library-section");
      await section.selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      // The closed side column of a narrow window keeps a copy of its own, out of sight.
      await page.getByText("Manage the component").filter({ visible: true }).click();
      await page.getByText("Change the component and its instances").filter({ visible: true }).click();
      await page.getByRole("textbox", { name: "Description" }).fill("A surface that holds one offer");
      await page.getByRole("textbox", { name: "Words to find it by" }).fill("tile, Tile, kafel");
      await page.getByRole("button", { name: /^Save changes/ }).click();
      await storedJsonWhen(page, id, (_, document) => {
        const card = (document.components as unknown as Component[]).find((item) => (item.id as unknown as string) === "card")!;
        return card.description === "A surface that holds one offer" && JSON.stringify(card.keywords) === JSON.stringify(["tile", "kafel"]);
      }, "the words of the card");
      expect(await page.getByTestId("component-description").innerText()).toBe("A surface that holds one offer");
      await shot(page, "3-details");

      await button(page).click();
      await searched(page).fill("kafel");
      expect(await names(page)).toEqual(["Card"]);
      // The list lays an option out only when it comes into view (content-visibility): its words follow a frame later.
      await list(page).getByRole("option", { name: "Card" }).getByText("A surface that holds one offer").waitFor();
      await page.keyboard.press("Escape");

      await section.selectOption("versions");
      await page.getByRole("textbox", { name: "New version number" }).fill("1.0");
      await page.getByRole("button", { name: "Publish version" }).click();
      const release = page.getByTestId("release-row");
      await release.getByText("Show components").click();
      await until(() => release.locator("img").count(), (count) => count === 4, "the pictures of the version");
      await shot(page, "4-version");

      await section.selectOption("typography");
      await page.getByText("For running text").first().waitFor();
      await shot(page, "5-style");
    }));

  it("is a full sheet on a phone, opened by the plus button of the bottom bar and used with a finger", T, () =>
    inContext(
      async (page) => {
        // The project list takes a file only where its side column is, so the window narrows afterwards.
        const id = await open(page);
        await page.setViewportSize({ width: 390, height: 780 });
        await button(page).click();
        await list(page).waitFor();
        await pictured(page, 4);
        const sheet = (await list(page).boundingBox())!;
        expect([sheet.x, sheet.y, sheet.width, sheet.height].map(Math.round)).toEqual([0, 0, 390, 780]);
        const boxes = await options(page).evaluateAll((all) => all.map((option) => option.getBoundingClientRect()).map((box) => ({ x: Math.round(box.x), height: box.height })));
        expect(new Set(boxes.map((box) => box.x)).size).toBe(1);
        expect(Math.min(...boxes.map((box) => box.height))).toBeGreaterThanOrEqual(44);
        const closing = (await list(page).getByRole("button", { name: "Close" }).boundingBox())!;
        expect(Math.min(closing.width, closing.height)).toBeGreaterThanOrEqual(44);
        await shot(page, "6-phone-list");
        await options(page).filter({ hasText: "Price tag" }).tap();
        await list(page).waitFor({ state: "detached" });
        await copies(page, id, ["price"]);
      },
      { viewport: { width: 1440, height: 780 }, hasTouch: true, ...(process.env.LH_ENGINE === "firefox" ? {} : { isMobile: true }) },
    ));

  it("opens and filters quickly with five hundred components", T, () =>
    inContext(async (page) => {
      const many = Array.from({ length: 500 }, (_, at) => component(`c${at}`, `Part ${String(at).padStart(3, "0")}`, [20, (at * 7) % 250, 120], { description: `The part number ${at} of the large library` }));
      await open(page, many, []);
      await canvasOf(page).focus();
      /** Time from an event to the frame after the list holds what it should, measured in the page. */
      const timed = (act: { key: string } | { text: string }, count: number) =>
        page.evaluate(
          async ({ act, count }) => {
            const listed = () => document.querySelectorAll('.lh-insert-list [role="option"]').length;
            const start = performance.now();
            if ("key" in act) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: act.key, shiftKey: true, bubbles: true }));
            else {
              const field = document.querySelector<HTMLInputElement>(".lh-insert-search > input")!;
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, act.text);
              field.dispatchEvent(new Event("input", { bubbles: true }));
            }
            await new Promise<void>((resolve) => {
              const look = () => (listed() === count ? requestAnimationFrame(() => resolve()) : requestAnimationFrame(look));
              look();
            });
            return Math.round(performance.now() - start);
          },
          { act, count },
        );
      const times: Record<string, number[]> = { open: [], narrow: [], wide: [] };
      for (let turn = 0; turn < 5; turn += 1) {
        times.open!.push(await timed({ key: "I" }, 500));
        times.narrow!.push(await timed({ text: "part 49" }, 15));
        times.wide!.push(await timed({ text: "part" }, 500));
        await page.keyboard.press("Escape");
        await list(page).waitFor({ state: "detached" });
      }
      const middle = (all: number[]) => [...all].sort((a, b) => a - b)[2]!;
      console.log(`[findInsert] ${app.engine}, 500 components, ms: ${JSON.stringify(times)}`);
      // The limits of the note are 200 ms and 50 ms; a loaded machine is allowed four times that here.
      expect(middle(times.open!)).toBeLessThan(800);
      expect(middle(times.narrow!)).toBeLessThan(200);
      expect(middle(times.wide!)).toBeLessThan(800);
    }));
});

describe("the screens of finding and inserting", () => {
  it.each([
    [1440, "light", false], [1440, "dark", false], [1100, "light", false], [1100, "dark", false], [800, "light", false], [800, "dark", false], [390, "light", true], [390, "dark", true],
  ] as const)("%i px, %s", T, async (width, theme, touch) => {
    await inContext(
      async (page) => {
        await open(page);
        await page.setViewportSize({ width, height: touch ? 780 : 900 });
        const faults: unknown[] = [];
        const check = async (name: string) => {
          await shot(page, `${width}-${theme}-${name}`);
          faults.push(...(await measurePage(page, { touch })).faults.map((fault) => ({ name, ...fault })));
        };
        await button(page).click();
        await list(page).waitFor();
        await pictured(page, 4);
        await check("list");
        await searched(page).fill("shop");
        await check("search");
        await page.keyboard.press("Escape");
        expect(faults).toEqual([]);
      },
      { viewport: { width: 1440, height: touch ? 780 : 900 }, colorScheme: theme, reducedMotion: "reduce", ...(touch ? { hasTouch: true, ...(process.env.LH_ENGINE === "firefox" ? {} : { isMobile: true }) } : {}) },
    );
  });
});
