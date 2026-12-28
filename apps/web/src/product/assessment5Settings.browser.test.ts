/**
 * @vitest-environment node
 *
 * What the fifth assessment of the look found on the pages of the settings, in the production build in headless
 * Chromium. Each check is a fact of the page: where things stand, what they say, what a press does.
 */
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveApp } from "../test/browserApp.ts";

let app: Awaited<ReturnType<typeof serveApp>>;
let browser: Browser;

beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  await app?.close();
});

const AT = "2026-12-20T09:12:00.000Z";
const SAVED = {
  aiProfiles: {
    activeId: "studio",
    profiles: [{ id: "studio", name: "Studio", endpoint: "http://127.0.0.1:11434", model: "llama", allowlist: [], api: "openai-chat" }],
    tests: { studio: { at: AT, ok: true } },
  },
  mcpServers: {
    servers: [{ id: "notes", name: "Notes", transport: "http", url: "http://127.0.0.1:4100/mcp", enabled: true, lastTest: { at: AT, ok: true }, tools: [{ name: "echo", description: "", noArgs: false }] }],
  },
};

const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function on(address: string, options: BrowserContextOptions, visit: (page: Page) => Promise<void>, saved: object = SAVED): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", ...options });
  context.setDefaultTimeout(10_000);
  await context.addInitScript((value) => {
    if (!localStorage.getItem("layouthero:preferences-v1")) localStorage.setItem("layouthero:preferences-v1", value);
  }, JSON.stringify(saved));
  try {
    const page = await context.newPage();
    await page.goto(`${app.base}/settings/${address}`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await visit(page);
  } finally {
    await context.close();
  }
}

const box = async (part: Locator) => (await part.boundingBox())!;

describe("Connections", () => {
  for (const [id, heading, add, field, closed] of [
    ["model", "Zapisane modele (1)", "Dodaj model", "Nazwa na liście", "add-model"],
    ["mcp", "Zapisane serwery MCP", "Dodaj serwer MCP", "Nazwa serwera", "add-mcp"],
  ] as const) {
    it(`${id}: a button with a plus stands beside the name of the list; it opens the form, and closing gives the keyboard back`, async () => {
      for (const options of [{}, PHONE]) {
        await on(`connections#${id}`, options, async (page) => {
          const button = page.getByRole("button", { name: add, exact: true });
          const [name, press] = [await box(page.getByRole("heading", { name: heading })), await box(button)];
          expect(Math.abs(name.y + name.height / 2 - press.y - press.height / 2)).toBeLessThan(press.height / 2);
          expect(press.x).toBeGreaterThan(name.x + name.width);
          expect(await button.locator("svg").count()).toBe(1);
          const form = page.getByTestId(closed);
          expect(await form.isVisible()).toBe(false);

          await button.focus();
          await page.keyboard.press("Enter");
          await form.waitFor();
          expect(await form.evaluate((element) => element.contains(document.activeElement))).toBe(true);
          expect(await button.count(), "one button at a time").toBe(0);
          await page.getByLabel(field, { exact: true }).fill("Half");
          await form.getByRole("button", { name: "Zamknij", exact: true }).click();
          await form.waitFor({ state: "hidden" });
          await expect.poll(() => button.evaluate((element) => element === document.activeElement)).toBe(true);
          // What was typed waits for the next time.
          await button.click();
          expect(await page.getByLabel(field, { exact: true }).inputValue()).toBe("Half");
        });
      }
    }, 60_000);

    it(`${id}: with nothing saved the form is there at once, without a button that opens it`, async () => {
      await on(`connections#${id}`, {}, async (page) => {
        await page.getByTestId(closed).waitFor();
        expect(await page.getByRole("button", { name: add, exact: true }).count()).toBe(0);
        // Nothing takes the keyboard on its own.
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
      }, {});
    }, 60_000);
  }

  it("a refused address is explained between the form and the list, and what was typed stays", async () => {
    await on("connections", {}, async (page) => {
      await page.getByRole("button", { name: "Dodaj model", exact: true }).click();
      await page.getByLabel("Nazwa na liście").fill("Away");
      await page.getByLabel("Adres serwera modelu").fill("https://example.com");
      await page.getByLabel("Model", { exact: true }).fill("m");
      await page.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }).click();
      const [form, error, list] = [await box(page.getByTestId("add-model")), await box(page.getByTestId("local-model-error")), await box(page.getByTestId("saved-ai-profiles"))];
      expect(error.y).toBeGreaterThanOrEqual(form.y + form.height);
      expect(list.y).toBeGreaterThanOrEqual(error.y + error.height);
      expect(await page.getByLabel("Nazwa na liście").inputValue()).toBe("Away");
    });
  }, 60_000);

  it("connected is said once in the list and once at the profile", async () => {
    await on("connections", {}, async (page) => {
      expect(await page.getByTestId("connection-entry-model").innerText()).toContain("Połączony: Studio");
      const card = await page.getByTestId("saved-ai-profile-studio").innerText();
      expect(card.match(/Połączony|Serwer odpowiedział/g)).toEqual(["Połączony"]);
      expect(card).toMatch(/Ostatni test: /);
      expect(await page.getByTestId("connection-entry-agents").innerText()).toContain("Zawsze za Twoją zgodą");
    });
  }, 60_000);

  it("a tool takes the width of its server, has the type of code, and ordinary space above it", async () => {
    await on("connections#mcp", {}, async (page) => {
      const server = page.getByTestId("mcp-server-notes");
      const tool = page.getByTestId("mcp-tool-notes-echo");
      const [outer, inner] = [await box(server), await box(tool)];
      expect(outer.width - inner.width).toBeLessThan(40);
      const actions = await box(server.locator(".lh-mcp-actions").first());
      expect(inner.y - actions.y - actions.height).toBeGreaterThanOrEqual(12);
      const type = (part: Locator) => part.evaluate((element) => getComputedStyle(element).fontFamily);
      const name = await type(tool.getByText("echo", { exact: true }).first());
      expect(name).toContain("Menlo");
      expect(await type(page.locator(".lh-connection-commands code").first())).toBe(name);
    });
  }, 60_000);

  it("the note above the form of a server does not touch its fields", async () => {
    await on("connections#mcp", {}, async (page) => {
      const note = await box(page.getByTestId("mcp-browser-note"));
      expect((await box(page.getByText("Nazwa serwera", { exact: true }))).y - note.y - note.height).toBeGreaterThanOrEqual(12);
    }, {});
  }, 60_000);

  it("the note about the network stands over the foot, after the one about losing files, and never moves the head", async () => {
    // A browser without service workers says so in this bar.
    await on("connections", { serviceWorkers: "block" }, async (page) => {
      await page.addInitScript(() => Reflect.deleteProperty(Navigator.prototype, "serviceWorker"));
      await page.reload();
      await page.getByTestId("storage-warning").locator(".lh-storage-notice-close").click();
      const bar = page.getByTestId("offline-requirements");
      await bar.waitFor();
      const [note, head, main] = [await box(bar), await box(page.locator(".lh-header")), await box(page.locator("#main"))];
      expect(head.y).toBe(0);
      expect(note.y).toBeGreaterThanOrEqual(main.y + main.height + 8);
    });
  }, 60_000);
});

describe("Preferences", () => {
  it("the four settings of the look have one arrangement at every width", async () => {
    for (const locale of ["pl", "en"]) {
      await on("preferences", {}, async (page) => {
        await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.reload();
        const rows = page.locator("section[aria-labelledby=prefs-appearance] .lh-setting-row");
        await rows.first().waitFor();
        // The words are measured in the font of the app: the one that stands in for it until it is here is wider.
        await page.evaluate(() => document.fonts.load('400 14px "Inter Variable"'));
        for (const width of [1600, 1440, 1360, 1280, 1100, 900, 390, 320]) {
          await page.setViewportSize({ width, height: 900 });
          const beside = await rows.evaluateAll((all) =>
            all.map((row) => {
              const [text, control] = [...row.children].map((part) => part.getBoundingClientRect());
              return control!.top < text!.bottom;
            }),
          );
          expect(new Set(beside).size, `${locale} ${width}: ${beside.join()}`).toBe(1);
          if (width === 1440 || width === 390) expect(beside[0], String(width)).toBe(width === 1440);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
          const room = await page.getByTestId("keymap-search").evaluate((input: HTMLInputElement) => {
            const { font, paddingLeft, paddingRight } = getComputedStyle(input);
            const ink = Object.assign(document.createElement("canvas").getContext("2d")!, { font });
            return input.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - ink.measureText(input.placeholder).width;
          });
          if (width > 320) expect(room, `${locale} ${width}: the words in the search are whole`).toBeGreaterThanOrEqual(0);
        }
      });
    }
  }, 60_000);

  it("a shortcut that can be changed looks like a button, not like a key of the Help", async () => {
    for (const colorScheme of ["light", "dark"] as const) {
      await on("preferences", { colorScheme }, async (page) => {
        const look = (part: Locator) => part.evaluate((element) => {
          const { borderTopWidth, borderTopColor, borderTopStyle, backgroundColor, cursor } = getComputedStyle(element);
          return { borderTopWidth, borderTopColor, borderTopStyle, backgroundColor, cursor };
        });
        // The groups start closed.
        await page.locator(".lh-keymap-groups summary").first().click();
        const key = page.getByRole("button", { name: "Zmień skrót: Wybierz" });
        await key.waitFor();
        const button = await look(page.getByRole("button", { name: "Przywróć wygląd" }));
        expect(await look(key)).toEqual(button);
        // One frame, not a key inside a button.
        expect(await key.locator("kbd").evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe("0px");
      }, { theme: colorScheme });
    }
  }, 60_000);
});
