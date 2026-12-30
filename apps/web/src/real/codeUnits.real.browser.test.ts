/**
 * @vitest-environment node
 *
 * 0.5.2 "Values in your units" in the built app: the colour and unit choices
 * above the code change what is shown and copied, a CSS file takes only what
 * CSS knows, and the choice survives a reload. With UNITS_EVIDENCE=1 it also
 * takes pictures at 1440 and 390, in English and Polish, in light and dark,
 * into docs/production-plan/evidence/V5-W02/units/.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { ENGINE, importFile, pack, startRealApp, withScreen, type RealApp } from "../test/realApp.ts";

/** Only Chromium grants clipboard permissions by name; the others read none here. */
const clipboardPermissions = ENGINE === "chromium" ? ["clipboard-read", "clipboard-write"] as const : undefined;
import { openDeliverPart } from "../test/browserApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const sample = () =>
  documentOf("Units", [
    [
      layer("frame", "Stage", [0, 0, 800, 600], { rgb: [255, 255, 255] }),
      layer("rect", "Box", [40, 40, 200, 100], { inside: "Stage", rgb: [214, 92, 44] }),
      layer("text", "Label", [40, 180, 300, 40], { inside: "Stage", rgb: [32, 31, 28], ...words("Hello", 20) }),
    ],
  ]);

const shown = async (page: Page) =>
  page.getByTestId("code-viewer").evaluate((el) =>
    Array.from(el.querySelectorAll(".lh-code-text")).map((row) => (row.textContent ?? "").replace(/\n$/, "")).join("\n"),
  );

async function readClipboard(page: Page): Promise<string | null> {
  try {
    return await page.evaluate(() => navigator.clipboard.readText());
  } catch {
    return null; // Firefox and WebKit do not hand the clipboard to the page here.
  }
}

describe("colour and unit choices in the built app", () => {
  it("shows, copies and keeps the choice across a reload", { timeout: 180_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(clipboardPermissions ? { permissions: [...clipboardPermissions] } : {}) });
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(sample()));
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "code");
      await page.getByTestId("code-inspector").waitFor();
      expect(await shown(page)).toContain("px");
      await page.getByTestId("code-tab-css").first().click();
      await page.getByTestId("code-color-select").selectOption("rgb");
      await page.getByTestId("code-unit-select").selectOption("rem");
      expect(await shown(page)).toContain("rem");
      expect(await shown(page)).toContain("rgb(");
      await page.getByTestId("code-units-showing").waitFor({ state: "visible" });
      await page.getByTestId("code-copy").click();
      const copied = await readClipboard(page);
      if (copied !== null) expect(copied).toContain("rem");
      else expect(await shown(page)).toContain("rem");
      await page.reload();
      await openDeliverPart(page, "code");
      await page.getByTestId("code-inspector").waitFor();
      expect(await page.getByTestId("code-color-select").inputValue()).toBe("rgb");
      expect(await page.getByTestId("code-unit-select").inputValue()).toBe("rem");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("keeps a CSS file in HEX and px for an Android and dp choice, and React too", { timeout: 180_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(clipboardPermissions ? { permissions: [...clipboardPermissions] } : {}) });
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(sample()));
      await page.goto(`${app.base}/p/${id}/deliver`);
      await openDeliverPart(page, "code");
      await page.getByTestId("code-inspector").waitFor();
      await page.getByTestId("code-tab-css").first().click();
      await page.getByTestId("code-color-select").selectOption("android");
      await page.getByTestId("code-unit-select").selectOption("dp");
      await page.getByTestId("code-scale-select").selectOption("2");
      const css = await shown(page);
      expect(css).toContain("px");
      expect(css).not.toContain("dp");
      expect(css).not.toContain("0xFF");
      await page.getByTestId("code-css-only").waitFor({ state: "visible" });
      await page.getByTestId("code-tab-tsx").click();
      await page.getByTestId("code-css-only").waitFor({ state: "visible" });
      expect(await shown(page)).not.toContain("dp");
      expect(await shown(page)).not.toContain("0xFF");
      await page.getByTestId("code-copy").click();
      const copied = await readClipboard(page);
      if (copied !== null) expect(copied).not.toContain("dp");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});

describe("the values of a layer in the Code tab of the inspector", () => {
  it("lists SwiftUI colours and dp at 2x, copies one value, and drops the scale for px", { timeout: 180_000 }, async () => {
    const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(clipboardPermissions ? { permissions: [...clipboardPermissions] } : {}) });
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(sample()));
      await page.getByRole("treeitem", { name: /^Box/ }).first().click();
      const codeTab = page.getByRole("tab", { name: "Code" });
      const at = (await codeTab.boundingBox())!;
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      await page.getByTestId("inspect-css-values").waitFor();
      await page.getByTestId("inspect-css-color-select").selectOption("swiftui");
      await page.getByTestId("inspect-css-unit-select").selectOption("dp");
      await page.getByTestId("inspect-css-scale-select").selectOption("2");
      const values = page.getByTestId("inspect-css-values");
      await expect.poll(async () => values.innerText()).toContain("100dp");
      expect(await values.innerText()).toContain("Color(red:");
      await page.getByTestId("inspect-css-value-copy-width").click();
      const copied = await readClipboard(page);
      if (copied !== null) expect(copied).toBe("100dp");
      else expect(await values.innerText()).toContain("100dp");
      // Choosing px drops the scale at once, and the list follows.
      await page.getByTestId("inspect-css-unit-select").selectOption("px");
      await expect.poll(async () => page.getByTestId("inspect-css-scale-select").count()).toBe(0);
      await expect.poll(async () => page.getByTestId("inspect-css-value-width").innerText()).toContain("200px");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});

const OUT = path.resolve(process.cwd(), "../../docs/production-plan/evidence/V5-W02/units");

describe("0.5.2 evidence pictures", () => {
  it("takes the pictures in every size, language and theme", { timeout: 900_000 }, async () => {
    if (process.env.UNITS_EVIDENCE !== "1") return;
    fs.mkdirSync(OUT, { recursive: true });
    for (const width of [1440, 390]) {
      for (const locale of ["en", "pl"]) {
        for (const theme of ["light", "dark"]) {
          const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(clipboardPermissions ? { permissions: [...clipboardPermissions] } : {}) });
          const page = await context.newPage();
          page.on("pageerror", (error) => { throw new Error(String(error)); });
          try {
            const id = await importFile(page, app.base, await pack(sample()));
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await page.evaluate(([loc, th]) => {
              window.localStorage.setItem("layouthero:locale-v1", loc);
              window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: th, density: "comfortable", codeUnits: { color: "rgb", unit: "rem", scale: 1 } }));
            }, [locale, theme] as const);
            await page.goto(`${app.base}/p/${id}/deliver`);
            await openDeliverPart(page, "code");
            await page.getByTestId("code-inspector").waitFor();
            // On a phone the file tabs become one select; on a desktop they are tabs.
            const fileSelect = page.getByTestId("code-file-select");
            if (await fileSelect.isVisible().catch(() => false)) {
              const cssPath = (await fileSelect.locator("option").evaluateAll((options) => options.map((o) => o.value).find((value) => value.endsWith(".css"))));
              await fileSelect.selectOption(cssPath!);
            } else {
              await page.getByTestId("code-tab-css").first().click();
            }
            await page.waitForTimeout(400);
            await page.getByTestId("code-inspector").screenshot({ path: path.join(OUT, `units-${width}-${locale}-${theme}.png`) });
          } finally {
            await context.close();
          }
        }
      }
    }
  });

  it("takes two pictures of the Code tab in the inspector, with the values list", { timeout: 900_000 }, async () => {
    if (process.env.UNITS_EVIDENCE !== "1") return;
    fs.mkdirSync(OUT, { recursive: true });
    for (const [width, locale, theme] of [[1440, "en", "light"], [390, "pl", "dark"]] as const) {
      const context = await app.context({ viewport: { width: 1440, height: 900 }, ...(clipboardPermissions ? { permissions: [...clipboardPermissions] } : {}) });
      const page = await context.newPage();
      page.on("pageerror", (error) => { throw new Error(String(error)); });
      try {
        const id = await importFile(page, app.base, await pack(sample()));
        await page.evaluate(([loc, th]) => {
          window.localStorage.setItem("layouthero:locale-v1", loc);
          window.localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: th, density: "comfortable", codeUnits: { color: "swiftui", unit: "dp", scale: 2 } }));
        }, [locale, theme] as const);
        await page.goto(`${app.base}/p/${id}`);
        await page.getByRole("treeitem", { name: /^Box/ }).first().click();
        const codeTab = page.getByRole("tab", { name: locale === "pl" ? "Kod" : "Code" });
        const at = (await codeTab.boundingBox())!;
        await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
        await page.getByTestId("inspect-css-values").waitFor();
        // Resize after the selection: on a phone the layers panel is closed.
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        if (width === 390) {
          // On a phone the inspector is a drawer: open it for the layer already shown.
          await page.getByRole("button", { name: locale === "pl" ? "Właściwości" : "Properties" }).first().click();
          await page.waitForTimeout(800);
          await page.getByTestId("inspect-css-values").last().scrollIntoViewIfNeeded();
        }
        await page.waitForTimeout(400);
        const shot = path.join(OUT, `units-inspector-${width}-${locale}-${theme}.png`);
        if (width === 390) await page.screenshot({ path: shot });
        else await page.locator('aside[data-panel="inspector"]').screenshot({ path: shot });
      } finally {
        await context.close();
      }
    }
  });
});
