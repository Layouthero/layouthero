/**
 * @vitest-environment node
 *
 * E075, "Edit code": the HTML and CSS of one frame are edited and only what differs is applied. In the built app
 * with the engine, a real mouse and keyboard: preview on the canvas, one undo step, a line that is not read, a
 * layer that goes, a value changed meanwhile, leaving, reload, the time of the preview on 500 layers, pictures.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import type { Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, chooseFile, close, coloursAt, coloursOf, cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const padding = (all: number) => ({ top: all, right: all, bottom: all, left: all });
const layers = (): Node[] => [
  layer("frame", "Home", [0, 0, 660, 420], { rgb: [255, 255, 255], layout: { kind: "column", gap: 10, padding: padding(20), align: "start" } }),
  layer("text", "Title", [20, 20, 300, 40], { inside: "Home", rgb: [0, 0, 0], ...words("Hello world", 24) }),
  layer("rect", "Box", [20, 70, 200, 80], { inside: "Home", rgb: [30, 120, 200] }),
  layer("rect", "Spare", [20, 160, 200, 60], { inside: "Home", rgb: [0, 150, 0] }),
];
const BLUE = [30, 120, 200];
const RED = [200, 50, 50];

const T = { timeout: 240_000 };
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${app.engine}-${name}.png`) });
};
const byName = (all: StoredNode[], name: string) => all.find((node) => node.name === name) as (StoredNode & { paint: { r: number; g: number; b: number }; layout: { padding: { left: number } }; text: { characters: string } }) | undefined;
const tree = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document.manifest.pages);
const red = async (page: Page, x: number, y: number) => (await coloursAt(page, [[x, y]]))[0]!;
const seen = (page: Page, x: number, y: number, wanted: number[], what: string) => until(() => red(page, x, y), (colour) => close(colour, wanted, 8), what);
/** As `seen`, across a change of page: the canvas is put up anew and cannot be pictured for a moment. */
const seenAnew = (page: Page, x: number, y: number, wanted: number[], what: string) => until(() => red(page, x, y).catch(() => [-99, -99, -99]), (colour) => close(colour, wanted, 8), what);

const editor = (page: Page) => page.locator(".lh-code-editor");
const field = async (page: Page, part: "HTML" | "CSS"): Promise<Locator> => {
  await editor(page).getByRole("tab", { name: part }).click();
  return editor(page).getByRole("textbox");
};
/** Marks `find` (inside the text of `after`, when given) and types over it with the keyboard. */
async function typeOver(page: Page, part: "HTML" | "CSS", find: string, insert: string, after = ""): Promise<void> {
  const area = await field(page, part);
  await area.evaluate((element: HTMLTextAreaElement, [from, text]) => {
    const start = element.value.indexOf(text!, element.value.indexOf(from!));
    if (start < 0) throw new Error(`not in the text: ${text}`);
    element.focus();
    element.setSelectionRange(start, start + text!.length);
  }, [after, find] as const);
  if (insert === "") await page.keyboard.press("Backspace");
  else await page.keyboard.type(insert);
}
const colourOf = async (page: Page, rule: string) => new RegExp(`\\.lh-${rule} \\{[^}]*background-color: ([^;]+);`).exec(await (await field(page, "CSS")).inputValue())![1]!;
const paintOf = async (page: Page, rule: string, colour: string) => typeOver(page, "CSS", await colourOf(page, rule), colour, `.lh-${rule} {`);

async function openEditor(page: Page, frame: string): Promise<void> {
  await select(page, frame);
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await page.getByRole("button", { name: "Edit code" }).click();
  await editor(page).waitFor();
}
const apply = (page: Page) => editor(page).getByRole("button", { name: "Apply", exact: true }).click();
const undo = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
};

async function inApp(nodes: Node[], run: (page: Page, id: string) => Promise<void>, ...more: Node[][]): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    const id = await importFile(page, app.base, await pack(documentOf("Code", [nodes, ...more])));
    await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "the engine has drawn the page");
    await run(page, id);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

describe("editing the code of a frame", () => {
  it("keeps the draft with its frame, and lays it over the design that an undo left", T, async () => {
    const GREEN = [0, 150, 0];
    const beside = [layer("frame", "Side", [700, 0, 200, 200], { rgb: [240, 240, 240] }), layer("rect", "Loose", [20, 440, 100, 30], { rgb: GREEN })];
    await inApp([...layers(), ...beside], async (page, id) => {
      await openEditor(page, "Home");
      await paintOf(page, "Box", "#c83232");
      await seen(page, 100, 100, RED, "the preview");

      // Another frame is chosen: the editor and its preview stay with the frame they were opened for.
      await select(page, "Side");
      await editor(page).getByRole("heading", { name: "Code of “Home”" }).waitFor();
      await seen(page, 100, 100, RED, "still the draft of Home");

      await select(page, "Loose");
      await canvasOf(page).focus();
      await page.keyboard.press("Shift+ArrowRight");
      await until(() => red(page, 24, 455), (colour) => !close(colour, GREEN, 8), "the loose layer has moved");
      await seen(page, 100, 100, RED, "the draft stays over the edit");
      await undo(page);
      await seen(page, 24, 455, GREEN, "the undo is on the canvas");
      await seen(page, 100, 100, RED, "and the draft still over it");

      // The frame goes while the editor is open: it is said, the text stays, and one undo brings both back.
      await select(page, "Home");
      await canvasOf(page).focus();
      await page.keyboard.press("Delete");
      await editor(page).getByRole("heading", { name: "“Home” was deleted" }).waitFor();
      await editor(page).getByRole("button", { name: "Copy your code" }).waitFor();
      await seen(page, 100, 100, [230, 232, 240], "nothing of the draft is left on the canvas");
      expect(await (await field(page, "CSS")).inputValue()).toContain("#c83232");
      await shot(page, "1440-en-frame-deleted");
      await undo(page);
      await editor(page).getByRole("heading", { name: "Code of “Home”" }).waitFor();
      await seen(page, 100, 100, RED, "the frame and its draft are back");

      // Apply leaves the keyboard in the editor, and the next undo is still the design's.
      await apply(page);
      await storedWhen(page, id, (all) => byName(all, "Box")!.paint.r === 200, "applied");
      await until(() => editor(page).evaluate((element) => element.contains(document.activeElement)), (inside) => inside === true, "the focus is in the editor");
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (all) => byName(all, "Box")!.paint.r === 30, "undone from there");
      await until(() => editor(page).locator(".lh-code-editor-said").textContent(), (text) => text === "", "Applied is taken back");
    });
  });

  it("draws only the open page while a change is not applied, also after a visit to another page", T, async () => {
    // Page 2 has a green block where page 1 has the plain white of its frame.
    const other = [layer("frame", "Cart", [0, 0, 660, 420], { rgb: [255, 255, 255] }), layer("rect", "Cover", [360, 240, 200, 120], { inside: "Cart", rgb: [0, 150, 0] })];
    const WHITE = [255, 255, 255];
    await inApp(layers(), async (page, id) => {
      const before = await tree(page, id);
      await openEditor(page, "Home");
      await paintOf(page, "Box", "#c83232");
      await seen(page, 100, 100, RED, "the preview");
      await seen(page, 460, 300, WHITE, "nothing of the other page over the preview");

      await page.getByText("Page 2", { exact: true }).first().click();
      await seenAnew(page, 460, 300, [0, 150, 0], "page 2 is drawn");
      await seenAnew(page, 100, 100, WHITE, "and nothing of the unapplied change of page 1 on it");
      await page.getByText("Page 1", { exact: true }).first().click();

      await editor(page).waitFor();
      expect(await (await field(page, "CSS")).inputValue()).toContain("#c83232");
      await seenAnew(page, 100, 100, RED, "the preview is back");
      await seen(page, 460, 300, WHITE, "and still only page 1");
      await shot(page, "1440-en-preview-two-pages");
      expect(await tree(page, id)).toBe(before);
    }, other);
  });

  it("previews on the canvas, applies in one undo step, names what is not read, asks, and survives a reload", T, async () => {
    await inApp(layers(), async (page, id) => {
      await openEditor(page, "Home");
      await seen(page, 100, 100, BLUE, "the box as it is");

      // Tab moves on until Enter was pressed; then it writes two spaces.
      const html = await field(page, "HTML");
      const written = await html.inputValue();
      await html.click();
      await page.keyboard.press("Tab");
      expect(await html.evaluate((element) => element === document.activeElement)).toBe(false);
      await html.click();
      await page.keyboard.press("ControlOrMeta+End");
      await html.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(element.value.length, element.value.length));
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      expect(await html.inputValue()).toBe(`${written}\n  `);
      for (let index = 0; index < 3; index += 1) await page.keyboard.press("Backspace");
      expect(await html.inputValue()).toBe(written);
      await page.keyboard.press("Shift+Tab");
      expect(await html.evaluate((element) => element === document.activeElement)).toBe(false);

      // A colour, a padding and a text: shown while typed, stored by none of it.
      const before = await tree(page, id);
      await paintOf(page, "Box", "#c83232");
      await typeOver(page, "CSS", "20px 20px 20px 20px", "40px", "padding");
      await typeOver(page, "HTML", "Hello world", "Good evening");
      await seen(page, 100, 130, RED, "the preview of colour and padding");
      await seen(page, 30, 130, [255, 255, 255], "the box starts at the new padding");
      // The handles of the stored layout would lie across the previewed one.
      await until(() => page.locator(".lh-canvas-space").count(), (count) => count === 0, "no handles over the preview", 5_000);
      expect(await tree(page, id)).toBe(before);
      await shot(page, "1440-en-preview");

      await apply(page);
      await storedWhen(page, id, (all) => byName(all, "Title")!.text.characters === "Good evening" && byName(all, "Home")!.layout.padding.left === 40 && byName(all, "Box")!.paint.r === 200, "applied");
      await editor(page).getByRole("status").getByText("Applied").waitFor();
      await seen(page, 100, 130, RED, "the stored document is drawn");
      await undo(page);
      await storedWhen(page, id, (all) => byName(all, "Title")!.text.characters === "Hello world" && byName(all, "Home")!.layout.padding.left === 20 && byName(all, "Box")!.paint.r === 30, "one undo takes all back");
      await seen(page, 100, 100, BLUE, "as before");
      await until(async () => (await field(page, "HTML")).inputValue(), (value) => value.includes("Hello world"), "the text follows the design");

      // A line that is not read is named, a press goes to it, the rest is applied.
      await typeOver(page, "CSS", "display: block;", "display: block;\nfloat: left;", ".lh-Box {");
      await paintOf(page, "Box", "#c83232");
      const finding = editor(page).getByRole("button", { name: /CSS, line \d+: .*float/ });
      await finding.waitFor();
      await field(page, "HTML");
      await finding.click();
      const css = editor(page).getByRole("textbox");
      await until(() => css.evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd)), (text) => text === "float: left;", "the line is marked");
      await shot(page, "1440-en-finding");
      await apply(page);
      await storedWhen(page, id, (all) => byName(all, "Box")!.paint.r === 200, "the rest is applied");
      await editor(page).getByTestId("code-left-out").getByText(/float/).waitFor();

      // Meanwhile the design changed the same value: both are shown and nothing is overwritten without a choice.
      await paintOf(page, "Box", "#00c000");
      await seen(page, 100, 100, [0, 192, 0], "my colour is previewed");
      await undo(page);
      await storedWhen(page, id, (all) => byName(all, "Box")!.paint.r === 30, "undone behind the editor");
      const clash = editor(page).getByRole("group", { name: /Box/ });
      await clash.waitFor();
      expect(await clash.innerText()).toContain("In the design: rgb(30,120,200)");
      expect(await clash.innerText()).toContain("Yours: #00c000");
      expect(await editor(page).getByRole("button", { name: "Apply", exact: true }).isDisabled()).toBe(true);
      await shot(page, "1440-en-clash");
      await clash.getByRole("radio", { name: /Yours/ }).check();
      await apply(page);
      await storedWhen(page, id, (all) => byName(all, "Box")!.paint.g === 192, "my choice");

      // A layer that is taken out of the text is asked about by name.
      const markup = await (await field(page, "HTML")).inputValue();
      const spare = markup.split("\n").find((line) => line.includes("lh-id-Spare"))!;
      await seen(page, 100, 190, [0, 150, 0], "the spare layer is there");
      await typeOver(page, "HTML", `${spare}\n`, "");
      await seen(page, 100, 190, [255, 255, 255], "the preview without it");
      await apply(page);
      const dialog = page.getByRole("dialog", { name: "Check before applying" });
      await dialog.waitFor();
      expect(await dialog.getByRole("listitem").allInnerTexts()).toEqual(["Spare"]);
      await shot(page, "1440-en-removed");
      await dialog.getByRole("button", { name: "Apply" }).click();
      await storedWhen(page, id, (all) => !byName(all, "Spare"), "removed");

      // Leaving asks only when something was typed.
      await typeOver(page, "HTML", "Hello world", "Never");
      await page.keyboard.press("Escape");
      const leave = page.getByRole("dialog", { name: "Discard your changes to the code?" });
      await leave.waitFor();
      await leave.getByRole("button", { name: "Keep editing" }).click();
      expect(await (await field(page, "HTML")).inputValue()).toContain("Never");
      await editor(page).getByRole("button", { name: "Discard", exact: true }).click();
      await leave.getByRole("button", { name: "Discard" }).click();
      await editor(page).waitFor({ state: "detached" });
      expect(nodesOf((await storedProject(page, id)).document).map((node) => node.name)).toEqual(["Home", "Title", "Box"]);
      await page.getByRole("button", { name: "Edit code" }).click();
      await page.keyboard.press("Escape");
      await editor(page).waitFor({ state: "detached" });

      await page.reload();
      await canvasOf(page).waitFor();
      await until(() => canvasOf(page).getAttribute("data-scene-revision"), (revision) => revision !== "none", "drawn again");
      await seen(page, 100, 100, [0, 192, 0], "kept over a reload");
      expect(await editor(page).count()).toBe(0);
    });
  });

  it("keeps the typed code through Review and back, moves a free layer, and asks before a reload", T, async () => {
    const free = [
      layer("frame", "Home", [0, 0, 660, 420], { rgb: [255, 255, 255] }),
      layer("rect", "Box", [20, 70, 200, 80], { inside: "Home", rgb: BLUE }),
    ];
    await inApp(free, async (page, id) => {
      await openEditor(page, "Home");
      await typeOver(page, "CSS", "left: 20px", "left: 320px", ".lh-Box {");
      await seen(page, 420, 100, BLUE, "the box at its new place");
      await seen(page, 100, 100, [255, 255, 255], "and not at the old one");
      await page.getByRole("link", { name: "Review", exact: true }).or(page.getByRole("button", { name: "Review", exact: true })).first().click();
      await until(() => editor(page).count(), (count) => count === 0, "the editor went away with the canvas");
      await page.getByRole("link", { name: "Design", exact: true }).or(page.getByRole("button", { name: "Design", exact: true })).first().click();
      await editor(page).waitFor();
      expect(await (await field(page, "CSS")).inputValue()).toContain("left: 320px");
      await seen(page, 420, 100, BLUE, "the preview is back");

      let asked = "";
      page.once("dialog", (dialog) => {
        asked = dialog.type();
        void dialog.dismiss();
      });
      await page.evaluate(() => void window.setTimeout(() => window.location.reload(), 0));
      await until(async () => asked, (type) => type === "beforeunload", "the browser asks before the code is lost");
      await apply(page);
      await storedWhen(page, id, (all) => (byName(all, "Box") as unknown as Node).geometry.x === 320, "applied");
      expect(await page.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
    });
  });

  it("previews a keystroke on 500 layers", T, async () => {
    const many: Node[] = [
      layer("frame", "Big", [0, 0, 640, 500], { rgb: [255, 255, 255] }),
      ...Array.from({ length: 500 }, (_, index) => layer("rect", `r${index}`, [(index % 25) * 24, Math.floor(index / 25) * 24, 20, 20], { inside: "Big", rgb: [30, 120, 200] })),
    ];
    await inApp(many, async (page) => {
      await openEditor(page, "Big");
      await seen(page, 10, 10, BLUE, "drawn");
      // Inside the page: from the last keystroke to the last time a picture was put on a canvas.
      await page.evaluate(() => {
        const marks = window as unknown as { keyAt: number; drawnAt: number };
        window.addEventListener("keydown", () => { marks.keyAt = performance.now(); }, true);
        for (const name of ["putImageData", "drawImage"] as const) {
          const real = CanvasRenderingContext2D.prototype[name] as (...args: unknown[]) => void;
          (CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>)[name] = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
            real.apply(this, args);
            marks.drawnAt = performance.now();
          };
        }
      });
      const times: number[] = [];
      for (const [hex, wanted] of [["#c83232", RED], ["#00c000", [0, 192, 0]], ["#c800c8", [200, 0, 200]], ["#303030", [48, 48, 48]], ["#c8c800", [200, 200, 0]]] as const) {
        const area = await field(page, "CSS");
        await area.evaluate((element: HTMLTextAreaElement) => {
          const at = element.value.indexOf("background-color: ", element.value.indexOf(".lh-r0 {")) + "background-color: ".length;
          element.focus();
          element.setSelectionRange(at, element.value.indexOf(";", at));
        });
        // All but the last letter, which leaves a value that is no colour; the last keystroke is the timed one.
        await page.keyboard.type(hex.slice(0, -1));
        await page.waitForTimeout(500);
        await page.keyboard.type(hex.slice(-1));
        await until(() => red(page, 10, 10), (colour) => close(colour, wanted, 8), `preview of ${hex}`);
        times.push(Math.round(await page.evaluate(() => (window as unknown as { keyAt: number; drawnAt: number }).drawnAt - (window as unknown as { keyAt: number }).keyAt)));
      }
      console.log(`[500 layers] ${app.engine}: preview after a keystroke ${times.join(", ")} ms`);
      expect([...times].sort((a, b) => a - b)[2]).toBeLessThan(300);
    });
  });

  for (const [locale, theme] of [["en", "light"], ["pl", "dark"]] as const) {
    for (const [width, height] of [[1440, 900], [390, 780]] as const) {
      it(`looks right at ${width} in ${locale} ${theme}`, T, async () => {
        const w = locale === "en" ? { code: "Code", edit: "Edit code", apply: "Apply", preview: "Preview", back: "Back to code" } : { code: "Kod", edit: "Edytuj kod", apply: "Zastosuj", preview: "Podgląd", back: "Wróć do kodu" };
        const context = await app.context({ viewport: { width, height }, colorScheme: theme, reducedMotion: "reduce", ...(width < 500 ? { hasTouch: true, ...(app.engine === "firefox" ? {} : { isMobile: true }) } : {}) });
        const page = await context.newPage();
        // The canvas by its role alone: its name is in the chosen language.
        const canvas = () => page.locator('[role="application"][data-camera]:not([aria-busy])');
        const drawnRed = () =>
          until(async () => {
            const [cx, cy, zoom] = (await canvas().getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
            const png = await canvas().screenshot();
            return (await coloursOf(page, png, [[Math.round((100 - cx) * zoom), Math.round((100 - cy) * zoom)]]))[0]!;
          }, (colour) => close(colour, RED, 8), "the preview on the canvas");
        try {
          // The project list takes the file on a wide window; then the window is made as narrow as asked.
          await page.setViewportSize({ width: 1440, height: 900 });
          await chooseFile(page, app.base, await pack(documentOf("Code", [layers()])));
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.setViewportSize({ width, height });
          await page.evaluate(([language, mode]) => {
            window.localStorage.setItem("layouthero:locale-v1", language!);
            window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: mode, density: "comfortable" }));
          }, [locale, theme] as const);
          await page.reload();
          await canvas().waitFor();
          await until(() => canvas().getAttribute("data-scene-revision"), (revision) => revision !== "none", "drawn");
          const panel = (index: number) => page.locator(".lh-design-panel-controls button").nth(index).click();
          if (width < 500) await panel(0);
          await page.locator('[data-node-id="Home"]').filter({ visible: true }).first().click();
          if (width < 500) {
            await page.keyboard.press("Escape");
            await panel(2);
          }
          await page.getByRole("tab", { name: w.code, exact: true }).click();
          await page.getByRole("button", { name: w.edit }).click();
          await editor(page).waitFor();
          await typeOver(page, "CSS", "display: block;", "display: block;\nfloat: left;", ".lh-Box {");
          await paintOf(page, "Box", "#c83232");
          await editor(page).getByRole("button", { name: /float/ }).waitFor();
          await shot(page, `${width}-${locale}-editor`);
          // Nothing is wider than the screen; what is pressed is large enough for a finger.
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
          const box = (await editor(page).boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
          if (width < 500) {
            expect(box.width).toBe(width);
            const heights = await editor(page).locator("button").evaluateAll((all) => all.filter((item) => (item as HTMLElement).offsetParent).map((item) => Math.round(item.getBoundingClientRect().height)));
            expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
            await editor(page).getByRole("button", { name: w.preview }).click();
            await drawnRed();
            await shot(page, `${width}-${locale}-preview`);
            await editor(page).getByRole("button", { name: w.back }).click();
            await editor(page).getByRole("textbox").waitFor();
          } else {
            const beside = (await canvas().boundingBox())!;
            expect(beside.x + beside.width).toBeLessThanOrEqual(box.x + 1);
            // The whole frame that is edited stays in sight.
            await until(async () => {
              const [cx, , zoom] = (await canvas().getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
              return [(0 - cx) * zoom, (660 - cx) * zoom];
            }, ([left, right]) => left! >= 0 && right! <= beside.width, "the whole frame beside the editor", 5_000);
            // Buttons with words keep room around them.
            for (const item of [w.apply]) {
              expect(await editor(page).getByRole("button", { name: item, exact: true }).evaluate((button) => parseFloat(getComputedStyle(button).paddingInlineStart))).toBeGreaterThanOrEqual(8);
            }
            await drawnRed();
          }
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      });
    }
  }
});
