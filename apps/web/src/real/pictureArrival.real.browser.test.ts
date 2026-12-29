/**
 * @vitest-environment node
 *
 * Pictures that arrive while the view moves, in the built app with the real engine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { packArchive, parseId, sha256Hex, type AssetManifest, type Component } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, importFile, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(() => app?.close());

const COLOURS: Array<[number, number, number]> = [[200, 30, 40], [20, 140, 60], [30, 60, 200], [190, 120, 10]];

describe("pictures that arrive late", () => {
  it.each([false, true])("every picture is drawn when the view moves at the moment it arrives, with one in a mask: %s", { timeout: 120_000 }, async (masked) => {
    const assets: Record<string, Uint8Array> = {};
    const manifest: AssetManifest = { assets: {} };
    const refs: string[] = [];
    for (const rgb of COLOURS) {
      const bytes = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="rgb(${rgb.join(",")})"/></svg>`);
      const sha256 = await sha256Hex(bytes);
      refs.push(sha256);
      assets[sha256] = bytes;
      manifest.assets[sha256] = { sha256, mime_type: "image/svg+xml", byte_size: bytes.byteLength, dimensions: { width: 80, height: 80 } };
    }
    const document = documentOf("Late pictures", [[
      layer("frame", "Board", [0, 0, 500, 600], { rgb: [255, 255, 255] }),
      layer("rect", "Hole", [380, 260, 60, 60], { inside: "Board", rgb: [0, 0, 0] }),
      ...refs.map((asset_ref, index) => layer("image", `Picture ${index}`, [40 + index * 110, 250, 80, 80], {
        inside: "Board",
        asset_ref,
        // The last one is seen through a mask, which the engine draws in another way.
        ...(index === 3 && masked ? { surface: { mask: { kind: "alpha", mask_id: "Hole" } } } : {}),
      })),
    ]]);
    const packed = await packArchive({ document, assets, manifest });
    if (!packed.ok) throw new Error(packed.errors.join("; "));

    const context = await app.context();
    const page = await context.newPage();
    try {
      await importFile(page, app.base, Buffer.from(packed.bytes!));
      const points = refs.map((_, index): [number, number] => [80 + index * 110, 290]);
      const drawn = async () => (await coloursAt(page, points)).map((colour, index) => close(colour, COLOURS[index]!));
      await until(drawn, (all) => all.every(Boolean), "the pictures without a move");

      // The view moves in the same moment the browser has read a picture: down, up, down.
      await page.addInitScript(() => {
        const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
        let count = 0;
        Object.defineProperty(HTMLImageElement.prototype, "src", {
          ...source,
          set(this: HTMLImageElement, value: string) {
            if (value.startsWith("data:image/svg")) {
              this.addEventListener("load", () => {
                const canvas = window.document.querySelector('[role="application"]')!;
                const box = canvas.getBoundingClientRect();
                const deltaY = count % 2 ? -160 : 160;
                count += 1;
                canvas.setAttribute("data-moved", String(count));
                canvas.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true, clientX: box.x + 300, clientY: box.y + 300 }));
              });
            }
            source.set!.call(this, value);
          },
        });
      });
      await page.reload();
      await until(() => canvasOf(page).getAttribute("data-moved"), (moved) => Number(moved) >= COLOURS.length, "every picture was read");
      const settled: string[] = [];
      await until(async () => (settled.push((await canvasOf(page).screenshot()).toString("base64")), settled.slice(-3)), (last) => last.length === 3 && new Set(last).size === 1, "a still view");
      expect(await drawn()).toEqual(COLOURS.map(() => true));
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});

describe("pictures that only an instance has", () => {
  it("are drawn in place of the picture of the component, as an image layer and as a fill", { timeout: 120_000 }, async () => {
    const assets: Record<string, Uint8Array> = {};
    const manifest: AssetManifest = { assets: {} };
    const refs: string[] = [];
    for (const rgb of COLOURS) {
      const bytes = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="rgb(${rgb.join(",")})"/></svg>`);
      const sha256 = await sha256Hex(bytes);
      refs.push(sha256);
      assets[sha256] = bytes;
      manifest.assets[sha256] = { sha256, mime_type: "image/svg+xml", byte_size: bytes.byteLength, dimensions: { width: 80, height: 80 } };
    }
    const card: Component = {
      id: parseId("card"),
      name: "Card",
      root_node_id: parseId("card-root"),
      nodes: [
        { ...layer("frame", "card-root", [0, 0, 200, 100], { rgb: [255, 255, 255] }), children: [parseId("photo"), parseId("box")] },
        layer("image", "photo", [10, 10, 80, 80], { inside: "card-root", asset_ref: refs[0]! }),
        layer("rect", "box", [110, 10, 80, 80], { inside: "card-root", rgb: COLOURS[3]! }),
      ],
      overrides_whitelist: ["photo.asset_ref", "box.surface.fills"],
    };
    const fill = [{ id: "own", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: refs[2]!, mode: "fill", status: "ok" } }];
    const document = documentOf("Own pictures", [[
      layer("frame", "Board", [0, 0, 390, 600], { rgb: [255, 255, 255] }),
      layer("instance", "Plain", [20, 40, 200, 100], { inside: "Board", component_ref: parseId("card") }),
      layer("instance", "Own", [20, 240, 200, 100], { inside: "Board", component_ref: parseId("card"), overrides: { "photo.asset_ref": refs[1]!, "box.surface.fills": fill } as never }),
    ]], [card]);
    const packed = await packArchive({ document, assets, manifest });
    if (!packed.ok) throw new Error(packed.errors.join("; "));

    const context = await app.context();
    const page = await context.newPage();
    try {
      await importFile(page, app.base, Buffer.from(packed.bytes!));
      const points: Array<[number, number]> = [[70, 90], [170, 90], [70, 290], [170, 290]];
      const wanted = [COLOURS[0]!, COLOURS[3]!, COLOURS[1]!, COLOURS[2]!];
      await until(async () => (await coloursAt(page, points)).map((colour, index) => close(colour, wanted[index]!)), (all) => all.every(Boolean), "the pictures of both instances");
      expect(await page.getByText(/^Canvas warnings/).allInnerTexts()).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
