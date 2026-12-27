/**
 * @vitest-environment node
 *
 * More evidence pictures for V5-F10 (0.3.6): the source badge with each reason, the
 * "Update by hand" switch, and the push dialog with many values, with numbers, with a refusal
 * and the notice after it — from the built app at 1440, 800 and 390, in English and Polish,
 * in light and dark. Runs only with V510_EVIDENCE=1 and writes
 * docs/production-plan/evidence/V5-F10/0.3.6/.
 */
import { deflateSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, sha256Hex, type Component, type Document } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { nodesOf, pack, startRealApp, storedJsonWhen, type RealApp, type StoredDocument } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
  return table;
})();
const crc32 = (data: Buffer) => { let c = 0xffffffff; for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function picture(rgb: [number, number, number]): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const scanline = Buffer.concat([Buffer.from([0]), Buffer.from([...rgb, ...rgb])]);
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat([scanline, scanline]))), chunk("IEND", Buffer.alloc(0)),
  ]));
}

const chip: Component = {
  id: parseId("chip"),
  name: "Chip",
  root_node_id: parseId("chip-root"),
  nodes: [
    layer("rect", "chip-root", [0, 0, 120, 40], { rgb: [210, 20, 30] }),
    layer("text", "chip-label", [10, 10, 80, 20], { inside: "chip-root", rgb: [255, 255, 255], ...words("Chip", 14) }),
  ],
  overrides_whitelist: ["chip-root.paint"],
};
chip.nodes[0]!.children.push(parseId("chip-label"));

async function open(page: Page, locale: string): Promise<string> {
  const [redSha] = (await Promise.all([sha256Hex(picture([210, 20, 30]))])) as [string];
  const document: Document = documentOf("Look", [[
    layer("frame", "Stage", [0, 0, 390, 700], { rgb: [255, 255, 255] }),
    layer("frame", "Card", [20, 20, 350, 300], { inside: "Stage", rgb: [255, 255, 255] }),
    layer("rect", "box", [20, 20, 240, 80], { inside: "Card", rgb: [20, 40, 200] }),
    layer("text", "label", [20, 120, 200, 30], { inside: "Card", rgb: [255, 255, 255], ...words("Hello", 20) }),
    layer("image", "pic", [20, 170, 80, 80], { inside: "Card", asset_ref: redSha }),
    layer("instance", "inner", [20, 270, 120, 40], { inside: "Card", component_ref: parseId("chip") }),
    layer("rect", "rect-1", [280, 20, 50, 50], { inside: "Card", rgb: [30, 160, 60] }),
    layer("rect", "rect-2", [280, 90, 50, 50], { inside: "Card", rgb: [240, 140, 20] }),
    layer("rect", "rect-3", [280, 160, 50, 50], { inside: "Card", rgb: [120, 40, 200] }),
    layer("rect", "rect-4", [280, 230, 50, 50], { inside: "Card", rgb: [20, 120, 120] }),
    layer("rect", "rect-5", [340, 20, 40, 40], { inside: "Card", rgb: [200, 100, 40] }),
  ]], [chip]);
  const file = await pack(document, [picture([210, 20, 30])]);
  if (locale === "pl") {
    await page.goto(`${app.base}/projects`);
    await page.getByTestId("library-trash").waitFor({ state: "attached" });
    await page.getByLabel("Plik archiwum .lhproj").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
    await page.waitForURL(/\/p\/[^/]+\/design\//);
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"]), [data-testid="empty-canvas"]').first().waitFor();
    return page.url().match(/\/p\/([^/]+)\//)![1]!;
  }
  await page.goto(`${app.base}/projects`);
  await page.getByTestId("library-trash").waitFor({ state: "attached" });
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"]), [data-testid="empty-canvas"]').first().waitFor();
  return page.url().match(/\/p\/([^/]+)\//)![1]!;
}

const treeName = (locale: string) => (locale === "pl" ? "Warstwy" : "Layers");
const fit = async (page: Page) => {
  await page.locator('[data-camera]').first().focus();
  await page.keyboard.press("Shift+1");
};
const instanceNode = (document: StoredDocument) => nodesOf(document).find((node) => node.kind === "instance" && node.name === "Card Instance")!;
const OUT = path.resolve(process.cwd(), "../../docs/production-plan/evidence/V5-F10/0.3.6");
const shot = async (page: Page, name: string, width: number, locale: string, theme: string) => {
  await page.waitForTimeout(400);
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${name}-${width}-${locale}-${theme}.png`) });
};

/** Create the Card component from the frame and insert one instance; returns the project id. */
async function makeCard(page: Page, locale: string): Promise<string> {
  const id = await open(page, locale);
  await fit(page);
  const skip = page.getByRole("button", { name: locale === "pl" ? "Pomiń samouczek" : "Skip tutorial" });
  if (await skip.isVisible().catch(() => false)) await skip.click();
  const controls = page.locator(".lh-design-panel-controls button");
  const openPanel = async (index: number) => {
    if ((await controls.count()) === 0) return;
    await controls.nth(index).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  };
  await openPanel(0);
  const cardItem = page.getByRole("tree", { name: treeName(locale) }).getByRole("treeitem", { name: /^Card,/ });
  await cardItem.scrollIntoViewIfNeeded();
  await cardItem.click({ button: "right" });
  await page.evaluate(() => document.querySelector("[data-testid=\"layer-menu-create-component\"]")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
  if ((await controls.count()) > 0) { await page.keyboard.press("Escape"); await openPanel(1); }
  else await page.getByRole("tab", { name: locale === "pl" ? "Biblioteka" : "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption("components");
  await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
  await page.getByRole("button", { name: locale === "pl" ? "Wstaw na płótno" : "Insert on the canvas" }).click();
  await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
  await fit(page);
  return id;
}

const openLayersPanel = async (page: Page, locale: string) => {
  const tab = page.locator('[id$="-tab-layers"]:visible');
  if ((await tab.count()) > 0) { await tab.first().click(); return; }
  const controls = page.locator(".lh-design-panel-controls button");
  if ((await controls.count()) > 0) {
    await controls.nth(0).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return;
  }
  await page.locator("button", { hasText: new RegExp(`^${locale === "pl" ? "Warstwy" : "Layers"}$`) }).first().click();
};

const openLibraryPanel = async (page: Page, locale: string) => {
  const tab = page.locator('[id$="-tab-library"]:visible');
  if ((await tab.count()) > 0) { await tab.first().click(); return; }
  const controls = page.locator(".lh-design-panel-controls button");
  if ((await controls.count()) > 1) {
    await controls.nth(1).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    return;
  }
  await page.locator("button", { hasText: new RegExp(`^${locale === "pl" ? "Biblioteka" : "Library"}$`) }).first().click();
};

const selectLayer = async (page: Page, locale: string, name: string) => {
  const tree = page.getByRole("tree", { name: treeName(locale), exact: true });
  await tree.waitFor({ state: "attached" });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const item = tree.getByRole("treeitem", { name: new RegExp(`^${name},`) });
    if ((await item.count()) > 0) {
      await item.first().scrollIntoViewIfNeeded().catch(() => undefined);
      await item.first().click({ force: true });
      return;
    }
    await tree.getByRole("treeitem", { name: /^Card,/ }).first().click({ force: true }).catch(() => undefined);
    await page.waitForTimeout(200);
  }
  await tree.getByRole("treeitem", { name: new RegExp(`^${name},`) }).first().click({ force: true });
};

const selectInstance = async (page: Page, locale: string) => {
  const controls = page.locator(".lh-design-panel-controls button");
  if ((await controls.count()) > 0) await controls.nth(0).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  if ((await controls.count()) === 0) await page.getByRole("tab", { name: treeName(locale), exact: true }).click();
  await page.getByRole("tree", { name: treeName(locale) }).getByRole("treeitem", { name: /^Card Instance/ }).click();
  if ((await controls.count()) > 0) await controls.nth(2).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await page.locator('[data-testid="instance-look-tree"]:visible').waitFor();
};

const chooseLayer = async (page: Page, name: RegExp) => {
  await page.locator('[data-testid="instance-look-tree"]:visible').getByRole("treeitem", { name }).click();
  await page.locator('[data-testid="instance-look-layer"]:visible').waitFor();
};

describe("V5-F10 evidence pictures, part two", () => {
  it("takes the source and push pictures in every size, language and theme", { timeout: 1_800_000 }, async () => {
    if (process.env.V510_EVIDENCE !== "1") return;
    const combos: Array<[number, string, string]> = [
      [1440, "en", "light"], [1440, "en", "dark"], [1440, "pl", "light"], [1440, "pl", "dark"],
      [800, "en", "light"], [390, "en", "light"],
    ];
    for (const [width, locale, theme] of combos) {
      console.log("ITER", width, locale, theme);
          // --- Source scenes: behind, by hand, locked, pinned. ---
          {
            const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 900 } });
            context.setDefaultTimeout(20_000);
            const page = await context.newPage();
            page.on("pageerror", (error) => { throw new Error(String(error)); });
            try {
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
              const id = await makeCard(page, locale);
              // Change the source layer's colour: the component is behind.
              await openLayersPanel(page, locale);
              await selectLayer(page, locale, "box");
              for (let attempt = 0; attempt < 3; attempt += 1) {
                if ((await page.getByRole("textbox", { name: locale === "pl" ? "Wypełnienie" : "Fill", exact: true }).count()) > 0) break;
                if ((await page.locator('[id$="-tab-inspector"]:visible').count()) > 0) {
                  await page.locator('[id$="-tab-inspector"]:visible').first().click();
                } else {
                  const controls = page.locator(".lh-design-panel-controls button");
                  if ((await controls.count()) > 2) await controls.nth(2).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
                }
                await page.waitForTimeout(400);
              }
              const colour = page.getByRole("textbox", { name: locale === "pl" ? "Wypełnienie" : "Fill", exact: true }).first();
              await colour.fill("#0AA040");
              await colour.blur();
              await page.evaluate(() => {
                const el = [...document.querySelectorAll('[data-testid="component-source"]')].find((item) => item.getBoundingClientRect().width > 0);
                el?.scrollIntoView({ block: "center" });
              });
              await page.waitForTimeout(300);
              await page.waitForTimeout(300);
              await shot(page, "06-source-behind", width, locale, theme);
              await shot(page, "07-by-hand-off", width, locale, theme);
              await page.locator('[data-testid="source-update-by-hand"]:visible').first().check();
              await page.waitForTimeout(300);
              await shot(page, "08-by-hand-on", width, locale, theme);
              await page.locator('[data-testid="source-update-by-hand"]:visible').first().uncheck();
              // Lock the source layer.
              await page.keyboard.press("ControlOrMeta+Shift+l");
              await page.waitForTimeout(300);
              await shot(page, "09-source-locked", width, locale, theme);
              // Publish and pin the library: the badge says pinned.
              await openLibraryPanel(page, locale);
              await page.getByTestId("library-section").selectOption("versions");
              await page.getByTestId("library-versions").waitFor();
              await page.getByLabel(locale === "pl" ? "Numer nowej wersji" : "New version number").fill("1.0.0");
              await page.getByRole("button", { name: locale === "pl" ? "Opublikuj wersję" : "Publish version" }).click();
              await page.locator('[data-testid="release-row"]').first().waitFor();
              await page.locator('[data-testid="release-row"]').first().getByRole("button").click();
              await page.locator('[data-testid="release-pin-state"]').waitFor();
              await openLayersPanel(page, locale);
              await selectLayer(page, locale, "box");
              await page.evaluate(() => {
                const el = [...document.querySelectorAll('[data-testid="component-source"]')].find((item) => item.getBoundingClientRect().width > 0);
                el?.scrollIntoView({ block: "center" });
              });
              await page.waitForTimeout(300);
              await page.waitForTimeout(300);
              await shot(page, "13-source-pinned", width, locale, theme);
            } finally {
              await context.close();
            }
          }
          // --- Push with many values, and a kept value. ---
          {
            const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 900 } });
            context.setDefaultTimeout(20_000);
            const page = await context.newPage();
            page.on("pageerror", (error) => { throw new Error(String(error)); });
            try {
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
              const id = await makeCard(page, locale);
              await selectInstance(page, locale);
              await chooseLayer(page, /^box/);
              const look = () => page.locator('[data-testid="instance-look"]:visible');
              const add = async (name: string) => { await look().getByRole("button", { name }).first().click(); await page.waitForTimeout(150); };
              const paintLayer = async (name: string, colour: string) => {
                await chooseLayer(page, new RegExp(`^${name}`));
                const colourField = look().getByRole("textbox", { name: locale === "pl" ? "Kolor" : "Color", exact: true });
                await colourField.fill(colour);
                await colourField.blur();
              };
              await add(locale === "pl" ? "Dodaj wypełnienie" : "Add fill");
              await add(locale === "pl" ? "Dodaj obrys" : "Add stroke");
              await add(locale === "pl" ? "Dodaj cień zewnętrzny" : "Add outer shadow");
              await look().getByLabel(locale === "pl" ? "Rodzaj rozmycia" : "Blur type", { exact: true }).first().selectOption("layer");
              await look().getByRole("button", { name: locale === "pl" ? "Dodaj rozmycie" : "Add blur" }).first().click();
              await chooseLayer(page, /^label/);
              const chars = look().getByRole("textbox", { name: locale === "pl" ? "Tekst" : "Text" });
              await chars.fill("Changed");
              await chars.press("Enter");
              const labelColour = look().getByRole("textbox", { name: locale === "pl" ? "Kolor" : "Color", exact: true });
              await labelColour.fill("#2080D8");
              await labelColour.blur();
              await chooseLayer(page, /^pic/);
              await look().getByRole("combobox", { name: locale === "pl" ? "Zamień obrazek" : "Replace picture" }).selectOption({ index: 1 });
              await paintLayer("rect-1", "#10C060");
              await paintLayer("rect-2", "#F08010");
              await paintLayer("rect-3", "#7828C8");
              await paintLayer("rect-4", "#148080");
              await paintLayer("rect-5", "#C86428");
              await chooseLayer(page, /^chip-root/);
              const chipColour = look().getByRole("textbox", { name: locale === "pl" ? "Kolor" : "Color", exact: true });
              await chipColour.fill("#1040C8");
              await chipColour.blur();
              await page.waitForFunction(() => {
                const panel = [...document.querySelectorAll('[data-testid="instance-look"]')].find((el) => el.getBoundingClientRect().width > 0);
                const line = panel?.innerText.split("\n").find((item) => /^(Changed|Zmienione): \d+$/.test(item)) ?? "";
                return Number(line.match(/^\w+: (\d+)$/)?.[1]) >= 12;
              }, undefined, { timeout: 20_000 });
              await page.locator('[data-testid="inst-push-open"]:visible').first().click();
              await page.locator('[data-testid="inst-push-values"]').waitFor();
              await page.waitForTimeout(300);
              await shot(page, "10-push-many", width, locale, theme);
            } finally {
              await context.close();
            }
          }
          // --- Push refusal: the library is pinned. ---
          {
            const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 900 } });
            context.setDefaultTimeout(20_000);
            const page = await context.newPage();
            page.on("pageerror", (error) => { throw new Error(String(error)); });
            try {
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
              const id = await makeCard(page, locale);
              await selectInstance(page, locale);
              await chooseLayer(page, /^box/);
              await page.locator('[data-testid="instance-look"]:visible').getByRole("button", { name: locale === "pl" ? "Dodaj wypełnienie" : "Add fill" }).first().click();
              await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".surface.fills")), "a fill value");
              await openLibraryPanel(page, locale);
              await page.getByTestId("library-section").selectOption("versions");
              await page.getByTestId("library-versions").waitFor();
              await page.getByLabel(locale === "pl" ? "Numer nowej wersji" : "New version number").fill("1.0.0");
              await page.getByRole("button", { name: locale === "pl" ? "Opublikuj wersję" : "Publish version" }).click();
              await page.locator('[data-testid="release-row"]').first().waitFor();
              await page.locator('[data-testid="release-row"]').first().getByRole("button", { name: locale === "pl" ? "Przypnij" : "Pin" }).click();
              await page.locator('[data-testid="release-pin-state"]').waitFor();
              await selectInstance(page, locale);
              await page.locator('[data-testid="inst-push-open"]:visible').first().click();
              await page.locator('[data-testid="inst-push-refusal"]').waitFor();
              await page.waitForTimeout(300);
              await shot(page, "11-push-refusal", width, locale, theme);
            } finally {
              await context.close();
            }
          }
          // --- The notice after a push. ---
          {
            const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 900 } });
            context.setDefaultTimeout(20_000);
            const page = await context.newPage();
            page.on("pageerror", (error) => { throw new Error(String(error)); });
            try {
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
              await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
              const id = await makeCard(page, locale);
              await selectInstance(page, locale);
              await chooseLayer(page, /^box/);
              await page.locator('[data-testid="instance-look"]:visible').getByRole("button", { name: locale === "pl" ? "Dodaj wypełnienie" : "Add fill" }).first().click();
              await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".surface.fills")), "a fill value");
              await page.locator('[data-testid="inst-push-open"]:visible').first().click();
              await page.locator('[data-testid="inst-push-confirm"]').waitFor();
              await page.getByTestId("inst-push-confirm").click();
              await page.locator('[data-testid="inst-push-open"]:visible').waitFor({ state: "detached" });
              await page.waitForTimeout(400);
              await shot(page, "12-push-done", width, locale, theme);
            } finally {
              await context.close();
            }
          }
    }
  });
});
