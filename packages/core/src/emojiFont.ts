// V5-E03: the one place that names the emoji font of the build. Another font is another value here (and,
// when its pictures differ from those a document was drawn with, another document feature). The file is
// not in Git: `node scripts/fonts/fetch-emoji-font.mts` puts it into `apps/web/public/fonts/`.

export const EMOJI_FONT = {
  source: "https://github.com/carboneio/carbone-emoji/releases/download/v0.1.0/CarboneEmoji-Color.ttf",
  version: "0.1.0",
  /** The downloaded file, before `scripts/fonts/patch-emoji-font.mts` adds its format 14 table. */
  sourceSha256: "cb01254b11fc4d05a07a0441f365cda3947cb71aa715ce8547ad2051abf79adf",
  sourceBytes: 3_707_872,
  /** The file the build uses, after the patch: same font, with U+FE0F as a default variation of every base. */
  sha256: "b8731d8a0b8f2713e059dca4a5f5b1b3d3d2ca9bf232d75b9545e63131f10a1d",
  bytes: 3_708_568,
  license: "MIT",
  /** The license lines that go wherever the file goes. */
  notice: `MIT License below. The build scripts are released under the same license.

MIT License

Copyright (c) Microsoft Corporation.
Copyright (c) 2013 Panayiotis Lipiridis (flag-icons).
Copyright (c) Carbone.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Microsoft, Fluent and Segoe are trademarks of Microsoft Corporation. This project is not
affiliated with or endorsed by Microsoft.`,
} as const;

const NAME = `emoji-${EMOJI_FONT.sha256.slice(0, 16)}`;
/** The file in the app's `fonts/` folder and in an export. The name changes with the font. */
export const EMOJI_FONT_FILE = `${NAME}.ttf`;
export const EMOJI_FONT_NOTICE_FILE = `${NAME}.LICENSE.txt`;
/** The family the text editor and an export call it; it names no font. */
export const EMOJI_FONT_FAMILY = "LayoutHero Emoji";
