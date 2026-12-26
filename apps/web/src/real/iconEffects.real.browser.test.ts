/**
 * @vitest-environment node
 *
 * V5-F09 with the shadows, blur and blend modes of V5-F04: icons with them look the same on the canvas, in Play (the
 * engine) and in the exported page (SVG and CSS), and what the export cannot keep it says. An icon casts the flat
 * shadow of its drawing and paints no box, so no shadow of it can lie behind a box.
 * `V5F09_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import {
  defaultOverrideKeys,
  fromJson,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseId,
  phosphorSet,
  toJson,
  type Component,
  type Document,
  type IconSet,
  type Node,
  type NodeSurface,
  type ShadowEffect,
} from "@layouthero/core";
import { openDeliverPart } from "../test/browserApp.ts";
import { differences, exportedPicture, meanApart, playPicture } from "../test/comparePictures.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, nodesOf, pack, pointAt, select, startRealApp, storedWhen, unknownSettings, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.V5F09_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F09") : null;
const SIZE = { width: 610, height: 260 };
const ICON = 96;

const data = (name: string): unknown => JSON.parse(fs.readFileSync(path.resolve("../../packages/core/data/icons", name), "utf8"));
const lucide = lucideSet(data("lucide.json"));
const phosphor = phosphorSet(data("phosphor.json"), { regular: data("phosphor-regular.json"), fill: data("phosphor-fill.json") });

/** Where each icon is. */
const AT = {
  shade: [14, 16],
  soft: [134, 16],
  mix: [254, 16],
  all: [374, 16],
  lineall: [14, 148],
  plain: [134, 148],
  glass: [374, 148],
  chip: [494, 148],
} as const;
type Part = keyof typeof AT;
const PARTS = Object.fromEntries(Object.entries(AT).map(([name, [x, y]]) => [name, [x - 8, y - 8, 118, 118]])) as Record<Part, number[]>;

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
// A color of its own, so that the control can take the shadows out of the exported page.
const GREEN = rgb(0, 120, 0);
const shadow = (id: string, extra: Partial<ShadowEffect> = {}): ShadowEffect => ({ id, visible: true, kind: "outer", blur: 8, spread: 0, offset_x: 10, offset_y: 10, color: GREEN, ...extra });
const blur = (kind: "layer" | "background", radius: number) => ({ kind, radius });
const difference = { mode: "difference" as const, isolated: true };
const multiply = { mode: "multiply" as const, isolated: true };

function icon(name: string, set: IconSet, key: string, [x, y]: readonly [number, number], color: ReturnType<typeof rgb>, surface: NodeSurface = {}, inside = "Board"): Node {
  const drawing = iconDrawingOf(set, key, set === phosphor ? "fill" : undefined);
  if (typeof drawing === "string") throw new Error(drawing);
  const made = iconLayer({ drawing, x, y, size: ICON, color, id: parseId(name), parent_id: parseId(inside) });
  return { ...made, name, surface: { ...made.surface, ...surface } };
}

function design(): Document {
  const board = layer("frame", "Board", [0, 0, SIZE.width, SIZE.height], { rgb: [255, 255, 255] });
  const under = (name: string, box: [number, number, number, number], color: [number, number, number]) => layer("rect", name, box, { inside: "Board", rgb: color });
  const grounds = [
    under("GroundTop", [246, 8, 236, 118], [250, 200, 80]),
    under("GroundLine", [6, 140, 118, 118], [250, 200, 80]),
    under("GroundChip", [486, 140, 118, 118], [250, 200, 80]),
    // Stripes, so that a blur of what is behind an icon is there to be seen. They are wide: the box blur of the editor
    // and the Gaussian of CSS leave quite another picture of thin ones, which the export says (SURFACE_BLUR_KERNEL).
    ...Array.from({ length: 3 }, (_, i) => under(`Stripe${i}`, [366 + i * 48, 140, 24, 118], [30, 30, 30])),
  ];
  const icons = [
    icon("shade", lucide, "heart", AT.shade, rgb(200, 20, 60), { shadows: [shadow("s1")] }),
    icon("soft", phosphor, "heart", AT.soft, rgb(20, 60, 160), { blur: blur("layer", 4) }),
    icon("mix", lucide, "star", AT.mix, rgb(40, 140, 200), { blend: difference }),
    icon("all", phosphor, "star", AT.all, rgb(40, 140, 200), { shadows: [shadow("s2")], blur: blur("layer", 6), blend: difference }),
    icon("lineall", lucide, "bell", AT.lineall, rgb(40, 140, 200), { shadows: [shadow("s3"), shadow("i1", { kind: "inner" })], blur: blur("layer", 3), blend: multiply }),
    icon("plain", phosphor, "bell", AT.plain, rgb(20, 60, 160), { shadows: [shadow("s4")] }),
    icon("glass", phosphor, "heart", AT.glass, rgb(200, 20, 60), { blur: blur("background", 6) }),
  ];
  // The same settings on an icon in a component, which an instance on the board shows and blends.
  const root = layer("frame", "ChipRoot", [0, 0, ICON, ICON]);
  const mark = icon("mark", phosphor, "star", [0, 0], rgb(40, 140, 200), { shadows: [shadow("s6", { offset_x: 14, offset_y: 14 })] }, "ChipRoot");
  root.children = [mark.id];
  const component: Component = { id: parseId("chip"), name: "Chip", root_node_id: root.id, nodes: [root, mark], overrides_whitelist: defaultOverrideKeys([root, mark], "ChipRoot") };
  const use = layer("instance", "chip-use", [...AT.chip, ICON, ICON], { inside: "Board", component_ref: parseId("chip"), surface: { on_content: true, blend: difference } });
  return documentOf("Icon effects", [[board, ...grounds, ...icons, use]], [component]);
}

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** The board as the canvas shows it at 100%, without a selection. */
async function canvasPicture(page: Page): Promise<Buffer> {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+0");
  await page.getByText("Zoom 100%").waitFor();
  const [x, y] = await pointAt(page, 0, 0);
  await page.mouse.move(0, 0);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), ...SIZE }, animations: "disabled" });
}

/** The exported page with one effect of one layer taken out. */
const without = (name: string, effect: "shadow" | "blur" | "blend" | "backdrop") => async (site: Page) => {
  const changed = await site.locator(`.lh-${name}`).evaluate((element: HTMLElement, what) => {
    if (what === "shadow") {
      const shadows = element.querySelectorAll('[fill="rgb(0,120,0)"], [stroke="rgb(0,120,0)"]');
      shadows.forEach((part) => part.remove());
      return shadows.length > 0;
    }
    const style = getComputedStyle(element);
    if (what === "blur") {
      const had = style.filter !== "none";
      element.style.filter = "none";
      return had;
    }
    if (what === "blend") {
      const had = style.mixBlendMode !== "normal";
      element.style.mixBlendMode = "normal";
      return had;
    }
    const had = style.backdropFilter !== "none";
    element.style.backdropFilter = "none";
    return had;
  }, effect);
  expect(changed, `${name} has a ${effect} in the exported page`).toBe(true);
};

describe("icons with a shadow, a blur and a blend mode", () => {
  it("look the same on the canvas, in Play and in the exported page, which says what it cannot keep", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    const note = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
    page.on("pageerror", (error) => note(String(error)));
    page.on("console", (message) => void (message.type() === "error" && note(message.text())));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      expect(await unknownSettings(page)).toBe("");

      const canvas = await canvasPicture(page);
      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      if (OUT && app.engine === "chromium") {
        fs.writeFileSync(path.join(OUT, "effects-play.png"), played);
        fs.writeFileSync(path.join(OUT, `effects-export-${app.engine}.png`), exported);
      }

      // The canvas and Play are drawn by the same engine.
      const drawn = await meanApart(page, canvas, played, PARTS, SIZE);
      console.log(app.engine, "canvas", JSON.stringify(drawn));
      for (const [name, value] of Object.entries(drawn)) expect(value, `${name} on the canvas`).toBeLessThan(2);

      // The headless Firefox and WebKit of the tests draw no `backdrop-filter`, not even on a plain page, though they say
      // they know it. What is behind the glass icon is compared in Chromium; the export is checked to write it.
      const drawsBackdrop = app.engine === "chromium";
      const { glass, ...others } = PARTS;
      const seen: Record<string, number[]> = drawsBackdrop ? { ...others, glass } : others;
      const share = await differences(page, played, exported, seen, SIZE);
      const far = await meanApart(page, played, exported, seen, SIZE);
      console.log(app.engine, "export", JSON.stringify(share), JSON.stringify(far));
      for (const [name, value] of Object.entries(share)) expect(value, name).toBeLessThan(0.06);

      // Each effect counts: the page with it taken out is another picture than the one Play shows.
      const lost: Record<string, number> = {};
      const controls = [
        ["shade", "shadow"], ["soft", "blur"], ["mix", "blend"], ["glass", "backdrop"],
        ["all", "shadow"], ["all", "blur"], ["all", "blend"],
        ["lineall", "shadow"], ["lineall", "blur"], ["lineall", "blend"],
        ["chip-use", "blend"], ["chip-use", "shadow"],
      ] as const;
      for (const [name, effect] of controls) {
        const part: Part = name === "chip-use" ? "chip" : name;
        const changed = await exportedPicture(app, page, id, SIZE, without(name, effect));
        if (part in seen) lost[`${name} without ${effect}`] = (await meanApart(page, played, changed, PARTS, SIZE))[part];
      }
      console.log(app.engine, "lost", JSON.stringify(lost));
      for (const [name, value] of Object.entries(far)) expect(value, `${name} apart`).toBeLessThan(4);
      for (const [name, value] of Object.entries(lost)) expect(value, name).toBeGreaterThan(4);

      // What the export does not keep, it says: these shadows have a blur, and the drawing casts them hard-edged.
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "diagnostics");
      const notes = page.locator('[data-testid="deliver-diagnostic"][data-rule="SURFACE_NETWORK_SHADOW_BLUR"]');
      await notes.first().waitFor();
      const said = (await notes.allTextContents()).join("\n");
      for (const name of ["shade", "all", "lineall", "plain", "mark"]) expect(said, name).toContain(name);
      expect((await page.locator('[data-testid="deliver-diagnostic"][data-rule="SURFACE_BLUR_KERNEL"]').allTextContents()).join("\n")).toContain("glass");
      // Neither the editor nor the export draws an inner shadow on a drawing.
      expect((await page.locator('[data-testid="deliver-diagnostic"][data-rule="SURFACE_NETWORK_SHADOW_INNER"]').allTextContents()).join("\n")).toContain("lineall");

      // An icon has no "behind the box": no document can ask for it, and the inspector does not offer it.
      const asked = design();
      const one = asked.manifest.pages[0]!.nodes.find((node) => node.id.value === "plain")!;
      one.surface!.shadows![0]!.behind = true;
      expect(() => fromJson(toJson(asked))).toThrow("only a box casts a shadow behind itself");
      await page.goto(`${app.base}/p/${id}/design/`);
      await canvasOf(page).waitFor();
      await select(page, "plain");
      const shadows = page.locator('.lh-inspector details[data-section="shadows"]');
      if (!(await shadows.evaluate((element: HTMLDetailsElement) => element.open))) await shadows.locator(":scope > summary").click();
      await shadows.getByLabel("Shadow 1: blur").waitFor();
      expect(await shadows.getByLabel("Shadow 1: also behind the layer").count()).toBe(0);

      // Effects changed for two icons at once leave both as icons, with their drawings.
      await select(page, "shade", "soft");
      const several = page.locator('.lh-inspector details[data-section="blend"]');
      if (!(await several.evaluate((element: HTMLDetailsElement) => element.open))) await several.locator(":scope > summary").click();
      expect(await page.locator(".lh-inspector").getByLabel("Selection shadows: also behind the layer").count()).toBe(0);
      await several.getByLabel("Layer blend mode").selectOption("multiply");
      const stored = await storedWhen(page, id, (nodes) => ["shade", "soft"].every((name) => (nodes.find((node) => node.id.value === name) as Node | undefined)?.surface?.blend?.mode === "multiply"), "the blend of two icons");
      for (const name of ["shade", "soft"]) {
        const node = nodesOf(stored).find((item) => item.id.value === name) as Node;
        expect(node.surface?.drawing_box, name).toBeDefined();
        expect(node.icon, name).not.toHaveProperty("detached");
      }
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
