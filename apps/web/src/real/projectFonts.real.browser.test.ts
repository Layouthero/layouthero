/**
 * @vitest-environment node
 *
 * V5-E02, the acceptance line on the built app: a font file of one's own is added with its licence, used in a
 * layer and a text style, saved, opened in another browser and exported; refused files say why. The typeface
 * of the walkthrough is Amiri, which the repository already holds (SIL OFL 1.1). LH_SHOTS=<folder> keeps pictures.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { FONT_LIMITS, FORMAT_VERSION, parseId, sha256Hex, type Document, type Node } from "@layouthero/core";
import { readZip } from "../export/zip.ts";
import { createBlank, downloadOf, exportProject, importFile, nodesOf, pack, saved, select, startRealApp, storedProject, storedWhen, withScreen, type RealApp, coloursOf, takePictures } from "../test/realApp.ts";
import { openDeliverPart } from "../test/browserApp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const AMIRI = path.resolve(here, "../../../../benchmarks/native/text/fonts/Amiri-Regular.ttf");
const boxFont = (name: string) => path.resolve(here, "../../../../packages/core/src/__fixtures__/fonts", name);
const SHOTS = process.env.LH_SHOTS;
const SAID = "Zażółć gęślą jaźń — Quick brown fox";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function design(): Document {
  const node = (id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node>): Node => ({
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null, ...extra,
  });
  const text = (id: string, top: number) => node(id, "text", "Card", [24, top, 432, 48], { text: { characters: SAID, font_size: 26, font_id: "inter-regular-4.0" } });
  const card = node("Card", "frame", null, [0, 0, 480, 180], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  const title = text("Title", 24);
  const styled = text("Styled", 96);
  card.children = [title.id, styled.id];
  styled.token_bindings = { typography: parseId("heading") };
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-fonts"), project_id: parseId("proj-fonts"), title: "Own font",
      created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [card, title, styled], ordered_root_ids: [card.id], prototype: { start_frame_id: card.id, links: [] } }],
    },
    tokens: [{ id: parseId("heading"), name: "text.heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Inter", font_size: 26, line_height: 34, font_weight: 400 } }],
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
const addFile = (page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) => page.getByTestId("project-font-input").setInputFiles(file);

/**
 * The picture Play shows of the only frame: drawn by the engine, the same on every computer. Its own pixels are
 * read, not a part of the screen: a frame centred on half a pixel lands one pixel aside in a screenshot.
 */
async function playPicture(page: Page, id: string): Promise<Buffer> {
  await page.goto(`${app.base}/p/${id}/play`);
  const picture = page.getByTestId("play-frame-img").first();
  await picture.waitFor();
  // Play shows a quick picture first and then one for exactly these pixels; only the second is the same every time.
  await page.waitForFunction(() => {
    const image = document.querySelector<HTMLImageElement>('[data-testid="play-frame-img"]');
    return image?.complete === true && Math.abs(image.naturalWidth - image.getBoundingClientRect().width * devicePixelRatio) < 1;
  });
  const png = await picture.evaluate((element) => {
    const image = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(png.slice(png.indexOf(",") + 1), "base64");
}

async function openFonts(page: Page): Promise<void> {
  await select(page, "Title");
  await page.getByRole("button", { name: "Project fonts…" }).click();
  await dialog(page).waitFor();
}

describe("a font of one's own", () => {
  it("is added, used in a layer and a text style, saved, opened in another browser and exported", { timeout: 300_000 }, async () => {
    let project: Buffer;
    let drawn: Buffer;
    let before: Buffer;
    const font = fs.readFileSync(AMIRI);
    const sha = await sha256Hex(new Uint8Array(font));

    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design()));
      before = await playPicture(page, id);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await openFonts(page);
      await shot(page, "1440-dialog-empty");
      await addFile(page, AMIRI);
      await dialog(page).getByLabel("License").fill("SIL OFL 1.1");
      await shot(page, "1440-dialog-add");
      await dialog(page).getByRole("button", { name: "Add to project" }).click();
      // A family that would read as a bundled one says that it is the project's.
      await expect.poll(() => dialog(page).getByRole("list", { name: "Project fonts" }).innerText()).toContain("Amiri (project)");
      await shot(page, "1440-dialog-list");
      await dialog(page).getByRole("button", { name: "Close" }).click();

      await page.getByLabel("Font family").selectOption("Amiri (project)");
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as { text?: { font_id?: string } } | undefined)?.text?.font_id === `font:${sha}@400`, "the layer has the font");
      // The text style takes the family by its name.
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("typography");
      await page.getByRole("button", { name: /text\.heading/ }).first().click();
      const styleFamily = page.locator('input[list$="-typo-families"]');
      expect(await page.locator('datalist[id$="-typo-families"] option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).toContain("Amiri (project)");
      await styleFamily.fill("Amiri (project)");
      await page.getByRole("button", { name: "Save typography" }).click();
      await storedWhen(page, id, (_nodes, document) => (document as unknown as { tokens: Array<{ value: { font_family?: string } }> }).tokens[0]?.value.font_family === "Amiri (project)", "the text style has the family");
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await saved(page);
      await shot(page, "1440-editor");

      // Writing on the canvas uses the same file, so the text does not change its letters.
      const canvas = page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])');
      await select(page, "Title");
      await canvas.focus();
      await page.keyboard.press("Enter");
      const field = page.locator(".lh-canvas-inline-textarea");
      await field.waitFor();
      expect(await field.evaluate((element) => getComputedStyle(element).fontFamily)).toContain(`LayoutHero font-${sha.slice(0, 16)}`);
      await expect.poll(() => page.evaluate((prefix) => [...document.fonts].some((face) => face.family.includes(prefix) && face.status !== "error"), sha.slice(0, 16))).toBe(true);
      await shot(page, "1440-writing");
      await page.keyboard.press("Escape");

      project = (await exportProject(page)).bytes;
      drawn = await playPicture(page, id);
      await shot(page, "1440-play");
      expect(drawn.equals(before)).toBe(false);

      // The exported page brings the file and the stated licence, and loads nothing from outside.
      await page.goto(`${app.base}/p/${id}/deliver`);
      await page.getByTestId("export-files").waitFor();
      const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-fonts-"));
      for (const entry of readZip(new Uint8Array(zip.bytes))) {
        fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
        fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
      }
      const written = `fonts/project-${sha.slice(0, 16)}.ttf`;
      expect(fs.readFileSync(path.join(folder, written)).equals(font)).toBe(true);
      expect(fs.readFileSync(path.join(folder, "fonts/LICENSE.txt"), "utf8")).toContain("license SIL OFL 1.1");
      // The PNG comes from the export worker, which has a thread and an engine of its own: the same letters as in Play.
      await openDeliverPart(page, "export-areas");
      const card = page.getByTestId("export-areas-card");
      await card.getByRole("button", { name: "Add the frame Card" }).click();
      await card.getByLabel("Scale").selectOption("1");
      await takePictures(page, card, 1);
      const png = await downloadOf(page, () => card.getByRole("button", { name: "Download Card.png" }).click());
      expect([png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)]).toEqual([480, 180]);
      const every = Array.from({ length: 480 * 180 }, (_, i): [number, number] => [i % 480, Math.floor(i / 480)]);
      const dark = async (picture: Buffer) => (await coloursOf(page, picture, every)).map((colour) => colour[0]! < 128);
      const [exported, inPlay, inInter] = [await dark(png.bytes), await dark(drawn), await dark(before)];
      const ink = exported.filter(Boolean).length;
      expect(ink).toBeGreaterThan(500);
      expect(exported.filter((value, i) => value !== inPlay[i]).length / ink).toBeLessThan(0.05);
      expect(exported.filter((value, i) => value !== inInter[i]).length / ink).toBeGreaterThan(0.5);

      const viewer = await app.browser.newContext({ viewport: { width: 640, height: 300 } });
      try {
        const site = await viewer.newPage();
        const asked: string[] = [];
        site.on("request", (request) => asked.push(request.url()));
        const pageFile = fs.readdirSync(folder).find((name) => name.endsWith(".html"))!;
        await site.goto(pathToFileURL(path.join(folder, pageFile)).href);
        await site.evaluate(() => document.fonts.ready);
        expect(await site.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family.replaceAll('"', "")))).toContain("Amiri (project)");
        expect(asked.filter((url) => !url.startsWith("file:") && !url.startsWith("data:"))).toEqual([]);
        await shot(site, "export-html");
      } finally {
        await viewer.close();
        fs.rmSync(folder, { recursive: true, force: true });
      }
    });

    // Another browser with nothing stored: the project file is all it has.
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, project);
      expect((await playPicture(page, id)).equals(drawn)).toBe(true);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      // With no layer chosen, the library alone brings the file to the page: the sample of the style is in it.
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("typography");
      const sample = page.locator(".lh-library-sample").first();
      expect(await sample.evaluate((element) => getComputedStyle(element).fontFamily)).toContain(`LayoutHero font-${sha.slice(0, 16)}`);
      await expect.poll(() => page.evaluate((prefix) => [...document.fonts].some((face) => face.family.includes(prefix) && face.status === "loaded"), sha.slice(0, 16))).toBe(true);
      await page.getByRole("button", { name: /text\.heading/ }).first().click();
      expect(await page.locator(".lh-library-type-preview").evaluate((element) => getComputedStyle(element).fontFamily)).toContain(`LayoutHero font-${sha.slice(0, 16)}`);
      await shot(page, "1440-text-style");
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Title");
      await expect.poll(() => page.getByLabel("Font family").inputValue()).toBe("Amiri (project)");
      expect(await page.getByTestId("project-font-notice").count()).toBe(0);
      await shot(page, "1440-reopened");
    });
  });

  it("is refused with a message of its own for each fault, and stays while a layer uses it", { timeout: 240_000 }, async () => {
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design()));
      await openFonts(page);
      const refusals = dialog(page).getByRole("alert").first();
      const regular = fs.readFileSync(boxFont("box-regular.ttf"));
      const file = (name: string, buffer: Buffer) => ({ name, mimeType: "font/ttf", buffer });
      for (const [given, said] of [
        [file("cut.ttf", regular.subarray(0, 40)), "cut.ttf: The file is damaged or is not a font."],
        [file("huge.ttf", Buffer.concat([regular, Buffer.alloc(FONT_LIMITS.maxFileBytes)])), "huge.ttf: The file is too large."],
        [boxFont("box-restricted.ttf"), "box-restricted.ttf: This font does not permit embedding"],
        [file("web.woff2", Buffer.from("wOF2 and the rest of a web font")), "web.woff2: This format does not work."],
      ] as const) {
        await addFile(page, given);
        await expect.poll(() => refusals.innerText()).toContain(said);
      }
      await shot(page, "1440-dialog-refused");

      await addFile(page, boxFont("box-regular.ttf"));
      // In the English interface the file is offered without a word about Polish.
      await dialog(page).getByRole("button", { name: "Add to project" }).waitFor();
      expect(await dialog(page).getByText(/Polish/).count()).toBe(0);
      await dialog(page).getByRole("button", { name: "Add to project" }).click();
      await dialog(page).getByRole("button", { name: "Close" }).click();
      await page.getByLabel("Font family").selectOption("Box Sans");
      const notice = page.getByTestId("project-font-notice");
      await expect.poll(async () => ((await notice.count()) ? notice.innerText() : "")).toContain("The font of this layer lacks");
      expect(await notice.innerText()).not.toContain("Polish");
      await shot(page, "1440-inspector-polish");

      await page.getByRole("button", { name: "Project fonts…" }).click();
      await dialog(page).getByRole("button", { name: /^Remove Box Sans/ }).click();
      await expect.poll(() => dialog(page).getByRole("alert").innerText()).toContain("Box Sans stays, because it is in use. Layers: Title.");
      await shot(page, "1440-dialog-in-use");
      const listed = (document: unknown) => (document as { fonts?: unknown[] }).fonts?.length ?? 0;
      const stored = await storedWhen(page, id, (_nodes, document) => listed(document) === 1, "the font stays listed");
      expect(nodesOf(stored).length).toBe(3);
    });
  });

  it("says in the Polish interface which Polish letters a file lacks, before it is added", { timeout: 120_000 }, async () => {
    await inContext({}, async (page) => {
      await importFile(page, app.base, await pack(design()));
      await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
      await page.reload();
      await page.getByRole("application").first().waitFor();
      const transfer = await page.evaluateHandle((base64) => {
        const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], "box-regular.ttf", { type: "font/ttf" }));
        return data;
      }, fs.readFileSync(boxFont("box-regular.ttf")).toString("base64"));
      await page.locator("header").first().dispatchEvent("drop", { dataTransfer: transfer });
      await dialog(page).getByRole("button", { name: "Dodaj do projektu" }).waitFor();
      await expect.poll(() => dialog(page).getByRole("status").innerText()).toContain("nie ma polskich liter Ą Ć Ę");
      await shot(page, "1440-dialog-polish");
    });
  });

  it("is added by dropping the file on the window", { timeout: 120_000 }, async () => {
    await inContext({}, async (page) => {
      await importFile(page, app.base, await pack(design()));
      const transfer = await page.evaluateHandle((base64) => {
        const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], "box-polish.ttf", { type: "font/ttf" }));
        return data;
      }, fs.readFileSync(boxFont("box-polish.ttf")).toString("base64"));
      await page.locator("header").first().dispatchEvent("dragover", { dataTransfer: transfer });
      await page.locator("header").first().dispatchEvent("drop", { dataTransfer: transfer });
      await dialog(page).getByRole("button", { name: "Add to project" }).waitFor();
    });
  });

  it("has a dialog that fits narrower windows, light and dark", { timeout: 240_000 }, async () => {
    for (const [width, height] of [[1440, 1000], [1100, 800], [390, 844]] as const) {
      for (const colorScheme of ["light", "dark"] as const) {
        await inContext({ colorScheme }, async (page) => {
          // The project is brought in at full width: the project list of a phone has no drop target for this helper.
          const id = await importFile(page, app.base, await pack(design()));
          await page.setViewportSize({ width, height });
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          // Dropped on the window: the same at every width.
          const transfer = await page.evaluateHandle((base64) => {
            const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
            const data = new DataTransfer();
            data.items.add(new File([bytes], "a-font-file-with-quite-a-long-name-Regular.ttf", { type: "font/ttf" }));
            return data;
          }, fs.readFileSync(boxFont("box-regular.ttf")).toString("base64"));
          await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').waitFor();
          await page.locator("header").first().dispatchEvent("drop", { dataTransfer: transfer });
          await dialog(page).getByRole("button", { name: "Add to project" }).waitFor();
          await shot(page, `${width}-${colorScheme}-add`);
          await dialog(page).getByRole("button", { name: "Add to project" }).click();
          await dialog(page).getByRole("list", { name: "Project fonts" }).waitFor();
          await shot(page, `${width}-${colorScheme}-list`);
          const box = (await dialog(page).boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
          expect(await dialog(page).evaluate((element) => [...element.querySelectorAll("*")].filter((child) => child.scrollWidth > child.clientWidth + 1 && getComputedStyle(child).overflowX === "visible").length)).toBe(0);
        });
      }
    }
  });
});

/**
 * The one host a file of Google Fonts comes from, answered here: no test leaves this machine. Amiri stands for
 * the file of Lato, and a variable fixture for the one of Inconsolata.
 */
async function standInForGoogle(context: BrowserContext): Promise<Array<{ url: string; headers: Record<string, string> }>> {
  const asked: Array<{ url: string; headers: Record<string, string> }> = [];
  await context.route("https://raw.githubusercontent.com/**", async (route) => {
    const url = route.request().url();
    asked.push({ url, headers: await route.request().allHeaders() });
    const file = url.endsWith("/ofl/lato/Lato-Regular.ttf") ? AMIRI : url.includes("/ofl/inconsolata/") ? boxFont("box-variable.ttf") : null;
    if (!file) return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } });
    return route.fulfill({ body: fs.readFileSync(file), contentType: "application/octet-stream", headers: { "access-control-allow-origin": "*" } });
  });
  return asked;
}

async function openGoogleFamily(page: Page, name: string): Promise<void> {
  await dialog(page).getByRole("button", { name: "Google Fonts", exact: true }).click();
  await dialog(page).getByLabel("Search by name").fill(name);
  await dialog(page).getByRole("button", { name: new RegExp(`^${name} `) }).click();
}

/** How the faces of the page that are of a project file or a sample stand. */
const sampleFaces = (page: Page) => page.evaluate(() => [...document.fonts].filter((face) => face.family.includes("LayoutHero font-")).map((face) => face.status));

const listedFonts = (page: Page) => dialog(page).getByRole("list", { name: "Project fonts" }).innerText();
type Fonts = { fonts?: Array<{ family: string; weight_range?: [number, number]; license: string; source: { kind: string; path?: string } }> };

describe("a typeface of Google Fonts", () => {
  it("is downloaded only when the person allows it, kept in the project and then drawn without the network", { timeout: 300_000 }, async () => {
    let project: Buffer;
    let drawn: Buffer;
    const latoHash = (await sha256Hex(new Uint8Array(fs.readFileSync(AMIRI)))).slice(0, 16);
    // Without a service worker: in WebKit and Firefox a page that has one can ask past the stand-in, and the real host.
    await inContext({ serviceWorkers: "block" }, async (page, context) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      const asked = await standInForGoogle(context);
      const id = await importFile(page, app.base, await pack(design()));
      const before = await playPicture(page, id);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await openFonts(page);
      await openGoogleFamily(page, "Lato");
      const add = dialog(page).getByRole("button", { name: "Add to project" });
      expect(await add.isDisabled()).toBe(true);
      expect(await dialog(page).innerText()).toContain("raw.githubusercontent.com (GitHub), which then sees the address of your computer");
      expect(asked).toEqual([]);
      await shot(page, "1440-google-consent");
      await dialog(page).getByRole("button", { name: "Allow downloads" }).click();
      expect(asked).toEqual([]);
      await shot(page, "1440-google-family");
      // A sample is asked for by its button: the file comes, is written with its own letters and stays out of the project.
      await dialog(page).getByRole("button", { name: "Show sample" }).click();
      const sample = dialog(page).locator(".lh-fonts-sample");
      await sample.waitFor();
      expect(await sample.innerText()).toBe(SAID);
      expect(await sample.evaluate((element) => getComputedStyle(element).fontFamily)).toContain(`LayoutHero font-${latoHash}`);
      await expect.poll(() => sampleFaces(page)).toEqual(["loaded"]);
      expect(asked).toHaveLength(1);
      expect(((await storedProject(page, id)).document as unknown as Fonts).fonts).toBeUndefined();
      await shot(page, "1440-google-sample");
      await add.click();
      await expect.poll(() => listedFonts(page)).toContain("Lato-Regular.ttf · Google Fonts");
      // The bytes of the sample are the ones that are added.
      expect(asked).toHaveLength(1);
      expect(asked[0]!.url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/google\/fonts\/[0-9a-f]{40}\/ofl\/lato\/Lato-Regular\.ttf$/);
      expect(Object.keys(asked[0]!.headers).filter((name) => name === "referer" || name === "cookie")).toEqual([]);

      // A variable family is one file with all its weights.
      await openGoogleFamily(page, "Inconsolata");
      await dialog(page).getByLabel(/^Upright, weights 200–900/).waitFor();
      await dialog(page).getByRole("button", { name: "Show sample" }).click();
      await expect.poll(() => dialog(page).locator(".lh-fonts-sample").evaluateAll((lines) => lines.map((line) => getComputedStyle(line).fontWeight))).toEqual(["400", "900"]);
      await dialog(page).getByRole("button", { name: "Add to project" }).click();
      await expect.poll(() => listedFonts(page)).toContain("Inconsolata[wdth,wght].ttf · Google Fonts");
      await shot(page, "1440-google-in-project");
      await dialog(page).getByRole("button", { name: "Close" }).click();

      await page.getByLabel("Font family").selectOption("Lato");
      const document = await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as { text?: { font_id?: string } } | undefined)?.text?.font_id?.startsWith("font:") === true, "the layer has the font");
      const fonts = (document as unknown as Fonts).fonts!;
      expect(fonts.map((font) => [font.family, font.license, font.source.kind, font.source.path])).toEqual([
        ["Lato", "OFL-1.1", "google_fonts", "ofl/lato/Lato-Regular.ttf"],
        ["Inconsolata", "OFL-1.1", "google_fonts", "ofl/inconsolata/Inconsolata[wdth,wght].ttf"],
      ]);
      expect(fonts[1]!.weight_range).toBeDefined();
      await saved(page);
      drawn = await playPicture(page, id);
      expect(drawn.equals(before)).toBe(false);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      project = (await exportProject(page)).bytes;

      // A layer pasted into another project takes its font along.
      await select(page, "Title");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+c");
      await page.getByText("Copied to the clipboard.").first().waitFor();
      const other = await createBlank(page, app.base, "Other");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+v");
      const pasted = await storedWhen(page, other, (nodes) => nodes.some((node) => node.name === "Title"), "the layer is in the other project");
      expect((pasted as unknown as Fonts).fonts?.map((font) => [font.family, font.source.kind])).toEqual([["Lato", "google_fonts"]]);
      await select(page, "Title");
      await expect.poll(() => page.getByLabel("Font family").inputValue()).toBe("Lato");
      expect(await page.getByTestId("project-font-notice").count()).toBe(0);
      await shot(page, "1440-google-pasted");
      expect(asked).toHaveLength(2);
    });

    // Another browser: the project file is all it has, and nothing is asked of any host. It is set up like the
    // first one, so that the two pictures of Play can be compared pixel for pixel.
    await inContext({ serviceWorkers: "block" }, async (page) => {
      const id = await importFile(page, app.base, project);
      expect((await playPicture(page, id)).equals(drawn)).toBe(true);
    });
  });

  it("says without a network that nothing can be downloaded, and still takes a file of one's own", { timeout: 120_000 }, async () => {
    // WebKit's offline emulation also refuses to read any File, even one made in memory. There every request is
    // refused and the page is told it is offline, which asks the same of the app. No service worker then: it
    // would answer past the refusal.
    const webkit = app.engine === "webkit";
    await inContext({ serviceWorkers: webkit ? "block" : "allow" }, async (page, context) => {
      await importFile(page, app.base, await pack(design()));
      await openFonts(page);
      await openGoogleFamily(page, "Lato");
      await dialog(page).getByRole("button", { name: "Allow downloads" }).click();
      if (webkit) {
        await context.route("**/*", (route) => route.abort());
        await page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false }));
      } else {
        await context.setOffline(true);
      }
      // Playwright sends no event a browser sends then, except in Chromium.
      if (app.engine !== "chromium") await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await expect.poll(() => dialog(page).innerText()).toContain("You are offline, so nothing can be downloaded.");
      expect(await dialog(page).getByRole("button", { name: "Add to project" }).isDisabled()).toBe(true);
      expect(await dialog(page).getByRole("button", { name: "Show sample" }).isDisabled()).toBe(true);
      await shot(page, "1440-google-offline");
      await dialog(page).getByRole("button", { name: "Back" }).click();
      await dialog(page).getByRole("button", { name: "Back" }).click();
      await addFile(page, boxFont("box-polish.ttf"));
      await dialog(page).getByRole("button", { name: "Add to project" }).click();
      await expect.poll(() => listedFonts(page)).toContain("box-polish.ttf");
    });
  });

  it("has a picker that fits narrower windows, light and dark", { timeout: 240_000 }, async () => {
    for (const [width, height] of [[1440, 1000], [1100, 800], [390, 844]] as const) {
      for (const colorScheme of ["light", "dark"] as const) {
        await inContext({ colorScheme, serviceWorkers: "block" }, async (page, context) => {
          await standInForGoogle(context);
          const id = await importFile(page, app.base, await pack(design()));
          await page.setViewportSize({ width, height });
          await page.goto(`${app.base}/p/${id}/design/page-1`);
          const fits = async (name: string) => {
            await shot(page, `${width}-${colorScheme}-${name}`);
            const box = (await dialog(page).boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            expect(box.y + box.height).toBeLessThanOrEqual(height);
            // The way back is in sight without scrolling the dialog, also with a long list.
            const back = (await dialog(page).getByRole("button", { name: "Back" }).boundingBox())!;
            expect(back.y + back.height).toBeLessThanOrEqual(box.y + box.height);
            expect(await dialog(page).evaluate((element) => [...element.querySelectorAll("*")].filter((child) => child.scrollWidth > child.clientWidth + 1 && getComputedStyle(child).overflowX === "visible").length)).toBe(0);
          };
          // The dialog is opened by a dropped file, the same at every width, and the file is then given up.
          const transfer = await page.evaluateHandle((base64) => {
            const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
            const data = new DataTransfer();
            data.items.add(new File([bytes], "box-polish.ttf", { type: "font/ttf" }));
            return data;
          }, fs.readFileSync(boxFont("box-polish.ttf")).toString("base64"));
          await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').waitFor();
          await page.locator("header").first().dispatchEvent("drop", { dataTransfer: transfer });
          await dialog(page).getByRole("button", { name: "Cancel" }).click();
          await dialog(page).getByRole("button", { name: "Google Fonts", exact: true }).click();
          await dialog(page).getByRole("list", { name: "Google Fonts" }).waitFor();
          await fits("google-list");
          await dialog(page).getByLabel("Search by name").fill("Lato");
          await dialog(page).getByRole("button", { name: /^Lato / }).click();
          await fits("google-files");
          await dialog(page).getByRole("button", { name: "Allow downloads" }).click();
          await dialog(page).getByRole("button", { name: "Show sample" }).click();
          await dialog(page).locator(".lh-fonts-sample").waitFor();
          await dialog(page).locator(".lh-fonts-sample").scrollIntoViewIfNeeded();
          await fits("google-sample");
        });
      }
    }
  });
});
