/**
 * @vitest-environment node
 *
 * V5-F04, shadows, blur and blend modes: a frame, a group, texts, a picture and an instance with the new settings, in
 * the built app. Play (the engine) and the exported page (CSS and SVG) are compared part by part, by their own pixels.
 * `V5F04_WRITE=1` keeps the pictures as evidence; `SHOTS=<folder>` keeps pictures of the inspector.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { sha256Hex, type Document, type Node, type NodeSurface, type ShadowEffect } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { differences, exportedPicture, meanApart, playPicture, redBlueSwapped } from "../test/comparePictures.ts";
import { close, coloursOf, cutOffByNextPage, importFile, nodesOf, pack, projectIdOf, select, startRealApp, storedWhen, unknownSettings, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.V5F04_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F04") : null;
const WIDTH = 480;
const HEIGHT = 420;
const SIZE = { width: WIDTH, height: HEIGHT };

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const solid = (r: number, g: number, b: number, a = 255) => ({ kind: "solid" as const, ...rgb(r, g, b, a) });
const shadow = (id: string, extra: Partial<ShadowEffect> = {}): ShadowEffect => ({ id, visible: true, kind: "outer", blur: 8, spread: 0, offset_x: 8, offset_y: 8, color: rgb(160, 0, 60, 200), ...extra });
const colorFill = (id: string, color: ReturnType<typeof rgb>, blend = "normal") => ({ id, visible: true, opacity: 1, blend: blend as "normal", paint: { kind: "solid" as const, color } });

/** The parts of the board that are compared, in its own px. */
const PARTS = {
  behind: [8, 8, 150, 100],
  fills: [166, 8, 140, 100],
  group: [316, 8, 156, 100],
  shadowed: [8, 116, 290, 80],
  soft: [8, 204, 290, 60],
  photo: [308, 116, 164, 100],
  instance: [308, 228, 164, 100],
  mixed: [8, 272, 290, 60],
  inset: [8, 340, 290, 72],
} as const;

async function design(): Promise<{ document: Document; picture: Uint8Array }> {
  // Cells of 32 px: what two blurs leave of them says how strong the blurs were.
  const picture = encodePng(4, 2, gridRgba(4, 2, (x, y) => ((x + y) % 2 ? [20, 90, 180, 255] : [240, 190, 60, 255])));
  const sha = await sha256Hex(picture);
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const model = page.nodes.find((node) => node.kind === "text")!;
  const id = (value: string) => ({ value });
  const layer = (name: string, kind: Node["kind"], box: [number, number, number, number], extra: Partial<Node> = {}): Node => ({
    ...structuredClone(model),
    id: id(name.toLowerCase()), name, kind, parent_id: id("board"), children: [], semantic_role: null,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 },
    size_mode: ["fixed", "fixed"], paint: { kind: "none" }, text: null, ...extra,
  });
  const words = (characters: string, font_size: number) => ({ characters, font_id: "inter-bold-4.0", font_size });
  const surface = (value: NodeSurface) => ({ surface: value });

  const board = layer("Board", "frame", [0, 0, WIDTH, HEIGHT], { parent_id: null, paint: solid(255, 255, 255) });
  // A see-through frame whose shadow also shows behind it.
  const behind = layer("Behind", "frame", [24, 20, 110, 68], { paint: solid(40, 60, 90, 60), ...surface({ shadows: [shadow("h1", { behind: true, color: rgb(220, 20, 30) })] }) });
  const fills = layer("Fills", "rect", [180, 20, 110, 72], {
    ...surface({ fills: [colorFill("a", rgb(230, 120, 40)), colorFill("b", rgb(40, 140, 200), "overlay")] }),
  });
  const ground = layer("Ground", "rect", [324, 20, 140, 80], { paint: solid(250, 200, 80) });
  const group = layer("Group", "group", [344, 34, 100, 56], { ...surface({ blend: { mode: "difference", isolated: true } }) });
  const one = layer("One", "rect", [0, 0, 64, 44], { parent_id: group.id, paint: solid(200, 40, 90) });
  const two = layer("Two", "rect", [36, 12, 64, 44], { parent_id: group.id, paint: solid(40, 110, 220) });
  const shadowed = layer("Shadowed", "text", [20, 126, 270, 56], {
    paint: solid(250, 250, 250), text: words("Shadowed words", 30),
    ...surface({ on_content: true, shadows: [shadow("d1", { blur: 4, offset_x: 3, offset_y: 3, color: rgb(0, 0, 0, 180) }), shadow("d2", { kind: "inner", blur: 2, offset_x: 2, offset_y: 2, color: rgb(200, 0, 60, 255) })] }),
  });
  const soft = layer("Soft", "text", [20, 210, 270, 48], {
    paint: solid(20, 60, 150), text: words("Soft words", 34),
    ...surface({ on_content: true, blur: { kind: "layer", radius: 3 } }),
  });
  const photo = layer("Photo", "image", [324, 128, 128, 68], {
    asset_ref: sha,
    ...surface({ blur: { kind: "layer", radius: 6 }, more_blur: [{ kind: "layer", radius: 8 }], shadows: [shadow("p1")] }),
  });
  // The same settings in a component, which an instance on the board shows.
  const card = layer("Card", "frame", [0, 0, 110, 64], { parent_id: null, paint: solid(210, 230, 250, 120), ...surface({ shadows: [shadow("c1", { behind: true, color: rgb(220, 20, 30) })] }) });
  document.components = [{ id: id("comp-card"), name: "Card", root_node_id: id("card"), nodes: [card], overrides_whitelist: [] }];
  // It mixes with the ground under it, as one picture with what is inside.
  const under = layer("Under", "rect", [316, 236, 140, 84], { paint: solid(240, 180, 40) });
  const used = layer("Used", "instance", [328, 240, 110, 64], { component_ref: id("comp-card"), ...surface({ on_content: true, blend: { mode: "difference", isolated: true } }) });
  // Two colors of letters that mix: a text without the mode would show the dark one.
  const mixed = layer("Mixed", "text", [20, 278, 270, 48], {
    paint: solid(90, 90, 90), text: words("Mixed words", 34),
    ...surface({ on_content: true, fills: [colorFill("m1", rgb(230, 120, 40)), colorFill("m2", rgb(20, 60, 40), "difference")] }),
  });

  // A picture with a shadow inside its edge.
  const inset = layer("Inset", "image", [24, 346, 128, 60], {
    asset_ref: sha,
    ...surface({ shadows: [shadow("i1", { kind: "inner", blur: 6, offset_x: 8, offset_y: 8, color: rgb(0, 0, 0, 230) })] }),
  });

  board.children = [behind, fills, ground, group, shadowed, soft, photo, under, used, mixed, inset].map((node) => node.id);
  group.children = [one.id, two.id];
  page.nodes = [board, behind, fills, ground, group, one, two, shadowed, soft, photo, under, used, mixed, inset];
  page.ordered_root_ids = [board.id];
  delete (page as { prototype?: unknown }).prototype;
  return { document, picture };
}

describe("shadows, blur and blend modes", () => {
  it("look the same in Play and in the exported page, and no setting is noted as not drawn", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const { document, picture: asset } = await design();
      const id = await importFile(page, app.base, await pack(document, [asset]));
      expect(await unknownSettings(page)).toBe("");

      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      if (OUT) {
        // The engine draws the same in every browser, so its picture is kept once.
        if (app.engine === "chromium") fs.writeFileSync(path.join(OUT, "part3-play.png"), played);
        fs.writeFileSync(path.join(OUT, `part3-export-html-${app.engine}.png`), exported);
      }
      const share = await differences(page, played, exported, PARTS, SIZE);
      // The measure tells colors apart: the same page with red and blue swapped is another picture. In the see-through
      // frame and the instance the red is the shadow behind them, so it is there to be seen.
      const control = await differences(page, played, await redBlueSwapped(page, exported), PARTS, SIZE);
      console.log(app.engine, JSON.stringify(share), JSON.stringify(control));
      if (OUT) fs.writeFileSync(path.join(OUT, `part3-unmatched-${app.engine}.json`), `${JSON.stringify(share, null, 2)}\n`);
      for (const name of ["behind", "fills", "group", "soft", "instance", "mixed"] as const) expect(control[name], name).toBeGreaterThan(0.3);
      for (const [name, value] of Object.entries(share)) expect(value, name).toBeLessThan(0.06);

      // How strong a blur is, `differences` hardly sees. The mean difference does, and the same page with a blur
      // lost must count as another picture: without the second blur of the picture, and with a sharp shadow.
      const far = await meanApart(page, played, exported, PARTS, SIZE);
      const oneBlur = await exportedPicture(app, page, id, SIZE, (site) =>
        site.locator(".lh-photo").evaluate((element: HTMLElement) => void (element.style.filter = getComputedStyle(element).filter.replace(/\) blur\(.*$/, ")"))),
      );
      const sharpShadow = await exportedPicture(app, page, id, SIZE, (site) =>
        site.locator(".lh-behind").evaluate((element: HTMLElement) => void (element.style.boxShadow = getComputedStyle(element).boxShadow.replace(/(-?[\d.]+px -?[\d.]+px) [\d.]+px/, "$1 0px"))),
      );
      // Nor may the instance lose its blend mode without the pictures coming apart.
      const unmixedInstance = await exportedPicture(app, page, id, SIZE, (site) =>
        site.locator(".lh-used").evaluate((element: HTMLElement) => void (element.style.mixBlendMode = "normal")),
      );
      const noInner = await exportedPicture(app, page, id, SIZE, (site) =>
        site.locator(".lh-inset").evaluate((element: HTMLElement) => void (element.style.boxShadow = "none")),
      );
      const lost = {
        inset: (await meanApart(page, played, noInner, PARTS, SIZE)).inset,
        photo: (await meanApart(page, played, oneBlur, PARTS, SIZE)).photo,
        behind: (await meanApart(page, played, sharpShadow, PARTS, SIZE)).behind,
        instance: (await meanApart(page, played, unmixedInstance, PARTS, SIZE)).instance,
      };
      console.log(app.engine, "apart", JSON.stringify(far), "with a blur lost", JSON.stringify(lost));
      if (OUT) fs.writeFileSync(path.join(OUT, `part3-apart-${app.engine}.json`), `${JSON.stringify({ exported: far, withABlurLost: lost }, null, 2)}\n`);
      // The browsers do not blur alike, so each has its own limit, between the export and the page with a blur lost.
      const limit = { chromium: 5, webkit: 8.5, firefox: 4 }[app.engine];
      for (const [name, value] of Object.entries(far)) expect(value, `${name} apart`).toBeLessThan(name === "photo" ? limit : 4);
      expect(lost.photo, "without the second blur").toBeGreaterThan(limit);
      expect(lost.behind, "with a sharp shadow").toBeGreaterThan(4);
      expect(lost.instance, "with an instance that does not mix").toBeGreaterThan(4);
      expect(lost.inset, "without the inner shadow of a picture").toBeGreaterThan(4);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("cuts what the only frame of a page paints outside itself, on every side, as Play does", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const size = { width: 240, height: 160 };
      // A window wider and higher than the frame shows what would stick out right of it and below it.
      const larger = { width: 300, height: 220 };
      const outline = { id: "s1", visible: true, thickness: 10, align: "outer" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: rgb(220, 20, 30) };
      const outer: NodeSurface = { strokes: [outline], shadows: [shadow("s2", { color: rgb(220, 20, 30) })] };
      const open = async (frame: Partial<Node>, child?: Partial<Node>) => {
        const document = makeInspectDocument();
        const model = document.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!;
        const layer = { ...model, children: [], semantic_role: null, text: null, size_mode: ["fixed", "fixed"] as Node["size_mode"] };
        const inside: Node[] = child ? [{ ...layer, id: { value: "inside" }, name: "Inside", kind: "rect", parent_id: { value: "screen" }, geometry: { x: 40, y: 40, width: 120, height: 80, rotation: 0 }, paint: solid(40, 110, 220), ...child }] : [];
        document.manifest.pages[0]!.nodes = [{ ...layer, id: { value: "screen" }, name: "Screen", kind: "frame", parent_id: null, children: inside.map((node) => node.id), geometry: { x: 0, y: 0, ...size, rotation: 0 }, paint: solid(210, 230, 250), surface: outer, ...frame }, ...inside];
        document.manifest.pages[0]!.ordered_root_ids = [{ value: "screen" }];
        delete (document.manifest.pages[0] as { prototype?: unknown }).prototype;
        return importFile(page, app.base, await pack(document));
      };
      const uncut = (site: Page) => site.evaluate(() => void ((document.querySelector(".lh-screen") as HTMLElement).style.clipPath = "none"));
      const plain = await open({});
      const inFrame: Array<[number, number]> = [[0, 0], [2, 80], [120, 2], [237, 157]];
      const beyond: Array<[number, number]> = [[245, 80], [120, 165]];
      const played = await playPicture(app, page, plain);
      const exported = await exportedPicture(app, page, plain, larger);
      for (const picture of [played, exported]) {
        for (const color of await coloursOf(page, picture, inFrame)) expect(close(color, [210, 230, 250]), `${color}`).toBe(true);
      }
      for (const color of await coloursOf(page, exported, beyond)) expect(close(color, [255, 255, 255]), `beyond the frame: ${color}`).toBe(true);

      // With "Clip content" off the page is as it was.
      const loose = await open({ clip_content: false } as Partial<Node>);
      for (const color of await coloursOf(page, await exportedPicture(app, page, loose, larger), beyond)) expect(close(color, [220, 20, 30]), `not clipped: ${color}`).toBe(true);

      // Inside the frame's box the cut changes no pixel: not with rounded corners, and not with a layer that mixes
      // with what is behind it, though the cut makes the frame a group of its own. Nothing lies behind the frame.
      const difference = { surface: { blend: { mode: "difference" as const, isolated: false } } };
      const frames: Array<[string, Partial<Node>, Partial<Node>, [number, number, number]]> = [
        ["rounded corners", { surface: { ...outer, corners: { radii: [24, 24, 24, 24], smooth: 0, proportion_lock: false } } }, {}, [40, 110, 220]],
        ["a layer that mixes", {}, difference, [170, 120, 30]],
        ["a layer that mixes in a see-through frame", { paint: { kind: "none" } }, difference, [40, 110, 220]],
        ["a background blur in a see-through frame", { paint: { kind: "none" } }, { paint: solid(40, 110, 220, 120), surface: { blur: { kind: "background", radius: 6 } } }, [154, 187, 239]],
      ];
      for (const [name, frame, child, middle] of frames) {
        const id = await open(frame, child);
        const cut = await exportedPicture(app, page, id, size);
        expect(cut.equals(await exportedPicture(app, page, id, size, uncut)), name).toBe(true);
        for (const color of await coloursOf(page, cut, [[100, 80]])) expect(close(color, middle), `${name}: ${color}`).toBe(true);
      }
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("are set in the inspector, at 1440, 1100 and 390 px, light and dark, with a control for a finger on the phone", { timeout: 600_000 }, async () => {
    const problems: string[] = [];
    const { document, picture: asset } = await design();
    const file = await pack(document, [asset]);
    for (const width of [1440, 1100, 390]) {
      for (const theme of ["light", "dark"] as const) {
        const phone = width < 1000;
        const touch = phone && app.engine !== "firefox";
        const context = await app.context({ viewport: { width, height: phone ? 780 : 900 }, colorScheme: theme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
        const page = await context.newPage();
        // Every height the button of the audit has, from the first edit to the last.
        await page.addInitScript(() => {
          const heights = ((window as unknown as { auditHeights: Set<number> }).auditHeights = new Set());
          const look = () => {
            // On a phone the one beside the canvas is hidden, and the sheet has its own.
            for (const row of document.querySelectorAll('[data-testid="edit-audit-toggle"][data-found]')) {
              const { height } = row.getBoundingClientRect();
              if (height > 0) heights.add(Math.round(height));
            }
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        });
        try {
          // On a phone the library keeps its sidebar hidden, which `importFile` waits for.
          await page.goto(`${app.base}/projects`);
          await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
          await page.waitForURL(/\/p\/[^/]+\/design\//);
          await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
          const id = projectIdOf(page);
          // On a phone the layers and the settings are sheets that open one at a time.
          const show = async (name: string) => {
            if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
            await select(page, name);
            if (phone) {
              await page.keyboard.press("Escape");
              await page.locator(".lh-design-panel-controls button").nth(2).click();
            }
            return phone ? page.getByRole("dialog") : page.locator(".lh-inspector");
          };
          const away = async () => void (phone && (await page.keyboard.press("Escape")));
          const open = async (panel: ReturnType<Page["locator"]>, section: string) => {
            const part = panel.locator(`details[data-section="${section}"]`);
            if (!(await part.evaluate((element: HTMLDetailsElement) => element.open))) await part.locator(":scope > summary").click();
            return part;
          };
          const measure = async (part: ReturnType<Page["locator"]>, where: string) => {
            const rects = await part.locator(":is(summary, input, button, select)").evaluateAll((elements) =>
              elements.map((element) => {
                const box = (element.closest("label") ?? element).getBoundingClientRect();
                return { name: element.getAttribute("aria-label") ?? element.textContent ?? "", left: box.left, right: box.right, height: box.height };
              }),
            );
            expect(rects.length, where).toBeGreaterThan(1);
            for (const rect of rects) {
              if (rect.height === 0) continue;
              if (rect.left < 0 || rect.right > width + 0.5) problems.push(`${width} ${theme} ${where}: ${rect.name} is off the screen`);
              if (touch && rect.height < 43.5) problems.push(`${width} ${theme} ${where}: ${rect.name} is ${rect.height} px high`);
            }
          };
          const keep = async (name: string) => {
            const folder = process.env.SHOTS;
            if (folder && app.engine === "chromium") await page.screenshot({ path: path.join(folder, `part3-${name}-${width}-${theme}.png`) });
          };

          // A text: a shadow of its letters, a second blur and a blend mode.
          let panel = await show("Soft");
          await open(panel, "more");
          const blur = await open(panel, "blur");
          await blur.getByRole("button", { name: "Add blur" }).click();
          await blur.getByLabel("Blur 2: radius", { exact: true }).waitFor();
          await blur.getByLabel("Blur 1: progressive").check();
          await blur.getByLabel("Blur 1: end Y (%)").waitFor();
          await blur.scrollIntoViewIfNeeded();
          await measure(blur, "blur of a text");
          await keep("blur");
          const blend = await open(panel, "blend");
          await blend.getByLabel("Layer blend mode").selectOption("difference");
          await blend.scrollIntoViewIfNeeded();
          await measure(blend, "blend of a text");
          await panel.getByRole("button", { name: "Add outer shadow" }).click();
          const shadows = await open(panel, "shadows");
          await shadows.getByLabel("Shadow 1: blur").waitFor();
          await shadows.scrollIntoViewIfNeeded();
          await measure(shadows, "shadows of a text");
          await keep("shadows");
          await away();

          // A box: its shadow also behind it. An instance: a blend mode alone.
          panel = await show("Behind");
          const boxed = await open(panel, "shadows");
          await boxed.getByLabel("Shadow 1: also behind the layer").uncheck();
          await boxed.scrollIntoViewIfNeeded();
          await measure(boxed, "shadow of a box");
          await away();
          panel = await show("Used");
          const mixing = await open(panel, "blend");
          await mixing.getByLabel("Layer blend mode").selectOption("multiply");
          await mixing.scrollIntoViewIfNeeded();
          await measure(mixing, "blend of an instance");
          expect(await panel.locator('details[data-section="blur"]').count()).toBe(0);
          await keep("instance");

          const stored = await storedWhen(page, id, (nodes) => (nodes.find((node) => node.id.value === "used") as Node | undefined)?.surface?.blend?.mode === "multiply", "the blend of the instance");
          const surfaceOf = (name: string) => (nodesOf(stored).find((node) => node.id.value === name) as Node).surface;
          expect(surfaceOf("soft")).toMatchObject({
            on_content: true,
            blur: { kind: "layer", radius: 3, progressive: { x0: 0.5, y0: 0, x1: 0.5, y1: 1, start: 0 } },
            more_blur: [{ kind: "layer", radius: 8 }],
            blend: { mode: "difference", isolated: false },
            shadows: [{ kind: "outer", spread: 0 }],
          });
          expect(surfaceOf("behind")?.shadows?.[0]).not.toHaveProperty("behind");
          // It stands below the inspector: one that grows and shrinks with every edit moves the fields under the pointer.
          expect(await page.evaluate(() => [...(window as unknown as { auditHeights: Set<number> }).auditHeights]), `${width} ${theme}`).toHaveLength(1);
        } catch (error) {
          throw await withScreen(page, error);
        } finally {
          await context.close();
        }
      }
    }
    expect(problems).toEqual([]);
  });
});
