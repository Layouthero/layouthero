/**
 * @vitest-environment node
 *
 * V5-F08, 0.4.7, "Arrange by links", in the built app: five screens thrown about a page are put in columns by the
 * links between them, from the command palette and from the Prototype tab, and undone. At 390 px the button stands in
 * the sheet. `V5F08_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type PrototypeLink } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedWhen, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

const OUT = process.env.SHOTS ?? (process.env.V5F08_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F08") : null);

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** A shop: the start leads to the list and the cart, the list to a product, the cart to payment. One screen is loose. */
const SCREENS: Array<[string, number, number]> = [
  ["start", 900, 500],
  ["list", 40, 40],
  ["product", 480, 80],
  ["cart", 700, 1100],
  ["pay", 60, 620],
  ["ideas", 1900, 40],
];
const LINKS: Array<[string, string]> = [["start", "list"], ["start", "cart"], ["list", "product"], ["cart", "pay"], ["product", "cart"], ["pay", "start"]];
/** Worked out by hand: columns 280 apart from the left of the linked screens (40), from their top (40), 348 down. */
const ARRANGED = { start: "40,40", list: "320,40", cart: "320,388", product: "600,40", pay: "600,388", ideas: "1900,40" };
const THROWN = Object.fromEntries(SCREENS.map(([name, x, y]) => [name, `${x},${y}`]));

async function project(id: string): Promise<Buffer> {
  const nodes = SCREENS.map(([name, x, y], index) =>
    boxNode(name, null, [], { kind: "frame", geometry: { x, y, width: 200, height: 300, rotation: 0 }, paint: { kind: "solid", r: 40 + index * 30, g: 90, b: 200 - index * 25, a: 255 } }),
  );
  const document = boxDocument(nodes);
  document.manifest.document_id = parseId(`doc-${id}`);
  document.manifest.project_id = parseId(`proj-${id}`);
  const page = document.manifest.pages[0]!;
  page.ordered_root_ids = nodes.map((node) => node.id);
  page.prototype = {
    start_frame_id: parseId("start"),
    links: LINKS.map(([from, to], index): PrototypeLink => ({ id: parseId(`link-${index}`), source_node_id: parseId(from), trigger: "click", target_frame_id: parseId(to) })),
  };
  return pack(document);
}

function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  const keep = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
  page.on("pageerror", (error) => keep(String(error)));
  page.on("console", (message) => void (message.type() === "error" && keep(message.text())));
  return errors;
}

const places = (document: StoredDocument) =>
  Object.fromEntries(
    nodesOf(document).map((node) => {
      const { geometry } = node as unknown as { geometry: { x: number; y: number } };
      return [node.name, `${geometry.x},${geometry.y}`];
    }),
  );
const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys(b).every((name) => a[name] === b[name]);
const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first().waitFor();

describe("arrange by links", () => {
  it("puts linked screens in columns from the palette and from the Prototype tab, as one step", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      const id = await importFile(page, app.base, await project("links"));
      const is = (what: string, expected: Record<string, string>) => storedWhen(page, id, (_, document) => same(places(document), expected), what);
      const shot = async (name: string) => void (OUT && (await page.screenshot({ path: path.join(OUT, `spacing-links-${name}-${app.engine}.png`) })));

      await shot("before");
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search commands").first().fill("Arrange by links");
      await page.keyboard.press("Enter");
      await said(page, "Arranged by links. Frames moved: 5.");
      await is("in columns", ARRANGED);
      await page.getByRole("button", { name: "Fit page" }).click();
      await shot("after");
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await is("as thrown", THROWN);

      await select(page, "start");
      const panel = page.locator(".lh-inspector").first();
      await page.getByRole("tab", { name: "Prototype" }).first().click();
      await panel.getByTestId("prototype-arrange").click();
      await is("in columns again", ARRANGED);
      await panel.getByTestId("prototype-arrange").click();
      await said(page, "Arranged by links. Frames moved: 0.");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("has the button in the sheet at 390 px, at a size for a finger", { timeout: 600_000 }, async () => {
    const touch = app.engine !== "firefox";
    const context = await app.context({ viewport: { width: 390, height: 780 }, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    const errors = errorsOf(page);
    try {
      await page.goto(`${app.base}/projects`);
      await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/zip", buffer: await project("links-phone") });
      await page.waitForURL(/\/p\/[^/]+\/design\//);
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await page.locator(".lh-design-panel-controls button").nth(0).click();
      await select(page, "start");
      await page.keyboard.press("Escape");
      await page.locator(".lh-design-panel-controls button").nth(2).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("tab", { name: "Prototype" }).click();
      const button = sheet.getByTestId("prototype-arrange");
      await button.scrollIntoViewIfNeeded();
      const box = (await button.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      if (touch) expect(box.height).toBeGreaterThanOrEqual(43.5);
      if (OUT) await page.screenshot({ path: path.join(OUT, "spacing-links-390.png") });
      await button.click();
      await said(page, "Arranged by links. Frames moved: 5.");
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
