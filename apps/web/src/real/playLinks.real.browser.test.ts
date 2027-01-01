/**
 * @vitest-environment node
 *
 * Site links (`links.site.1`) in Play on the built app: a link of a layer and a link of a text
 * move inside Play, a `node:` link scrolls to its layer, Back and Restart work as with prototype
 * links, and a broken target says so. Real clicks, in Chromium, Firefox and WebKit.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { close, cutOffByNextPage, importFile, pack, saved, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";
import { largestDifference } from "../test/textWalk.ts";

const SHOTS = process.env.LH_SHOTS;
type Rgb = [number, number, number];
const RED: Rgb = [210, 20, 30];
const BLUE: Rgb = [20, 40, 200];

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

async function inContext(run: (page: Page) => Promise<void>, options?: Parameters<RealApp["context"]>[0]): Promise<void> {
  const context = await app.context(options);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && problems.push(message.text())));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const frame = (name: string, box: [number, number, number, number], rgb: Rgb): Node => layer("frame", name, box, { rgb });

function site(): Document {
  const doc = documentOf("Site links", [
    [
      frame("Home", [0, 0, 390, 2000], RED),
      layer("rect", "GoSecond", [40, 100, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "page:page-2" } }),
      layer("rect", "GoDeep", [40, 200, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "node:DeepTarget" } }),
      layer("rect", "GoDeep2", [40, 300, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "node:DeepOnSecond" } }),
      layer("rect", "Broken", [40, 400, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "page:gone" } }),
      layer("text", "Docs", [16, 520, 328, 24], {
        inside: "Home",
        rgb: [24, 27, 42],
        text: { characters: "Read the docs", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 9, end: 13, link: "page:page-2" }] },
      }),
      layer("rect", "ProtoBtn", [40, 600, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "https://example.org/terms" } }),
      layer("rect", "DeepTarget", [40, 1500, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
    ],
    [
      frame("Second", [0, 0, 390, 1600], BLUE),
      layer("rect", "BackHome", [40, 100, 200, 60], { inside: "Second", rgb: [10, 160, 60], link: { to: "page:page-1" } }),
      layer("rect", "DeepOnSecond", [40, 1300, 200, 60], { inside: "Second", rgb: [10, 160, 60] }),
    ],
  ]);
  doc.manifest.pages[0]!.prototype = {
    links: [{ id: parseId("proto-1"), source_node_id: parseId("ProtoBtn"), target_frame_id: parseId("Second"), trigger: "click" }],
    start_frame_id: parseId("Home"),
  } as never;
  return doc;
}

const openPreview = async (page: Page) => {
  await saved(page);
  await page.getByTestId("open-prototype-preview").click();
};
const shows = async (page: Page, name: string) => {
  // A phone shows the bare frame name, a wider window says "Frame: …".
  await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === name || text === `Frame: ${name}`, name);
};
const shot = async (page: Page, name: string) => void (SHOTS && fs.writeFileSync(`${SHOTS}/${name}.png`, await page.screenshot()));
const scrollTop = (page: Page) => page.getByTestId("play-viewport").evaluate((element) => (element as HTMLElement).scrollTop);

describe("site links in Play", () => {
  it("a layer link and a run link move inside Play, and Back returns", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(site()));
      await openPreview(page);
      await shows(page, "Home");
      await shot(page, "play-links-home-1440");
      // A prototype click link on the same layer wins: no site link over ProtoBtn.
      expect(await page.getByTestId("play-layerlink-ProtoBtn").count()).toBe(0);
      expect(await page.getByTestId("play-hotspot-proto-1").count()).toBe(1);
      await page.getByTestId("play-layerlink-GoSecond").click();
      await shows(page, "Second");
      await page.getByTestId("play-back").click();
      await shows(page, "Home");
      await page.getByRole("button", { name: /docs/ }).first().click();
      await shows(page, "Second");
      await page.getByTestId("play-restart").click();
      await shows(page, "Home");
    }),
  );

  for (const colorScheme of ["light", "dark"] as const) {
    it(`a link under the pointer, and pressed, leaves the design as it is (${colorScheme})`, { timeout: 120_000 }, () =>
      inContext(async (page) => {
        const words = (name: string, y: number, link: string, inside: string) =>
          layer("text", name, [40, y, 280, 24], { inside, rgb: [24, 27, 42], text: { characters: "Read the docs", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 9, end: 13, link }] } });
        const doc = documentOf("Under the pointer", [
          [
            frame("Home", [0, 0, 390, 700], RED),
            layer("rect", "ToPage", [40, 40, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "page:page-2" } }),
            layer("rect", "ToPlace", [40, 120, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "node:Words" } }),
            layer("rect", "Gone", [40, 200, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "page:gone" } }),
            layer("rect", "ToAddress", [40, 320, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "https://example.org/terms" } }),
            words("Words", 420, "page:page-2", "Home"),
            words("GoneWords", 480, "page:gone", "Home"),
            layer("rect", "OpenSheet", [40, 600, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
            frame("Sheet", [500, 0, 340, 300], BLUE),
            layer("rect", "FromSheet", [20, 40, 200, 60], { inside: "Sheet", rgb: [10, 160, 60], link: { to: "page:page-2" } }),
            words("SheetWords", 160, "page:page-2", "Sheet"),
          ],
          [frame("Second", [0, 0, 390, 700], BLUE)],
        ]);
        doc.manifest.pages[0]!.prototype = {
          links: [{ id: parseId("proto-1"), source_node_id: parseId("OpenSheet"), target_frame_id: parseId("Sheet"), trigger: "click", action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } }],
          start_frame_id: parseId("Home"),
        } as never;
        await importFile(page, app.base, await pack(doc));
        await openPreview(page);
        await shows(page, "Home");
        const same = async (links: string, expected: number) => {
          const all = page.locator(links);
          await until(() => all.count(), (count) => count === expected, `${expected} links`);
          for (let index = 0; index < expected; index += 1) {
            const box = (await all.nth(index).boundingBox())!;
            // Inside the edge: a broken link keeps its red line, and its sentence stands beside it.
            const clip = { x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 };
            const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
            await page.mouse.move(2, 2);
            const rest = await page.screenshot({ clip });
            await page.mouse.move(x, y);
            expect(await all.nth(index).evaluate((element) => element.matches(":hover")), `link ${index} is under the pointer`).toBe(true);
            await page.waitForTimeout(250);
            expect(await largestDifference(page, rest, await page.screenshot({ clip })), `link ${index} under the pointer`).toBeLessThanOrEqual(2);
            await page.mouse.down();
            const pressed = await page.screenshot({ clip });
            await page.mouse.move(2, 2);
            await page.mouse.up();
            expect(await largestDifference(page, rest, pressed), `link ${index} pressed`).toBeLessThanOrEqual(2);
          }
        };
        await same(".lh-play-layerlink, .lh-play-textlink", 6);
        await shot(page, `play-links-pointer-${colorScheme}`);
        await page.getByTestId("play-hotspot-proto-1").click();
        await page.getByTestId("play-overlay").waitFor();
        await same('[data-testid="play-overlay"] :is(.lh-play-layerlink, .lh-play-textlink)', 2);
      }, { colorScheme }),
    );
  }

  it("a broken link says so and does nothing on click", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(site()));
      await openPreview(page);
      await shows(page, "Home");
      const broken = page.getByTestId("play-layerlink-Broken");
      await until(() => broken.count(), (count) => count === 1, "the broken link");
      expect(await broken.getAttribute("aria-disabled")).toBe("true");
      expect(await broken.locator("xpath=following-sibling::*[1]").innerText()).toContain("no longer in the project");
      await broken.click({ force: true });
      await shows(page, "Home");
    }),
  );

  it("a node: link scrolls to its layer; Back returns to the scroll place", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(site()));
      await page.setViewportSize({ width: 390, height: 700 });
      await openPreview(page);
      await shows(page, "Home");
      await shot(page, "play-links-home-390");
      await page.getByTestId("play-layerlink-GoDeep").click();
      const deepScroll = await until(async () => scrollTop(page), (value) => value > 900, "scroll to the deep layer");
      // A DOM click: the link is off-screen after the deep scroll, and scrolling it into view
      // first would change the scroll place that Back must return to.
      await page.getByTestId("play-layerlink-GoDeep2").evaluate((element) => (element as HTMLElement).click());
      await shows(page, "Second");
      await until(async () => scrollTop(page), (value) => value > 0, "scroll on the second frame");
      await page.getByTestId("play-back").click();
      await shows(page, "Home");
      // The bar names the screen before its picture stands; the place comes back together with the picture.
      await until(async () => scrollTop(page), (value) => close([value], [deepScroll], 2), "Back returns to the scroll place");
      await page.getByTestId("play-layerlink-GoSecond").click();
      await shows(page, "Second");
      await page.getByTestId("play-restart").click();
      await shows(page, "Home");
      await until(async () => scrollTop(page), (value) => value === 0, "restart scrolls to the top");
    }),
  );

  const places = () => {
    const doc = documentOf("Places", [
      [
        frame("Home", [0, 0, 390, 2000], RED),
        layer("rect", "GoDeep", [40, 200, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "node:DeepTarget" } }),
        layer("rect", "OpenSheet", [40, 300, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
        layer("rect", "GoSecond", [40, 400, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "page:page-2" } }),
        layer("rect", "DeepTarget", [40, 1500, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
        frame("Sheet", [500, 0, 300, 300], BLUE),
        layer("rect", "FromSheet", [20, 40, 200, 60], { inside: "Sheet", rgb: [10, 160, 60], link: { to: "node:DeepTarget" } }),
      ],
      [frame("Second", [0, 0, 390, 1600], BLUE)],
    ]);
    doc.manifest.pages[0]!.prototype = {
      links: [{ id: parseId("proto-1"), source_node_id: parseId("OpenSheet"), target_frame_id: parseId("Sheet"), trigger: "click", action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } }],
      start_frame_id: parseId("Home"),
    } as never;
    return doc;
  };
  const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? "");
  const startPlaces = async (page: Page, width = 390, height = 700) => {
    await importFile(page, app.base, await pack(places()));
    await page.setViewportSize({ width, height });
    await openPreview(page);
    await shows(page, "Home");
    await until(() => page.getByTestId("play-layerlink-GoDeep").count(), (count) => count === 1, "the links");
  };
  const enabled = (page: Page, testId: string) => page.getByTestId(testId).isEnabled();
  const atTop = (page: Page, top: number) => until(async () => scrollTop(page), (value) => close([value], [top], 2), `scroll place ${top}`);

  for (const [width, height] of [[1440, 900], [390, 700]] as const) {
    it(`a link to a place on the same screen: Back returns the place and the focus, Restart works (${width})`, { timeout: 120_000 }, () =>
      inContext(async (page) => {
        await startPlaces(page, width, height);
        expect(await enabled(page, "play-back")).toBe(false);
        await page.getByTestId("play-viewport").evaluate((element) => ((element as HTMLElement).scrollTop = 60));
        await page.getByTestId("play-layerlink-GoDeep").focus();
        await atTop(page, 60);
        await page.keyboard.press("Enter");
        await until(async () => scrollTop(page), (value) => value > 500, "scroll to the place");
        expect(await enabled(page, "play-back")).toBe(true);
        expect(await enabled(page, "play-restart")).toBe(true);
        await page.getByTestId("play-back").click();
        await atTop(page, 60);
        expect(await focused(page)).toBe("play-layerlink-GoDeep");
        expect(await enabled(page, "play-back")).toBe(false);
        expect(await enabled(page, "play-restart")).toBe(false);

        await page.keyboard.press("Enter");
        await until(async () => scrollTop(page), (value) => value > 500, "scroll to the place again");
        await page.getByTestId("play-restart").click();
        await atTop(page, 0);
        expect(await focused(page)).toBe("play-frame-name");
        expect(await enabled(page, "play-back")).toBe(false);
      }),
    );
  }

  it("Back walks a place, then another screen, then returns both", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await startPlaces(page);
      await page.getByTestId("play-layerlink-GoDeep").click();
      const deep = await until(async () => scrollTop(page), (value) => value > 500, "scroll to the place");
      await page.getByTestId("play-layerlink-GoSecond").evaluate((element) => (element as HTMLElement).click());
      await shows(page, "Second");
      await page.getByTestId("play-back").click();
      await shows(page, "Home");
      await atTop(page, deep);
      await page.getByTestId("play-back").click();
      await atTop(page, 0);
      await until(async () => focused(page), (value) => value === "play-layerlink-GoDeep", "focus on the link");
      expect(await enabled(page, "play-back")).toBe(false);
    }),
  );

  it("a place link in an overlay: Back opens the overlay again where the person was", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      await startPlaces(page);
      await page.getByTestId("play-hotspot-proto-1").click();
      await page.getByTestId("play-layerlink-FromSheet").click();
      await until(async () => page.getByTestId("play-overlay").count(), (count) => count === 0, "the overlay closes");
      await until(async () => scrollTop(page), (value) => value > 500, "scroll to the place");
      await page.getByTestId("play-back").click();
      await until(async () => page.getByTestId("play-overlay").count(), (count) => count === 1, "the overlay is back");
      await atTop(page, 0);
      await until(async () => focused(page), (value) => value === "play-layerlink-FromSheet", "focus on the link in the overlay");
    }),
  );

  it("on a screen that does not scroll a place link leaves Back off", { timeout: 120_000 }, () =>
    inContext(async (page) => {
      const doc = documentOf("Short", [[
        frame("Home", [0, 0, 390, 400], RED),
        layer("rect", "GoDown", [40, 40, 200, 60], { inside: "Home", rgb: [10, 160, 60], link: { to: "node:Low" } }),
        layer("rect", "Low", [40, 300, 200, 60], { inside: "Home", rgb: [10, 160, 60] }),
      ]]);
      doc.manifest.pages[0]!.prototype = { links: [], start_frame_id: parseId("Home") } as never;
      await importFile(page, app.base, await pack(doc));
      await openPreview(page);
      await shows(page, "Home");
      await page.getByTestId("play-layerlink-GoDown").click();
      expect(await enabled(page, "play-back")).toBe(false);
      expect(await enabled(page, "play-restart")).toBe(false);
      expect(await focused(page)).toBe("play-layerlink-GoDown");
    }),
  );

  const brokenPlaces = () => {
    const bad = (name: string, x: number, y: number, width = 60) => layer("rect", name, [x, y, width, 40], { inside: "Home", rgb: [10, 160, 60], link: { to: "page:gone" } });
    const doc = documentOf("Broken places", [[
      frame("Home", [0, 0, 390, 700], RED),
      bad("TopLeft", 0, 0),
      bad("TopRight", 330, 100),
      bad("Middle", 165, 250),
      bad("LeftOfMiddle", 90, 350),
      bad("RightOfMiddle", 240, 450),
      bad("BottomRight", 330, 660),
      layer("text", "Words", [300, 540, 70, 48], {
        inside: "Home",
        rgb: [24, 27, 42],
        text: { characters: "Read on and on", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 5, end: 14, link: "page:gone" }] },
      }),
    ]]);
    doc.manifest.pages[0]!.prototype = { links: [], start_frame_id: parseId("Home") } as never;
    return doc;
  };

  for (const locale of ["en", "pl"] as const) {
    for (const [width, height, scheme] of [[1440, 900, "light"], [1024, 768, "light"], [390, 700, "light"], [390, 700, "dark"]] as const) {
      it(`the broken-link sentence is read whole wherever the link is (${locale}, ${width}, ${scheme})`, { timeout: 120_000 }, () =>
        inContext(async (page) => {
          await importFile(page, app.base, await pack(brokenPlaces()));
          await saved(page);
          await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
          await page.reload();
          await page.setViewportSize({ width, height });
          await page.getByTestId("open-prototype-preview").click();
          await until(() => page.locator(".lh-play-note-text").count(), (count) => count === 7, "seven broken links");
          if (locale === "pl") expect(await page.locator(".lh-play-note-text").first().innerText()).toContain("Ten link");
          const cut = await page.locator(".lh-play-note-text").evaluateAll((badges) =>
            badges.flatMap((badge, index) => {
              const box = badge.getBoundingClientRect();
              const frame = badge.closest(".lh-play-frame-wrap")!.getBoundingClientRect();
              const out = [frame.left - box.left, box.right - frame.right, frame.top - box.top, box.bottom - frame.bottom].map((value) => Math.round(value));
              const clipped = badge.scrollWidth > badge.clientWidth + 1 || badge.scrollHeight > badge.clientHeight + 1;
              return out.some((value) => value > 1) || clipped ? [{ index, left: out[0], right: out[1], top: out[2], bottom: out[3], clipped }] : [];
            }),
          );
          await shot(page, `play-broken-${locale}-${width}-${scheme}`);
          expect(cut).toEqual([]);
          // The list button says how many there are, the same number the list beside the frame holds.
          if (width === 390) await page.getByTestId("play-more").click();
          expect(await page.locator(".lh-play-count").textContent()).toBe(locale === "pl" ? "Zerwane linki: 7" : "Broken links: 7");
          if (width === 390) await page.getByTestId("play-more").click();
          // Sentences beside close links cover each other; the one of the link in hand lies on top, whole.
          await page.addStyleTag({ content: ".lh-play-note-text { pointer-events: auto !important; }" });
          const covered = await page.locator(".lh-play-note").evaluateAll((notes) =>
            notes.flatMap((note, index) => {
              (note.previousElementSibling as HTMLElement).focus({ preventScroll: true });
              const text = note.querySelector(".lh-play-note-text")!;
              text.scrollIntoView({ block: "center" });
              const box = text.getBoundingClientRect();
              let hidden = 0;
              for (const x of [0.1, 0.5, 0.9]) {
                for (const y of [0.15, 0.5, 0.85]) {
                  const hit = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
                  if (hit?.closest(".lh-play-note") !== note) hidden += 1;
                }
              }
              return hidden ? [{ index, hidden }] : [];
            }),
          );
          expect(covered).toEqual([]);
          // The second line of a link lifts the sentence that stands after the first.
          const lifted = await page.locator(".lh-play-note + .lh-play-textlink[aria-hidden=true]").evaluateAll((lines) =>
            lines.map((line) => {
              (line as HTMLElement).focus({ preventScroll: true });
              return getComputedStyle(line.previousElementSibling!).zIndex;
            }),
          );
          expect(lifted).toEqual(["100000"]);
        }, { colorScheme: scheme }),
      );
    }
  }
});
