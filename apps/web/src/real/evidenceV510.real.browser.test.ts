/**
 * @vitest-environment node
 *
 * Evidence pictures for V5-F10 (0.3.6): "Layers inside", a list that no longer follows, a locked
 * section and "Instances may change", from the built app at 1440, 800 and 390, in English and
 * Polish, in light and dark. Runs only with V510_EVIDENCE=1 and writes
 * docs/production-plan/evidence/V5-F10/0.3.6/.
 */
import { deflateSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, sha256Hex, type Component, type Document } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, importFile, nodesOf, pack, startRealApp, storedJson, storedJsonWhen, type RealApp, type StoredDocument } from "../test/realApp.ts";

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
type Rgb = [number, number, number];
function picture(rgb: Rgb): Uint8Array {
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
  // The shared importFile looks the archive input up by its English label.
  const importPolski = async (file: Buffer): Promise<string> => {
    await page.goto(`${app.base}/projects`);
    await page.getByTestId("library-trash").waitFor({ state: "attached" });
    await page.getByLabel("Plik archiwum .lhproj").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
    await page.waitForURL(/\/p\/[^/]+\/design\//);
    await page.locator('[data-scene-revision]:not([data-scene-revision="none"]), [data-testid="empty-canvas"]').first().waitFor();
    const match = page.url().match(/\/p\/([^/]+)\//);
    return match![1]!;
  };
  const [redSha] = (await Promise.all([sha256Hex(picture([210, 20, 30]))])) as [string];
  const document: Document = documentOf("Look", [[
    layer("frame", "Stage", [0, 0, 390, 700], { rgb: [255, 255, 255] }),
    layer("frame", "Card", [20, 20, 350, 300], { inside: "Stage", rgb: [255, 255, 255] }),
    layer("rect", "box", [20, 20, 240, 80], { inside: "Card", rgb: [20, 40, 200] }),
    layer("text", "label", [20, 120, 200, 30], { inside: "Card", rgb: [255, 255, 255], ...words("Hello", 20) }),
    layer("image", "pic", [20, 170, 80, 80], { inside: "Card", asset_ref: redSha }),
    layer("instance", "inner", [20, 270, 120, 40], { inside: "Card", component_ref: parseId("chip") }),
  ]], [chip]);
  const file = await pack(document, [picture([210, 20, 30])]);
  if (locale === "pl") return importPolski(file);
  await page.goto(`${app.base}/projects`);
  await page.getByTestId("library-trash").waitFor({ state: "attached" });
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"]), [data-testid="empty-canvas"]').first().waitFor();
  return page.url().match(/\/p\/([^/]+)\//)![1]!;
}

const treeName = (locale: string) => (locale === "pl" ? "Warstwy" : "Layers");
const selectBox = async (page: Page, locale: string, controls: ReturnType<Page["locator"]>) => {
  if ((await controls.count()) > 0) {
    await controls.nth(0).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  }
  await page.getByRole("tree", { name: treeName(locale), exact: true }).getByRole("treeitem", { name: /^box,/ }).click();
};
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

describe("V5-F10 evidence pictures", () => {
  it("takes the four pictures in every size, language and theme", { timeout: 900_000 }, async () => {
    if (process.env.V510_EVIDENCE !== "1") return;
    for (const width of [1440, 800, 390]) {
      for (const locale of ["en", "pl"]) {
        for (const theme of ["light", "dark"]) {
          const context = await app.context({ viewport: { width, height: width === 390 ? 780 : 900 } });
          context.setDefaultTimeout(20_000);
          const page = await context.newPage();
          page.on("pageerror", (error) => { throw new Error(String(error)); });
          try {
            await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
            await page.addInitScript((value: string) => window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
            const id = await open(page, locale);
            await fit(page);
            const scrollTo = async (selector: string, text?: string) => {
              await page.evaluate(([sel, needle]) => {
                const el = needle
                  ? ([...document.querySelectorAll(".lh-inspector-hint")] as HTMLElement[]).find((item) => item.textContent?.includes(needle) && item.getBoundingClientRect().width > 0)
                  : ([...document.querySelectorAll(sel)] as HTMLElement[]).find((item) => item.getBoundingClientRect().width > 0);
                if (!el) return;
                let ancestor: HTMLElement | null = el.parentElement;
                while (ancestor && ancestor !== document.body && !(ancestor.scrollHeight > ancestor.clientHeight && getComputedStyle(ancestor).overflowY !== "visible")) ancestor = ancestor.parentElement;
                if (!ancestor || ancestor === document.body) { el.scrollIntoView({ block: "nearest" }); return; }
                const a = ancestor.getBoundingClientRect();
                const r = el.getBoundingClientRect();
                ancestor.scrollTop += r.top - a.top - Math.max(-60, (a.height - r.height) / 2 - 120);
              }, [selector, text]);
              await page.waitForTimeout(300);
            };
            const skip = page.getByRole("button", { name: locale === "pl" ? "Pomiń samouczek" : "Skip tutorial" });
            if (await skip.isVisible().catch(() => false)) await skip.click();
            const controls = page.locator(".lh-design-panel-controls button");
            const openPanel = async (index: number) => {
              if ((await controls.count()) === 0) return;
              await controls.nth(index).evaluate((element) => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
            };
            await openPanel(0);
            const cardItem = page.getByRole("tree", { name: locale === "pl" ? "Warstwy" : "Layers" }).getByRole("treeitem", { name: /^Card,/ });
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
            const selectInstance = async () => {
              await openPanel(0);
              if ((await controls.count()) === 0) await page.getByRole("tab", { name: locale === "pl" ? "Warstwy" : "Layers", exact: true }).click();
              await page.getByRole("tree", { name: locale === "pl" ? "Warstwy" : "Layers" }).getByRole("treeitem", { name: /^Card Instance/ }).click();
              if ((await controls.count()) > 0) await openPanel(2);
              await page.locator('[data-testid="instance-look-tree"]:visible').waitFor();
            };
            await selectInstance();
            await page.locator('[data-testid="instance-look-tree"]:visible').getByRole("treeitem", { name: /^box/ }).click();
            await page.locator('[data-testid="instance-look"]:visible summary').first().scrollIntoViewIfNeeded();
            await page.waitForTimeout(300);
            await shot(page, "01-layers-inside", width, locale, theme);
            const addFill = locale === "pl" ? "Dodaj wypełnienie" : "Add fill";
            const fillColourLabel = locale === "pl" ? "Wypełnienie 1: kolor" : "Fill 1: color";
            await page.getByRole("button", { name: addFill }).first().click();
            const fillColour = page.getByRole("textbox", { name: fillColourLabel });
            await fillColour.fill("#0AA040");
            await fillColour.blur();
            await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".surface.fills")), "a fill value");
            await scrollTo('', locale === "pl" ? "Ta lista nie podąża za komponentem." : "This list no longer follows the component.");
            await shot(page, "02-no-longer-follows", width, locale, theme);
            await selectBox(page, locale, controls);
            if ((await controls.count()) > 0) await openPanel(2);
            await page.locator('[data-testid="instance-may-change"]:visible').waitFor();
            await page.locator('[data-testid="instance-may-change"]:visible summary').scrollIntoViewIfNeeded();
            await page.waitForTimeout(300);
            await shot(page, "04-instances-may-change", width, locale, theme);
            await page.locator('[data-testid="instance-may-change"]:visible').getByRole("checkbox", { name: locale === "pl" ? "Wypełnienie" : "Fill" }).uncheck();
            await storedJsonWhen(page, id, (_, document) => ((document.components.find((item) => item.name === "Card") as unknown as { locked_overrides?: string[] }).locked_overrides ?? []).some((key) => key.endsWith(".surface.fills")), "the lock");
            await selectInstance();
            await page.locator('[data-testid="instance-look-tree"]:visible').getByRole("treeitem", { name: /^box/ }).click();
            await page.waitForFunction((text) => [...document.querySelectorAll(".lh-inspector-hint")].some((item) => item.textContent?.includes(text)), locale === "pl" ? "Komponent nie pozwala na to." : "The component does not allow this.");
            await scrollTo('', locale === "pl" ? "Komponent nie pozwala na to." : "The component does not allow this.");
            await shot(page, "03-locked", width, locale, theme);
            await page.locator('[data-testid="inst-push-open"]:visible').first().click();
            await page.locator('[data-testid="inst-push-values"]').waitFor();
            await page.waitForTimeout(300);
            await shot(page, "05-push", width, locale, theme);
          } finally {
            await context.close();
          }
        }
      }
    }
  });
});
