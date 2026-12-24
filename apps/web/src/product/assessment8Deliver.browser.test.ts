/** @vitest-environment node */
// The eighth assessment, Deliver: a frame is chosen on its whole card, the buttons that are off say why beside them,
// a layer named in a note has the way to Design, and a single file is saved under the name of the project.
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, PHONE, useApp, type Look } from "./assessment6.shared.ts";
import { pair } from "./assessment7.shared.ts";
import { quiet } from "./assessment8.shared.ts";

const { on, base } = useApp();

const deliver = (options: object, look: Look, part: "export" | "export-areas" | "diagnostics", visit: (page: Page, project: string) => Promise<void>, document = pair()) =>
  on(options, look, async (page) => {
    const id = await importDocument(page, base(), document);
    await page.goto(`${base()}/p/${id}/deliver`);
    await openDeliverPart(page, part);
    await quiet(page);
    await visit(page, id);
  });

describe("choosing frames", () => {
  it.each([["1440", {}, {}], ["390", PHONE, { locale: "en", theme: "dark" }]] as [string, object, Look][])("at %s px the whole card is the control, it says so, and the reason stands by the buttons", async (_, options, look) => {
    await deliver(options, look, "export-areas", async (page) => {
      const card = page.getByTestId("export-area-frames").locator("button").first();
      await card.waitFor();
      const [off, on_] = look.locale === "en" ? ["Add", "On the list"] : ["Dodaj", "Na liście"];
      expect(await card.locator(".lh-export-frame-mark").textContent()).toBe(off);
      expect(await card.evaluate((it) => parseFloat(getComputedStyle(it).borderTopWidth))).toBeGreaterThan(0);

      const take = page.getByTestId("export-area-take");
      const why = page.getByTestId("export-area-empty");
      expect(await take.getAttribute("aria-describedby")).toBe("export-area-empty");
      expect(await page.getByTestId("export-area-package").getAttribute("aria-describedby")).toBe("export-area-empty");
      const [said, last] = [await box(why), await box(page.getByTestId("export-area-package"))];
      expect(said.y - last.y - last.height).toBeGreaterThanOrEqual(0);
      expect(said.y - last.y - last.height).toBeLessThanOrEqual(24);

      // The keyboard toggles it, and the name a screen reader says tells what the next press does.
      await card.focus();
      const named = await card.getAttribute("aria-label");
      await page.keyboard.press("Space");
      await expect.poll(() => card.getAttribute("data-added")).toBe("true");
      expect(await card.getAttribute("aria-label")).not.toBe(named);
      expect(await card.locator(".lh-export-frame-mark").textContent()).toBe(on_);
      expect(await why.count()).toBe(0);
      expect(await take.isDisabled()).toBe(false);
      await page.keyboard.press("Enter");
      await expect.poll(() => card.getAttribute("data-added")).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }, 60_000);
});

/** Six layers ask for more columns than their grid has, which the export says in one sentence: one note with six layers. */
function lacking() {
  const document = pair(6);
  const nodes = document.manifest.pages[0]!.nodes;
  nodes[0]!.layout = { kind: "grid", columns: 3, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
  for (const node of nodes) if (node.id.value.startsWith("row-")) node.grid_span = { columns: 5 };
  return document;
}

describe("export notes", () => {
  it("every layer of a note leads to Design, those folded away too", async () => {
    await deliver({}, {}, "diagnostics", async (page, id) => {
      const note = page.locator("[data-testid='deliver-diagnostic'][data-rule='GRID_SPAN_CLAMPED']");
      await note.waitFor();
      expect(await note.locator(".lh-note-layers > li:visible").count()).toBe(4);
      await note.locator("summary").click();
      expect(await note.locator("summary").textContent()).toBe("Pozostałe warstwy (2)");
      expect(await note.getByRole("button", { name: /Pokaż w Design/ }).count()).toBe(6);
      await note.locator(".lh-note-layers").getByRole("button").first().click();
      await page.waitForURL(new RegExp(`/p/${id}/design/.*node=row-0`));
    }, lacking());
  }, 90_000);
});

describe("single files", () => {
  it("are shown and saved under the name of the project, the pair of HTML and CSS with one name", async () => {
    await deliver({ acceptDownloads: true }, {}, "export", async (page) => {
      // The files are listed when the export is ready; until then the first such list is that of another part.
      await page.getByTestId("export-files").waitFor();
      await page.locator("details.lh-export-single > summary").first().click();
      const names = await page.locator(".lh-export-single").first().getByRole("button", { name: /^Pobierz .*\.(html|css)$/ }).evaluateAll((all) => all.map((it) => it.getAttribute("title")!));
      expect(names.length).toBeGreaterThanOrEqual(2);
      expect(names.filter((name) => /^document-/.test(name))).toEqual([]);
      const html = names.find((name) => name.endsWith(".html"))!;
      expect(names).toContain(html.replace(/\.html$/, ".css"));
      const waiting = page.waitForEvent("download");
      await page.locator(".lh-export-single").first().getByRole("button", { name: `Pobierz ${html}` }).click();
      expect((await waiting).suggestedFilename()).toBe(html);
    });
  }, 90_000);
});
