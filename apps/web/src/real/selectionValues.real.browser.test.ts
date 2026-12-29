/**
 * @vitest-environment node
 *
 * 0.4.10 "In the selection", in the built app with real clicks and keys: a project built by the test
 * (two frames, eight texts in three sizes, six rectangles in three colours, a group with a locked and
 * a hidden layer, an instance, an auto layout, corners in two values), every kind counted by hand,
 * a colour changed for all its places at once, then by token, then a size, a font, a corner, a gap and
 * a padding, each one undo step, the left-out layers counted, Escape, the keyboard alone, and a reload.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { fromPalette } from "../test/designBarPage.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, importFile, nodesOf, pack, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 300_000 };
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${app.engine}-${name}.png`) });
};

const REGULAR = "inter-regular-4.0";
const MEDIUM = "inter-medium-4.0";
const BOLD = "inter-bold-4.0";
const cornersOf = (radius: number) => ({ radii: [radius, radius, radius, radius] as [number, number, number, number], smooth: 0, proportion_lock: false });
const textLayer = (name: string, box: [number, number, number, number], size: number, fontId: string, rgb: [number, number, number]) =>
  layer("text", name, box, { inside: "Home", rgb, text: { characters: name, font_size: size, font_id: fontId } });

const brandToken = (): Token => ({ id: parseId("brand"), name: "Brand", kind: { kind: "color" }, value: { r: 30, g: 160, b: 30, a: 255 }, alias: null }) as Token;
const accentToken = (): Token => ({ id: parseId("accent"), name: "Accent", kind: { kind: "color" }, value: { r: 255, g: 128, b: 0, a: 255 }, alias: null }) as Token;

export function design(): Document {
  const document = documentOf("Selection values", [
    [
      layer("frame", "Home", [0, 0, 900, 700], { rgb: [255, 255, 255] }),
      // Eight texts in three sizes, two weights beside the regular one.
      textLayer("Head1", [40, 40, 300, 40], 28, BOLD, [10, 10, 10]),
      textLayer("Head2", [40, 90, 300, 40], 28, BOLD, [10, 10, 10]),
      textLayer("Head3", [40, 140, 300, 40], 28, REGULAR, [10, 10, 10]),
      textLayer("Body1", [40, 200, 300, 30], 16, REGULAR, [10, 10, 10]),
      textLayer("Body2", [40, 240, 300, 30], 16, REGULAR, [10, 10, 10]),
      textLayer("Body3", [40, 280, 300, 30], 16, MEDIUM, [10, 10, 10]),
      textLayer("Small1", [40, 330, 300, 24], 12, REGULAR, [10, 10, 10]),
      textLayer("Small2", [40, 365, 300, 24], 12, REGULAR, [5, 5, 5]),
      // Six rectangles in three colours: red, blue (one at half opacity), green by token, red by style.
      layer("rect", "RedOne", [420, 40, 120, 80], { inside: "Home", rgb: [200, 0, 0], surface: { corners: cornersOf(8) } }),
      layer("rect", "RedTwo", [560, 40, 120, 80], { inside: "Home", rgb: [200, 0, 0] }),
      layer("rect", "BlueOne", [420, 140, 120, 80], { inside: "Home", rgb: [0, 0, 200], surface: { corners: cornersOf(16) } }),
      layer("rect", "BlueHalf", [560, 140, 120, 80], { inside: "Home", paint: { kind: "solid", r: 0, g: 0, b: 200, a: 128 } }),
      layer("rect", "Bound", [420, 240, 120, 80], { inside: "Home", rgb: [30, 160, 30], token_bindings: { fill: parseId("brand") } }),
      layer("rect", "Styled", [560, 240, 120, 80], { inside: "Home", rgb: [200, 0, 0], style: "card" }),
      // A group with a locked and a hidden layer, both in the grey of Small2.
      layer("group", "Group", [40, 420, 200, 120], { inside: "Home" }),
      layer("rect", "Locked", [50, 430, 80, 50], { inside: "Group", rgb: [5, 5, 5], locked: true }),
      layer("rect", "Hidden", [50, 490, 80, 50], { inside: "Group", rgb: [5, 5, 5], visible: false }),
      // An instance whose paint is the blue of BlueOne.
      layer("instance", "Chip", [700, 40, 160, 100], { inside: "Home", component_ref: parseId("chip"), rgb: [0, 0, 200] }),
      // An auto layout with a gap and a padding.
      layer("frame", "Auto", [420, 360, 260, 160], { inside: "Home", rgb: [255, 255, 255], layout: { kind: "row", gap: 12, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" } }),
    ],
    [layer("frame", "Second", [0, 0, 400, 300], { rgb: [255, 255, 255] })],
  ], [{ id: parseId("chip"), name: "Chip part", root_node_id: parseId("chip-root"), nodes: [layer("rect", "chip-root", [0, 0, 160, 100], { rgb: [120, 120, 120] })], overrides_whitelist: [] } as Component], [brandToken(), accentToken()]);
  document.styles = [{ id: parseId("card"), name: "Card", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 200, g: 0, b: 0, a: 255 } } }] }] as Document["styles"];
  return document;
}

const section = (page: Page) => page.locator('details[data-section="selection-values"]').last();

async function openSection(page: Page) {
  const button = page.getByRole("button", { name: "Inspector", exact: true });
  if (await button.isVisible().catch(() => false)) await button.click();
  const details = section(page);
  await details.waitFor();
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator("summary").click();
  await details.locator('li[data-kind="color"]').first().waitFor();
}

async function selectAll(page: Page) {
  // The canvas name is translated, so focus it by role, not by its words.
  await page.locator('[role="application"]').first().focus();
  await page.keyboard.press("ControlOrMeta+a");
  await section(page).waitFor({ state: "attached" });
}

const selectedNames = async (page: Page): Promise<string[]> =>
  page.getByRole("tree", { name: "Layers", exact: true }).locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) => items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!));

const nodeByName = (document: StoredDocument, name: string): StoredNode => nodesOf(document).find((node) => node.name === name)!;
const bindingIs = (node: StoredNode, property: string, tokenId: string): boolean => {
  const bound = (node.token_bindings as Record<string, string | { value: string }> | undefined)?.[property];
  return bound === tokenId || bound?.value === tokenId;
};
const paintOf = (node: StoredNode) => node.paint as { kind: string; r: number; g: number; b: number; a: number };

/** Every row as it stands: kind, what it shows, its source if any, and its count. */
async function readRows(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('details[data-section="selection-values"] li[data-kind]')].map((row) => {
      const hex = row.querySelector(".lh-selection-values-hex");
      const value = row.querySelector(".lh-selection-values-value");
      const source = row.querySelector(".lh-selection-values-source");
      const alpha = row.querySelector(".lh-selection-values-alpha");
      const excluded = row.querySelector(".lh-selection-values-excluded");
      return {
        kind: row.getAttribute("data-kind"),
        shows: (hex ?? value)?.textContent?.trim() ?? "",
        source: source?.textContent?.trim() ?? null,
        alpha: alpha?.textContent?.trim() ?? null,
        excluded: excluded?.textContent?.trim() ?? null,
        count: row.querySelector(".lh-selection-values-count")?.textContent?.trim() ?? "",
      };
    }),
  );
}

/** The index of a colour row, told apart by its source or by its half opacity. */
async function colorRowIndex(page: Page, hex: string, source: string | null, alpha: boolean) {
  return page.evaluate(([hex, source, alpha]) => {
    const rows = [...document.querySelectorAll('details[data-section="selection-values"] li[data-kind="color"]')];
    return rows.findIndex((row) => {
      const button = row.querySelector(".lh-selection-values-hex");
      if (!button || button.textContent?.trim() !== hex) return false;
      const rowSource = row.querySelector(".lh-selection-values-source")?.textContent?.trim() ?? null;
      const hasAlpha = Boolean(row.querySelector(".lh-selection-values-alpha"));
      return rowSource === source && hasAlpha === alpha;
    });
  }, [hex, source, alpha] as const);
}

/** The index of a value row of another kind, by what its button shows. */
async function valueRowIndex(page: Page, kind: string, shows: string) {
  return page.evaluate(([kind, shows]) => {
    const rows = [...document.querySelectorAll(`details[data-section="selection-values"] li[data-kind="${kind}"]`)];
    return rows.findIndex((row) => row.querySelector(".lh-selection-values-value")?.textContent?.trim() === shows);
  }, [kind, shows] as const);
}

const colorRow = (page: Page, index: number) => section(page).locator('li[data-kind="color"]').nth(index);
const valueRow = (page: Page, kind: string, index: number) => section(page).locator(`li[data-kind="${kind}"]`).nth(index);

async function undo(page: Page) {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
}
async function redo(page: Page) {
  await canvasOf(page).focus();
  await page.keyboard.press("ControlOrMeta+Shift+z");
}

/** Tabs until the focus lands on the element the test says, or the tabs run out. */
const plainRedHex = (active: string) => active.includes("source:|inSection:true") && (active.includes('hex:#C80000') || (active.includes("lh-selection-values-hex") && active.includes("txt:#C80000")));

async function tabUntil(page: Page, what: string, ok: (active: string) => boolean, steps = 400, backwards = false) {
  let stuck = 0;
  let last = "";
  for (let step = 0; step < steps; step += 1) {
    const active = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element) return "";
      const row = element.closest<HTMLElement>("li[data-kind]");
      const details = element.closest<HTMLElement>('details[data-section="selection-values"]');
      return `${element.tagName}.${[...element.classList].join(".")}|row:${row?.getAttribute("data-kind") ?? ""}|hex:${element.getAttribute("data-hex") ?? ""}|txt:${element.textContent?.trim() ?? ""}|source:${row?.querySelector(".lh-selection-values-source")?.textContent?.trim() ?? ""}|inSection:${Boolean(details)}|summary:${element.tagName === "SUMMARY" && Boolean(details)}`;
    });
    if (ok(active)) return;
    // A menu can trap the focus in one engine; Escape releases it, then tabbing goes on.
    if (active === last) stuck += 1; else stuck = 0;
    last = active;
    if (stuck >= 3) { stuck = 0; await page.keyboard.press("Escape"); }
    await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
  }
  throw new Error(`never tabbed to ${what}`);
}

describe("0.4.10 In the selection", () => {
  it("opens from the command palette and focuses its section", T, async () => {
    const context = await app.context();
    try {
      const page = await context.newPage();
      await importFile(page, app.base, await pack(design()));
      await select(page, "Home");
      await page.getByRole("tab", { name: "Prototype", exact: true }).click();
      await fromPalette(page, "Values in the selection");
      await until(() => section(page).evaluate((element) => ({
        open: (element as HTMLDetailsElement).open,
        focused: element.contains(element.ownerDocument.activeElement),
      })), ({ open, focused }) => open && focused, "the section is open and focused");
      await shot(page, "values-command");
    } finally {
      await context.close();
    }
  });

  it("counts every kind, changes values across the selection, and keeps them after a reload", T, () =>
    (async () => {
      let page: Page | undefined;
      try {
        const context = await app.context();
        page = await context.newPage();
        const id = await importFile(page, app.base, await pack(design()));
        await selectAll(page);

        // Closed at first, and opening it lists every kind with the counts written by hand.
        expect(await section(page).evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);
        await openSection(page);
        await shot(page, "closed-open");
        const rows = await readRows(page);
        expect(rows).toEqual([
          { kind: "color", shows: "#0A0A0A", source: null, alpha: null, excluded: null, count: "7 places" },
          { kind: "color", shows: "#C80000", source: null, alpha: null, excluded: null, count: "2 places" },
          { kind: "color", shows: "#FFFFFF", source: null, alpha: null, excluded: null, count: "2 places" },
          { kind: "color", shows: "#C80000", source: "Card", alpha: null, excluded: null, count: "1 place" },
          { kind: "color", shows: "#0000C8", source: null, alpha: "50% opaque", excluded: null, count: "1 place" },
          { kind: "color", shows: "#0000C8", source: null, alpha: null, excluded: "1 inside instances", count: "1 place" },
          { kind: "color", shows: "#1EA01E", source: "Brand", alpha: null, excluded: null, count: "1 place" },
          { kind: "color", shows: "#050505", source: null, alpha: null, excluded: "1 locked, 1 hidden", count: "1 place" },
          { kind: "font", shows: "Inter Regular", source: null, alpha: null, excluded: null, count: "5 places" },
          { kind: "font", shows: "Inter Bold", source: null, alpha: null, excluded: null, count: "2 places" },
          { kind: "font", shows: "Inter Medium", source: null, alpha: null, excluded: null, count: "1 place" },
          { kind: "text_size", shows: "16", source: null, alpha: null, excluded: null, count: "3 places" },
          { kind: "text_size", shows: "28", source: null, alpha: null, excluded: null, count: "3 places" },
          { kind: "text_size", shows: "12", source: null, alpha: null, excluded: null, count: "2 places" },
          { kind: "corner", shows: "16", source: null, alpha: null, excluded: null, count: "1 place" },
          { kind: "corner", shows: "8", source: null, alpha: null, excluded: null, count: "1 place" },
          { kind: "gap", shows: "12", source: null, alpha: null, excluded: null, count: "1 place" },
          { kind: "padding", shows: "8", source: null, alpha: null, excluded: null, count: "1 place" },
        ]);

        // A click on a count selects those layers, as the layer list shows.
        const greyIndex = await colorRowIndex(page, "#0A0A0A", null, false);
        expect(greyIndex).toBeGreaterThanOrEqual(0);
        await colorRow(page, greyIndex).locator(".lh-selection-values-count").click();
        await until(() => selectedNames(page), (names) => names.length === 7, "the seven grey texts are selected");
        expect(await selectedNames(page)).toEqual(["Small1", "Body3", "Body2", "Body1", "Head3", "Head2", "Head1"]);
        await selectAll(page);
        await openSection(page);

        // A colour by its code, for all its places at once: the token that lets go is named first,
        // one undo brings it back, one redo does it again.
        let rowIndex = await colorRowIndex(page, "#1EA01E", "Brand", false);
        await colorRow(page, rowIndex).locator(".lh-selection-values-hex").click();
        await colorRow(page, rowIndex).locator(".lh-selection-values-loss").waitFor();
        expect(await colorRow(page, rowIndex).locator(".lh-selection-values-loss").textContent()).toBe("Takes 1 place off Brand");
        await colorRow(page, rowIndex).locator("input.lh-colour-code").fill("#112233");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => {
          const bound = all.find((node) => node.name === "Bound")!;
          return paintOf(bound).r === 17 && paintOf(bound).g === 34 && paintOf(bound).b === 51 && paintOf(bound).a === 255 && !bound.token_bindings;
        }, "Bound changed by its code and the token let go");
        await undo(page);
        await storedWhen(page, id, (all) => {
          const bound = all.find((node) => node.name === "Bound")!;
          const fill = (bound.token_bindings as { fill?: string | { value: string } } | undefined)?.fill;
          return paintOf(bound).r === 30 && (fill === "brand" || fill?.value === "brand");
        }, "one undo brings Bound back with its token");
        await redo(page);
        await storedWhen(page, id, (all) => {
          const bound = all.find((node) => node.name === "Bound")!;
          return paintOf(bound).r === 17 && !bound.token_bindings;
        }, "one redo does it again");
        await undo(page);
        await storedWhen(page, id, (all) => paintOf(all.find((node) => node.name === "Bound")!).r === 30, "Bound restored before the next change");

        // The style that lets go is named first too.
        rowIndex = await colorRowIndex(page, "#C80000", "Card", false);
        await colorRow(page, rowIndex).locator(".lh-selection-values-hex").click();
        await colorRow(page, rowIndex).locator(".lh-selection-values-loss").waitFor();
        expect(await colorRow(page, rowIndex).locator(".lh-selection-values-loss").textContent()).toBe("Takes 1 layer off the style Card");
        await colorRow(page, rowIndex).locator("input.lh-colour-code").fill("#FF8800");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => {
          const styled = all.find((node) => node.name === "Styled")!;
          const fill = (styled.surface as { fills?: Array<{ paint: { color: { r: number; g: number; b: number } } }> } | undefined)?.fills?.[0]?.paint.color;
          return !styled.style && fill?.r === 255 && fill.g === 136 && fill.b === 0;
        }, "Styled changed by its code and the style let go");
        await undo(page);
        await storedWhen(page, id, (all) => all.find((node) => node.name === "Styled")!.style === "card", "one undo brings the style back");

        // A colour changed to a token: both reds take it, in one undo step.
        rowIndex = await colorRowIndex(page, "#C80000", null, false);
        await colorRow(page, rowIndex).locator(".lh-selection-values-hex").click();
        await colorRow(page, rowIndex).locator('select[aria-label="Use a token"]').selectOption("accent");
        await storedWhen(page, id, (all) => ["RedOne", "RedTwo"].every((name) => bindingIs(all.find((node) => node.name === name)!, "fill", "accent")), "both reds bound to Accent");
        await undo(page);
        await storedWhen(page, id, (all) => ["RedOne", "RedTwo"].every((name) => !all.find((node) => node.name === name)!.token_bindings), "one undo takes the token off both reds");

        // A text size, one undo step.
        await openSection(page);
        let index = await valueRowIndex(page, "text_size", "16");
        await valueRow(page, "text_size", index).locator(".lh-selection-values-value").click();
        await valueRow(page, "text_size", index).locator('input[aria-label="Font size"]').fill("18");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => ["Body1", "Body2", "Body3"].every((name) => (all.find((node) => node.name === name)!.text as { font_size: number }).font_size === 18), "three sizes changed");
        await undo(page);
        await storedWhen(page, id, (all) => ["Body1", "Body2", "Body3"].every((name) => (all.find((node) => node.name === name)!.text as { font_size: number }).font_size === 16), "one undo brings the size back");

        // A font, one undo step.
        await openSection(page);
        index = await valueRowIndex(page, "font", "Inter Regular");
        await valueRow(page, "font", index).locator(".lh-selection-values-value").click();
        await valueRow(page, "font", index).locator('select[aria-label="Weight"]').selectOption("700");
        await storedWhen(page, id, (all) => ["Head3", "Body1", "Body2", "Small1", "Small2"].every((name) => (all.find((node) => node.name === name)!.text as { font_id: string }).font_id === BOLD), "five fonts changed");
        await undo(page);
        await storedWhen(page, id, (all) => ["Head3", "Body1", "Body2", "Small1", "Small2"].every((name) => (all.find((node) => node.name === name)!.text as { font_id: string }).font_id !== BOLD), "one undo brings the font back");

        // A corner, one undo step.
        await openSection(page);
        index = await valueRowIndex(page, "corner", "8");
        await valueRow(page, "corner", index).locator(".lh-selection-values-value").click();
        await valueRow(page, "corner", index).locator('input[aria-label="Corner radius"]').fill("12");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => {
          const red = (all.find((node) => node.name === "RedOne")!.surface as { corners: { radii: number[] } }).corners.radii;
          return red.every((radius) => radius === 12);
        }, "the corner changed");
        await undo(page);
        await storedWhen(page, id, (all) => (all.find((node) => node.name === "RedOne")!.surface as { corners: { radii: number[] } }).corners.radii.every((radius) => radius === 8), "one undo brings the corner back");

        // A gap, one undo step.
        await openSection(page);
        index = await valueRowIndex(page, "gap", "12");
        await valueRow(page, "gap", index).locator(".lh-selection-values-value").click();
        await valueRow(page, "gap", index).locator('input[aria-label="Gap"]').fill("20");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => (all.find((node) => node.name === "Auto")!.layout as { gap: number }).gap === 20, "the gap changed");
        await undo(page);
        await storedWhen(page, id, (all) => (all.find((node) => node.name === "Auto")!.layout as { gap: number }).gap === 12, "one undo brings the gap back");

        // A padding, one undo step.
        await openSection(page);
        index = await valueRowIndex(page, "padding", "8");
        await valueRow(page, "padding", index).locator(".lh-selection-values-value").click();
        await valueRow(page, "padding", index).locator('input[aria-label="Padding"]').fill("14");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => {
          const padding = (all.find((node) => node.name === "Auto")!.layout as { padding: { top: number; right: number; bottom: number; left: number } }).padding;
          return Object.values(padding).every((side) => side === 14);
        }, "the padding changed");
        await undo(page);
        await storedWhen(page, id, (all) => (all.find((node) => node.name === "Auto")!.layout as { padding: { top: number } }).padding.top === 8, "one undo brings the padding back");

        // The locked, the hidden and the inside of the instance stay as they were, and the message counts them.
        await openSection(page);
        index = await colorRowIndex(page, "#050505", null, false);
        await colorRow(page, index).locator(".lh-selection-values-hex").click();
        await colorRow(page, index).locator("input.lh-colour-code").fill("#010203");
        await page.keyboard.press("Enter");
        await until(() => section(page).locator(".lh-selection-values-status").textContent(), (text) => text?.includes("Changed 1 place in 1 layer. Left out: 1 locked, 1 hidden.") ?? false, "the status counts the locked and the hidden");
        await storedWhen(page, id, (all) => {
          const small = paintOf(all.find((node) => node.name === "Small2")!);
          return small.r === 1 && paintOf(all.find((node) => node.name === "Locked")!).r === 5 && paintOf(all.find((node) => node.name === "Hidden")!).r === 5;
        }, "the grey changed and the locked and hidden stayed");
        await undo(page);
        index = await colorRowIndex(page, "#0000C8", null, false);
        await colorRow(page, index).locator(".lh-selection-values-hex").click();
        await colorRow(page, index).locator("input.lh-colour-code").fill("#010203");
        await page.keyboard.press("Enter");
        await until(() => section(page).locator(".lh-selection-values-status").textContent(), (text) => text?.includes("Changed 1 place in 1 layer. Left out: 1 inside instances.") ?? false, "the status counts the inside of the instance");
        await storedWhen(page, id, (all) => paintOf(all.find((node) => node.name === "BlueOne")!).r === 1 && paintOf(all.find((node) => node.name === "Chip")!).r === 0, "the blue changed and the instance stayed");
        await undo(page);

        // Escape in an open editor changes nothing.
        await openSection(page);
        index = await colorRowIndex(page, "#C80000", null, false);
        await colorRow(page, index).locator(".lh-selection-values-hex").click();
        const code = colorRow(page, index).locator("input.lh-colour-code");
        await code.fill("#123456");
        await page.keyboard.press("Escape");
        await until(() => code.inputValue(), (value) => value === "#C80000", "the code is back after Escape");
        await page.keyboard.press("Tab");
        expect(paintOf(nodeByName((await storedProject(page, id)).document, "RedOne")).r).toBe(200);

        // The whole flow of one colour with the keyboard alone; the focus ends on the changed row.
        await canvasOf(page).focus();
        await page.keyboard.press("ControlOrMeta+a");
        // Some engines tab straight into the section body and skip its summary; either landing is a start.
        await tabUntil(page, "the section", (active) => active.includes("inSection:true"));
        const onSummary = await page.evaluate(() => document.activeElement?.tagName === "SUMMARY");
        if (onSummary && !(await section(page).evaluate((element) => (element as HTMLDetailsElement).open))) await page.keyboard.press("Enter");
        await section(page).locator('li[data-kind="color"]').first().waitFor();
        // The hex stands near the top of the section, so step back to it first; stepping forward
        // runs past the end of the page, where one engine traps the focus.
        await tabUntil(page, "the plain red hex", plainRedHex, 30, true).catch(() => tabUntil(page, "the plain red hex", plainRedHex, 900));
        if (!(await page.evaluate(() => Boolean(document.querySelector('details[data-section="selection-values"] li[data-kind="color"] [data-editor="color"]'))))) await page.keyboard.press("Enter");
        await tabUntil(page, "the colour code", (active) => active.includes("inSection:true") && active.includes("lh-colour-code"));
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("#0000FF");
        await page.keyboard.press("Enter");
        await until(async () => page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null;
          const row = active?.closest<HTMLElement>("li[data-kind]");
          return Boolean(row?.querySelector('[data-editor="color"]') && row.contains(active));
        }), (inside) => inside, "the focus is on the changed row afterwards");
        await shot(page, "keyboard-changed");
        await storedWhen(page, id, (all) => paintOf(all.find((node) => node.name === "RedOne")!).r === 0 && paintOf(all.find((node) => node.name === "RedTwo")!).b === 255, "the keyboard flow changed both reds");

        // After a reload the changed values are still there.
        await page.reload();
        await canvasOf(page).waitFor();
        await selectAll(page);
        await openSection(page);
        expect(await colorRowIndex(page, "#0000FF", null, false)).toBeGreaterThanOrEqual(0);
        await shot(page, "after-reload");
        await context.close();
      } catch (error) {
        throw await withScreen(page!, error);
      }
    })());
});

/** Import on a touch context: the project list waits on an attached, not a visible, sidebar item. */
async function importPhone(page: Page, base: string, file: Buffer): Promise<string> {
  await page.goto(`${base}/projects`);
  await page.getByTestId("library-trash").waitFor({ state: "attached" });
  const dismiss = page.getByRole("button", { name: "Do not show again" });
  if (await dismiss.isVisible().catch(() => false)) await dismiss.click();
  await page.getByLabel(".lhproj archive file").setInputFiles({ name: "file.lhproj", mimeType: "application/octet-stream", buffer: file });
  await page.waitForURL(/\/p\/[^/]+\/design\//);
  await canvasOf(page).waitFor();
  return page.url().match(/\/p\/([^/]+)/)?.[1] ?? "";
}

const INSPECTOR_WORD = { en: "Inspector", pl: "Inspektor" } as const;

async function openSectionLocalized(page: Page, locale: "en" | "pl") {
  const button = page.getByRole("button", { name: INSPECTOR_WORD[locale], exact: true });
  if (await button.isVisible().catch(() => false)) await button.click();
  const details = section(page);
  await details.waitFor();
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator("summary").click();
  await details.locator('li[data-kind="color"]').first().waitFor();
}

/** No visible child of a row runs out of its box or lies over its neighbour, and a colour code keeps a gap before its token name. */
async function checkRows(page: Page, what: string) {
  const problems: string[] = await page.evaluate(() => {
    const found: string[] = [];
    const visible = (element: Element) => { const rect = (element as HTMLElement).getBoundingClientRect(); return rect.width > 0 && rect.height > 0 && (element as HTMLElement).offsetParent !== null; };
    const overlap = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const within = (child: DOMRect, parent: DOMRect) => child.left >= parent.left - 1 && child.top >= parent.top - 1 && child.right <= parent.right + 1 && child.bottom <= parent.bottom + 1;
    for (const row of document.querySelectorAll('details[data-section="selection-values"] li[data-kind]')) {
      const rowRect = (row as HTMLElement).getBoundingClientRect();
      const children = [...row.children].filter(visible);
      for (const child of children) if (!within((child as HTMLElement).getBoundingClientRect(), rowRect)) found.push(`a child of a ${row.getAttribute("data-kind")} row runs out of its box`);
      for (let i = 0; i < children.length; i += 1) for (let j = i + 1; j < children.length; j += 1) if (overlap((children[i] as HTMLElement).getBoundingClientRect(), (children[j] as HTMLElement).getBoundingClientRect())) found.push(`children of a ${row.getAttribute("data-kind")} row lie over each other`);
      const main = row.querySelector(".lh-selection-values-row-main");
      if (main) {
        const mainChildren = [...main.children].filter(visible);
        for (let i = 0; i < mainChildren.length; i += 1) for (let j = i + 1; j < mainChildren.length; j += 1) if (overlap((mainChildren[i] as HTMLElement).getBoundingClientRect(), (mainChildren[j] as HTMLElement).getBoundingClientRect())) found.push(`children of the main line of a ${row.getAttribute("data-kind")} row lie over each other`);
        const hex = row.querySelector(".lh-selection-values-hex");
        const source = row.querySelector(".lh-selection-values-source");
        if (hex && source) {
          const gap = (source as HTMLElement).getBoundingClientRect().left - (hex as HTMLElement).getBoundingClientRect().right;
          if (gap < 4) found.push(`the code and the token name of a colour row stand ${gap.toFixed(1)} px apart`);
        }
      }
    }
    return found;
  });
  expect(problems, `${what}: ${problems.join("; ")}`).toEqual([]);
}

/** Every button of the section is at least 44 by 44, for a finger. */
async function checkTouchTargets(page: Page) {
  const tooSmall: string[] = await page.evaluate(() =>
    [...document.querySelectorAll('details[data-section="selection-values"] button')]
      .filter((button) => { const rect = (button as HTMLElement).getBoundingClientRect(); return rect.width > 0 && rect.height > 0; })
      .filter((button) => { const rect = (button as HTMLElement).getBoundingClientRect(); return rect.width < 44 || rect.height < 44; })
      .map((button) => `${button.className} ${(button as HTMLElement).getBoundingClientRect().width}x${(button as HTMLElement).getBoundingClientRect().height}`),
  );
  expect(tooSmall, `buttons under 44 px: ${tooSmall.join(", ")}`).toEqual([]);
}

describe("0.4.10 In the selection, the look", () => {
  it("closed, open, a colour editor, a number editor and the message, at 1440 x 900 in the light theme", T, () =>
    (async () => {
      let page: Page | undefined;
      try {
        const context = await app.context({ colorScheme: "light" });
        page = await context.newPage();
        await page.setViewportSize({ width: 1440, height: 900 });
        const id = await importFile(page, app.base, await pack(design()));
        await selectAll(page);
        await shot(page, "selection-values-closed");
        await openSection(page);
        await checkRows(page, "open section");
        await shot(page, "selection-values-open");
        const colourIndex = await colorRowIndex(page, "#C80000", null, false);
        await colorRow(page, colourIndex).locator(".lh-selection-values-hex").click();
        await colorRow(page, colourIndex).locator("input.lh-colour-code").waitFor();
        await shot(page, "selection-values-colour-editor");
        await openSection(page);
        const gapIndex = await valueRowIndex(page, "gap", "12");
        await valueRow(page, "gap", gapIndex).locator(".lh-selection-values-value").click();
        await valueRow(page, "gap", gapIndex).locator('input[aria-label="Gap"]').waitFor();
        await shot(page, "selection-values-number-editor");
        await valueRow(page, "gap", gapIndex).locator('input[aria-label="Gap"]').fill("20");
        await page.keyboard.press("Enter");
        await until(() => section(page).locator(".lh-selection-values-status").textContent(), (text) => text?.includes("Changed 1 place in 1 layer.") ?? false, "the message after the gap change");
        await shot(page, "selection-values-message");
        await context.close();
      } catch (error) {
        throw await withScreen(page!, error);
      }
    })());

  it("no row runs out of its box, at every width, theme and language, with a token name of 60 letters", { timeout: 900_000 }, () =>
    (async () => {
      const longToken = design();
      longToken.tokens[0]!.name = "A".repeat(60);
      for (const width of [1440, 1024, 390]) {
        for (const locale of ["en", "pl"] as const) {
          for (const theme of ["light", "dark"] as const) {
            let page: Page | undefined;
            let context: Awaited<ReturnType<typeof app.context>> | undefined;
            try {
              context = await app.context({ colorScheme: theme, hasTouch: width === 390 });
              page = await context.newPage();
              await page.setViewportSize({ width, height: width === 1440 ? 900 : width === 1024 ? 768 : 844 });
              const id = width === 1440 ? await importFile(page, app.base, await pack(longToken)) : await importPhone(page, app.base, await pack(longToken));
              await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
              await page.goto(`${app.base}/p/${id}/design/page-1`);
              await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
              await selectAll(page);
              await openSectionLocalized(page, locale);
              await checkRows(page, `${width} ${locale} ${theme}`);
              expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
              if (width === 390) await checkTouchTargets(page);
              await shot(page, `selection-values-look-${width}-${locale}-${theme}`);
              await context.close();
              context = undefined;
            } catch (error) {
              throw await withScreen(page!, error);
            } finally {
              await context?.close();
            }
          }
        }
      }
    })());
});

describe("0.4.10 In the selection, with a text style", () => {
  it("the reset and the selection sections stand together, and a change shows as a difference", T, () =>
    (async () => {
      let page: Page | undefined;
      try {
        const context = await app.context();
        page = await context.newPage();
        const document = documentOf("Both sections", [[
          layer("frame", "Home", [0, 0, 720, 480], { rgb: [255, 255, 255] }),
          layer("text", "Hello", [40, 40, 400, 40], {
            inside: "Home", rgb: [10, 10, 10], token_bindings: { typography: parseId("heading") },
            text: { characters: "Hello world", font_size: 20, font_id: BOLD, runs: [{ start: 0, end: 5, font_size: 28 }] },
          }),
          layer("rect", "Red", [40, 120, 160, 100], { inside: "Home", rgb: [220, 30, 30] }),
        ]], [], [{ id: parseId("heading"), name: "Heading", kind: { kind: "typography" }, alias: null, value: { font_family: "Inter", font_size: 20, line_height: 24, font_weight: 700, letter_spacing: 0 } } as Token]);
        const id = await importFile(page, app.base, await pack(document));
        await select(page, "Hello");
        const reset = page.locator(".lh-text-reset");
        const line = page.getByRole("button", { name: /1 difference over the text style/ });
        await line.waitFor();
        await openSection(page);
        // The two sections stand in the panel without covering each other.
        const [resetRect, sectionRect] = await page.evaluate(() => {
          const resetRect = document.querySelector(".lh-text-reset")!.getBoundingClientRect();
          const sectionRect = document.querySelector('details[data-section="selection-values"]')!.getBoundingClientRect();
          return [{ left: resetRect.left, top: resetRect.top, right: resetRect.right, bottom: resetRect.bottom }, { left: sectionRect.left, top: sectionRect.top, right: sectionRect.right, bottom: sectionRect.bottom }];
        });
        expect(Math.min(resetRect.right, sectionRect.right) - Math.max(resetRect.left, sectionRect.left) > 1 && Math.min(resetRect.bottom, sectionRect.bottom) - Math.max(resetRect.top, sectionRect.top) > 1, "the two sections overlap").toBe(false);
        // The opacity of the fill is read whole beside the buttons of its row.
        expect(await page.locator(".lh-colour-opacity input").evaluateAll((inputs) => (inputs as HTMLInputElement[]).filter((input) => input.scrollWidth > input.clientWidth).map((input) => input.value)), "opacities that are cut").toEqual([]);
        await shot(page, "both-sections");
        // Change the part's size in the selection: 28 becomes 32, and the reset list says so.
        const index = await valueRowIndex(page, "text_size", "28");
        expect(index).toBeGreaterThanOrEqual(0);
        await valueRow(page, "text_size", index).locator(".lh-selection-values-value").click();
        await valueRow(page, "text_size", index).locator('input[aria-label="Font size"]').fill("32");
        await page.keyboard.press("Enter");
        await storedWhen(page, id, (all) => ((all.find((node) => node.name === "Hello")!.text as { runs?: Array<{ font_size?: number }> }).runs?.[0]?.font_size ?? 0) === 32, "the part's size changed in the selection");
        await line.click();
        await reset.locator(".lh-text-reset-list").waitFor();
        expect(await reset.locator(".lh-text-reset-list").innerText()).toContain("32");
        expect(await reset.locator(".lh-text-reset-list").innerText()).toContain("20");
        await reset.getByRole("button", { name: "Reset to text style" }).waitFor();
        await context.close();
      } catch (error) {
        throw await withScreen(page!, error);
      }
    })());
});
