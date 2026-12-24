/**
 * @vitest-environment node
 *
 * The website for different widths in Chromium: at every width of the window one frame is seen, the one that fits,
 * and the page does not scroll sideways where the narrowest frame fits.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { exportFittedWebsite, exportHtml } from "@layouthero/export";
import { boxDocument, boxNode } from "./layoutBoxes.test.util.ts";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

const frame = (id: string, name: string, x: number, width: number, height: number, over: Partial<Node> = {}) =>
  boxNode(id, null, [`${id}-in`], { name, geometry: { x, y: 0, width, height, rotation: 0 }, ...over });

function landing() {
  const document = boxDocument([frame("desk", "Landing / Desktop", 0, 1440, 960)]);
  const page = document.manifest.pages[0]!;
  const phone = frame("phone", "Landing / Mobile", 1520, 390, 844);
  const tablet = frame("tablet", "Landing / Tablet", 2000, 768, 900, { size_mode: ["fill", "fixed"] });
  page.nodes.push(phone, tablet, ...["desk", "phone", "tablet"].map((id) => boxNode(`${id}-in`, id, [])));
  page.ordered_root_ids.push(parseId("phone"), parseId("tablet"));
  return document;
}

describe("website for different widths (Chromium)", () => {
  it("shows the frame that fits at each width of the window, at the edges of a range too", async () => {
    const document = landing();
    const site = exportFittedWebsite(document, { format: "html" })!;
    const plain = exportHtml(document, { format: "html" }).files[0]!.content;
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const at = async (html: string, width: number) => {
        await page.setViewportSize({ width, height: 800 });
        await page.setContent(html);
        return page.evaluate(() => ({
          seen: ["desk", "phone", "tablet"].filter((id) => document.querySelector(`.lh-id-${id}`)!.getClientRects().length > 0),
          sideways: document.documentElement.scrollWidth - window.innerWidth,
          tall: document.documentElement.scrollHeight,
          left: Math.round(document.querySelector(".lh-document")!.getBoundingClientRect().left),
        }));
      };
      const html = site.files[0]!.content;
      // Narrower than the narrowest frame: that frame, whole, with the rest of it a scroll away.
      expect(await at(html, 360)).toEqual({ seen: ["phone"], sideways: 30, tall: 844, left: 0 });
      expect(await at(html, 390)).toEqual({ seen: ["phone"], sideways: 0, tall: 844, left: 0 });
      expect(await at(html, 767)).toMatchObject({ seen: ["phone"], sideways: 0 });
      // A frame that fills the width takes the whole window.
      expect(await at(html, 768)).toEqual({ seen: ["tablet"], sideways: 0, tall: 900, left: 0 });
      expect(await at(html, 1439)).toEqual({ seen: ["tablet"], sideways: 0, tall: 900, left: 0 });
      expect(await at(html, 1440)).toEqual({ seen: ["desk"], sideways: 0, tall: 960, left: 0 });
      expect((await at(html, 1920)).left).toBe(240);
      // The plain page is as it was: all the frames, as wide as the canvas.
      const wide = await at(plain, 390);
      expect(wide.seen).toEqual(["desk", "phone", "tablet"]);
      expect(wide.sideways).toBeGreaterThan(1000);
    } finally {
      await context.close();
    }
  }, 60_000);
});
