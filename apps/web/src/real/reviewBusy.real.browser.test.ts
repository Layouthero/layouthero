/**
 * @vitest-environment node
 *
 * Review keeps the page answering (< 200 ms) while checks run across Chromium, Firefox and WebKit,
 * shows the checking state, and cancels old runs when leaving or editing.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, sha256Hex, type Document, type Node, type Page as DocPage } from "@layouthero/core";
import { instantiateStarterKit, starterKitAssetDrafts } from "../kits/starterKits.ts";
import { importDocument } from "../test/browserApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, ownServer, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

function make12Screens(): Document {
  const base = instantiateStarterKit("kit-saas", "Twelve Screens");
  const template = base.manifest.pages[0]!;
  const pages: DocPage[] = [];
  for (let i = 0; i < 12; i++) {
    const prefix = `s${i + 1}`;
    const idMap = new Map<string, string>();
    for (const n of template.nodes) idMap.set(n.id.value, `${prefix}-${n.id.value}`);
    const mapId = (id: { value: string }) => parseId(idMap.get(id.value) ?? `${prefix}-${id.value}`);
    pages.push({
      ...structuredClone(template),
      id: parseId(`${prefix}-${template.id.value}`),
      name: `Screen ${i + 1}`,
      nodes: template.nodes.map((n) => ({
        ...structuredClone(n),
        id: mapId(n.id),
        parent_id: n.parent_id ? mapId(n.parent_id) : null,
        children: n.children.map(mapId),
      })),
      ordered_root_ids: template.ordered_root_ids.map(mapId),
    });
  }
  return { ...base, manifest: { ...base.manifest, pages } };
}

function makeFaultyScene(): Document {
  const base = instantiateStarterKit("kit-saas", "Review Shots");
  const page = base.manifest.pages[0]!;
  const root = page.nodes[0]!;
  const badText: Node = {
    ...structuredClone(page.nodes.find((n) => n.kind === "text")!),
    id: parseId("bad-contrast-text"),
    name: "Muted Caption",
    parent_id: root.id,
    paint: { kind: "solid", r: 175, g: 175, b: 175, a: 255 },
    text: { characters: "Long caption that does not fit its fixed box height", font_size: 16, font_id: "inter-regular-4.0" },
    geometry: { x: 24, y: 24, width: 140, height: 18, rotation: 0 },
  };
  root.children.push(badText.id);
  page.nodes.push(badText);
  return base;
}

/** Runs in the page: keeps the longest time in which it could not answer. */
const startProbe = () => {
  const probe = { active: true, last: performance.now(), maxGap: 0 };
  (window as unknown as { __busyProbe: typeof probe }).__busyProbe = probe;
  const tick = () => {
    if (!probe.active) return;
    const now = performance.now();
    probe.maxGap = Math.max(probe.maxGap, now - probe.last);
    probe.last = now;
    setTimeout(tick, 10);
  };
  setTimeout(tick, 10);
};
const readProbe = () => {
  const probe = (window as unknown as { __busyProbe: { active: boolean; maxGap: number } }).__busyProbe;
  probe.active = false;
  return Math.round(probe.maxGap);
};

const imageFill = (asset_ref: string) => ({ surface: { fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref, status: "ok" } }] } }) as never;

/** A green GIF and a red SVG, each beside the other, on a page of 42 layers. */
const GREEN_GIF = "R0lGODlhCAAIAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEBAAfACwAAAAACAAIAAAIHABhoIBBcCAKgwITJkR4cKFChgUdDpQoEOLAgAAAOw==";
const RED_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#c80000"/></svg>';

describe("Review stays responsive while checking", () => {
  it("answers within 200 ms on 12 screens and shows checking status before results arrive", { timeout: 120_000 }, async () => {
    const context = await app.context({ serviceWorkers: "block" });
    const page = await context.newPage();
    const images = starterKitAssetDrafts("kit-saas").map(({ mimeType, bytes, width, height, license, source }) => ({ mimeType, bytes, width, height, license, source }));
    try {
      const id = await importDocument(page, app.base, make12Screens(), images);
      await canvasOf(page).waitFor();
      await page.waitForTimeout(200);

      await page.evaluate(startProbe);

      await page.locator(`a[href="/p/${id}/review"]`).first().click();
      await page.getByTestId("quality-loading").waitFor();
      await page.locator('[data-testid="quality-audit"]:not([data-first])').waitFor();
      await page.getByTestId("quality-summary").waitFor();
      const maxGap = await page.evaluate(readProbe);
      expect(maxGap).toBeLessThan(200);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("answers within 200 ms while a small page with large photos is drawn", { timeout: 120_000 }, async () => {
    const context = await app.context({ serviceWorkers: "block" });
    const page = await context.newPage();
    try {
      await page.goto(`${app.base}/projects`);
      const photos: Array<{ mimeType: string; bytes: Uint8Array; width: number; height: number }> = [];
      for (const seed of [1, 2, 3]) {
        const base64 = await page.evaluate(async (hue) => {
          const canvas = document.createElement("canvas");
          [canvas.width, canvas.height] = [2400, 1600];
          const context = canvas.getContext("2d")!;
          for (let i = 0; i < 4000; i += 1) {
            context.fillStyle = `hsl(${(hue * 90 + i * 7) % 360} 60% ${30 + (i % 50)}%)`;
            context.fillRect((i * 211) % 2400, (i * 127) % 1600, 90, 70);
          }
          return canvas.toDataURL("image/jpeg", 0.9).split(",")[1]!;
        }, seed);
        photos.push({ mimeType: "image/jpeg", bytes: new Uint8Array(Buffer.from(base64, "base64")), width: 2400, height: 1600 });
      }
      const hashes = await Promise.all(photos.map(({ bytes }) => sha256Hex(bytes)));
      const doc = documentOf("Photos", [
        hashes.map((asset_ref, index) => layer("rect", `Photo ${index + 1}`, [index * 400, 0, 390, 800], imageFill(asset_ref))),
      ]);
      const id = await importDocument(page, app.base, doc, photos);
      await canvasOf(page).waitFor();
      await page.waitForTimeout(500);
      await page.evaluate(startProbe);
      await page.locator(`a[href="/p/${id}/review"]`).first().click();
      await page.getByTestId("quality-summary").waitFor();
      await page.locator('.lh-page-picture:not([data-state="loading"]) img').first().waitFor();
      expect(await page.evaluate(readProbe)).toBeLessThan(200);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  for (const way of ["in the worker", "without a worker", "without a network"] as const) {
    it(`draws a GIF and an SVG on a page of many layers ${way}`, { timeout: 120_000 }, async () => {
      const context = await app.context(way === "without a network" ? {} : { serviceWorkers: "block" });
      const page = await context.newPage();
      const started: string[] = [];
      page.on("worker", (worker) => started.push(worker.url()));
      try {
        if (way === "without a worker") {
          await page.addInitScript(() => {
            const Real = window.Worker;
            window.Worker = class extends Real {
              constructor(url: string | URL, options?: WorkerOptions) {
                if (String(url).includes("pagePicture")) throw new Error("no worker");
                super(url, options);
              }
            };
          });
        }
        const files = [
          { mimeType: "image/gif", bytes: new Uint8Array(Buffer.from(GREEN_GIF, "base64")), width: 8, height: 8 },
          { mimeType: "image/svg+xml", bytes: new TextEncoder().encode(RED_SVG), width: 8, height: 8 },
        ];
        const [gif, svg] = await Promise.all(files.map(({ bytes }) => sha256Hex(bytes)));
        const many = Array.from({ length: 40 }, (_, index) => layer("rect", `Box ${index}`, [index * 10, 300, 8, 40]));
        const doc = documentOf("Many", [[layer("rect", "Moving", [0, 0, 200, 200], imageFill(gif!)), layer("rect", "Drawing", [200, 0, 200, 200], imageFill(svg!)), ...many]]);
        const own = way === "without a network" ? await ownServer(app) : null;
        const id = await importDocument(page, own?.base ?? app.base, doc, files);
        await canvasOf(page).waitFor();
        if (own) {
          await page.evaluate(() => navigator.serviceWorker.ready);
          await page.reload();
          await canvasOf(page).waitFor();
          await own.cut(context);
        }
        await page.locator(`a[href="/p/${id}/review"]`).first().click();
        const image = page.locator('.lh-page-picture:not([data-state="loading"]) .lh-page-sheet > img').first();
        await image.waitFor();
        // Read again for a moment: WebKit now and then hands an empty first reading of a picture it has just decoded.
        const colors = () => image.evaluate(async (element) => {
          const img = element as HTMLImageElement;
          await img.decode();
          const canvas = document.createElement("canvas");
          [canvas.width, canvas.height] = [img.naturalWidth, img.naturalHeight];
          const pen = canvas.getContext("2d")!;
          pen.drawImage(img, 0, 0);
          return [100, 300].map((x) => [...pen.getImageData(x, 100, 1, 1).data.slice(0, 3)].map((part) => Math.round(part / 20) * 20));
        });
        await expect.poll(colors, { timeout: 3_000 }).toEqual([[0, 200, 0], [200, 0, 0]]);
        expect(started.some((url) => url.includes("pagePicture"))).toBe(way !== "without a worker");
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    });
  }

  it("cancels an in-flight audit cleanly when leaving Review", { timeout: 120_000 }, async () => {
    const context = await app.context({ serviceWorkers: "block" });
    const importer = await context.newPage();
    const images = starterKitAssetDrafts("kit-saas").map(({ mimeType, bytes, width, height, license, source }) => ({ mimeType, bytes, width, height, license, source }));
    const id = await importDocument(importer, app.base, make12Screens(), images);
    await importer.close();

    const page = await context.newPage();
    try {
      await page.route(/\.wasm(\?|$)/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 700));
        await route.continue();
      });
      await page.goto(`${app.base}/p/${id}/review`);
      await page.getByTestId("quality-loading").waitFor();
      await page.locator(`a[href*="/p/${id}/design/"]`).first().click();
      await page.waitForURL(/\/design\//);
      await canvasOf(page).waitFor();
      await page.waitForTimeout(900);
      expect(await page.getByTestId("quality-summary").count()).toBe(0);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  if (process.env.REVIEW_SHOTS) {
    it("captures checking and ready views at 1440 and 390 px in en light and pl dark", { timeout: 120_000 }, async () => {
      const outDir = process.env.REVIEW_SHOTS!;
      fs.mkdirSync(outDir, { recursive: true });
      const images = starterKitAssetDrafts("kit-saas").map(({ mimeType, bytes, width, height, license, source }) => ({ mimeType, bytes, width, height, license, source }));
      for (const [locale, theme] of [["en", "light"], ["pl", "dark"]] as const) {
        for (const width of [1440, 390] as const) {
          const context = await app.context({ serviceWorkers: "block" });
          const page = await context.newPage();
          try {
            await page.setViewportSize({ width, height: 900 });
            await page.addInitScript(({ loc, thm }) => {
              if (window.origin === "null") return;
              window.localStorage.setItem("layouthero:locale-v1", loc);
              window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: thm, density: "comfortable" }));
            }, { loc: locale, thm: theme });
            const id = await importDocument(page, app.base, makeFaultyScene(), images);
            await page.close();
            const shotPage = await context.newPage();
            await shotPage.setViewportSize({ width, height: 900 });
            let releaseWasm: (() => void) | undefined;
            const wasmReady = new Promise<void>((resolve) => {
              releaseWasm = resolve;
            });
            await shotPage.route(/\.wasm(\?|$)/, async (route) => {
              await wasmReady;
              await route.continue();
            });
            await shotPage.goto(`${app.base}/p/${id}/review`);
            await shotPage.getByTestId("quality-loading").waitFor();
            await shotPage.waitForTimeout(150);
            await shotPage.screenshot({ path: path.join(outDir, `review-checking-${width}-${locale}-${theme}.png`) });
            releaseWasm?.();
            await shotPage.locator('[data-testid="quality-audit"]:not([data-first])').waitFor();
            await shotPage.getByTestId("quality-summary").waitFor();
            await shotPage.locator('.lh-page-picture:not([data-state="loading"])').first().waitFor().catch(() => {});
            await shotPage.waitForTimeout(200);
            await shotPage.screenshot({ path: path.join(outDir, `review-done-${width}-${locale}-${theme}.png`), fullPage: true });
          } finally {
            await context.close();
          }
        }
      }
    });
  }
});
