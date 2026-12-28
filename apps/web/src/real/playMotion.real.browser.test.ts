/** @vitest-environment node */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";
import { packArchive, parseId, sha256Hex, unpackArchiveBytes, type Document } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { solidGif } from "../test/gifFixture.ts";
import { coloursOf, importFile, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => { app = await startRealApp(); }, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const red = [218, 34, 52];
const blue = [23, 65, 209];
const background = [242, 231, 205];
const cover = [40, 138, 50];
const link = (id: string, from: string, to: string) => ({
  id: parseId(id), source_node_id: parseId(from), target_frame_id: parseId(to), trigger: "click" as const,
});

async function archive(kind: "home" | "tall" | "wide" = "home") {
  const performance = kind === "tall";
  const [width, height] = performance ? [800, 600] : kind === "wide" ? [4800, 200] : [180, 140];
  const bytes = solidGif(width!, height!, performance ? Array<number>(30).fill(10) : [50, 50]);
  const sha256 = await sha256Hex(bytes);
  const title = performance ? "Tall" : "Home";
  const picture = (name: string, inside: string, x: number, y: number) =>
    layer("image", name, [x, y, width!, height!], {
      inside, asset_ref: sha256,
      surface: { corners: { radii: [28, 28, 28, 28], smooth: 0, proportion_lock: true } },
    });
  const doc = documentOf("Play GIF", performance ? [[
    layer("frame", title, [0, 0, 1440, 5000], { rgb: background as [number, number, number] }),
    picture("Picture", title, 30, 30),
  ]] : kind === "wide" ? [[
    layer("frame", title, [0, 0, 5000, 600], { rgb: background as [number, number, number] }),
    picture("Picture", title, 100, 100),
  ]] : [[
    layer("frame", title, [0, 0, 420, 500], { rgb: background as [number, number, number] }),
    picture("Picture", title, 30, 30),
    picture("Second use", title, 225, 30),
    layer("rect", "Above", [90, 75, 40, 30], { inside: title, rgb: cover as [number, number, number] }),
    layer("rect", "Go", [30, 350, 120, 45], { inside: title, rgb: cover as [number, number, number] }),
    layer("rect", "Open sheet", [180, 350, 120, 45], { inside: title, rgb: cover as [number, number, number] }),
    layer("frame", "Next", [500, 0, 420, 500], { rgb: cover as [number, number, number] }),
    layer("frame", "Sheet", [1000, 0, 250, 220], { rgb: background as [number, number, number] }),
    picture("Sheet picture", "Sheet", 30, 30),
  ]]);
  doc.animated_pictures = [sha256];
  doc.manifest.pages[0]!.prototype = {
    start_frame_id: parseId(title),
    links: kind !== "home" ? [] : [
      link("next", "Go", "Next"),
      { ...link("sheet", "Open sheet", "Sheet"), action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } },
    ],
  } as Document["manifest"]["pages"][number]["prototype"];
  const packed = await packArchive({
    document: doc,
    assets: { [sha256]: bytes },
    manifest: { assets: { [sha256]: { sha256, mime_type: "image/gif", byte_size: bytes.length, dimensions: { width: width!, height: height! } } } },
  });
  if (!packed.ok) throw new Error(packed.errors.join("; "));
  const unpacked = await unpackArchiveBytes(packed.bytes!);
  if (!unpacked.ok) throw new Error(unpacked.errors.join("; "));
  return Buffer.from(packed.bytes!);
}

const image = (page: Page) => page.getByTestId("play-frame-img");
const control = (page: Page) => page.getByTestId("play-motion-toggle");
const canvas = (page: Page) => page.getByTestId("play-motion-canvas");
/**
 * Waits for the first drawing of the second frame, asking at every frame of the screen. `waitFor` of a locator asks after 100 and
 * then only every 500 ms, and the second frame stands for 500 ms: on a slow start it was gone before the next step.
 */
const moved = (page: Page, inside = "") =>
  page.waitForFunction((found) => [...document.querySelectorAll(found)].some((drawn) => drawn.getClientRects().length > 0), `${inside} [data-testid="play-motion-canvas"]`, { polling: "raf", timeout: 8000 });
/**
 * The picture in whole pixels of the screen. Where a scroll bar takes room, the frame may stand at half a pixel: the
 * browser draws it at the next whole one, but a screenshot of the element is cut at the half and mixes neighbours.
 */
const shot = async (page: Page) => {
  const box = (await image(page).boundingBox())!;
  return page.screenshot({ timeout: 5000, clip: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } });
};

async function screenshotDifference(page: Page, before: Buffer, after: Buffer) {
  return page.evaluate(async (urls) => {
    const pictures = await Promise.all(urls.map(async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    }));
    const [a, b] = pictures;
    if (!a || !b || a.width !== b.width || a.height !== b.height) throw new Error("Screenshot size changed");
    let changed = 0;
    let outside = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2]) continue;
      const x = (i / 4) % a.width;
      const y = Math.floor(i / 4 / a.width);
      changed++;
      if ((x < 30 || x >= 405 || (x >= 210 && x < 225)) || y < 30 || y >= 170) outside++;
    }
    return { outside, changed };
  }, [before, after].map((buffer) => `data:image/png;base64,${buffer.toString("base64")}`));
}

it("plays in the renderer's clip and layer order, pauses, and starts on frame one again after Back", { timeout: 120_000 }, async () => {
  const context = await app.context({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await archive());
    await page.goto(`${app.base}/p/${id}/play`);
    await page.getByTestId("play-size").selectOption("actual");
    await control(page).waitFor({ timeout: 6000 });
    expect(await control(page).getAttribute("title")).toBe("Play motion");
    await until(async () => Math.round((await image(page).boundingBox())!.width), (width) => width === 420, "100% picture");
    // The exact raster settles after zooming, including when motion starts paused.
    await until(() => image(page).getAttribute("data-raster-scale"), (scale) => scale === "1", "sharp 100% raster");
    await image(page).evaluate((element: HTMLImageElement) => element.decode());
    const still = await shot(page);
    const places: [number, number][] = [[50, 60], [245, 60], [30, 30], [100, 88], [12, 12]];
    expect(await coloursOf(page, still, places)).toEqual([red, red, background, cover, background]);
    await page.waitForTimeout(600);
    expect(await screenshotDifference(page, still, await shot(page))).toEqual({ outside: 0, changed: 0 });

    await control(page).click();
    await moved(page);
    expect(await canvas(page).count()).toBe(2); // what lies between the two pictures is not drawn again
    await page.keyboard.press("Alt+m");
    expect(await control(page).getAttribute("title")).toBe("Play motion");
    const moving = await shot(page);
    expect(await coloursOf(page, moving, places)).toEqual([blue, blue, background, cover, background]);
    const diff = await screenshotDifference(page, still, moving);
    expect(diff.changed).toBeGreaterThan(30_000);
    expect(diff.outside).toBe(0);
    await page.waitForTimeout(600);
    expect(await screenshotDifference(page, moving, await shot(page))).toEqual({ outside: 0, changed: 0 });

    if (process.env.LH_SHOTS) {
      await page.screenshot({ path: `${process.env.LH_SHOTS}/gif-${app.engine}-1440.png` });
      await page.setViewportSize({ width: 390, height: 740 });
      await page.getByTestId("play-more").click();
      await page.getByTestId("play-size").selectOption("fit");
      await page.getByTestId("play-more").click();
      await page.screenshot({ path: `${process.env.LH_SHOTS}/gif-${app.engine}-390.png` });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByTestId("play-size").selectOption("actual");
    }
    await page.getByTestId("play-hotspot-sheet").click();
    const sheet = page.getByTestId("play-overlay");
    await moved(page, '[data-testid="play-overlay"]');
    const overlayPicture = await sheet.getByTestId("play-overlay-img").screenshot();
    expect((await coloursOf(page, overlayPicture, [[60, 65]]))[0]).toEqual(blue);
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });

    await page.getByTestId("play-hotspot-next").click();
    await until(() => image(page).getAttribute("data-frame-id"), (name) => name === "Next", "Next screen");
    expect(await control(page).count()).toBe(0);
    await page.getByTestId("play-back").click();
    await control(page).waitFor();
    expect((await coloursOf(page, await shot(page), [[50, 60]]))[0]).toEqual(red);
    await control(page).click();
    await canvas(page).first().waitFor({ state: "visible" });
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("draws the visible part of an 800 × 600 GIF on a 1440 × 5000 screen and responds to a click", { timeout: 120_000 }, async () => {
  const context = await app.context({ viewport: { width: 1440, height: 980 }, reducedMotion: "no-preference" });
  await context.addInitScript(() => {
    const samples: number[] = [];
    Object.defineProperty(window, "motionSamples", { value: samples });
    const request = window.requestAnimationFrame.bind(window);
    const put = CanvasRenderingContext2D.prototype.putImageData;
    let painted = false;
    window.requestAnimationFrame = (callback) => request((now) => {
      const start = performance.now();
      painted = false;
      callback(now);
      if (painted) samples.push(performance.now() - start);
    });
    CanvasRenderingContext2D.prototype.putImageData = function (...args: Parameters<typeof put>) {
      if (this.canvas.classList.contains("lh-play-motion")) painted = true;
      return Reflect.apply(put, this, args);
    };
  });
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await archive("tall"));
    await page.goto(`${app.base}/p/${id}/play`);
    await page.getByTestId("play-size").selectOption("actual");
    await canvas(page).waitFor({ state: "visible", timeout: 8000 });
    const samples = await until(
      () => page.evaluate(() => (window as unknown as { motionSamples: number[] }).motionSamples),
      (times) => times.length >= 35, "35 visible GIF drawings",
    );
    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!;
    const slowest = sorted.at(-1)!;
    await control(page).evaluate((button) => {
      button.addEventListener("click", () => {
        // Use the page's clock for both readings; event timestamps differ across engines.
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (button.getAttribute("title") !== "Play motion") return;
          observer.disconnect();
          button.setAttribute("data-click-ms", String(performance.now() - start));
        });
        observer.observe(button, { attributes: true, attributeFilter: ["title"] });
      }, { once: true, capture: true });
    });
    await control(page).click();
    const click = Number(await until(() => control(page).getAttribute("data-click-ms"), (value) => value !== null, "pause response"));
    console.log(`GIF Play ${app.engine}: n=${samples.length}, p95=${p95.toFixed(2)} ms, max=${slowest.toFixed(2)} ms, click=${click.toFixed(2)} ms`);
    if (app.engine === "chromium") expect(p95).toBeLessThan(1000 / 30);
    expect(click).toBeGreaterThanOrEqual(0);
    expect(click).toBeLessThan(50);
    await control(page).click();
    await page.getByTestId("play-viewport").evaluate((viewport) => viewport.scrollTo(0, 2000));
    await canvas(page).waitFor({ state: "hidden" });
    const during = await page.evaluate(() => (window as unknown as { motionSamples: number[] }).motionSamples.length);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { motionSamples: number[] }).motionSamples.length)).toBe(during);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});

it("moves a picture that is wider than one drawing of the engine", { timeout: 60_000 }, async () => {
  const context = await app.context({ viewport: { width: 5120, height: 760 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await archive("wide"));
    await page.goto(`${app.base}/p/${id}/play`);
    await page.getByTestId("play-size").selectOption("actual");
    await control(page).waitFor({ timeout: 8000 });
    await until(async () => Math.round((await image(page).boundingBox())!.width), (width) => width === 5000, "100% picture");
    await control(page).click();
    await moved(page);
    await page.keyboard.press("Alt+m");
    const places: [number, number][] = [[200, 200], [4060, 200], [4090, 200], [4800, 200], [50, 200], [4950, 200]];
    expect(await coloursOf(page, await shot(page), places)).toEqual([blue, blue, blue, blue, background, background]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
