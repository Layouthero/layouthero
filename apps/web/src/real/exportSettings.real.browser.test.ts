/**
 * @vitest-environment node
 *
 * V5-F14, release 0.4.3, in the built app: export rows on a layer, a preset, the slice tool, "Export all" as a ZIP with
 * folders whose files are the command line's, and the same controls on a phone at 44 px.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { fromJson, planExportAll, type Document } from "@layouthero/core";
import { exportAll, readZip } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { openDeliverPart } from "../test/browserApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, downloadOf, importFile, pack, projectIdOf, saved, select, startRealApp, storedJson, until, withScreen, type RealApp } from "../test/realApp.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

let app: RealApp;
let renderer: RustRenderer;
beforeAll(async () => {
  app = await startRealApp();
  renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm"))));
}, 180_000);
afterAll(async () => {
  renderer?.dispose();
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
const sample = (): Document =>
  documentOf("Export rows", [
    [
      layer("frame", "Board", [0, 0, 400, 300], { rgb: [250, 220, 0] }),
      layer("rect", "icons/card", [40, 40, 100, 60], { inside: "Board", rgb: [200, 20, 30] }),
      layer("rect", "Dot", [200, 100, 40, 40], { inside: "Board", rgb: [20, 90, 200] }),
      // A hidden layer cannot be chosen, so its row comes with the file: rows made before a layer was hidden.
      layer("rect", "Draft", [260, 100, 40, 40], { inside: "Board", rgb: [20, 90, 20], visible: false, export_settings: [{}] }),
    ],
  ]);

async function inContext(run: (page: Page) => Promise<void>, options: Parameters<RealApp["context"]>[0] = {}): Promise<void> {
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

type Stored = Awaited<ReturnType<typeof storedJson>>["document"];
const rowsOf = (document: Stored, name: string) => document.manifest.pages[0]!.nodes.find((node) => node.name === name)!.export_settings;
const areasOf = (document: Stored) => (document.manifest.pages[0] as unknown as { export_areas?: Array<{ name: string; rect: Record<string, number>; export_settings?: unknown[] }> }).export_areas ?? [];
/** The stored design, once it says what is expected. */
const stored = async (page: Page, id: string, ok: (document: Stored) => boolean, what: string): Promise<Stored> =>
  (await until(async () => (await storedJson(page, id)).document, ok, what, 30_000));

const exportSection = (page: Page): Locator => page.getByTestId("export-section");
/** The button that adds a row stands in the heading of the section, beside it. */
const addRow = (page: Page): Locator => page.getByRole("button", { name: "Add export row" });

describe("export settings in the built app", () => {
  it("rows and presets in the inspector, one row saved as one file, areas by the slice tool, and all as one ZIP", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(sample()));
      await select(page, "icons/card");
      await addRow(page).click();
      await addRow(page).click();
      expect(await exportSection(page).getByRole("textbox", { name: "Suffix" }).nth(1).inputValue()).toBe("@2x");
      const one = await downloadOf(page, () => exportSection(page).getByRole("button", { name: "Export row 2" }).click());
      // One file cannot make a folder: the slash stays an underscore.
      expect(one.name).toBe("icons_card@2x.png");

      await exportSection(page).getByRole("button", { name: "Save as preset" }).click();
      await exportSection(page).getByRole("textbox", { name: "Preset name" }).fill("Twice");
      await exportSection(page).getByRole("button", { name: "Save", exact: true }).click();
      await select(page, "Dot");
      await addRow(page).click();
      await exportSection(page).getByRole("combobox", { name: "Apply a preset" }).selectOption({ label: "Twice" });
      const asked = page.getByRole("dialog", { name: "Apply Twice?" });
      await asked.getByText("This replaces 1 row.").waitFor();
      await asked.getByRole("button", { name: "Replace" }).click();
      const rows = [{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }];
      await stored(page, id, (document) => JSON.stringify(rowsOf(document, "Dot")) === JSON.stringify(rows) && document.export_presets !== undefined, "the rows are not stored");

      // The slice tool: a drag makes an area, arrows move it, and it takes rows.
      const canvas = canvasOf(page);
      await canvas.focus();
      await page.keyboard.press("s");
      const panel = page.getByTestId("slice-panel");
      await panel.waitFor();
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + 40, box.y + box.height - 160);
      await page.mouse.down();
      await page.mouse.move(box.x + 140, box.y + box.height - 100, { steps: 5 });
      await page.mouse.up();
      const made = areasOf(await stored(page, id, (document) => areasOf(document).length === 1, "no area was made"))[0]!;
      await page.getByTestId("slice-area").waitFor();
      await canvas.focus();
      await page.keyboard.press("Shift+ArrowRight");
      await stored(page, id, (document) => areasOf(document)[0]!.rect.x === made.rect.x! + 10, "the arrows did not move the area");
      await page.keyboard.press("Alt+ArrowDown");
      await stored(page, id, (document) => areasOf(document)[0]!.rect.height === made.rect.height! + 1, "Alt and an arrow did not size the area");
      await panel.getByRole("textbox", { name: "Area name" }).fill("shots/corner");
      await panel.getByRole("textbox", { name: "Area name" }).press("Enter");
      await addRow(page).click();
      await stored(page, id, (document) => areasOf(document)[0]!.export_settings?.length === 1, "the area has no row");

      // "Area from selection": the box of the chosen layer, chosen in the tool at once.
      await canvas.focus();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await select(page, "Dot");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search commands").first().fill("Area from selection");
      await page.getByRole("option", { name: /Area from selection/ }).first().click();
      const second = areasOf(await stored(page, id, (document) => areasOf(document).length === 2, "no area around the selection"))[1]!;
      expect([second.rect.width, second.rect.height]).toEqual([40, 40]);
      await panel.getByRole("button", { name: "Delete area" }).click();
      await stored(page, id, (document) => areasOf(document).length === 1, "the area was not deleted");

      // Export all: the list first, with what will be missing; then the ZIP.
      await saved(page);
      const document = (await storedJson(page, id)).document;
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "export-areas");
      const card = page.getByTestId("export-all");
      await card.getByRole("button", { name: "List 6 files" }).click();
      const list = card.getByTestId("export-all-list");
      await list.waitFor({ timeout: 60_000 });
      const paths = await list.locator(".lh-export-all-path").allTextContents();
      expect([...paths].sort()).toEqual(["Dot.png", "Dot@2x.png", "Draft.png", "icons/card.png", "icons/card@2x.png", "shots/corner.png"]);
      expect(await list.locator("[data-missing]").textContent()).toContain("Will be missing: The layer is hidden.");
      const zip = await downloadOf(page, () => card.getByRole("button", { name: "Download ZIP" }).click());
      expect(zip.name).toBe("export-all.zip");
      await card.getByText("Saved export-all.zip with 5 files. 1 file will be missing.").waitFor();

      // The same files as the command line makes of the same design. PNG is packed by the platform's compressor, so
      // only Chromium is held to the bytes.
      const parsed = fromJson(JSON.stringify(document));
      const wanted = new Map<string, Uint8Array>();
      const run = await exportAll(
        { document: parsed, entries: planExportAll(parsed), renderer, imageProblem: () => null },
        { write: (entry, bytes) => void wanted.set(entry.path, bytes) },
      );
      expect(run.ok).toBe(true);
      const files = readZip(new Uint8Array(zip.bytes));
      expect(files.map((file) => file.path).sort()).toEqual([...wanted.keys()].sort());
      if (app.engine === "chromium") for (const file of files) expect(Buffer.from(file.bytes).equals(Buffer.from(wanted.get(file.path)!)), file.path).toBe(true);
    }),
  );

  it("on a phone the rows, the slice tool and Export all are there, each control at least 44 px", T, () =>
    inContext(
      async (page) => {
        // On a phone the library keeps its sidebar hidden, which `importFile` waits for.
        await page.goto(`${app.base}/projects`);
        await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await pack(sample()) });
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        const id = projectIdOf(page);
        const small = (scope: Locator) =>
          scope.locator("button, select, input:not([type=checkbox]), summary").evaluateAll((elements) =>
            elements
              .filter((element) => element.getClientRects().length > 0)
              .map((element) => ({ name: element.getAttribute("aria-label") ?? element.textContent ?? "", height: element.getBoundingClientRect().height }))
              .filter((item) => item.height < 43.5),
          );
        // The layers and the settings are sheets that open one at a time.
        await page.locator(".lh-design-panel-controls button").nth(0).click();
        await select(page, "Dot");
        await page.keyboard.press("Escape");
        const inspector = page.locator(".lh-design-panel-controls button").nth(2);
        await inspector.click();
        const sheet = page.getByRole("dialog");
        await addRow(page).click();
        await sheet.getByTestId("export-rows").waitFor();
        // The count of rows stands beside the button that adds one, not under it.
        const header = sheet.locator(".lh-inspector-part", { has: page.getByTestId("export-section") });
        const note = (await header.locator(".lh-inspector-note").first().boundingBox())!;
        expect(note.x + note.width).toBeLessThanOrEqual((await header.locator(".lh-inspector-add").first().boundingBox())!.x);
        await sheet.getByTestId("export-rows").getByText("More options").click();
        expect(await small(sheet.locator(".lh-inspector-part", { has: page.getByTestId("export-section") }))).toEqual([]);
        await stored(page, id, (document) => rowsOf(document, "Dot") !== undefined, "no row was stored");
        await page.keyboard.press("Escape");

        // The slice tool is one of the shapes on a phone; the area around the layer comes from the panel.
        await page.getByRole("button", { name: /^Shapes/ }).click();
        await page.getByRole("menuitem", { name: "Export area" }).click();
        await inspector.click();
        const panel = sheet.getByTestId("slice-panel");
        await panel.getByRole("button", { name: "Area from selection" }).click();
        await stored(page, id, (document) => areasOf(document).length === 1, "no area around the selection");
        await inspector.click();
        await addRow(page).click();
        expect(await small(panel)).toEqual([]);
        await stored(page, id, (document) => areasOf(document)[0]!.export_settings?.length === 1, "the area has no row");

        await saved(page);
        await page.goto(`${app.base}/p/${id}/deliver`);
        await openDeliverPart(page, "export-areas");
        const card = page.getByTestId("export-all");
        await card.getByRole("button", { name: "List 3 files" }).click();
        await card.getByTestId("export-all-list").waitFor({ timeout: 60_000 });
        expect(await small(card)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        const zip = await downloadOf(page, () => card.getByRole("button", { name: "Download ZIP" }).click());
        expect(readZip(new Uint8Array(zip.bytes))).toHaveLength(2);
      },
      { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: app.engine !== "firefox" },
    ),
  );
});
