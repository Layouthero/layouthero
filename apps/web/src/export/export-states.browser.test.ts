/**
 * @vitest-environment node
 *
 * V5-F06 (0.3.8): an exported page reads and finds the words of the shown look only, and a look keeps the values
 * of the width range. `LH_ENGINE=firefox` or `webkit` runs it in another browser.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, firefox, webkit, type Browser, type Page } from "playwright";
import { PINNED_FONT_ID, parseId, type Component, type Document } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { node, screen, widthCase } from "./controlStates.test.util.ts";

const ENGINE = process.env.LH_ENGINE || "chromium";
let browser: Browser;
beforeAll(async () => {
  // Chromium 140 under the system language C (a CI machine) finds no text with window.find, on any page.
  browser = await (ENGINE === "firefox" ? firefox : ENGINE === "webkit" ? webkit : chromium).launch({ headless: true, env: { ...process.env, LC_ALL: "en_US.UTF-8" } });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

const WORDS = { Default: "Buy", Hover: "Purchase now", Focus: "Press enter" };
const spoken = (value: keyof typeof WORDS, fill: number): Component => {
  const id = value.toLowerCase();
  return {
    id: parseId(id), name: value, root_node_id: parseId(`${id}-root`), overrides_whitelist: [],
    nodes: [
      node(`${id}-root`, null, [`${id}-label`], { name: "Root", semantic_role: "button", paint: { kind: "solid", r: fill, g: 0, b: 0, a: 255 } }),
      node(`${id}-label`, `${id}-root`, [], { kind: "text", name: "Label", text: { characters: WORDS[value], font_size: 14, font_id: PINNED_FONT_ID }, geometry: { x: 4, y: 4, width: 140, height: 20, rotation: 0 } }),
    ],
  };
};

async function open(document: Document, width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 500 } });
  // The control stands in the corner where a new page has its pointer, and Chromium on Linux tells a loaded page
  // that it is there. A pointer put aside before the page is made never touches the control.
  await away(page);
  const result = exportHtml(document, { format: "html" });
  const css = result.files.filter((file) => file.path.endsWith(".css")).map((file) => file.content).join("\n");
  const html = result.files.find((file) => file.path.endsWith(".html"))!.content;
  await page.setContent(html.replace(/<link rel="stylesheet"[^>]*>/g, "").replace("</head>", `<style>${css}</style></head>`));
  return page;
}

/** Safari reaches a button with Tab only together with Option. */
const tab = (page: Page) => page.keyboard.press(ENGINE === "webkit" ? "Alt+Tab" : "Tab");
const away = (page: Page) => page.mouse.move(380, 480);
const found = (page: Page, words: string) =>
  page.evaluate((text) => {
    getSelection()!.removeAllRanges();
    const hit = (window as unknown as { find: (value: string) => boolean }).find(text);
    getSelection()!.removeAllRanges();
    return hit;
  }, words);
const button = (page: Page) => page.locator(".lh-id-one");

/** What the page is like at the moment a check fails, and whether the browser finds the words a little later. */
const state = async (page: Page, words: string) =>
  JSON.stringify(await page.evaluate(async (text) => {
    const control = document.querySelector<HTMLElement>(".lh-id-one")!;
    const find = () => {
      getSelection()!.removeAllRanges();
      const hit = (window as unknown as { find: (value: string) => boolean }).find(text);
      getSelection()!.removeAllRanges();
      return hit;
    };
    const look = () => ({
      hover: [...document.querySelectorAll(":hover")].map((element) => element.className || element.tagName),
      active: document.activeElement?.className || document.activeElement?.tagName,
      words: [...control.querySelectorAll('[class*="lh__w"]')].map((word) => [word.textContent, getComputedStyle(word).display, getComputedStyle(word).visibility, word.getClientRects().length]),
      text: control.innerText,
      canHover: matchMedia("(hover: hover)").matches,
      focus: document.hasFocus(), ready: document.readyState, visible: document.visibilityState, at: Math.round(performance.now()),
    });
    const first = look();
    const found = [find()];
    await new Promise((done) => requestAnimationFrame(done));
    found.push(find());
    await new Promise((done) => setTimeout(done, 200));
    found.push(find());
    return { first, found, last: look() };
  }, words));

describe(`an exported control (${ENGINE})`, () => {
  it("reads and finds only the words of the shown state", async () => {
    const page = await open(screen([spoken("Default", 10), spoken("Hover", 20), spoken("Focus", 30)], ["Default", "Hover", "Focus"], { hover: "Hover", focus: "Focus" }), 800);
    const shows = async (value: keyof typeof WORDS) => {
      const named = await page.getByRole("button", { name: WORDS[value], exact: true }).count();
      expect(named, `name ${value}${named === 1 ? "" : ` ${await state(page, WORDS[value])}`}`).toBe(1);
      for (const [other, words] of Object.entries(WORDS)) {
        const hit = await found(page, words);
        expect(hit, `${value}: find ${other}${hit === (other === value) ? "" : ` ${await state(page, words)}`}`).toBe(other === value);
      }
    };
    await shows("Default");
    await button(page).hover();
    await shows("Hover");
    await away(page);
    await tab(page);
    await shows("Focus");
    await page.close();
  }, 60_000);

  it("keeps the values of the width at 390 px under hover and focus", async () => {
    const page = await open(widthCase(), 390);
    const style = () => button(page).evaluate((element) => {
      const seen = getComputedStyle(element);
      return { padding: seen.paddingTop, fill: seen.backgroundColor, stroke: seen.boxShadow, outline: seen.outlineStyle };
    });
    expect(await style()).toMatchObject({ padding: "8px", fill: "rgb(10, 0, 0)", stroke: "none" });
    await button(page).hover();
    expect(await style()).toMatchObject({ padding: "8px", fill: "rgb(20, 0, 0)", stroke: "none" });
    await away(page);
    await tab(page);
    const focused = await style();
    expect(focused).toMatchObject({ padding: "8px", fill: "rgb(30, 0, 0)", outline: "none" });
    expect(focused.stroke).toContain("rgb(200, 0, 0)");
    await button(page).hover();
    expect(await style()).toEqual(focused);
    await page.setViewportSize({ width: 900, height: 500 });
    expect(await style()).toMatchObject({ padding: "16px", fill: "rgb(30, 0, 0)" });
    await page.close();
  }, 60_000);
});
