/**
 * @vitest-environment node
 *
 * The way into the app, on the built app: the form of a new project (P2-B-10).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { canvasOf, close, coloursOf, nodesOf, projectIdOf, saved, startRealApp, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function at(path: string, run: (page: Page) => Promise<void>, viewport = { width: 1440, height: 900 }): Promise<void> {
  const context = await app.context({ viewport });
  const page = await context.newPage();
  try {
    await page.goto(`${app.base}${path}`);
    await run(page);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

describe("P2-B-10 on the built app", () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 700 }]) {
    it(`a new project at ${viewport.width}x${viewport.height}: type a name, press Enter; the button is always in view; an empty name is explained`, { timeout: 90_000 }, async () => {
      await at("/projects/new", async (page) => {
        const name = page.getByLabel("Project name");
        const create = page.getByRole("button", { name: /Create (empty )?project/i });
        await create.waitFor();
        expect(await name.evaluate((field) => field === document.activeElement)).toBe(true);
        const inView = () => create.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return box.bottom <= innerHeight && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        });
        expect(await inView()).toBe(true);
        // A new project has a name at once, selected, so the first letter typed replaces it.
        expect(await name.inputValue()).toBe("New project");
        await page.keyboard.press("Backspace");
        await create.click();
        expect(await page.getByRole("alert").filter({ hasText: "needs a name" }).isVisible()).toBe(true);
        expect(new URL(page.url()).pathname).toBe("/projects/new");
        expect(await name.evaluate((field) => field === document.activeElement)).toBe(true);
        await page.keyboard.type("Shop");
        expect(await page.getByRole("alert").filter({ hasText: "needs a name" }).count()).toBe(0);
        await page.keyboard.press("Enter");
        await page.waitForURL(/\/design\//);
        await canvasOf(page).waitFor();
      }, viewport);
    });
  }
});

describe("P2-B-03 on the built app", () => {
  const EXAMPLES = [
    { id: "example-landing", name: "Pottery studio page", frames: 2, headline: "Tableware made\nfor every day" },
    { id: "example-dashboard", name: "Sales dashboard", frames: 1, headline: "Good morning, here is your week" },
    { id: "example-mobile", name: "Trail app", frames: 3, headline: "Where to today?" },
    { id: "example-first", name: "Forma: first exercise", frames: 1, headline: "Objects that change a room" },
  ];
  const card = (page: Page, id: string) => page.getByTestId(`starter-option-${id}`);
  const start = async (page: Page, id: string) => {
    await card(page, id).click();
    await page.getByRole("button", { name: /Create (empty )?project/i }).click();
    await page.waitForURL(/\/design\//);
    await canvasOf(page).waitFor();
    await saved(page);
    return projectIdOf(page);
  };

  it("every example shows a picture of its first page, drawn by the app", { timeout: 90_000 }, async () => {
    await at("/projects/new", async (page) => {
      for (const { id, name } of EXAMPLES) {
        const picture = card(page, id).locator("img");
        await picture.waitFor();
        expect(await card(page, id).locator("strong").innerText()).toBe(name);
        const size = await picture.evaluate((img: HTMLImageElement) => img.decode().then(() => [img.naturalWidth, img.naturalHeight]));
        expect(Math.max(...size)).toBeGreaterThanOrEqual(740);
      }
      // The drawing of the pottery page is in its picture: the terracotta vessel, not a grey box.
      const png = Buffer.from((await card(page, "example-landing").locator("img").getAttribute("src"))!.split(",")[1]!, "base64");
      expect(close((await coloursOf(page, png, [[900, 480]]))[0]!, [0x8f, 0x3f, 0x22], 6)).toBe(true);
    });
  });

  for (const { id, name, frames, headline } of EXAMPLES) {
    it(`${name}: opens as an own project; its heading can be rewritten and the change undone`, { timeout: 120_000 }, async () => {
      await at("/projects/new", async (page) => {
        const project = await start(page, id);
        const heading = async () => nodesOf((await storedProject(page, project)).document).find((node) => node.semantic_role === "heading")!;
        const { document } = await storedProject(page, project);
        expect(document.manifest.title).toBe(name);
        expect(nodesOf(document).filter((node) => !node.parent_id)).toHaveLength(frames);
        const words = (node: { [key: string]: unknown }) => (node.text as { characters: string }).characters;
        const text = await heading();
        expect(words(text)).toBe(headline);

        const tree = page.getByRole("tree", { name: "Layers" });
        // The list draws only the rows near the view; the filter brings the heading into it.
        await page.getByLabel("Filter layers").fill(text.name as string);
        const row = tree.locator(`[data-node-id="${(text.id as unknown as { value: string }).value}"]`);
        await row.click();
        const field = page.getByRole("textbox", { name: "Text content" });
        await field.fill("My own heading");
        await field.press("Tab");
        await until(heading, (now) => words(now) === "My own heading", "the new heading in the project");
        await page.keyboard.press("ControlOrMeta+z");
        await until(heading, (now) => words(now) === headline, "the heading back after undo");
      });
    });
  }

  it("the trail app can be clicked through from the first screen to the last and back", { timeout: 120_000 }, async () => {
    await at("/projects/new", async (page) => {
      await start(page, "example-mobile");
      await page.getByTestId("open-prototype-preview").click();
      const shows = (screen: string) => until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === `Frame: ${screen}`, screen);
      const press = () => page.locator(".lh-play-hotspots button").first().click();
      await shows("1. Choose a trail");
      await press();
      await shows("2. Details");
      await press();
      await shows("3. On the trail");
      await press();
      await shows("1. Choose a trail");
    });
  });

  it("the list of projects has one main action, and the picture of a project opens it", { timeout: 120_000 }, async () => {
    await at("/projects/new", async (page) => {
      const project = await start(page, "example-dashboard");
      await page.goto(`${app.base}/projects`);
      const picture = page.getByTestId("project-thumbnail-image");
      await picture.waitFor();
      expect(await page.locator("main .lh-button--primary:visible").allInnerTexts()).toEqual(["Create project"]);
      await picture.click();
      await page.waitForURL(new RegExp(`/p/${project}/design/`));
    });
  });
});
