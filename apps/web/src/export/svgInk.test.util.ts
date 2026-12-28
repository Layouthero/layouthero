// V5-F14: where the ink of each <text> of an SVG on a page begins and ends. For a browser whose position functions
// do not say where it draws: see svgBrowsers.browser.test.ts.
import type { Page } from "playwright";

export interface Ends {
  left: number;
  right: number;
  text: string;
}

/** Pixels to a px of the file that the ink is read at. */
const FINE = 4;

/**
 * The ends of every <text> of the SVG `#made`, in px of the file. A text drawn with a `textLength` is predicted
 * from the same text without it: the browser's own functions are right for that one, and `lengthAdjust` says
 * whether the letters or only the room between them change. `seen` and `said` must agree.
 */
export async function inkEnds(page: Page): Promise<{ seen: Ends; said: Ends }[]> {
  await page.evaluate((fine) => {
    const svg = window.document.querySelector<SVGSVGElement>("#made")!;
    svg.setAttribute("width", String(svg.viewBox.baseVal.width * fine));
    svg.setAttribute("height", String(svg.viewBox.baseVal.height * fine));
    window.document.body.style.margin = "0";
  }, FINE);
  const svg = page.locator("#made");
  const count = await page.locator("#made text").count();
  const found: { seen: Ends; said: Ends }[] = [];
  const ink = async () =>
    page.evaluate(async (shot) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const canvas = window.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      const data = context.getImageData(0, 0, image.width, image.height).data;
      let left = Infinity;
      let right = -Infinity;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const at = (y * image.width + x) * 4;
          if (Math.min(data[at]!, data[at + 1]!, data[at + 2]!) > 200) continue;
          left = Math.min(left, x);
          right = Math.max(right, x + 1);
        }
      }
      return { left, right };
    }, (await svg.screenshot()).toString("base64"));
  for (let index = 0; index < count; index += 1) {
    const about = await page.evaluate((index) => {
      const texts = [...window.document.querySelectorAll<SVGTextElement>("#made text")];
      for (const element of window.document.querySelectorAll<SVGElement>("#made > :not(defs), #made > :not(defs) *")) element.style.visibility = "hidden";
      const element = texts[index]!;
      element.style.visibility = "visible";
      return { text: element.textContent!.replace(/[\u202b\u202c]/g, ""), x: Number(element.getAttribute("x")), length: element.getAttribute("textLength"), glyphs: element.getAttribute("lengthAdjust") === "spacingAndGlyphs" };
    }, index);
    const drawn = await ink();
    const natural = await page.evaluate((index) => {
      const element = window.document.querySelectorAll<SVGTextElement>("#made text")[index]!;
      const length = element.getAttribute("textLength");
      element.removeAttribute("textLength");
      const said = element.getComputedTextLength();
      (element as unknown as { kept: string | null }).kept = length;
      return said;
    }, index);
    const free = await ink();
    await page.evaluate((index) => {
      const element = window.document.querySelectorAll<SVGTextElement>("#made text")[index]!;
      const { kept } = element as unknown as { kept: string | null };
      if (kept !== null) element.setAttribute("textLength", kept);
    }, index);
    const length = about.length === null ? natural : Number(about.length);
    const stretched = (end: number, far: boolean) => (about.glyphs ? about.x + (end - about.x) * (length / natural) : far ? end + length - natural : end);
    found.push({
      seen: { left: drawn.left / FINE, right: drawn.right / FINE, text: about.text },
      said: { left: stretched(free.left / FINE, false), right: stretched(free.right / FINE, true), text: about.text },
    });
  }
  return found;
}
