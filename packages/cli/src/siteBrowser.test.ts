// The browser of `code compare`: what is the same for every page it looks at.
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Browser, BrowserContext } from "playwright";
import { memorySource, openBrowser, openViewer } from "./siteBrowser";

const SITE = "http://page.invalid";
let browser: Browser;
beforeAll(async () => { browser = await openBrowser(); }, 60_000);
afterAll(() => browser.close());

/** The picture of a page with this style, and how its letters are smoothed at the moment it is taken. */
async function drawn(css: string, head = ""): Promise<{ png: Buffer; smoothing: string[] }> {
  const body = `<!doctype html><html><head>${head}<style nonce="own">body{margin:0;font:16px/1.5 sans-serif;color:#123}${css}</style></head><body><p>Letters <b>of a page</b></p></body></html>`;
  const smoothing: string[] = [];
  // The property has an effect only on macOS, so other systems are asked for the style and not for the pixels.
  const watched = new Proxy(browser, {
    get: (target, name) => name !== "newContext" ? Reflect.get(target, name) : async (options: object): Promise<BrowserContext> => {
      const context = await target.newContext(options);
      context.on("page", (page) => {
        const take = page.screenshot.bind(page);
        page.screenshot = async (shot) => {
          smoothing.push(...await page.evaluate(() => ["p", "b"].map((name) => getComputedStyle(document.querySelector(name)!).getPropertyValue("-webkit-font-smoothing"))));
          return take(shot);
        };
      });
      return context;
    },
  });
  const view = await openViewer(watched, memorySource({ "/": { type: "text/html; charset=utf-8", body: Buffer.from(body) } }, SITE));
  const { png } = await view.capture(`${SITE}/`, 400, [], []);
  await view.close();
  return { png, smoothing: [...new Set(smoothing)] };
}

it("draws the letters of every page with the same smoothing, whatever its style sheet says", async () => {
  const design = await drawn("body{-webkit-font-smoothing:antialiased}");
  expect(design.smoothing).toEqual(["antialiased"]);
  for (const page of [
    await drawn(""),
    await drawn("p b{-webkit-font-smoothing:subpixel-antialiased!important}"),
    // A page that refuses every style sheet but its own.
    await drawn("", `<meta http-equiv="Content-Security-Policy" content="style-src 'nonce-own'">`),
  ]) {
    expect(page.smoothing).toEqual(["antialiased"]);
    expect(page.png.equals(design.png)).toBe(true);
  }
}, 60_000);
