/**
 * @vitest-environment node
 *
 * Review, on the real path: the result of the quality check comes a moment after the screen. Nothing a person can
 * see and click may move when it comes, or the click lands beside.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { ENGINE, importFile, pack, startRealApp, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
});

const scene = () =>
  documentOf("Load", [[
    layer("frame", "frame-a", [0, 0, 200, 200], { rgb: [210, 20, 30] }),
    layer("text", "text-a", [10, 150, 180, 30], { inside: "frame-a", rgb: [0, 0, 0], ...words("Words") }),
  ]]);

/** Only Chromium can be told to compute slower. */
const CAN_SLOW = ENGINE === "chromium";

describe("Review while it loads", () => {
  // The engine comes when the screen has long been there: a slow network, and a computer that needs many seconds.
  const cases = ([[1440, 900], [800, 900], [390, 844]] as const).flatMap(([width, height]) => (["top", "bottom"] as const).flatMap((place) => [700, 6000].map((delay) => ({ width, height, place, delay }))));
  const once = [{ width: 800, height: 900, place: "bottom" as const, delay: 700, slower: 1, notice: true }];
  const slow = CAN_SLOW ? cases.filter(({ delay }) => delay === 700).map((one) => ({ ...one, slower: 20, notice: false })) : [];
  // What may go to the AI is counted by itself, and can be ready after the rest of the screen.
  const context = [1440, 390].map((width) => ({ width, height: 900, place: "bottom" as const, delay: 0, slower: 1, notice: false, late: true }));
  for (const { width, height, place, delay, slower, notice, late } of [...cases.map((one) => ({ ...one, slower: 1, notice: false, late: false })), ...slow.map((one) => ({ ...one, late: false })), ...once.map((one) => ({ ...one, late: false })), ...context]) {
    it.concurrent(`moves nothing that is in the window, at ${width}, scrolled to the ${place}, with the engine after ${delay} ms, ${slower} times slower${notice ? ", until the notice about storage closes by itself" : ""}${late ? ", with the context for the AI open and after the rest" : ""}`, async () => {
      const context = await app.context({ serviceWorkers: "block" });
      try {
        const page = await context.newPage();
        // Twenty times slower on a slow machine, the result takes longer than the usual wait.
        page.setDefaultTimeout(170_000);
        const id = await importFile(page, app.base, await pack(scene()));
        await page.setViewportSize({ width, height });
        await page.route(/\.wasm(\?|$)/, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, delay));
          await route.continue();
        });
        // The result and its picture then come seconds apart.
        if (slower > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slower });
        // The context is ready after its hash; here it waits until the rest has stood for a second.
        if (late) {
          await page.addInitScript(() => {
            const digest = crypto.subtle.digest.bind(crypto.subtle);
            crypto.subtle.digest = async (algorithm, data) => {
              const text = new TextDecoder().decode(data as ArrayBuffer);
              if (text.includes('"schema"') && text.includes('"items"')) {
                while (!document.querySelector('[data-testid="quality-audit"]:not([data-first])')) await new Promise((resolve) => setTimeout(resolve, 50));
                await new Promise((resolve) => setTimeout(resolve, 1000));
              }
              return digest(algorithm, data);
            };
          });
        }
        await page.addInitScript(({ toBottom, open }) => {
          const moved: string[] = ((window as unknown as { moved: string[] }).moved = []);
          const tops = new Map<Element, number>();
          let last: Element | undefined;
          // A closed part keeps the places of what is in it, which nobody sees.
          const isSeen = (part: HTMLElement) => part.offsetHeight > 0 && getComputedStyle(part).visibility !== "hidden" && part.checkVisibility();
          const tick = () => {
            // While nothing of the result is seen, the card says what it waits for.
            const card = document.querySelector('[data-testid="quality-audit"][data-first="wait"]');
            if (card && ![...card.querySelectorAll<HTMLElement>(':scope > :is([role="status"], [role="alert"])')].some((part) => isSeen(part) && part.textContent)) moved.push("The card of the check is empty");
            if (open) document.querySelector('[data-testid="context-preview"] > details')?.setAttribute("open", "");
            const parts = [...document.querySelectorAll<HTMLElement>(".lh-review-workspace :is(button, summary, a, input, select, h2, h3)")];
            // A person scrolls down as soon as there is something more to see.
            const seen = parts.filter(isSeen);
            if (toBottom && seen.length > 0 && seen.at(-1) !== last) {
              last = seen.at(-1)!;
              document.getElementById("main")!.scrollTop = 1e6;
              tops.clear();
            }
            for (const part of parts) {
              const box = part.getBoundingClientRect();
              if (!isSeen(part)) {
                tops.delete(part);
                continue;
              }
              const top = Math.round(box.top);
              const before = tops.get(part);
              if (before !== undefined && before >= 0 && before < innerHeight && Math.abs(top - before) > 2) moved.push(`${(part.textContent || part.id).slice(0, 30)}: ${before} to ${top}`);
              tops.set(part, top);
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }, { toBottom: place === "bottom", open: late });
        await page.goto(`${app.base}/p/${id}/review`);
        await page.locator('[data-testid="quality-audit"]:not([data-first])').waitFor();
        await page.getByTestId("ai-approval").waitFor();
        if (late) expect(await page.getByTestId("context-loading").count(), "the context is still being prepared").toBe(1);
        await page.getByTestId("context-summary").waitFor({ state: "attached" });
        await page.locator('.lh-page-picture:not([data-state="loading"])').first().waitFor();
        if (notice) await page.getByTestId("storage-warning").waitFor({ state: "detached" });
        await page.waitForTimeout(700);
        expect(await page.evaluate(() => (window as unknown as { moved: string[] }).moved)).toEqual([]);
      } finally {
        await context.close();
      }
    }, 200_000);
  }

  // Safari counted the caption of a group twice until something else laid the screen out again.
  it("opens the context for the AI at its right height", async () => {
    const context = await app.context({ serviceWorkers: "block" });
    try {
      const page = await context.newPage();
      const id = await importFile(page, app.base, await pack(scene()));
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${app.base}/p/${id}/review`);
        await page.getByTestId("context-summary").waitFor({ state: "attached" });
        await page.locator('.lh-page-picture:not([data-state="loading"])').first().waitFor();
        await page.waitForTimeout(500);
        await page.locator('[data-testid="context-preview"] summary').first().click();
        const heights = () =>
          page.locator(".lh-context-layers").evaluate((group) => [group, ...group.children].map((part) => Math.round(part.getBoundingClientRect().height)));
        await page.waitForTimeout(200);
        const opened = await heights();
        await page.locator(".lh-context-layers").evaluate((group: HTMLElement) => {
          group.style.width = "99%";
          group.getBoundingClientRect();
          group.style.width = "";
        });
        expect(opened, `at ${width}`).toEqual(await heights());
      }
    } finally {
      await context.close();
    }
  });
});
