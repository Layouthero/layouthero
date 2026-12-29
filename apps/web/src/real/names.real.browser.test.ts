/**
 * @vitest-environment node
 *
 * V5-F11, release 0.4.12: layers renamed by a rule across pages (A175), in the built app with its own storage, engine
 * and worker.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContextOptions, Page } from "playwright";
import { fromPalette } from "../test/designBarPage.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, startRealApp, storedJson, until, withScreen, type RealApp } from "../test/realApp.ts";
import { importDocument } from "../test/browserApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, ...(process.env.LH_ENGINE === "firefox" ? {} : { isMobile: true }) };

/** Set LH_SHOTS=<folder> to keep pictures of the steps. */
const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.LH_SHOTS) await page.screenshot({ path: path.join(process.env.LH_SHOTS, `${name}.png`) });
};

async function inContext(options: BrowserContextOptions, run: (page: Page) => Promise<void>): Promise<void> {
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

/** Two pages of cards; one is locked, and one has a name that keeps a bad pattern busy. */
function cards() {
  const card = (name: string, x: number, locked = false) => layer("rect", name, [x, 0, 100, 60], { rgb: [40, 90, 200], locked });
  return documentOf("Names walkthrough", [
    [card("Card 1", 0), card("Card 2", 120, true), card("Card 3", 240)],
    [card("Card 4", 0), card(`${"a".repeat(48)}!`, 120)],
  ]);
}

type Stored = Awaited<ReturnType<typeof storedJson>>["document"];
const stored = async (page: Page, project: string): Promise<Stored> => (await storedJson(page, project)).document;
const names = (document: Stored) => document.manifest.pages.map((item) => item.nodes.map((node) => node.name));
const storedWhen = (page: Page, project: string, ok: (document: Stored) => boolean, what: string) => until(() => stored(page, project), ok, what);
const content = (document: Stored) => ({ pages: document.manifest.pages, components: document.components, tokens: document.tokens });
const undo = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
};

describe("names in the built app", () => {
  it("renames by a regular expression on all pages, after showing every new name, and undoes it at once", T, () =>
    inContext({}, async (page) => {
      const project = await importFile(page, app.base, await pack(cards()));
      const before = await stored(page, project);
      await fromPalette(page, "Rename layers…");
      const dialog = page.getByRole("dialog", { name: "Rename layers" });
      await dialog.getByLabel("Rename by").selectOption("replace");
      await dialog.getByLabel("Find in names").fill("card (\\d)");
      await dialog.getByLabel("Replace with").fill("Tile $1");
      await dialog.getByLabel("Regular expression").check();
      await dialog.getByLabel("Scope").selectOption("file");
      const rows = dialog.getByRole("list", { name: "Name preview" }).getByRole("listitem");
      await until(() => rows.count(), (count) => count === 4, "four new names");
      expect((await rows.allInnerTexts()).map((text) => text.replaceAll("\n", " "))).toEqual([
        "Page 1 Card 1 → Tile 1", "Page 1 Card 2 → unchanged, the layer is locked", "Page 1 Card 3 → Tile 3", "Page 2 Card 4 → Tile 4",
      ]);
      await shot(page, "rename-regex-1440");
      expect(await stored(page, project)).toEqual(before);
      await dialog.getByRole("button", { name: "Apply rename" }).click();
      const renamed = await storedWhen(page, project, (document) => names(document)[0]![0] === "Tile 1", "new names");
      expect(names(renamed)).toEqual([["Tile 1", "Card 2", "Tile 3"], ["Tile 4", `${"a".repeat(48)}!`]]);
      await undo(page);
      const back = await storedWhen(page, project, (document) => names(document)[0]![0] === "Card 1", "old names");
      expect(content(back)).toEqual(content(before));
    }));

  it("stops a regular expression that does not end, and the editor stays usable", T, () =>
    inContext({}, async (page) => {
      // Safari's engine gives up on one such name by itself, after a while; many of them outlast the 2 s in every engine.
      const slow = cards();
      const [long] = slow.manifest.pages[1]!.nodes.slice(1);
      for (let index = 0; index < 2_000; index += 1) {
        const copy = { ...structuredClone(long!), id: { value: `long-${index}` }, name: `${long!.name}${index}` };
        slow.manifest.pages[1]!.nodes.push(copy);
        slow.manifest.pages[1]!.ordered_root_ids.push(copy.id);
      }
      await importFile(page, app.base, await pack(slow));
      await fromPalette(page, "Rename layers…");
      const dialog = page.getByRole("dialog", { name: "Rename layers" });
      await dialog.getByLabel("Rename by").selectOption("replace");
      await dialog.getByLabel("Regular expression").check();
      await dialog.getByLabel("Scope").selectOption("file");
      await dialog.getByLabel("Find in names").fill("^(a+)+$");
      await until(() => dialog.getByRole("status").innerText(), (text) => text.includes("takes too long and was stopped"), "the stop");
      expect(await dialog.getByRole("button", { name: "Apply rename" }).isDisabled()).toBe(true);
      await shot(page, "rename-slow-1440");
      await dialog.getByLabel("Find in names").fill("Card");
      await dialog.getByLabel("Replace with").fill("Tile");
      await until(() => dialog.getByRole("list", { name: "Name preview" }).getByRole("listitem").count(), (count) => count === 4, "names again");
    }));

  it("says that an expression was stopped, also where the browser gives up on it and answers that nothing matches", T, () =>
    inContext({}, async (page) => {
      const one = cards();
      one.manifest.pages[1]!.nodes[1]!.name = `${"a".repeat(48)}!x`;
      await importFile(page, app.base, await pack(one));
      await fromPalette(page, "Rename layers…");
      const dialog = page.getByRole("dialog", { name: "Rename layers" });
      await dialog.getByLabel("Rename by").selectOption("replace");
      await dialog.getByLabel("Regular expression").check();
      await dialog.getByLabel("Scope").selectOption("file");
      await dialog.getByLabel("Find in names").fill("(a+)+b|x");
      await until(() => dialog.getByRole("status").innerText(), (text) => text.includes("takes too long and was stopped"), "the stop");
      expect(await dialog.getByRole("button", { name: "Apply rename" }).isDisabled()).toBe(true);
    }));

  it("on a phone the rename window fits, with controls of 44 px", T, () =>
    inContext(PHONE, async (page) => {
      await importDocument(page, app.base, cards());
      await canvasOf(page).waitFor();
      const fits = async (name: string, picture: string) => {
        const dialog = page.getByRole("dialog", { name });
        await dialog.waitFor();
        await shot(page, picture);
        const frame = (await dialog.boundingBox())!;
        expect(frame.x).toBeGreaterThanOrEqual(0);
        expect(frame.x + frame.width).toBeLessThanOrEqual(390);
        const low = await dialog.locator("select, input:not([type=checkbox]), button, label:has(> input[type=checkbox]), summary").evaluateAll((all) =>
          all.flatMap((item) => {
            const { width, height } = item.getBoundingClientRect();
            return width > 0 && height < 43.5 ? [`${item.tagName} ${item.getAttribute("aria-label") ?? item.textContent} ${Math.round(height)}`] : [];
          }),
        );
        expect(low).toEqual([]);
        return dialog;
      };
      await fromPalette(page, "Rename layers…");
      const rename = await fits("Rename layers", "rename-390");
      await rename.getByLabel("Rename by").selectOption("replace");
      await rename.getByLabel("Find in names").fill("a");
      await fits("Rename layers", "rename-replace-390");
    }));

  it("renames 5,000 layers without a long wait", T, () =>
    inContext({}, async (page) => {
      const many = documentOf("Many", [Array.from({ length: 5000 }, (_, index) => layer("rect", `Row ${index}`, [(index % 100) * 12, Math.floor(index / 100) * 12, 10, 10], { rgb: [200, 30, 40] }))]);
      const project = await importFile(page, app.base, await pack(many));
      const timed = async (what: string, step: () => Promise<unknown>) => {
        const start = Date.now();
        await step();
        const ms = Date.now() - start;
        console.log(`5,000 layers, ${what}: ${ms} ms`);
        return ms;
      };
      const dialog = page.getByRole("dialog", { name: "Rename layers" });
      expect(await timed("open the rename window", async () => {
        await fromPalette(page, "Rename layers…");
        await dialog.getByLabel("Scope").selectOption("page");
        await dialog.getByRole("list", { name: "Name preview" }).waitFor();
      })).toBeLessThan(10_000);
      expect(await timed("rename", async () => {
        await dialog.getByRole("button", { name: "Apply rename" }).click();
        await dialog.waitFor({ state: "hidden" });
      })).toBeLessThan(15_000);
      await storedWhen(page, project, (document) => names(document)[0]![0] === "Card-01", "the names");
    }));
});
