// V5-E03 (0.3.10, Chinese in 0.3.11): where Chromium, WebKit and Firefox end the lines of Chinese, Japanese and
// Korean texts. The engine test `benchmarks/native/text/tests/cjk_breaks.rs` holds the engine to what this writes.
// Run from the repository root, with the fonts fetched:
//   node scripts/v5-e03/measure-cjk-breaks.mjs [cjk_breaks.json | cjk_breaks_chinese.json]
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(ROOT, "apps/web/package.json"));
const { chromium, webkit, firefox } = require("playwright");

const FIXTURE = path.join(ROOT, "benchmarks/native/text/tests/fixtures", process.argv[2] ?? "cjk_breaks.json");
const FONT_FILES = {
  "inter.ttf": "benchmarks/native/text/fonts/Inter-Regular.ttf",
  "ja.otf": "apps/web/public/fonts/cjk-ja-400-dff723ba59d57d13.otf",
  "ko.otf": "apps/web/public/fonts/cjk-ko-400-69975a0ac8472717.otf",
  "zh-Hans.otf": "apps/web/public/fonts/cjk-zh-Hans-400-faa6c9df652116dd.otf",
  "zh-Hant.otf": "apps/web/public/fonts/cjk-zh-Hant-400-5bab0cb3c1cf89dd.otf",
};
/** What an export writes for a text with these letters. */
const CSS = "position:absolute;left:0;top:0;font-size:16px;line-height:24px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;line-break:strict;text-spacing-trim:space-all;text-autospace:no-autospace;font-synthesis:none";

const fixture = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
for (const [name, type] of [["chromium", chromium], ["webkit", webkit], ["firefox", firefox]]) {
  const browser = await type.launch();
  const page = await browser.newPage();
  await page.route("http://measure.test/**", async (route) => {
    const file = route.request().url().slice("http://measure.test/".length);
    if (FONT_FILES[file]) return route.fulfill({ body: fs.readFileSync(path.join(ROOT, FONT_FILES[file])), contentType: "font/otf" });
    return route.fulfill({ contentType: "text/html", body: "<!doctype html><meta charset=utf-8><body></body>" });
  });
  await page.goto("http://measure.test/page.html");
  await page.evaluate(async () => {
    for (const [family, file] of [["Inter", "inter.ttf"], ["ja", "ja.otf"], ["ko", "ko.otf"], ["zh-Hans", "zh-Hans.otf"], ["zh-Hant", "zh-Hant.otf"]]) {
      const face = new FontFace(`measure-${family}`, `url(http://measure.test/${file})`);
      document.fonts.add(await face.load());
    }
  });
  for (const entry of fixture.texts) {
    entry.browsers ??= {};
    entry.browsers[name] = await page.evaluate(({ entry, widths, CSS }) => {
      const out = {};
      for (const width of widths) {
        const box = document.createElement("div");
        box.lang = entry.lang;
        box.style.cssText = `${CSS};width:${width}px;font-family:measure-Inter,measure-${entry.lang}${entry.lang.startsWith("zh") ? ",measure-ko" : ""};text-align:${entry.justify ? "justify" : "start"}`;
        box.textContent = entry.text;
        document.body.replaceChildren(box);
        const node = box.firstChild;
        const range = document.createRange();
        const lines = [];
        const lefts = [];
        let top = null;
        let at = 0;
        let code = 0;
        for (const letter of entry.text) {
          range.setStart(node, at);
          range.setEnd(node, at + letter.length);
          // At a wrap WebKit first names an empty rectangle at the end of the line above.
          const rects = [...range.getClientRects()];
          const rect = rects.find((one) => one.width > 0) ?? rects.at(-1);
          // A space or a line feed begins no line of its own here.
          if (rect && !/\s/u.test(letter) && (top === null || rect.top > top + 12)) {
            lines.push(code);
            top = rect.top;
            lefts.push([]);
          }
          if (rect && !/\s/u.test(letter)) lefts.at(-1).push(Math.round(rect.left * 100) / 100);
          at += letter.length;
          code += 1;
        }
        out[width] = entry.justify ? { lines, lefts } : { lines };
      }
      return out;
    }, { entry, widths: fixture.widths, CSS });
  }
  fixture.measured[name] = browser.version();
  await browser.close();
}
fs.writeFileSync(FIXTURE, `${JSON.stringify(fixture, null, 1)}\n`);
