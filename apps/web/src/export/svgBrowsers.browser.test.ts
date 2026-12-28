// @vitest-environment node
// V5-F14: what a browser itself draws otherwise, shown with small SVGs written by hand that hold nothing of ours.
// Where the other tests of SVG treat one browser otherwise than the rest, the reason is a row here. A row that
// fails says the browser changed: the treatment that rests on it goes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { encodePng } from "@layouthero/export/src/tiles";

const engine = process.env.LH_ENGINE === "firefox" ? firefox : process.env.LH_ENGINE === "webkit" ? webkit : chromium;
const WEBKIT = engine === webkit;

describe("what a browser itself draws otherwise", () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await engine.launch({ headless: true });
    page = await browser.newPage();
  }, 180_000);
  afterAll(async () => {
    await browser?.close();
  });

  /** The pixels of the SVG, `width` x `height`, made as large as that by drawImage. */
  const drawn = (svg: string, width: number, height: number) =>
    page.evaluate(
      async ([svg, width, height]) => {
        const image = new Image();
        image.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        await image.decode();
        const canvas = window.document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true })!;
        context.drawImage(image, 0, 0, width, height);
        return Array.from(context.getImageData(0, 0, width, height).data);
      },
      [svg, width, height] as const,
    );

  // Why the ends of text are read from its ink in WebKit (svgPicture.browser.test.ts).
  it("says where the letters of a text with a textLength are, or does not", async () => {
    await page.setContent('<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="400" height="60"><text x="40" y="40" font-family="sans-serif" font-size="30" textLength="200" lengthAdjust="spacingAndGlyphs">Hello world</text></svg>');
    const said = await page.evaluate(() => {
      const text = window.document.querySelector("text")!;
      return [text.getEndPositionOfChar(text.getNumberOfChars() - 1).x - 40, text.getComputedTextLength()];
    });
    const shot = (await page.screenshot({ clip: { x: 0, y: 0, width: 400, height: 60 } })).toString("base64");
    const ink = await page.evaluate(async (shot) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const canvas = window.document.createElement("canvas");
      canvas.width = 400;
      canvas.height = 60;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0, 400, 60);
      const data = context.getImageData(0, 0, 400, 60).data;
      let right = 0;
      for (let at = 0; at < data.length; at += 4) if (data[at]! < 128) right = Math.max(right, ((at / 4) % 400) + 1);
      return right - 40;
    }, shot);
    // Every browser draws it 200 long, less the room beside the last letter.
    expect(Math.abs(ink - 200)).toBeLessThanOrEqual(5);
    for (const length of said) {
      if (WEBKIT) expect(200 - length).toBeGreaterThan(5);
      else expect(Math.abs(length - 200)).toBeLessThanOrEqual(1);
    }
  });

  // Why an enlarged picture has a limit of its own in WebKit (svgPicture.fixtures.test.util.ts).
  it("enlarges a picture as a straight mix of its pixels, or a few levels off it", async () => {
    // Red rises across and green down: between two pixel centres a straight mix of neighbours gives the straight value.
    const rgba = new Uint8Array(24 * 16 * 4);
    for (let y = 0; y < 16; y += 1) for (let x = 0; x < 24; x += 1) rgba.set([x * 10, y * 15, 100, 255], (y * 24 + x) * 4);
    async function* rows() {
      yield rgba;
    }
    const ramp = `data:image/png;base64,${Buffer.from(await encodePng(24, 16, rows())).toString("base64")}`;
    for (const by of [2, 8]) {
      const [width, height] = [24 * by, 16 * by];
      const data = await drawn(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="${width}" height="${height}" href="${ramp}"/></svg>`, width, height);
      let worst = 0;
      for (let y = 2 * by; y < 14 * by; y += 1) {
        for (let x = 2 * by; x < 22 * by; x += 1) {
          const at = (y * width + x) * 4;
          worst = Math.max(worst, Math.abs(data[at]! - ((x + 0.5) / by - 0.5) * 10), Math.abs(data[at + 1]! - ((y + 0.5) / by - 0.5) * 15));
        }
      }
      console.log(`enlarged ${by}x: ${worst.toFixed(2)}`);
      if (WEBKIT) {
        expect(worst).toBeGreaterThan(1.5);
        expect(worst).toBeLessThanOrEqual(3);
      } else expect(worst).toBeLessThanOrEqual(1);
    }
  });

  // Why a gradient is compared 8 times as large and made smaller in WebKit (svgPicture.fixtures.test.util.ts).
  it("draws a gradient with noise, or without", async () => {
    const svg = (by: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${200 * by}" height="${20 * by}" viewBox="0 0 200 20"><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="200" y2="0"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00c800" stop-opacity="0.5"/></linearGradient><rect width="200" height="20" fill="url(#g)"/></svg>`;
    const off = async (by: number) => {
      const data = await drawn(svg(by), 200 * by, 20 * by);
      let worst = 0;
      for (let y = 5; y < 15; y += 1) {
        for (let x = 2; x < 198; x += 1) {
          // The mean of the `by` x `by` pixels of one px, as laid over something.
          const sum = [0, 0, 0, 0];
          for (let j = 0; j < by; j += 1) {
            for (let i = 0; i < by; i += 1) {
              const at = ((y * by + j) * 200 * by + x * by + i) * 4;
              for (let c = 0; c < 4; c += 1) sum[c]! += (c === 3 ? data[at + 3]! : (data[at + c]! * data[at + 3]!) / 255) / (by * by);
            }
          }
          const t = (x + 0.5) / 200;
          const alpha = 1 - t / 2;
          const want = [255 * (1 - t) * alpha, 200 * t * alpha, 0, 255 * alpha];
          for (let c = 0; c < 4; c += 1) worst = Math.max(worst, Math.abs(sum[c]! - want[c]!));
        }
      }
      return worst;
    };
    const [small, large] = [await off(1), await off(8)];
    console.log(`gradient: ${small.toFixed(2)} at 1x, ${large.toFixed(2)} from 8x`);
    // In WebKit it is noise and not a shift: large and made smaller, it is gone.
    if (WEBKIT) {
      expect(small).toBeGreaterThan(1.5);
      expect(large).toBeLessThanOrEqual(1);
    } else expect(small).toBeLessThanOrEqual(2);
  });
});
