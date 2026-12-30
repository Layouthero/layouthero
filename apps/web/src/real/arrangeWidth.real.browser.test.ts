/**
 * @vitest-environment node
 *
 * 0.5.2 "Arrange a new width" in the built app: a screen of 1440 px gets a range for a phone in the inspector, the
 * window proposes the changes, one is unticked, the rest applied in one step that History names and one undo takes
 * back. The window is shown at 1440, 1024 and 390 px, light and dark, in English and Polish, and timed with a screen
 * of 500 layers. LH_SHOTS=<folder> keeps the pictures.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, projectIdOf, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 300_000 };
const SHOTS = process.env.LH_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${app.engine}-${name}.png`) });
};

const pad = (value: number) => ({ top: value, right: value, bottom: value, left: value });
const INK: [number, number, number] = [30, 34, 60];
const CARD: [number, number, number] = [200, 214, 245];

/** A screen as someone draws it for a desktop: a large heading, a row of cards, a grid, a long line, a locked band. */
function screenLayers(extra: Node[] = []): Node[] {
  const card = (name: string, inside: string, width: number): Node => layer("rect", name, [0, 0, width, 140], { inside, rgb: CARD });
  return [
    layer("frame", "Home", [0, 0, 1440, 900], { rgb: [255, 255, 255], size_mode: ["fixed", "hug"], layout: { kind: "column", gap: 48, padding: pad(64), align: "start" } }),
    { ...layer("text", "Heading", [0, 0, 700, 60], { inside: "Home", rgb: INK, size_mode: ["hug", "hug"], ...words("Plan the week with your team", 48) }) },
    layer("frame", "Cards", [0, 0, 1312, 140], { inside: "Home", size_mode: ["fill", "hug"], layout: { kind: "row", gap: 32, padding: pad(0), align: "start" } }),
    card("First", "Cards", 416),
    card("Second", "Cards", 416),
    card("Third", "Cards", 416),
    layer("frame", "Grid", [0, 0, 1312, 140], { inside: "Home", size_mode: ["fill", "hug"], layout: { kind: "grid", columns: 4, gap: 32, row_gap: 32, padding: pad(0), align: "start" } }),
    ...["One", "Two", "Three", "Four"].map((name) => card(name, "Grid", 300)),
    layer("text", "Long line", [0, 0, 900, 24], { inside: "Home", rgb: INK, ...words("Everything that happens this week stands here, in one long line.", 18) }),
    layer("rect", "Locked band", [0, 0, 1312, 24], { inside: "Home", rgb: [232, 120, 80], locked: true }),
    ...extra,
  ];
}

async function file(withRange: boolean, extra: Node[] = []): Promise<Buffer> {
  const document = documentOf("Arrange", [screenLayers(extra)]);
  if (withRange) document.manifest.breakpoints = [{ id: parseId("range-phone"), name: "Phone", min_width: 0, max_width: 640 }];
  return pack(document);
}

async function inContext(options: Parameters<RealApp["context"]>[0], run: (page: Page) => Promise<void>): Promise<void> {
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

const dialogOf = (page: Page) => page.getByRole("dialog", { name: /^(Arrange a width|Układ dla szerokości)$/ });
/** Both pictures are drawn and the changes are listed. */
const ready = async (page: Page) => {
  await dialogOf(page).getByTestId("arrange-now").locator("canvas[data-painted]").waitFor({ state: "attached" });
  await dialogOf(page).getByTestId("arrange-after").locator("canvas[data-painted]").waitFor({ state: "attached" });
  await dialogOf(page).locator(".lh-arrange-group").first().waitFor();
};
const byCommand = async (page: Page, name: string) => {
  // Its name is in the language of the page.
  await page.locator('[role="application"]:not([aria-busy])').first().focus();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
};
const overridden = (document: StoredDocument) => nodesOf(document).filter((node) => (node as { width_overrides?: unknown[] }).width_overrides?.length).map((node) => node.name).sort();

describe("Arrange a width", () => {
  it("is opened after a range is added, applies what stays ticked in one step, shows the width and is undone", T, () =>
    inContext({ viewport: { width: 1440, height: 900 } }, async (page) => {
      const id = await importFile(page, app.base, await file(false));
      const form = page.getByTestId("width-range-new");
      await page.getByTestId("width-ranges-manage").scrollIntoViewIfNeeded();
      if (!(await form.isVisible())) await page.getByTestId("width-ranges-manage").click();
      await form.getByTestId("width-range-new-name").fill("Phone");
      await form.getByTestId("width-range-new-max").fill("640");
      await form.getByTestId("width-range-new-submit").click();
      const line = page.getByTestId("width-range-added");
      await line.scrollIntoViewIfNeeded();
      await shot(page, "added-line");
      await line.getByRole("button", { name: "Arrange screens for this width…" }).click();
      await ready(page);
      const dialog = dialogOf(page);
      await expect.poll(() => dialog.getByRole("heading", { level: 3 }).textContent()).toBe("Home at 390 px (Phone)");
      const skipped = dialog.getByTestId("arrange-skipped");
      await expect.poll(() => skipped.textContent()).toContain("Locked band");
      const boxes = dialog.getByRole("checkbox");
      const count = await boxes.count();
      expect(count).toBeGreaterThanOrEqual(5);
      await shot(page, "walk-open");

      // A row points at its layer in both pictures.
      const text = dialog.getByRole("checkbox", { name: "Text 48 → 36" });
      await text.focus();
      await expect.poll(() => dialog.getByTestId("arrange-now-mark").count()).toBe(1);
      expect(await dialog.getByTestId("arrange-after-mark").count()).toBe(1);
      const after = () => dialog.getByTestId("arrange-after").locator("canvas").evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
      const before = await after();
      await page.keyboard.press("Space");
      await until(after, (src) => src !== before, "the picture follows the tick");
      await shot(page, "walk-unticked");
      await dialog.getByTestId("arrange-apply").click();

      await expect.poll(() => page.getByTestId("width-views").isVisible()).toBe(true);
      await page.getByTestId("width-view-390").locator("img").waitFor({ state: "attached" });
      const stored = await storedWhen(page, id, (_, document) => overridden(document).length > 0, "the overrides");
      expect(overridden(stored)).toContain("Home");
      const heading = nodesOf(stored).find((node) => node.name === "Heading") as { width_overrides?: { set: { text?: unknown } }[] };
      expect(heading.width_overrides?.[0]?.set.text).toBeUndefined();
      await shot(page, "width-view");

      // The button of the view opens the window again; what was left out is what is left to do.
      await page.getByTestId("width-views-arrange").click();
      await dialogOf(page).getByRole("checkbox", { name: "Text 48 → 36" }).waitFor();
      // The window listens to the keys from the moment it takes the focus, a frame after it is drawn.
      await expect.poll(() => dialogOf(page).evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect.poll(() => page.getByTestId("width-views-arrange").evaluate((element) => element === document.activeElement)).toBe(true);
      await page.getByTestId("width-views-close").click();

      await byCommand(page, "History");
      await expect.poll(() => page.getByRole("dialog").first().textContent()).toContain("Arranged Home for Phone");
      await shot(page, "history");
      await page.keyboard.press("Escape");

      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (_, document) => overridden(document).length === 0, "one undo");
      await byCommand(page, "Arrange a width");
      await ready(page);
      await expect.poll(() => dialogOf(page).getByRole("checkbox").count()).toBe(count);
    }));

  it("is shown whole at 1440, 1024 and 390 px, light and dark, English and Polish", T, async () => {
    for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
      for (const colorScheme of ["light", "dark"] as const) {
        for (const locale of ["en", "pl"] as const) {
          const phone = width < 700;
          await inContext({ viewport: { width, height }, colorScheme, ...(phone && app.engine !== "firefox" ? { hasTouch: true } : {}) }, async (page) => {
            // On a phone the sidebar that `importFile` waits for is folded away.
            await page.goto(`${app.base}/projects`);
            await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: await file(true) });
            await page.waitForURL(/\/p\/[^/]+\/design\//);
            await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
            const id = projectIdOf(page);
            await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
            await page.goto(`${app.base}/p/${id}/design`);
            await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
            await byCommand(page, locale === "pl" ? "Ułóż dla szerokości" : "Arrange a width");
            await ready(page);
            const name = `${width}-${locale}-${colorScheme}`;
            await shot(page, `window-${name}`);
            const dialog = dialogOf(page);
            // Nothing of the window is outside the screen, and the buttons are always in sight.
            const outside = await dialog.evaluate((element) => {
              const box = element.getBoundingClientRect();
              const out: string[] = [];
              if (box.left < -0.5 || box.top < -0.5 || box.right > window.innerWidth + 0.5 || box.bottom > window.innerHeight + 0.5) out.push("window");
              for (const button of element.querySelectorAll(".lh-modal-foot button")) {
                const at = button.getBoundingClientRect();
                if (at.bottom > window.innerHeight + 0.5 || at.right > window.innerWidth + 0.5 || at.height === 0) out.push(`button ${button.textContent}`);
              }
              for (const part of element.querySelectorAll<HTMLElement>(".lh-arrange-head, .lh-arrange-list, .lh-arrange-pictures, .lh-modal-foot")) {
                if (part.scrollWidth > part.clientWidth + 1) out.push(`cut sideways: ${part.className}`);
              }
              return out;
            });
            expect(outside, name).toEqual([]);
            // One row under another, and the switch of the pictures only where one picture stands at a time.
            const rows = await dialog.locator(".lh-arrange-row").evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect()).map(({ top, bottom }) => ({ top, bottom })));
            expect(rows.every((row, at) => at === 0 || row.top >= rows[at - 1]!.bottom - 0.5), name).toBe(true);
            expect(await dialog.locator(".lh-arrange-switch").isVisible(), name).toBe(phone);
            if (phone) {
              const now = dialog.getByRole("button", { name: locale === "pl" ? "Teraz" : "Now", exact: true });
              await now.click();
              await expect.poll(() => dialog.getByTestId("arrange-now").isVisible()).toBe(true);
              expect(await dialog.getByTestId("arrange-after").isVisible()).toBe(false);
              await shot(page, `window-now-${name}`);
              if (app.engine !== "firefox") {
                const small = await dialog.evaluate((element) =>
                  [...element.querySelectorAll(".lh-arrange-row, button, select")]
                    .map((target) => ({ text: target.textContent, height: target.getBoundingClientRect().height }))
                    .filter((target) => target.height > 0 && target.height < 43.5));
                expect(small, name).toEqual([]);
              }
              await dialog.locator(".lh-arrange-list").evaluate((element) => element.scrollTo(0, element.scrollHeight));
              await shot(page, `window-end-${name}`);
            }
            // Applied: the width view with its button, and the window when only the locked layer is left.
            await dialog.getByTestId("arrange-apply").click();
            await page.getByTestId("width-view-390").locator("img").waitFor({ state: "attached" });
            await shot(page, `view-${name}`);
            const head = await page.locator(".lh-width-views-bar").evaluate((bar) => bar.scrollWidth <= bar.clientWidth + 1);
            expect(head, name).toBe(true);
            await page.getByTestId("width-views-arrange").click();
            await dialogOf(page).getByTestId("arrange-nothing").waitFor();
            await dialogOf(page).getByTestId("arrange-after").locator("canvas[data-painted]").waitFor({ state: "attached" });
            // The heading was arranged: it is not listed as left out, though 36 px is still large.
            expect(await dialogOf(page).getByTestId("arrange-skipped").textContent(), name).not.toContain("Heading");
            await shot(page, `left-${name}`);
          });
        }
      }
    }
  });

  it("opens with both pictures in under 1 s and follows a tick in under 200 ms, with 500 layers", T, () =>
    inContext({ viewport: { width: 1440, height: 900 } }, async (page) => {
      // 13 layers of the screen and 61 rows of seven cards with their row: 501 layers.
      const rows: Node[] = [];
      for (let r = 0; r < 61; r += 1) {
        rows.push(layer("frame", `Row ${r}`, [0, 0, 1312, 32], { inside: "Home", size_mode: ["fill", "hug"], layout: { kind: "row", gap: 30, padding: pad(28), align: "start" } }));
        for (let c = 0; c < 7; c += 1) rows.push(layer("rect", `Cell ${r}-${c}`, [0, 0, 120, 24], { inside: `Row ${r}`, rgb: CARD }));
      }
      await importFile(page, app.base, await file(true, rows));
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("Arrange a width");
      const measured = await page.evaluate(async () => {
        const until = (ok: () => boolean) =>
          new Promise<void>((resolve) => {
            const look = () => (ok() ? resolve() : requestAnimationFrame(look));
            look();
          });
        const times = (side: string) => window.document.querySelector(`[data-testid="arrange-${side}"] canvas`)?.getAttribute("data-painted");
        let at = performance.now();
        window.document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await until(() => Boolean(times("now") && times("after") && window.document.querySelector(".lh-arrange-group")));
        const open = performance.now() - at;
        const before = times("after");
        const box = window.document.querySelector<HTMLInputElement>(".lh-arrange-row input")!;
        at = performance.now();
        box.click();
        await until(() => times("after") !== before);
        return { open: Math.round(open), tick: Math.round(performance.now() - at), changes: window.document.querySelectorAll(".lh-arrange-row").length };
      });
      console.log(`arrange width, 500 layers, ${app.engine}: open ${measured.open} ms, tick ${measured.tick} ms, ${measured.changes} changes`);
      await shot(page, "window-500");
      expect(measured.open).toBeLessThan(1000);
      expect(measured.tick).toBeLessThan(200);
    }));
});
