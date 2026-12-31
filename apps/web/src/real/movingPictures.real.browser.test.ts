// @vitest-environment node
//
// A moving picture, in the built app in each engine: in by the file dialog and by a drop, the
// first frame on the canvas, the switch in the inspector, undo and redo, and the exported page
// from disk, where the picture moves unless the browser asks for reduced motion. The GIF is
// made here: 2x1, red for its first frame and blue for its second.
import fs from "node:fs";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { readZip } from "../export/zip.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, coloursOf, cutOffByNextPage, downloadOf, importFile, isInstalled, nodesOf, pack, projectIdOf, startRealApp, storedProject, storedWhen, until, withScreen, type Engine, type RealApp } from "../test/realApp.ts";
import { fromProjectMenu } from "../test/designBarPage.ts";

const RED: [number, number, number] = [255, 0, 0];
const BLUE: [number, number, number] = [0, 0, 255];

/** A 2x1 GIF that plays without end: every frame one colour, a tenth of a second each. Played once it would rest
 *  on its last colour, and a slow first look would never see the other. */
function movingGif(frames: readonly number[]): Uint8Array {
  const frame = (index: number): number[] => {
    const codes: Array<[number, number]> = [[4, 3], [index, 3], [index, 3], [5, 4]];
    const bits: number[] = [];
    for (const [code, width] of codes) for (let at = 0; at < width; at += 1) bits.push((code >> at) & 1);
    const bytes: number[] = [];
    for (let at = 0; at < bits.length; at += 8) {
      let byte = 0;
      for (let bit = 0; bit < 8 && at + bit < bits.length; bit += 1) byte |= bits[at + bit]! << bit;
      bytes.push(byte);
    }
    return [2, bytes.length, ...bytes, 0];
  };
  return new Uint8Array([
    ... "GIF89a".split("").map((char) => char.charCodeAt(0)), 2, 0, 1, 0, 0xf1, 0, 0,
    255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255,
    0x21, 0xff, 11, ... "NETSCAPE2.0".split("").map((char) => char.charCodeAt(0)), 3, 1, 0, 0, 0,
    ...frames.flatMap((index) => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, ...frame(index)]),
    0x3b,
  ]);
}
const GIF = movingGif([0, 1]);

const giveDrop = (page: Page, files: Array<{ name: string; type: string; bytes: Uint8Array }>) =>
  page.locator('[role="application"]').first().evaluate(
    (canvas, list) => {
      const data = new DataTransfer();
      for (const { name, type, base64 } of list) data.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name, { type }));
      const box = canvas.getBoundingClientRect();
      const event = (kind: string) => {
        const made = new DragEvent(kind, { bubbles: true, cancelable: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, dataTransfer: data });
        if (!(made as unknown as Record<string, DataTransfer | null>).dataTransfer?.files.length) Object.defineProperty(made, "dataTransfer", { value: data });
        canvas.dispatchEvent(made);
      };
      (canvas as HTMLElement).focus();
      for (const kind of ["dragenter", "dragover", "drop"]) event(kind);
    },
    files.map(({ bytes, ...file }) => ({ ...file, base64: Buffer.from(bytes).toString("base64") })) as const,
  );

/** The inspector switch, by the words of the language on screen. */
const switchName = (locale: string): string => (locale === "pl" ? "Odtwarzaj w podglądzie i na stronie" : "Plays in the preview and on the website");

for (const engine of ["chromium", "webkit", "firefox"] satisfies Engine[]) {
  const here = isInstalled(engine);
  describe.skipIf(!here)(here ? engine : `${engine} is not installed on this machine: nothing of it was tested`, () => {
    let app: RealApp;
    beforeAll(async () => {
      app = await startRealApp(engine);
    }, 180_000);
    afterAll(async () => {
      await app?.close();
      expect(app?.outside ?? []).toEqual([]);
    });

    async function inContext(run: (page: Page, context: BrowserContext) => Promise<void>, options: Parameters<RealApp["context"]>[0] = {}): Promise<void> {
      const context = await app.context(options);
      const page = await context.newPage();
      const problems: string[] = [];
      context.on("weberror", (error) => {
        if (!cutOffByNextPage(engine, app.base, String(error.error()))) problems.push(String(error.error()));
      });
      try {
        await run(page, context);
        expect(problems).toEqual([]);
      } catch (error) {
        throw await withScreen(page, error);
      } finally {
        await context.close();
      }
    }

    const board = () => documentOf("Moving", [[layer("frame", "Board", [0, 0, 600, 400], { rgb: [255, 255, 255] })]]);

    it("comes in by the file dialog, shows its first frame, and the switch takes it out and back", { timeout: 240_000 }, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board()));
        await fromProjectMenu(page, "Import…");
        const drawer = page.getByRole("dialog");
        await drawer.locator('input[type="file"]').setInputFiles({ name: "moving.gif", mimeType: "image/gif", buffer: Buffer.from(GIF) });
        await drawer.locator('[role="status"], [role="alert"]').first().waitFor();
        await drawer.getByRole("button", { name: "Confirm import" }).click();
        const document = await storedWhen(page, id, (nodes, doc) => nodes.some((node) => node.name === "moving") && (doc as { animated_pictures?: string[] }).animated_pictures?.length === 1, "the GIF is in, and in the list");
        const picture = nodesOf(document).find((node) => node.name === "moving")!;
        expect(picture.geometry.width).toBe(2);
        // The first frame, red, on the canvas.
        await until(async () => (await coloursAt(page, [[picture.geometry.x + 1, picture.geometry.y]]))[0]!, (seen) => close(seen, RED, 12), "the first frame on the canvas");

        // The inspector: one line, one switch.
        await page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem", { name: /^moving,/ }).click();
        await expect.poll(async () => (await page.locator(".lh-gif-inspector").count()) === 1, { timeout: 30_000 }).toBe(true);
        expect(await page.locator(".lh-gif-inspector").innerText()).toContain("Moving picture · 2 frames · 0.2 s");
        const toggle = page.getByRole("switch", { name: switchName("en") });
        await expect.poll(async () => toggle.isChecked()).toBe(true);
        await toggle.click();
        await storedWhen(page, id, (_nodes, doc) => !(doc as { animated_pictures?: string[] }).animated_pictures, "off takes it out of the list");
        await toggle.click();
        await storedWhen(page, id, (_nodes, doc) => (doc as { animated_pictures?: string[] }).animated_pictures?.length === 1, "on adds it back");

        // Undo takes the switch back, redo puts it back.
        await page.keyboard.press("ControlOrMeta+z");
        await storedWhen(page, id, (_nodes, doc) => !(doc as { animated_pictures?: string[] }).animated_pictures, "undo takes it out");
        await page.keyboard.press("ControlOrMeta+y");
        await storedWhen(page, id, (_nodes, doc) => (doc as { animated_pictures?: string[] }).animated_pictures?.length === 1, "redo adds it back");
      }));

    it("comes in by a drop, and one undo takes it and its list entry away together", { timeout: 240_000 }, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board()));
        await giveDrop(page, [{ name: "dropped.gif", type: "image/gif", bytes: GIF }]);
        await storedWhen(page, id, (nodes, doc) => nodes.some((node) => node.name === "dropped") && (doc as { animated_pictures?: string[] }).animated_pictures?.length === 1, "the drop is in, and in the list");
        await canvasOf(page).focus();
        await page.keyboard.press("ControlOrMeta+z");
        await storedWhen(page, id, (nodes, doc) => !nodes.some((node) => node.name === "dropped") && !(doc as { animated_pictures?: string[] }).animated_pictures, "one undo takes both away");
      }));

    it("the exported page moves from disk, and stands still with reduced motion", { timeout: 240_000 }, () =>
      inContext(async (page) => {
        const id = await importFile(page, app.base, await pack(board()));
        await giveDrop(page, [{ name: "moving.gif", type: "image/gif", bytes: GIF }]);
        await storedWhen(page, id, (nodes, doc) => nodes.some((node) => node.name === "moving") && (doc as { animated_pictures?: string[] }).animated_pictures?.length === 1, "the GIF is in, and in the list");
        await page.goto(`${app.base}/p/${id}/deliver`);
        const filesView = page.getByTestId("export-files");
        await filesView.waitFor();
        const webZip = await downloadOf(page, () => filesView.locator('button[data-download$="-web-bundle.zip"]').first().click());
        const entries = readZip(new Uint8Array(webZip.bytes));
        const html = entries.find((entry) => entry.path.endsWith(".html"))!.bytes;
        expect(new TextDecoder().decode(html)).not.toContain("<img");
        expect(entries.some((entry) => entry.path.endsWith(".gif"))).toBe(true);
        expect(entries.some((entry) => entry.path.endsWith("-still.png"))).toBe(true);

        const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-moving-page-"));
        const server = http.createServer((req, res) => {
          const file = path.join(folder, decodeURIComponent((req.url ?? "/").split("?")[0]!));
          if (!file.startsWith(folder) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end(); return; }
          res.setHeader("content-type", file.endsWith(".html") ? "text/html" : file.endsWith(".css") ? "text/css" : file.endsWith(".gif") ? "image/gif" : file.endsWith(".png") ? "image/png" : "application/octet-stream");
          fs.createReadStream(file).pipe(res);
        });
        try {
          for (const entry of entries) {
            const target = path.join(folder, entry.path);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, entry.bytes);
          }
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          const exportedBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          const checkPicture = async (reduced: boolean) => {
            const context = await app.context({ reducedMotion: reduced ? "reduce" : "no-preference" });
            const exported = await context.newPage();
            try {
              await exported.goto(`${exportedBase}/index.html`);
              const picture = await exported.evaluate(() => {
                const layer = [...document.querySelectorAll(".lh-document *")].find((item) => getComputedStyle(item).backgroundImage.includes("url("));
                if (!layer) return null;
                const box = layer.getBoundingClientRect();
                return {
                  background: getComputedStyle(layer).backgroundImage,
                  x: Math.floor(box.x + box.width / 2),
                  y: Math.floor(box.y + box.height / 2),
                };
              });
              if (!picture) throw new Error("the exported picture has no box");
              expect(picture.background).toContain(reduced ? "-still.png" : ".gif");
              const sample = async () => {
                const png = await exported.screenshot({
                  clip: { x: picture.x - 1, y: picture.y, width: 3, height: 1 },
                  scale: "css",
                });
                const colours = await coloursOf(page, png, [[0, 0], [1, 0], [2, 0]]);
                return colours.find((colour) => close(colour, RED, 12) || close(colour, BLUE, 12)) ?? colours[1]!;
              };
              const first = await until(sample, (colour) => close(colour, RED, 12) || close(colour, BLUE, 12), "a GIF colour", 1200);
              if (reduced) {
                expect(close(first, RED, 12)).toBe(true);
                await exported.waitForTimeout(100);
                expect(close(await sample(), RED, 12)).toBe(true);
              } else {
                // Screenshot capture and compositing can take more than one GIF delay.
                const other = close(first, RED, 12) ? BLUE : RED;
                await until(sample, (colour) => close(colour, other, 12), "the other GIF colour", 1200);
              }
            } finally {
              await context.close();
            }
          };
          await checkPicture(false);
          await checkPicture(true);
        } finally {
          server.closeAllConnections();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          fs.rmSync(folder, { recursive: true, force: true });
        }
      }));

    for (const [locale, colourScheme, width] of [
      ["en", "light", 1440],
      ["pl", "dark", 390],
      ["pl", "light", 1440],
      ["en", "dark", 390],
    ] as const) {
      it(`the inspector at ${width}px, ${colourScheme}, ${locale.toUpperCase()}`, { timeout: 240_000 }, () =>
        inContext(async (page) => {
          let id: string;
          if (width === 390) {
            await page.goto(`${app.base}/projects`);
            await page.getByLabel(".lhproj archive file").setInputFiles({ name: "board.lhproj", mimeType: "application/octet-stream", buffer: await pack(board()) });
            await page.waitForURL(/\/design\//);
            id = projectIdOf(page);
            await canvasOf(page).waitFor();
          } else id = await importFile(page, app.base, await pack(board()));
          if (locale === "pl") {
            await page.evaluate(() => window.localStorage.setItem("layouthero:locale-v1", "pl"));
            await page.reload();
            await page.locator('[data-scene-revision]').first().waitFor();
          }
          await giveDrop(page, [{ name: "moving.gif", type: "image/gif", bytes: GIF }]);
          await storedWhen(page, id, (nodes) => nodes.some((node) => node.name === "moving"), "the GIF is in");
          // The drop leaves the picture selected, and the inspector follows the selection; on a phone it
          // stands behind the selection chip, so open it.
          if (width === 390) {
            // A reload loads the stored bytes again, then choose the layer from the layers tab.
            await page.reload();
            await page.locator('[data-scene-revision]').first().waitFor();
            await page.getByRole("button", { name: locale === "pl" ? "Warstwy" : "Layers" }).first().click();
            await page.getByRole("tree", { name: locale === "pl" ? "Warstwy" : "Layers", exact: true }).getByRole("treeitem", { name: /^moving,/ }).click();
            await page.locator("button", { hasText: locale === "pl" ? "Inspektor" : "Inspector" }).first().click({ force: true });
          }
          await expect.poll(async () => (await page.locator(".lh-gif-inspector").count()) === 1, { timeout: 30_000 }).toBe(true);
          expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe(colourScheme);
          expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
          if (process.env.SHOTS) { await page.locator(".lh-gif-inspector").first().scrollIntoViewIfNeeded().catch(() => undefined); await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SHOTS, `moving-inspector-${locale}-${colourScheme}-${width}.png`) }); }
          // The switch is the one control of the line; at phone width the label can sit out of the way.
expect(await page.locator(".lh-gif-inspector input[type='checkbox']").isChecked()).toBe(true);
        }, { viewport: { width, height: width === 390 ? 844 : 1000 }, colorScheme: colourScheme as "light" | "dark" }));
    }
  });
}
