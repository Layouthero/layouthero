/**
 * @vitest-environment node
 *
 * What the sixth assessment of the look found in Deliver, Play and the information pages, in the production build in headless Chromium.
 */
import { parseId } from "@layouthero/core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { importDocument, openDeliverPart } from "../test/browserApp.ts";
import { box, PHONE, useApp } from "./assessment6.shared.ts";
import { makeDocument, makeNode } from "./go14.browserFixtures.ts";

const { on, base } = useApp();
type Doc = ReturnType<typeof makeDocument>;
const OVERLAY = "Szczegóły (nakładka)";

/** Two frames with long names; "Pay" opens an overlay as large as the screen and "Next" leads to a frame that is gone. */
function shop(): Doc {
  const document = makeDocument();
  const page = document.manifest.pages[0]!;
  const white = { kind: "solid", r: 255, g: 255, b: 255, a: 255 } as const;
  page.name = "Sklep z naczyniami na jesień i zimę";
  Object.assign(page.nodes[0]!, { name: "Strona główna sklepu z bardzo długą nazwą na komputer", paint: white });
  Object.assign(page.nodes[0]!.geometry, { x: 0, y: 0, width: 390, height: 700 });
  const button = (id: string, name: string, y: number) => {
    const node = makeNode({ id: parseId(id), kind: "rect", name, geometry: { x: 24, y, width: 200, height: 48, rotation: 0 }, paint: { kind: "solid", r: 40, g: 40, b: 60, a: 255 } });
    node.parent_id = parseId("frame-1");
    page.nodes[0]!.children.push(node.id);
    return node;
  };
  const overlay = makeNode({ id: parseId("over"), kind: "frame", name: OVERLAY, geometry: { x: 500, y: 0, width: 390, height: 700, rotation: 0 }, paint: white });
  page.nodes.push(button("pay", "Zapłać", 200), button("next", "Dalej", 320), overlay);
  page.ordered_root_ids.push(overlay.id);
  page.prototype = {
    links: [
      { id: parseId("l-pay"), source_node_id: parseId("pay"), trigger: "click", target_frame_id: overlay.id, action: "open_overlay", overlay: { modal: true, position: "center", close_on_outside_click: true } },
      { id: parseId("l-gone"), source_node_id: parseId("next"), trigger: "click", target_frame_id: parseId("gone") },
    ],
  };
  return document;
}

async function played(options: object, visit: (page: Page) => Promise<void>): Promise<void> {
  await on(options, {}, async (page) => {
    const id = await importDocument(page, base(), shop());
    await page.goto(`${base()}/p/${id}/play`);
    await page.getByTestId("play-frame-img").waitFor();
    await visit(page);
  });
}

describe("Play", () => {
  it("the places to press are shown by an edge with a glow, without a colour over the design", async () => {
    await played({}, async (page) => {
      await page.getByTestId("play-viewport").click({ position: { x: 10, y: 10 } });
      const looks = () => page.getByTestId("play-hotspot-l-pay").evaluate((place) => { const css = getComputedStyle(place); return [css.backgroundColor, css.boxShadow !== "none"]; });
      await page.locator(".lh-play-stage[data-hint]").waitFor();
      expect(await looks()).toEqual(["rgba(0, 0, 0, 0)", true]);
      await page.getByTestId("play-hotspot-l-pay").hover();
      expect(await looks()).toEqual(["rgba(0, 0, 0, 0)", true]);
    });
  }, 60_000);

  it("the words about a broken link stand beside its place", async () => {
    await played({}, async (page) => {
      const place = await box(page.getByTestId("play-hotspot-l-gone"));
      const words = await box(page.locator(".lh-play-note-text"));
      expect(words.y >= place.y + place.height || words.y + words.height <= place.y).toBe(true);
      const frame = await box(page.getByTestId("play-frame-img"));
      expect(words.x).toBeGreaterThanOrEqual(frame.x);
      expect(words.x + words.width).toBeLessThanOrEqual(frame.x + frame.width);
    });
  }, 60_000);

  it("an overlay as large as the screen has a ring for the keyboard, and a phone shows its whole name", async () => {
    await played({}, async (page) => {
      await page.getByTestId("play-hotspot-l-pay").focus();
      await page.keyboard.press("Enter");
      const ring = await page.getByTestId("play-overlay").evaluate((it) => [getComputedStyle(it).outlineStyle, getComputedStyle(it).outlineColor]);
      const accent = await page.evaluate(() => { const probe = document.createElement("i"); probe.style.color = "var(--accent)"; document.body.append(probe); const { color } = getComputedStyle(probe); probe.remove(); return color; });
      expect(ring).toEqual(["solid", accent]);
    });
    await played(PHONE, async (page) => {
      await page.getByTestId("play-hotspot-l-pay").click();
      await page.getByTestId("play-overlay-img").waitFor();
      // What is said about a link of the screen below stays below.
      const words = await box(page.locator(".lh-play-note-text"));
      expect(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x!, y!)?.closest(".lh-play-overlay")), [words.x + words.width / 2, words.y + words.height / 2])).toBe(true);
      const name = page.locator(".lh-play-overlay-name");
      expect(await name.innerText()).toBe(OVERLAY);
      expect(await name.evaluate((it) => it.scrollWidth <= it.clientWidth && it.scrollHeight <= it.clientHeight + 1)).toBe(true);
      await page.keyboard.press("Escape");
      await expect.poll(() => page.getByTestId("play-overlay").count()).toBe(0);
    });
  }, 90_000);

  it.each([320, 390])("at %i px the bar about the first frame is one row", async (width) => {
    await played({ ...PHONE, viewport: { width, height: 700 } }, async (page) => {
      // One control, whole, over the width of the bar.
      expect(await page.getByTestId("play-start").locator("button").count()).toBe(1);
      expect(await page.getByTestId("play-start-menu").locator("span").evaluate((it) => it.scrollWidth <= it.clientWidth && it.scrollHeight <= it.clientHeight + 1)).toBe(true);
      expect((await box(page.getByTestId("play-start"))).height).toBeLessThanOrEqual(64);
    });
  }, 60_000);
});

describe("Deliver", () => {
  const delivered = (viewport: { width: number; height: number }, part: "code" | "export-areas", visit: (page: Page) => Promise<void>) =>
    on({ viewport }, {}, async (page) => {
      const id = await importDocument(page, base(), shop());
      await page.goto(`${base()}/p/${id}/deliver`);
      await openDeliverPart(page, part);
      await visit(page);
    });

  it.each([[1440, 900], [1100, 800], [390, 844]] as const)("at %i px scale, shadows and download have their place by the pictures", async (width, height) => {
    await delivered({ width, height }, "export-areas", async (page) => {
      const pictures = page.getByTestId("export-area-frames");
      await pictures.waitFor();
      const [what, scale, pack] = [await box(pictures), await box(page.locator("#export-area-scale")), await box(page.getByTestId("export-area-package"))];
      if (width < 1100) return expect(scale.y).toBeGreaterThan(what.y + what.height);
      expect(scale.x).toBeGreaterThanOrEqual(what.x + what.width);
      expect(pack.x).toBeGreaterThanOrEqual(what.x + what.width);
      expect(pack.y + pack.height).toBeLessThanOrEqual(height);
      const card = await box(page.getByTestId("export-areas-card"));
      expect(what.width).toBeGreaterThan(card.width * 0.55);
      expect((await box(pictures.locator("li").first())).width).toBeGreaterThan(what.width * 0.42);
    });
  }, 60_000);

  it("the number of lines is said once, the tabs keep the end of their names, the choice of the layer stands level with the button", async () => {
    await delivered({ width: 1440, height: 900 }, "code", async (page) => {
      const tabs = page.getByRole("tab");
      await tabs.first().waitFor();
      const files = await tabs.evaluateAll((items) => items.map((item) => ({ title: item.getAttribute("title")!, name: item.getAttribute("aria-label"), text: item.textContent!, width: item.getBoundingClientRect().width })));
      for (const file of files) {
        if (file.name) expect(file.text.slice(-5)).toBe(file.name.slice(-5));
      }
      const [select, copy] = [await box(page.getByTestId("code-layer-select")), await box(page.getByTestId("code-copy"))];
      expect(Math.abs(select.y + select.height / 2 - (copy.y + copy.height / 2))).toBeLessThan(0.6);
      const said = await page.locator(".lh-code-inspector").evaluate((all) => {
        const copyOf = all.cloneNode(true) as HTMLElement;
        const count = /\d+/.exec(copyOf.querySelector('[data-testid="code-status"]')!.textContent!)![0];
        copyOf.querySelectorAll("pre,.lh-code-scroll").forEach((part) => part.remove());
        return copyOf.textContent!.split(count).length - 1;
      });
      expect(said).toBe(1);
    });
  }, 60_000);
});

describe("the information pages", () => {
  const PAGES = ["/product", "/starter-materials"];
  const back = (page: Page) => page.locator(".lh-doc-page > header").getByRole("link", { name: "Wróć do projektów" });

  it("the way back stands in one place on both, and the contents stay in sight while reading", async () => {
    await on({}, {}, async (page) => {
      const at: number[][] = [];
      for (const path of PAGES) {
        await page.goto(`${base()}${path}`);
        // Both in one read, so that they come from one moment.
        at.push(await back(page).evaluate((link) => { const way = link.getBoundingClientRect(); const title = link.closest("header")!.querySelector("h1")!.getBoundingClientRect(); return [Math.round(way.right), Math.round(way.y - title.y)]; }));
        await page.locator(".lh-main").evaluate((main) => main.scrollTo({ top: main.scrollHeight / 2 }));
        await page.waitForFunction(() => { const nav = document.querySelector(".lh-doc-contents")!.getBoundingClientRect(); return nav.y > 0 && nav.bottom <= 900; });
      }
      expect(at[0]).toEqual(at[1]);
    });
  }, 60_000);

  it("on a phone the contents are one line that opens, leads to a part and folds again", async () => {
    await on(PHONE, {}, async (page) => {
      for (const path of PAGES) {
        await page.goto(`${base()}${path}`);
        const nav = page.locator(".lh-doc-contents");
        await nav.waitFor();
        expect((await box(nav)).height).toBeLessThanOrEqual(50);
        await nav.locator("summary").click();
        const link = nav.getByRole("link").nth(2);
        const id = (await link.getAttribute("href"))!.slice(1);
        expect((await box(link)).height).toBeGreaterThanOrEqual(44);
        await link.click();
        await expect.poll(async () => (await box(nav)).height).toBeLessThanOrEqual(50);
        await expect.poll(() => page.locator(`[id="${id}"]`).evaluate((part) => part.getBoundingClientRect().top < 400)).toBe(true);
      }
    });
  }, 60_000);
});
