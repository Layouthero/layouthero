/**
 * @vitest-environment node
 *
 * Replace missing fonts, on the built app: a project names fonts it does not have, the dialog lists them with
 * their uses, says what a replacement changes before it is made, and one undo takes it back.
 * LH_SHOTS=<folder> keeps pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { importFile, nodesOf, pack, startRealApp, storedProject, storedWhen, withScreen, type RealApp } from "../test/realApp.ts";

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

interface Fonts {
  own: string;
  style: string;
  range: string;
}
const MISSING: Fonts = { own: "Helvetica", style: "Helvetica", range: "Garamond" };
/** What the replacement below writes: the picture of the replaced project is compared with this one. */
const REPLACED: Fonts = { own: "inter-regular-4.0", style: "Inter", range: "Amiri" };

function design(fonts: Fonts): Document {
  const node = (id: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node>): Node => ({
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 24, g: 27, b: 42, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null, ...extra,
  });
  const text = (id: string, top: number, characters: string, fontId: string, extra: Partial<Node> = {}) =>
    node(id, "text", "Card", [24, top, 432, 40], { text: { characters, font_size: 24, font_id: fontId }, ...extra });
  const card = node("Card", "frame", null, [0, 0, 480, 240], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  const title = text("Title", 24, "Zażółć gęślą 漢", fonts.own);
  const styled = text("Styled", 72, "Quick brown fox", "inter-regular-4.0", { token_bindings: { typography: parseId("heading") } });
  const ranged = text("Ranged", 120, "Office hours", "inter-regular-4.0");
  ranged.text!.runs = [{ start: 0, end: 6, font_family: fonts.range }];
  const held = text("Held", 168, "Locked words", MISSING.own, { locked: true });
  card.children = [title.id, styled.id, ranged.id, held.id];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-replace"), project_id: parseId("proj-replace"), title: "Missing fonts",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [card, title, styled, ranged, held], ordered_root_ids: [card.id], prototype: { start_frame_id: card.id, links: [] } }],
    },
    tokens: [{ id: parseId("heading"), name: "text.heading", kind: { kind: "typography" }, alias: null, value: { font_family: fonts.style, font_size: 24, line_height: 32, font_weight: 700 } }],
    components: [],
  } as Document;
}

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  try {
    await run(page);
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

/** The pixels of the sharp picture Play shows of the only frame. */
async function playPicture(page: Page, id: string): Promise<Buffer> {
  await page.goto(`${app.base}/p/${id}/play`);
  await page.getByTestId("play-frame-img").first().waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector<HTMLImageElement>('[data-testid="play-frame-img"]');
    return image?.complete === true && Math.abs(image.naturalWidth - image.getBoundingClientRect().width * devicePixelRatio) < 1;
  });
  const png = await page.getByTestId("play-frame-img").first().evaluate((element) => {
    const image = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(png.slice(png.indexOf(",") + 1), "base64");
}

const fontsOf = async (page: Page, id: string): Promise<(string | undefined)[]> => {
  const { document } = await storedProject(page, id);
  const layer = (name: string) => nodesOf(document).find((item) => item.name === name) as unknown as { text: { font_id: string; runs?: { font_family?: string }[] } };
  const style = (document.tokens as unknown as { value: { font_family: string } }[])[0]!;
  return [layer("Title").text.font_id, style.value.font_family, layer("Ranged").text.runs?.[0]?.font_family, layer("Held").text.font_id];
};

async function openFromNotes(page: Page, open = "Replace missing fonts…"): Promise<void> {
  const notes = page.getByTestId("canvas-notes");
  await notes.locator("summary").first().click();
  await notes.getByRole("button", { name: open }).first().click();
  await page.getByTestId("replace-fonts").waitFor();
}

describe("replace missing fonts", () => {
  it("lists them with their uses, says what changes, replaces in one step and takes it back with one undo", { timeout: 300_000 }, async () => {
    let expected: Buffer;
    await inContext({}, async (page) => {
      expected = await playPicture(page, await importFile(page, app.base, await pack(design(REPLACED))));
    });

    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design(MISSING)));
      await openFromNotes(page);
      const helvetica = page.locator('[data-missing-font="Helvetica"]');
      const garamond = page.locator('[data-missing-font="Garamond"]');
      await expect.poll(() => helvetica.innerText()).toContain("Layers: Title, Held");
      expect(await helvetica.innerText()).toContain("Text styles: text.heading");
      expect(await garamond.innerText()).toContain("Parts of text: Ranged");
      // Nothing is chosen for the person.
      expect(await dialog(page).getByRole("button", { name: "Replace", exact: true }).isDisabled()).toBe(true);
      await shot(page, "1440-light-en-list");

      await helvetica.getByRole("combobox").selectOption("Inter");
      await garamond.getByRole("combobox").selectOption("Amiri");
      const summary = page.getByTestId("replace-fonts-summary");
      await expect.poll(() => summary.innerText()).toContain("Layers that change: 3.");
      expect(await summary.innerText()).toContain("Held keeps Helvetica: the layer is locked.");
      await expect.poll(() => summary.innerText()).toContain("Inter lacks 漢. No font here has these, so they show as empty boxes: 漢.");
      expect(await fontsOf(page, id)).toEqual(["Helvetica", "Helvetica", "Garamond", "Helvetica"]);
      await shot(page, "1440-light-en-chosen");

      await dialog(page).getByRole("button", { name: "Replace", exact: true }).click();
      await dialog(page).waitFor({ state: "hidden" });
      await page.getByText("Fonts replaced. Layers changed: 3.").first().waitFor();
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as unknown as { text: { font_id: string } }).text.font_id === "inter-regular-4.0", "the fonts are replaced");
      expect(await fontsOf(page, id)).toEqual(["inter-regular-4.0", "Inter", "Amiri", "Helvetica"]);

      // The locked layer still names it: the fonts of the project say so and lead back.
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Title,/ }).click();
      await page.getByRole("button", { name: "Project fonts…" }).click();
      await expect.poll(() => page.getByTestId("missing-fonts-notice").innerText()).toContain("Missing fonts: 1");
      await dialog(page).getByRole("button", { name: "Close" }).click();

      expect((await playPicture(page, id)).equals(expected)).toBe(true);
      await page.goto(`${app.base}/p/${id}/design/page-1`);
    });

    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design(MISSING)));
      await openFromNotes(page);
      await page.locator('[data-missing-font="Helvetica"]').getByRole("combobox").selectOption("Inter");
      await page.locator('[data-missing-font="Garamond"]').getByRole("combobox").selectOption("Amiri");
      await dialog(page).getByRole("button", { name: "Replace", exact: true }).click();
      await dialog(page).waitFor({ state: "hidden" });
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as unknown as { text: { font_id: string } }).text.font_id === "inter-regular-4.0", "the fonts are replaced");
      await page.getByRole("button", { name: "Undo", exact: true }).first().click();
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Title") as unknown as { text: { font_id: string } }).text.font_id === "Helvetica", "one undo");
      expect(await fontsOf(page, id)).toEqual(["Helvetica", "Helvetica", "Garamond", "Helvetica"]);
    });
  });

  it("says in the text style that a name alone is not drawn, and repairs it with one choice", { timeout: 300_000 }, async () => {
    await inContext({}, async (page) => {
      const id = await importFile(page, app.base, await pack(design({ own: "inter-regular-4.0", style: "Amiri", range: "Inter" })));
      const notes = page.getByTestId("canvas-notes");
      const styled = notes.locator("button", { hasText: "Styled" });
      await expect.poll(() => styled.count()).toBe(1);
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("typography");
      await page.getByRole("button", { name: /text\.heading/ }).first().click();
      const field = page.locator('input[list$="-typo-families"]');
      await expect.poll(() => field.inputValue()).toBe("Amiri");
      await page.getByText("Amiri is not drawn: the style holds its name only.").waitFor();
      await shot(page, "1440-style-undrawn");
      await page.getByRole("button", { name: "Use Amiri" }).click();
      expect(await field.inputValue()).toBe("Amiri");
      expect(await page.getByRole("button", { name: "Use Amiri" }).count()).toBe(0);
      await page.getByRole("button", { name: "Save typography" }).click();
      await storedWhen(page, id, (_nodes, document) => (document as unknown as { tokens: { value: { font_family: string } }[] }).tokens[0]!.value.font_family === "amiri-regular-1.001", "the style names the face");
      // Drawn: the canvas notes do not name the styled layer any more.
      await expect.poll(() => styled.count()).toBe(0);
    });
  });

  it("fits narrower windows, light and dark, in both languages", { timeout: 300_000 }, async () => {
    for (const [width, height] of [[1440, 1000], [1100, 800], [390, 844]] as const) {
      for (const colorScheme of ["light", "dark"] as const) {
        for (const locale of ["en", "pl"] as const) {
          await inContext({ colorScheme, hasTouch: width === 390 }, async (page) => {
            const id = await importFile(page, app.base, await pack(design(MISSING)));
            await page.setViewportSize({ width, height });
            await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
            await page.goto(`${app.base}/p/${id}/design/page-1`);
            await openFromNotes(page, locale === "pl" ? "Zastąp brakujące kroje…" : "Replace missing fonts…");
            await page.locator('[data-missing-font="Helvetica"]').getByRole("combobox").selectOption("Inter");
            await page.locator('[data-missing-font="Garamond"]').getByRole("combobox").selectOption("Amiri");
            await expect.poll(() => page.getByTestId("replace-fonts-summary").innerText()).toContain("漢");
            await shot(page, `${width}-${colorScheme}-${locale}-chosen`);
            const box = (await dialog(page).boundingBox())!;
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            expect(box.y + box.height).toBeLessThanOrEqual(height);
            expect(await dialog(page).evaluate((element) => [...element.querySelectorAll("*")].filter((child) => child.scrollWidth > child.clientWidth + 1 && getComputedStyle(child).overflowX === "visible").length)).toBe(0);
            if (width === 390) {
              const low = await dialog(page).evaluate((element) => [...element.querySelectorAll("button, select")].filter((control) => control.getBoundingClientRect().height < 44).map((control) => control.textContent));
              expect(low).toEqual([]);
            }
          });
        }
      }
    }
  });
});
