/**
 * @vitest-environment node
 *
 * Point 9: the values over 5,000 chosen layers are read once, in under 300 ms (median of five),
 * and dragging a layer while the section is open does not read them for each frame.
 *
 * The read is timed inside the section and printed as `[selection-values] read …`; the wall-clock
 * time to show the rows is printed too, but on a 5,000-layer page it is the app's own repaint
 * after the layout change, shared by every inspector part, not the section's work.
 */
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importDocument, serveApp } from "../test/browserApp.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

let browser: Browser;
let app: Awaited<ReturnType<typeof serveApp>>;
beforeAll(async () => {
  [browser, app] = await Promise.all([chromium.launch({ headless: true }), serveApp()]);
}, 300_000);
afterAll(async () => {
  await browser?.close();
  await app?.close();
});

function manyDocument(count = 5_000) {
  const ids = Array.from({ length: count - 1 }, (_, i) => `child${i}`);
  const root = boxNode("root", null, ids, { geometry: { x: 0, y: 0, width: 600, height: 600, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  const children = ids.map((id, i) => boxNode(id, "root", [], { geometry: { x: (i % 50) * 12, y: Math.floor(i / 50) * 12, width: 10, height: 10, rotation: 0 } }));
  return boxDocument([root, ...children]);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

describe("In the selection speed", () => {
  it("reads 5,000 layers in under 300 ms, and a drag does not re-read per frame", async () => {
    const page: Page = await browser.newPage({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    const readTimes: number[] = [];
    page.on("console", (message) => {
      const match = /\[selection-values\] read \d+ rows in ([\d.]+) ms/.exec(message.text());
      if (match) readTimes.push(Number(match[1]));
    });
    try {
      await importDocument(page, app.base, manyDocument());
      await page.getByRole("treeitem", { name: /^root\b/ }).click();
      const details = page.locator('details[data-section="selection-values"]');
      await details.waitFor();

      const opened = await page.evaluate(async () => {
        const details = document.querySelector<HTMLDetailsElement>('details[data-section="selection-values"]')!;
        const summary = details.querySelector("summary")!;
        const until = (ok: () => boolean) =>
          new Promise<void>((resolve) => {
            const check = () => (ok() ? resolve() : setTimeout(check, 4));
            check();
          });
        const times: number[] = [];
        for (let run = 0; run < 5; run += 1) {
          await until(() => !details.querySelector("li[data-kind]")); // closed and settled
          const start = performance.now();
          summary.click();
          await until(() => Boolean(details.querySelector("li[data-kind]")));
          times.push(performance.now() - start);
          if (run < 4) summary.click(); // close again
        }
        return times;
      });
      const readMedian = median(readTimes.slice(0, 5));
      console.log(`In the selection over 5,000 layers: median read ${readMedian.toFixed(1)} ms (${readTimes.slice(0, 5).map((time) => time.toFixed(1)).join(", ")} ms); wall-clock open median ${median(opened).toFixed(1)} ms (${opened.map((time) => time.toFixed(1)).join(", ")} ms)`);
      expect(readTimes.length).toBeGreaterThanOrEqual(5);
      expect(readMedian).toBeLessThan(300);

      await page.evaluate(() => {
        const details = document.querySelector<HTMLDetailsElement>('details[data-section="selection-values"]')!;
        if (!details.open) details.querySelector("summary")!.click();
      });
      await details.locator('li[data-kind="color"]').first().waitFor();
      const readsBefore = Number(await details.getAttribute("data-reads"));
      const canvas = page.locator('[role="application"]');
      const box = await canvas.boundingBox();
      expect(box).not.toBeNull();
      const cx = box!.x + box!.width / 2;
      const cy = box!.y + box!.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      const duringDrag: number[] = [];
      for (let step = 1; step <= 5; step += 1) {
        await page.mouse.move(cx + step * 8, cy);
        duringDrag.push(Number(await details.getAttribute("data-reads")));
      }
      await page.mouse.up();
      console.log(`In the selection reads during a drag: before ${readsBefore}, during ${duringDrag.join(", ")}`);
      // The press may select one layer (one re-read); the moves themselves read nothing.
      expect(Math.max(...duringDrag)).toBeLessThanOrEqual(readsBefore + 1);
      expect(duringDrag[duringDrag.length - 1]).toBeLessThanOrEqual(readsBefore + 1);
    } finally {
      await page.close();
    }
  }, 300_000);
});
