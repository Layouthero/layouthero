/**
 * @vitest-environment node
 *
 * V5-E03, the acceptance line on the built app: a font of this computer is added from the installed
 * fonts, with its licence, and stored as a file. Chromium with `local-fonts` granted uses the real
 * `queryLocalFonts` of this computer; every other part uses a stand-in, so no picture or file names a
 * font of this Mac. WebKit and Firefox have no `queryLocalFonts`: they get the message and the way to
 * a file. `LH_SHOTS=<folder>` keeps pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { importFile, pack, startRealApp, storedProject, withScreen, type RealApp } from "../test/realApp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const boxFont = (name: string) => path.resolve(here, "../../../../packages/core/src/__fixtures__/fonts", name);
const SHOTS = process.env.LH_SHOTS;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const WORDS = {
  en: { fonts: "Project fonts…", installed: "Installed fonts", license: "License", add: "Add to project", close: "Close", back: "Back", unsupported: "does not give access to installed fonts", addFile: "Add font file", notEmbeddable: "does not permit embedding" },
  pl: { fonts: "Czcionki projektu…", installed: "Czcionki zainstalowane", license: "Licencja", add: "Dodaj do projektu", close: "Zamknij", back: "Wstecz", unsupported: "nie daje dostępu do zainstalowanych czcionek", addFile: "Dodaj plik czcionki", notEmbeddable: "nie pozwala na osadzanie" },
} as const;
type Locale = keyof typeof WORDS;

function design(suffix = ""): Document {
  const node = (id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node>): Node => ({
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null, ...extra,
  });
  const card = node("Card", "frame", null, [0, 0, 480, 180], {});
  const title = node("Title", "text", "Card", [24, 24, 432, 48], { text: { characters: "Quick brown fox", font_size: 26, font_id: "inter-regular-4.0" } });
  card.children = [title.id];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId(`doc-installed${suffix}`), project_id: parseId(`proj-installed${suffix}`), title: "Installed fonts",
      created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [card, title], ordered_root_ids: [card.id], prototype: { start_frame_id: card.id, links: [] } }],
    },
    tokens: [],
    components: [],
  } as Document;
}

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page, context: BrowserContext) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  try {
    await run(page, context);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const shot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const dialog = (page: Page) => page.getByRole("dialog");

async function openFonts(page: Page, locale: Locale): Promise<void> {
  // A phone keeps the layer list and the inspector behind buttons of its own; a wide window shows both.
  const phone = page.viewportSize()!.width < 1000;
  if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
  await page.getByRole("tree").getByRole("treeitem", { name: /^Title,/ }).click();
  if (phone) {
    await page.keyboard.press("Escape");
    await page.locator(".lh-design-panel-controls button").nth(2).click();
  }
  await page.getByRole("button", { name: WORDS[locale].fonts }).click();
  await dialog(page).waitFor();
}

async function openInstalled(page: Page, locale: Locale): Promise<void> {
  await openFonts(page, locale);
  await dialog(page).getByRole("button", { name: WORDS[locale].installed, exact: true }).click();
  await dialog(page).waitFor();
}

/** The stand-in for `queryLocalFonts`: fixture bytes only, decoded in the page from base64. */
function standInScript(entries: { family: string; style: string; postscriptName: string; base64: string }[]) {
    const decode = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
    // @ts-expect-error the stand-in is not in the type of the window
    window.queryLocalFonts = async () =>
      entries.map((entry) => ({
        family: entry.family,
        style: entry.style,
        fullName: `${entry.family} ${entry.style}`,
        postscriptName: entry.postscriptName,
        blob: async () => new Blob([decode(entry.base64)], { type: "font/ttf" }),
      }));
}

function standInFonts(): { family: string; style: string; postscriptName: string; base64: string }[] {
  const entry = (file: string, family: string, style: string, postscriptName: string) => ({
    family, style, postscriptName, base64: fs.readFileSync(boxFont(file)).toString("base64"),
  });
  return [
    entry("box-regular.ttf", "Box Sans", "Regular", "BoxSans-Regular"),
    entry("box-bold.ttf", "Box Sans", "Bold", "BoxSans-Bold"),
    // A second style of the same weight; the padding makes it a file of its own.
    { ...entry("box-bold.ttf", "Box Sans", "Condensed Bold", "BoxSans-CondensedBold"), base64: Buffer.concat([fs.readFileSync(boxFont("box-bold.ttf")), Buffer.alloc(4)]).toString("base64") },
    entry("box-restricted.ttf", "Box Restricted", "Regular", "BoxRestricted-Regular"),
  ];
}

async function storedFonts(page: Page, id: string) {
  const document = (await storedProject(page, id)).document as unknown as { fonts?: { family: string; weight: number; license: string; source: { kind: string } }[] };
  return document.fonts ?? [];
}

/** Opens a family, states a licence, adds its first style, and says whether a font was stored. */
async function tryAddFirstStyle(page: Page, locale: Locale, familyName: string): Promise<"added" | "refused" | "missing"> {
  await dialog(page).getByRole("button", { name: new RegExp(`^${familyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`) }).first().click();
  const add = dialog(page).getByRole("button", { name: WORDS[locale].add });
  await add.waitFor();
  await dialog(page).getByLabel(WORDS[locale].license).fill("Test license");
  await add.click();
  // A stored font shows in the list behind; a refusal stays as an alert. Wait for either.
  try {
    await dialog(page).getByRole("alert").waitFor({ timeout: 10_000 });
    return "refused";
  } catch {
    return "added";
  }
}

/** The language is read at load, so switching it reloads the design page. */
async function switchLocale(page: Page, locale: Locale): Promise<void> {
  if (locale === "en") return;
  await page.evaluate((value: string) => {
    localStorage.setItem("layouthero:locale-v1", value);
    location.reload();
  }, locale);
  await page.locator('[role="application"]:not([aria-busy])').waitFor();
}

describe("installed fonts of this computer", () => {
  it("uses the real queryLocalFonts of this computer", { timeout: 300_000 }, async () => {
    if (app.engine !== "chromium") return;
    await inContext({ permissions: ["local-fonts"] }, async (page) => {
      const id = await importFile(page, app.base, await pack(design()));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      const count = await page.evaluate(async () => (await window.queryLocalFonts?.()).length ?? 0);
      expect(count).toBeGreaterThan(0);
      await openInstalled(page, "en");
      await expect
        .poll(() => dialog(page).getByRole("list", { name: "Installed fonts" }).count())
        .toBe(1);
      const faces = await page.evaluate(async () =>
        (await window.queryLocalFonts?.()).slice(0, 6).map((font) => ({ family: font.family, style: font.style, postscriptName: font.postscriptName })),
      );
      const addedBefore = (await storedFonts(page, id)).length;
      let addedOne = false;
      let first = true;
      for (const face of faces) {
        // Back to the list after a family was opened, then try this family.
        if (!first) await dialog(page).getByRole("button", { name: "Back" }).click().catch(() => undefined);
        first = false;
        const outcome = await tryAddFirstStyle(page, "en", face.family);
        if (outcome === "added" && (await storedFonts(page, id)).length > addedBefore) {
          addedOne = true;
          break;
        }
        if (outcome === "missing") break;
      }
      // At least one face is stored, or every face tried is refused with its own message.
      if (!addedOne) {
        expect(await dialog(page).getByRole("alert").count()).toBeGreaterThan(0);
      }
    });
  });

  it("says that access was refused, not that this computer has no fonts", { timeout: 120_000 }, async () => {
    if (app.engine !== "chromium") return;
    await inContext({}, async (page, context) => {
      const cdp = await context.newCDPSession(page);
      const { targetInfo } = await cdp.send("Target.getTargetInfo");
      await cdp.send("Browser.setPermission", { browserContextId: targetInfo.browserContextId, permission: { name: "local-fonts" }, setting: "denied", origin: new URL(app.base).origin });
      const id = await importFile(page, app.base, await pack(design()));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      // Chromium answers a refusal with an empty list, not with an error.
      expect(await page.evaluate(async () => (await window.queryLocalFonts!()).length)).toBe(0);
      await openInstalled(page, "en");
      await expect.poll(() => dialog(page).innerText()).toContain("LayoutHero may not read the fonts of this computer.");
      await shot(page, "1440-en-light-installed-denied");
      const chooser = page.waitForEvent("filechooser", { timeout: 10_000 });
      await dialog(page).getByRole("button", { name: "Add font file" }).click();
      await chooser;
    });
  });

  it("names every style of every family of this computer apart", { timeout: 120_000 }, async () => {
    if (app.engine !== "chromium") return;
    await inContext({ permissions: ["local-fonts"] }, async (page) => {
      const id = await importFile(page, app.base, await pack(design()));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await openInstalled(page, "en");
      const list = dialog(page).getByRole("list", { name: "Installed fonts" });
      await list.waitFor();
      const families = Math.min(await list.getByRole("listitem").count(), 45);
      // Only counts: a failure must not print the fonts of the computer.
      let alike = 0;
      for (let index = 0; index < families; index += 1) {
        await list.getByRole("listitem").nth(index).getByRole("button").click();
        const labels = await dialog(page).locator("fieldset label").allInnerTexts();
        if (new Set(labels).size < labels.length) alike += 1;
        await dialog(page).getByRole("button", { name: "Back" }).click();
      }
      expect(families).toBeGreaterThan(0);
      expect(alike).toBe(0);
    });
  });

  it("keeps every row of the list where it is while the samples are drawn", { timeout: 120_000 }, async () => {
    await inContext({}, async (page, context) => {
      const names = Array.from({ length: 24 }, (_, index) => `Box Row ${String.fromCharCode(65 + index)}`);
      const base64 = fs.readFileSync(boxFont("box-regular.ttf")).toString("base64");
      await context.addInitScript(standInScript, names.map((family, index) => ({ family, style: "Regular", postscriptName: `BoxRow-${index}`, base64 })));
      const id = await importFile(page, app.base, await pack(design("-rows")));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      // Every second family is drawn by a face with wide letters and tall lines, the others by the font of the app.
      await page.evaluate(
        async ([families, data]) => {
          const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
          for (const family of families) document.fonts.add(await new FontFace(family, bytes, { ascentOverride: "160%", descentOverride: "90%", sizeAdjust: "170%" } as FontFaceDescriptors).load());
        },
        [names.filter((_, index) => index % 2 === 1), base64] as const,
      );
      for (const width of [1440, 390]) {
        await openInstalled(page, "en");
        await page.setViewportSize({ width, height: 844 });
        const list = dialog(page).getByRole("list", { name: "Installed fonts" });
        await list.waitFor();
        const rows = () =>
          list.evaluate((element) => ({
            heights: [...new Set([...element.querySelectorAll("li")].map((row) => Math.round(row.getBoundingClientRect().height * 10) / 10))],
            drawn: [...element.querySelectorAll<HTMLElement>(".lh-fonts-sample")].filter((sample) => sample.style.fontFamily).length,
          }));
        await expect.poll(async () => (await rows()).drawn).toBeGreaterThan(1);
        const seen = [(await rows()).heights];
        for (const name of [names[11]!, names[23]!]) {
          const row = list.getByRole("button", { name: new RegExp(`^${name}\\b`) });
          await row.scrollIntoViewIfNeeded();
          await expect.poll(() => row.locator(".lh-fonts-sample").evaluate((sample: HTMLElement) => sample.style.fontFamily)).toContain(name);
          seen.push((await rows()).heights);
        }
        await shot(page, `${width}-en-light-installed-rows`);
        expect(seen, `at ${width} px every row has one height, drawn or not`).toEqual([seen[0], seen[0], seen[0]]);
        expect(seen[0]).toHaveLength(1);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.keyboard.press("Escape");
        await dialog(page).waitFor({ state: "detached" });
      }
    });
  });

  it("adds a stand-in font, refuses one that forbids embedding, and says so in both languages", { timeout: 600_000 }, async () => {
    /** List, licence and refusal pictures, with the picker open at the current width. */
    const installedShots = async (page: Page, locale: Locale, width: number, colorScheme: string) => {
      const prefix = `${width}-${locale}-${colorScheme}-installed`;
      await dialog(page).getByRole("list", { name: WORDS[locale].installed }).waitFor();
      await shot(page, `${prefix}-list`);
      await dialog(page).getByRole("button", { name: /^Box Sans\b/ }).click();
      await dialog(page).getByLabel(WORDS[locale].license).waitFor();
      await shot(page, `${prefix}-license`);
      await dialog(page).getByLabel(WORDS[locale].license).fill("Test license");
      await dialog(page).getByRole("button", { name: WORDS[locale].add }).click();
      await expect.poll(() => dialog(page).getByRole("list", { name: WORDS[locale].installed }).count()).toBe(1);
      await dialog(page).getByRole("button", { name: /^Box Restricted\b/ }).click();
      await dialog(page).getByLabel(WORDS[locale].license).fill("Test license");
      await dialog(page).getByRole("button", { name: WORDS[locale].add }).click();
      await expect.poll(() => dialog(page).getByRole("alert").innerText()).toContain(WORDS[locale].notEmbeddable);
      await shot(page, `${prefix}-refusal`);
      await page.keyboard.press("Escape");
    };
    for (const locale of (process.env.LH_LOCALES?.split(",") as Locale[] | undefined) ?? (["en", "pl"] as Locale[])) {
      for (const colorScheme of (process.env.LH_SCHEMES?.split(",") as ("light" | "dark")[] | undefined) ?? (["light", "dark"] as const)) {
        await inContext({ colorScheme }, async (page, context) => {
          await context.addInitScript(standInScript, standInFonts());
          const id = await importFile(page, app.base, await pack(design()));
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          await switchLocale(page, locale);
          await openInstalled(page, locale);
          await installedShots(page, locale, 1440, colorScheme);
          // The stored font, checked once, in the first language and scheme.
          if (locale === "en" && colorScheme === "light") {
            await expect.poll(async () => storedFonts(page, id)).toEqual(
              (
                [["Box Sans", 400], ["Box Sans", 700], ["Box Sans Condensed", 700]] as const
              ).map(([family, weight]) => expect.objectContaining({ family, weight, license: "Test license", source: { kind: "file" } })),
            );
          }
          // A fresh project, opened at full width and then narrowed with the picker open.
          // Importing needs the default language, so put it back and switch again after.
          await page.evaluate(() => localStorage.setItem("layouthero:locale-v1", "en"));
          const phoneId = await importFile(page, app.base, await pack(design("-phone")));
          await page.goto(`${app.base}/p/${phoneId}/design/page-1`);
          await switchLocale(page, locale);
          await openInstalled(page, locale);
          await page.setViewportSize({ width: 390, height: 844 });
          await installedShots(page, locale, 390, colorScheme);
        });
        await inContext({ colorScheme }, async (page, context) => {
          await context.addInitScript(() => {
            // Shadow the API the way another engine has none of it.
            // @ts-expect-error the stand-in is not in the type of the window
            window.queryLocalFonts = undefined;
          });
          const id = await importFile(page, app.base, await pack(design()));
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          await switchLocale(page, locale);
          await openInstalled(page, locale);
          await expect.poll(() => dialog(page).innerText()).toContain(WORDS[locale].unsupported);
          await expect.poll(() => dialog(page).getByRole("button", { name: WORDS[locale].addFile }).count()).toBe(1);
          await shot(page, `1440-${locale}-${colorScheme}-installed-no-access`);
          await page.setViewportSize({ width: 390, height: 844 });
          await shot(page, `390-${locale}-${colorScheme}-installed-no-access`);
          // One real press opens the chooser, and the picked file reaches the question about its licence.
          const chooser = page.waitForEvent("filechooser", { timeout: 10_000 });
          await dialog(page).getByRole("button", { name: WORDS[locale].addFile }).click();
          await (await chooser).setFiles(boxFont("box-regular.ttf"));
          await dialog(page).getByLabel(WORDS[locale].license).waitFor();
          await dialog(page).getByRole("button", { name: WORDS[locale].add }).click();
          await expect.poll(async () => (await storedFonts(page, id)).length).toBe(1);
        });
      }
    }
  });
});
