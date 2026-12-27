/**
 * @vitest-environment node
 *
 * V5-F09 in the built app: an icon is found, inserted by a click and by dragging, colored, resized and swapped, alone,
 * with others, in a component and in an instance; a project with icons opens and works without a network; an export
 * shows the swapped icon and follows a color token. The judge is the stored document and the pages the export wrote.
 * `V5F09_WRITE=1` keeps the pictures as evidence.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import {
  defaultOverrideKeys,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseId,
  phosphorSet,
  type Component,
  type Document,
  type IconDrawing,
  type IconSet,
  type Node,
} from "@layouthero/core";
import { exportReact } from "@layouthero/export";
import { readZip } from "../export/zip.ts";
import { serveApp } from "../test/browserApp.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, downloadOf, importFile, nodesOf, pack, pointAt, select, startRealApp, storedWhen, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

// A busy computer: what is typed or chosen here has to stay while the app is still catching up.
process.env.LH_LATE ||= "300";

const OUT = process.env.V5F09_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F09") : null;
const RED = { r: 200, g: 20, b: 20, a: 255 };

const data = (name: string): unknown => JSON.parse(fs.readFileSync(path.resolve("../../packages/core/data/icons", name), "utf8"));
const lucide = lucideSet(data("lucide.json"));
const phosphor = phosphorSet(data("phosphor.json"), { regular: data("phosphor-regular.json"), fill: data("phosphor-fill.json") });

function drawing(set: IconSet, name: string, weight?: string): IconDrawing {
  const made = iconDrawingOf(set, name, weight);
  if (typeof made === "string") throw new Error(made);
  return made;
}

/** An icon layer of a frame, named `name`. */
const icon = (name: string, made: IconDrawing, inside: string, x: number, y: number, size = 48, over: Partial<Node> = {}): Node => ({
  ...iconLayer({ drawing: made, x, y, size, id: parseId(name), parent_id: parseId(inside) }),
  name,
  ...over,
});

const board = () => layer("frame", "Board", [0, 0, 600, 400], { rgb: [255, 255, 255] });

/** A white board with an instance of a button that holds an icon. */
function design(): Document {
  const inside = [
    layer("frame", "ButtonRoot", [0, 0, 80, 48], { rgb: [230, 232, 240] }),
    icon("mark", drawing(lucide, "house"), "ButtonRoot", 16, 12, 24),
  ];
  inside[0]!.children = [inside[1]!.id];
  const component: Component = { id: parseId("button"), name: "Button", root_node_id: parseId("ButtonRoot"), nodes: inside, overrides_whitelist: defaultOverrideKeys(inside, "ButtonRoot") };
  const use = layer("instance", "Use", [440, 40, 80, 48], { inside: "Board", component_ref: parseId("button") });
  return documentOf("Icons", [[board(), use]], [component]);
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

const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) });
};

const searchBox = (page: Page) => page.getByRole("searchbox", { name: "Search icons" });
const cell = (page: Page, key: string) => page.locator(`[data-testid="icon-panel"] [data-icon="${key}"]`).first();

/** The icons of the library, on the left. */
async function openIcons(page: Page): Promise<void> {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption("icons");
  await page.getByTestId("icon-grid").first().waitFor();
}

async function find(page: Page, set: "" | "lucide" | "phosphor", query: string): Promise<void> {
  await page.getByLabel("Icon set", { exact: true }).selectOption(set);
  await searchBox(page).fill(query);
}

const layersTab = (page: Page) => page.getByRole("tab", { name: "Layers", exact: true }).click();
const named = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const iconOfStored = (node: StoredNode | undefined) => node?.icon as { set: string; name: string; weight?: string; detached?: boolean } | undefined;
const storedId = (value: unknown): string => (typeof value === "string" ? value : (value as { value: string }).value);

/** Nothing the canvas could not draw as it should, after every step. */
async function clean(page: Page, after: string): Promise<void> {
  expect(await page.getByTestId("canvas-notes").count(), `notes on the canvas after ${after}`).toBe(0);
}

/** How many points of a grid over the box show this color on the canvas, in document px. */
async function inked(page: Page, box: { x: number; y: number; width: number; height: number }, rgb: { r: number; g: number; b: number }): Promise<number> {
  const canvas = canvasOf(page);
  const corners = [await pointAt(page, box.x, box.y), await pointAt(page, box.x + box.width, box.y + box.height)];
  const clip = { x: corners[0]![0], y: corners[0]![1], width: corners[1]![0] - corners[0]![0], height: corners[1]![1] - corners[0]![1] };
  await canvas.waitFor();
  const png = await page.screenshot({ clip });
  return page.evaluate(
    async ([picture, r, g, b]) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let found = 0;
      for (let at = 0; at < pixels.length; at += 4) {
        if (Math.abs(pixels[at]! - (r as number)) < 40 && Math.abs(pixels[at + 1]! - (g as number)) < 40 && Math.abs(pixels[at + 2]! - (b as number)) < 40) found += 1;
      }
      return found;
    },
    [png.toString("base64"), rgb.r, rgb.g, rgb.b] as const,
  );
}

async function fillField(page: Page, label: string, value: string): Promise<void> {
  const field = page.getByRole("textbox", { name: label, exact: true }).or(page.getByRole("spinbutton", { name: label, exact: true })).first();
  await field.fill(value);
  await field.press("Enter");
}

/** Downloads the web bundle, unpacks it and hands the folder over. */
async function exported<T>(page: Page, id: string, read: (folder: string, html: string) => Promise<T>): Promise<T> {
  await page.goto(`${app.base}/p/${id}/deliver`);
  await page.getByTestId("export-files").waitFor();
  const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-icons-"));
  try {
    for (const entry of readZip(new Uint8Array(zip.bytes))) {
      fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
      fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
    }
    const html = fs.readdirSync(folder).find((name) => name.endsWith(".html"))!;
    return await read(folder, path.join(folder, html));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

describe("icons in the built app", () => {
  it("are found, inserted, colored, swapped and exported", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const errors: string[] = [];
    const page = await context.newPage();
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    try {
      const id = await importFile(page, app.base, await pack(design()));
      const stored = (ok: (nodes: StoredNode[], document: StoredDocument) => boolean, what: string) => storedWhen(page, id, ok, what);

      // Search in both sets, and insert by a click.
      await openIcons(page);
      await expect.poll(() => page.getByTestId("icon-count").innerText()).toMatch(/^Icons: 3\D?637$/);
      await shot(page, "library-1440");
      await find(page, "", "house");
      await cell(page, "lucide:house").waitFor();
      expect(await cell(page, "phosphor:house").count()).toBe(1);
      await cell(page, "lucide:house").click();
      await stored((nodes) => iconOfStored(named(nodes, "house"))?.set === "lucide", "a house from Lucide");
      await clean(page, "the insert");

      // By dragging, from the other set.
      await find(page, "phosphor", "bell");
      const canvas = canvasOf(page);
      const at = await pointAt(page, 120, 300);
      const box = (await canvas.boundingBox())!;
      await cell(page, "phosphor:bell").dragTo(canvas, { targetPosition: { x: at[0] - box.x, y: at[1] - box.y } });
      const dropped = named(nodesOf(await stored((nodes) => iconOfStored(named(nodes, "bell"))?.set === "phosphor", "a bell from Phosphor")), "bell");
      const { geometry } = dropped;
      // Its place is in the frame it landed in, which stands at the origin.
      expect(Math.abs(geometry.x + geometry.width / 2 - 120)).toBeLessThan(2);
      expect(Math.abs(geometry.y + geometry.height / 2 - 300)).toBeLessThan(2);
      await clean(page, "the drag");

      // Color and size in the inspector.
      await layersTab(page);
      await select(page, "house");
      await page.getByTestId("icon-inspector").waitFor();
      await fillField(page, "Color", "#c81414");
      await stored((nodes) => (named(nodes, "house").paint as { r?: number }).r === RED.r, "a red house");
      await fillField(page, "Width", "96");
      await fillField(page, "Height", "96");
      const sized = named(nodesOf(await stored((nodes) => named(nodes, "house").geometry.width === 96 && named(nodes, "house").geometry.height === 96, "96 px")), "house");
      await clean(page, "the color and the size");
      await expect.poll(async () => inked(page, sized.geometry, RED), { timeout: 15_000 }).toBeGreaterThan(100);
      await shot(page, "inspector-1440");

      // Swap: the size, the place and the color stay.
      await page.getByTestId("icon-inspector").getByRole("button", { name: "Swap icon" }).click();
      await page.locator(".lh-icons-swap").waitFor();
      await find(page, "", "star");
      await cell(page, "lucide:star").click();
      // The layer was still called by the icon's name, so it takes the name of the new one.
      const swapped = named(nodesOf(await stored((nodes) => iconOfStored(named(nodes, "star"))?.name === "star", "a star")), "star");
      expect(swapped.geometry).toEqual(sized.geometry);
      expect(swapped.paint).toEqual(sized.paint);
      await expect.poll(() => page.locator(".lh-icons-swap").count()).toBe(0);
      await clean(page, "the swap");

      // Several at once: one choice for both, then one weight for both.
      await layersTab(page);
      await select(page, "star", "bell");
      await page.getByTestId("icon-inspector").getByRole("button", { name: "Swap icon" }).click();
      await find(page, "phosphor", "user");
      await cell(page, "phosphor:user").click();
      const users = (nodes: StoredNode[]) => nodes.filter((node) => node.name === "user");
      const both = (nodes: StoredNode[], ok: (node: StoredNode) => boolean) => users(nodes).length === 2 && users(nodes).every(ok);
      await stored((nodes) => both(nodes, (node) => iconOfStored(node)?.name === "user"), "two users");
      await clean(page, "the swap of two");
      const inspector = page.getByTestId("icon-inspector");
      await inspector.getByLabel("Weight", { exact: true }).selectOption("bold");
      await stored((nodes) => both(nodes, (node) => iconOfStored(node)?.weight === "bold"), "two bold users");
      await inspector.getByLabel("Filled", { exact: true }).check();
      await stored((nodes) => both(nodes, (node) => iconOfStored(node)?.weight === "fill"), "two filled users");
      await clean(page, "the weight");

      // A line icon: its width, in grid units and kept in px.
      await layersTab(page);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^user,/ }).first().click();
      await page.getByTestId("icon-inspector").getByRole("button", { name: "Swap icon" }).click();
      await find(page, "lucide", "heart");
      await cell(page, "lucide:heart").click();
      const boxOf = (node: StoredNode) => (node.surface as { drawing_box: { line_width?: number; line_fixed?: boolean } }).drawing_box;
      await stored((nodes) => iconOfStored(named(nodes, "heart"))?.name === "heart", "a heart");
      await fillField(page, "Line width", "1");
      await stored((nodes) => boxOf(named(nodes, "heart")).line_width === 1, "a thin heart");
      await page.getByTestId("icon-inspector").getByLabel("Keep line width when resized").check();
      await stored((nodes) => boxOf(named(nodes, "heart")).line_fixed === true, "a width kept in px");
      await clean(page, "the line width");

      // In an instance: swap and recolor, the component stays.
      await layersTab(page);
      await select(page, "Use");
      // The rows of the layer chosen in "Layers inside".
      const inside = async () => page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^mark/ }).click();
      await inside();
      const row = page.locator('[data-override-key="mark.icon"]');
      await row.getByRole("button", { name: "Swap icon" }).click();
      await find(page, "lucide", "bell");
      await cell(page, "lucide:bell").click();
      const overrides = (nodes: StoredNode[]) => named(nodes, "Use").overrides as Record<string, { icon?: { name?: string }; r?: number }>;
      const overridden = await stored((nodes) => overrides(nodes)["mark.icon"]?.icon?.name === "bell", "a bell in the instance");
      expect(iconOfStored((overridden as unknown as { components: Array<{ nodes: StoredNode[] }> }).components[0]!.nodes[1])?.name).toBe("house");
      await page.getByTestId("instance-icon-label").first().waitFor({ state: "attached" });
      if (!(await page.getByTestId("instance-icon-label").filter({ visible: true }).count())) {
        await page.locator('button:has-text("Inspector"), [role="tab"]:has-text("Inspector")').first().click();
      }
      const labelField = page.getByTestId("instance-icon-label").filter({ visible: true }).first();
      await labelField.waitFor();
      await labelField.fill("Ring");
      await labelField.blur();
      await stored((nodes) => (overrides(nodes)["mark.icon"] as { icon?: { label?: string } } | undefined)?.icon?.label === "Ring", "a label for the bell in the instance");
      await clean(page, "the swap in the instance");
      await layersTab(page);
      await select(page, "Use");
      await inside();
      const colour = page.getByTestId("instance-look-surface").getByRole("textbox", { name: "Color", exact: true });
      await colour.fill("#c81414");
      await colour.press("Enter");
      await stored((nodes) => overrides(nodes)["mark.paint"] !== undefined, "a red icon in the instance");
      await expect.poll(async () => inked(page, { x: 456, y: 52, width: 24, height: 24 }, RED), { timeout: 15_000 }).toBeGreaterThan(5);
      await clean(page, "the color in the instance");

      // In the component: the instance that swapped keeps its own.
      await page.getByTestId("edit-component").click();
      await layersTab(page);
      await select(page, "mark");
      await page.getByTestId("icon-inspector").getByRole("button", { name: "Swap icon" }).click();
      await find(page, "lucide", "star");
      await cell(page, "lucide:star").click();
      await stored((nodes) => iconOfStored(named(nodes, "mark"))?.name === "star", "a star in the source of the component");
      // The component follows its source in the same edit.
      const edited = await stored((_, document) => iconOfStored((document as unknown as { components: Array<{ nodes: StoredNode[] }> }).components[0]!.nodes.find((node) => node.name === "mark"))?.name === "star", "a star in the component");
      expect(overrides(nodesOf(edited))["mark.icon"]?.icon?.name).toBe("bell");
      await clean(page, "the swap in the component");

      // The export: inline SVG of the icons as they are now, and the license of the sets that are used.
      await exported(page, id, async (folder, file) => {
        const notice = fs.readFileSync(path.join(folder, "icons", "LICENSE.txt"), "utf8");
        expect(notice).toContain("Lucide");
        expect(notice).toContain("Phosphor");
        const viewer = await app.browser.newContext({ viewport: { width: 600, height: 400 } });
        try {
          const site = await viewer.newPage();
          await site.goto(pathToFileURL(file).href);
          const drawn = await site.locator("svg[aria-hidden='true'] path").count();
          expect(drawn).toBeGreaterThanOrEqual(3);
          await shot(site, "export-swapped");
        } finally {
          await viewer.close();
        }
      });
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("of a project are there without a network, and a set that was never loaded is not offered", { timeout: 300_000 }, async () => {
    // A server of its own, so that it can be stopped: then nothing can be fetched any more. The browser is not
    // told that it is offline; in Firefox that would also keep the app's own offline copy away.
    const before = process.env.LH_DIST;
    process.env.LH_DIST = app.dist;
    const server = await serveApp();
    if (before === undefined) delete process.env.LH_DIST;
    else process.env.LH_DIST = before;
    let open = true;
    const context = await app.context();
    const page = await context.newPage();
    try {
      const document = documentOf("Offline", [[board(), icon("house", drawing(lucide, "house"), "Board", 40, 40, 96, { paint: { kind: "solid", ...RED } }), icon("heart", drawing(phosphor, "heart", "fill"), "Board", 200, 40, 96)]]);
      const id = await importFile(page, server.base, await pack(document));
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await server.close();
      open = false;
      await page.reload();
      await canvasOf(page).waitFor();
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
      await expect.poll(async () => inked(page, { x: 40, y: 40, width: 96, height: 96 }, RED), { timeout: 15_000 }).toBeGreaterThan(100);
      await clean(page, "opening without a network");

      await openIcons(page);
      await page.getByTestId("icons-offline").waitFor();
      expect(await page.getByTestId("icon-count").count()).toBe(0);
      const used = page.getByRole("grid", { name: "Icons in this project" });
      expect(await used.getByRole("button").evaluateAll((cells) => cells.map((item) => item.getAttribute("data-icon")))).toEqual(["phosphor:heart:fill", "lucide:house:"]);
      await shot(page, "offline-project");
      await used.getByRole("button", { name: /^house,/ }).click();
      await storedWhen(page, id, (nodes) => nodes.filter((node) => iconOfStored(node)?.name === "house").length === 2, "a second house");
      await clean(page, "the insert without a network");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
      if (open) await server.close();
    }
  });

  it("bound to a color token take its color in the exported page and in React, and follow the variable", { timeout: 300_000 }, async () => {
    const bound = { token_bindings: { fill: parseId("brand") } };
    const document = documentOf(
      "Tokens",
      [[board(), icon("line", drawing(lucide, "house"), "Board", 40, 40, 96, bound), icon("solid", drawing(phosphor, "heart", "fill"), "Board", 200, 40, 96, bound)]],
      [],
      [{ id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: RED, alias: null }] as Document["tokens"],
    );
    const context = await app.context();
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(document));
      const colors = (site: Page) =>
        site.evaluate(() => [...document.querySelectorAll("svg path")].map((path) => (path.getAttribute("fill") === "currentColor" ? getComputedStyle(path).fill : getComputedStyle(path).stroke)));
      const follows = async (site: Page, what: string) => {
        expect(await colors(site), what).toEqual(["rgb(200, 20, 20)", "rgb(200, 20, 20)"]);
        await site.evaluate(() => document.documentElement.style.setProperty("--lh-token-brand", "rgb(0, 128, 0)"));
        expect(await colors(site), `${what}, with another value of the variable`).toEqual(["rgb(0, 128, 0)", "rgb(0, 128, 0)"]);
      };
      await exported(page, id, async (_folder, file) => {
        const viewer = await app.browser.newContext({ viewport: { width: 600, height: 400 } });
        try {
          const site = await viewer.newPage();
          await site.goto(pathToFileURL(file).href);
          await follows(site, "the exported page");

          // The React components, run by the server renderer of React.
          const code = exportReact(document, { format: "react" }).files[0]!.content
            .replace(/^import .*$/gm, "")
            .replace(/^export const TokenContext.*$/gm, "")
            .replace(/^export const /gm, "const ");
          const roots = new Function("React", `${code}\nreturn [LHline, LHsolid];`)(React) as React.FC[];
          await site.setContent(`<!doctype html>${roots.map((Root) => renderToStaticMarkup(React.createElement(Root))).join("")}`);
          await follows(site, "the React components");
        } finally {
          await viewer.close();
        }
      });
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keep the line of licenses whole under the list, on a wide screen and on a phone", { timeout: 300_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      await importFile(page, app.base, await pack(design()));
      /** Whether the line stands whole inside the box that scrolls around it, without scrolling to it. */
      const whole = () =>
        // On a phone the hidden panel of the wide screen stays in the page: only the one that is seen counts.
        page.locator(".lh-icons-license").filter({ visible: true }).evaluate((line) => {
          const box = line.closest(".lh-design-panel-scroll, .lh-drawer-content")!.getBoundingClientRect();
          const own = line.getBoundingClientRect();
          return own.top >= box.top - 0.5 && own.bottom <= box.bottom + 0.5 && own.bottom <= window.innerHeight + 0.5;
        });
      await openIcons(page);
      await cell(page, "lucide:house").waitFor();
      await expect.poll(whole, { message: "1440 px" }).toBe(true);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").filter({ visible: true }).selectOption("icons");
      await page.locator('[data-icon="lucide:house"]').filter({ visible: true }).first().waitFor();
      await expect.poll(whole, { message: "390 px" }).toBe(true);
    } finally {
      await context.close();
    }
  });
});
