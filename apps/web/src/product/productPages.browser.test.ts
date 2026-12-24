/**
 * @vitest-environment node
 *
 * The pages about the product in Chromium: the picture is drawn by the engine, the steps are lines
 * and a key looks the same in Help, in the starter materials and in Settings.
 */
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serveApp } from "../test/browserApp.ts";

let browser: Browser;
let app: Awaited<ReturnType<typeof serveApp>>;
let page: Page;

beforeAll(async () => {
  app = await serveApp();
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ locale: "pl-PL", viewport: { width: 1440, height: 900 } });
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await app?.close();
});

const key = (selector: string) =>
  page.locator(selector).filter({ hasText: /^V$/ }).first().evaluate((element) => {
    const { backgroundColor, borderRadius, borderTopColor, color, fontSize, fontWeight, height, paddingLeft, width } = getComputedStyle(element);
    // The size of the letters follows the page around the key: a page to read is larger than the Help over a screen (assessment 9).
    const room = [parseFloat(height), parseFloat(width)].map((value) => Math.round(value / parseFloat(fontSize)));
    return { backgroundColor, borderRadius, borderTopColor, color, fontWeight, paddingLeft, room };
  });

it("a key has one look in the materials and in the Help", async () => {
  await page.goto(`${app.base}/starter-materials`);
  const materials = await key(".lh-doc-table code");
  await page.getByRole("button", { name: "Otwórz pomoc i skróty" }).first().click();
  expect(await key("#help-drawer kbd")).toEqual(materials);
}, 120_000);

it("the product page shows a picture that is not stretched, and every step in one line", async () => {
  await page.goto(`${app.base}/product`);
  const picture = page.getByTestId("product-picture").locator("img");
  await picture.waitFor({ timeout: 60_000 });
  // The picture itself, without the canvas around it.
  const size = await picture.evaluate((img: HTMLImageElement) => {
    const edge = 2 * parseFloat(getComputedStyle(img).paddingTop);
    return { drawn: img.naturalWidth / img.naturalHeight, shown: (img.clientWidth - edge) / (img.clientHeight - edge), height: img.clientHeight };
  });
  expect(size.height).toBeGreaterThan(200);
  expect(size.shown).toBeCloseTo(size.drawn, 1);
  const steps = await page.locator("[data-testid=product-session] ol > li").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
  expect(steps).toHaveLength(5);
  for (const height of steps) expect(height).toBeLessThan(30);
}, 120_000);

it("the contents stand right under the head on both pages, and the picture is as wide as the column", async () => {
  try {
    for (const width of [390, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/product", "/starter-materials"]) {
        await page.goto(`${app.base}${path}`);
        const nav = page.locator(".lh-doc-contents");
        await nav.waitFor();
        expect(await nav.evaluate((element) => element.previousElementSibling?.tagName), `${path} ${width}`).toBe("HEADER");
      }
      await page.goto(`${app.base}/product`);
      const picture = page.getByTestId("product-picture").locator("img");
      await picture.waitFor({ timeout: 60_000 });
      const edges = await picture.evaluate((img) => {
        const main = img.closest(".lh-main")!;
        const style = getComputedStyle(main);
        const box = main.getBoundingClientRect();
        const seen = img.getBoundingClientRect();
        return { start: seen.left - box.left - parseFloat(style.paddingLeft), end: box.left + main.clientWidth - parseFloat(style.paddingRight) - seen.right };
      });
      expect(Math.abs(edges.start), `start ${width}`).toBeLessThanOrEqual(1);
      expect(Math.abs(edges.end), `end ${width}`).toBeLessThanOrEqual(1);
    }
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
  }
}, 120_000);

it("the contents mark the part that is read, and the pressed one when the page ends before it", async () => {
  await page.goto(`${app.base}/product`);
  await page.getByTestId("product-picture").locator("img").waitFor({ timeout: 60_000 });
  const marked = page.locator(".lh-doc-contents a[aria-current]");
  await expect.poll(() => marked.allTextContents()).toEqual(["Co zrobisz w LayoutHero"]);
  const links = await page.locator(".lh-doc-contents a").allTextContents();
  for (const name of links) {
    await page.locator(".lh-doc-contents").getByRole("link", { name, exact: true }).click();
    await expect.poll(() => marked.allTextContents(), { message: name }).toEqual([name]);
  }
  await page.locator(".lh-main").evaluate((main) => main.scrollTo({ top: 0 }));
  await expect.poll(() => marked.allTextContents()).toEqual([links[0]]);
}, 120_000);
