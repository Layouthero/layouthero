/**
 * @vitest-environment node
 *
 * 0.3.6 "Layers inside": an instance's fill, shadow, style and picture, flat and nested, by hand
 * and without an agent, in the built app. The canvas, Play and the exported page show the changes,
 * a reload keeps them, a reset brings the component back, and a lock switches the section off.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { PINNED_FONT_ID, parseId, sha256Hex, type Component, type Document, type Node } from "@layouthero/core";
import { measurePage } from "../test/pageConditions.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, coloursOf, cutOffByNextPage, downloadOf, importFile, nodesOf, pack, saved, select, startRealApp, storedJson, storedJsonWhen, until, withScreen, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(await page.getByText(/^Canvas warnings/).allInnerTexts()).toEqual([]);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

const shot = async (page: Page, name: string) => {
  if (process.env.F10_SHOTS) await page.screenshot({ path: path.join(process.env.F10_SHOTS, `${name}.png`) });
};

type Rgb = [number, number, number];
const RED: Rgb = [210, 20, 30];
const GREEN: Rgb = [10, 160, 60];
const BLUE: Rgb = [20, 40, 200];
const WHITE: Rgb = [255, 255, 255];

import { deflateSync } from "node:zlib";

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
  return table;
})();
const crc32 = (data: Buffer) => { let c = 0xffffffff; for (const byte of data) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** A 2x2 solid-colour PNG, in the shape pack() reads. */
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
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const scanline = Buffer.concat([Buffer.from([0]), Buffer.from([...rgb, ...rgb])]);
  const idat = deflateSync(Buffer.concat([scanline, scanline]));
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0)),
  ]));
}

const chip: Component = {
  id: parseId("chip"),
  name: "Chip",
  root_node_id: parseId("chip-root"),
  nodes: [
    layer("rect", "chip-root", [0, 0, 120, 40], { rgb: RED }),
    layer("text", "chip-label", [10, 10, 80, 20], { inside: "chip-root", rgb: WHITE, ...words("Chip", 14) }),
  ],
  overrides_whitelist: ["chip-root.paint"],
};
chip.nodes[0]!.children.push(parseId("chip-label"));

async function open(page: Page): Promise<{ id: string; greenSha: string }> {
  const images = [picture(RED), picture(GREEN)];
  const [redSha, greenSha] = (await Promise.all(images.map((bytes) => sha256Hex(bytes)))) as [string, string];
  const document: Document = documentOf("Look", [[
    layer("frame", "Stage", [0, 0, 390, 700], { rgb: WHITE }),
    layer("frame", "Card", [20, 20, 350, 300], { inside: "Stage", rgb: WHITE }),
    layer("rect", "box", [20, 20, 240, 80], { inside: "Card", rgb: BLUE }),
    layer("text", "label", [20, 120, 200, 30], { inside: "Card", rgb: WHITE, ...words("Hello", 20) }),
    layer("image", "pic", [20, 170, 80, 80], { inside: "Card", asset_ref: redSha }),
    layer("instance", "inner", [20, 270, 120, 40], { inside: "Card", component_ref: parseId("chip") }),
  ]], [chip]);
  document.manifest.pages[0]!.prototype = { start_frame_id: parseId("Stage"), links: [] };
  document.styles = [
    { id: parseId("brand"), name: "Brand", kind: "appearance", fills: [{ id: "sf", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 10, g: 160, b: 60, a: 255 } } }] },
    { id: parseId("glow"), name: "Glow", kind: "effects", shadows: [{ id: "sh", visible: true, kind: "outer", offset_x: 0, offset_y: 6, blur: 12, spread: 0, color: { r: 0, g: 0, b: 0, a: 96 } }] },
  ];
  return { id: await importFile(page, app.base, await pack(document, images)), greenSha };
}

const fit = async (page: Page) => {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+1");
};
const instanceNode = (document: StoredDocument) => nodesOf(document).find((node) => node.kind === "instance" && node.name === "Card Instance")!;
const selectInstance = async (page: Page) => {
  await page.getByRole("tab", { name: "Layers", exact: true }).click();
  await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card Instance/ }).click();
};
const overridesOf = (document: StoredDocument) => instanceNode(document).overrides as Record<string, unknown>;
const templateId = (document: StoredDocument, name: string) =>
  (document.components.find((item) => item.name === "Card") as unknown as { nodes: Array<{ name: string; id: string }> }).nodes.find((item) => item.name === name)!.id;

/** The shell must never scroll: the window, the shell and the body stand at 0 after every action. */
const noShellScroll = async (page: Page, what: string) => {
  const state = await page.evaluate(() => ({
    window: document.scrollingElement?.scrollTop ?? -1,
    shell: document.querySelector(".lh-shell")?.scrollTop ?? -1,
    body: document.querySelector(".lh-body")?.scrollTop ?? -1,
  }));
  expect(state, `the shell scrolled after ${what}: ${JSON.stringify(state)}`).toEqual({ window: 0, shell: 0, body: 0 });
};

const shows = async (page: Page, at: [number, number], colour: Rgb, what: string) => {
  await until(async () => (await coloursAt(page, [at]).catch(() => [[0, 0, 0]]))[0]!, (now) => close(now, colour, 8), what);
};
/** The box's centre in document coordinates, on a frame (the source or an instance). */
const boxCentre = async (page: Page, id: string, name: string): Promise<[number, number]> => {
  const geometry = nodesOf((await storedJson(page, id)).document).find((node) => node.name === name)!.geometry;
  return [geometry.x + 140, geometry.y + 60];
};

describe("own look on an instance", () => {
  it("changes a fill, a shadow, a style and a picture, flat and nested, and it stays", T, () =>
    inContext(async (page) => {
      const { id, greenSha } = await open(page);
      await fit(page);
      await noShellScroll(page, "fit");
      await shows(page, await boxCentre(page, id, "Card"), BLUE, "the component's fill first");
      await noShellScroll(page, "first canvas check");

      // The component is made from the frame on the page.
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name !== "inner").length === 1, "an instance");
      await fit(page);
      await selectInstance(page);
      await noShellScroll(page, "selecting the instance");

      // Fill: add one and colour it green.
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^box/ }).click();
      await page.getByRole("button", { name: "Add fill" }).first().click();
      const fillColour = page.getByRole("textbox", { name: "Fill 1: color" });
      await fillColour.fill("#0AA040");
      await fillColour.blur();
      await noShellScroll(page, "colouring the fill");
      const afterFill = await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".surface.fills")), "a fill value");
      expect(overridesOf(afterFill)[`${templateId(afterFill, "box")}.surface.fills`]).toBeTruthy();
      await shows(page, await boxCentre(page, id, "Card Instance"), GREEN, "the fill on the canvas");
      await shot(page, "1-fill");

      // Shadow: add one.
      await page.getByRole("button", { name: "Add outer shadow" }).click();
      await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".surface.shadows")), "a shadow value");
      await noShellScroll(page, "adding a shadow");

      // Style: take the saved appearance style.
      await page.getByLabel("Style", { exact: true }).selectOption("brand");
      await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".style")), "a style value");
      await noShellScroll(page, "choosing a style");

      // Picture: choose a file; the asset and the value go in one step.
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^pic/ }).click();
      await page.getByTestId("instance-replace-picture-input").setInputFiles({ name: "green.png", mimeType: "image/png", buffer: Buffer.from(picture(GREEN)) });
      await storedJsonWhen(page, id, (all, document) => Object.values(instanceNode(document).overrides).includes(greenSha), "a picture value");
      await page.keyboard.press("Control+z");
      await storedJsonWhen(page, id, (all, document) => !Object.values(instanceNode(document).overrides).includes(greenSha), "one undo takes the picture value back");
      await noShellScroll(page, "replacing and undoing the picture");

      // Nested: open the inner instance and change its fill.
      const treeText = await page.getByTestId("instance-look-tree").innerText();
      if (!treeText.includes("chip-root")) throw new Error(`nested rows missing:\n${treeText}`);
      const chipRow = page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^chip-root/ });
      await chipRow.click();
      await page.getByRole("button", { name: "Add fill" }).first().click();
      const chipColour = page.getByRole("textbox", { name: "Fill 1: color" });
      await chipColour.fill("#1428C8");
      await chipColour.blur();
      await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.includes("/") && key.endsWith(".surface.fills")), "a nested fill value");
      await noShellScroll(page, "colouring the nested fill");
      await shot(page, "2-nested");

      // Text with a style takes an own fill.
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^label/ }).click();
      await page.getByLabel("Style", { exact: true }).selectOption("brand");
      await page.getByRole("button", { name: "Add fill" }).first().click();
      await storedJsonWhen(page, id, (all, document) => {
        const keys = Object.keys(instanceNode(document).overrides);
        return keys.some((key) => key.endsWith(".style")) && keys.some((key) => key.endsWith(".surface.fills"));
      }, "a text with a style and an own fill");

      // Reload keeps it all.
      await saved(page);
      await page.reload();
      await canvasOf(page).waitFor();
      await fit(page);
      await selectInstance(page);
      await noShellScroll(page, "selecting the instance after reload");
      const kept = (await storedJson(page, id)).document;
      expect(Object.keys(overridesOf(kept)).length).toBeGreaterThan(0);

      // Reset the fill layer: the component comes back.
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^box/ }).click();
      await page.getByRole("button", { name: "Reset layer" }).click();
      await storedJsonWhen(page, id, (all, document) => !Object.keys(instanceNode(document).overrides).some((key) => key.startsWith(`${templateId(document, "box")}.`)), "box reset");
      await noShellScroll(page, "resetting the box");
      await fit(page);
      await shows(page, await boxCentre(page, id, "Card Instance"), BLUE, "the component's fill again");
    }));

  it("keyboard navigation in the tree does not scroll the shell", T, () =>
    inContext(async (page) => {
      const { id } = await open(page);
      await fit(page);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
      await selectInstance(page);
      await page.getByTestId("instance-look-tree").click();
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
      await noShellScroll(page, "five ArrowDown moves");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowUp");
      await noShellScroll(page, "ArrowUp moves");
      await page.keyboard.press("End");
      await noShellScroll(page, "End");
      await page.keyboard.press("Home");
      await noShellScroll(page, "Home");
    }));

  it("every control of the panel has a visible label or heading above or beside it, not cut", T, () =>
    inContext(async (page) => {
      const { id } = await open(page);
      await fit(page);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
      await selectInstance(page);
      await page.locator('[data-testid="instance-look-tree"]').getByRole("treeitem", { name: /^box/ }).click();
      const failures = await page.evaluate(async () => {
        const layer = document.querySelector('[data-testid="instance-look-layer"]') as HTMLElement;
        const problems: string[] = [];
        const inView = (r: DOMRect) => r.width > 0 && r.height > 0 && r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1;
        const labelFor = (el: HTMLElement): HTMLElement | null => {
          if (el.id) { const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (lab) return lab as HTMLElement; }
          const wrap = el.closest("label"); if (wrap) return wrap as HTMLElement;
          const group = el.closest("[data-group], .lh-inspector-section");
          return group?.querySelector("h3") ?? null;
        };
        const controls = [...layer.querySelectorAll<HTMLElement>("input, select, button")].filter((el) => !el.hasAttribute("hidden") && el.type !== "hidden");
        for (const el of controls) {
          el.scrollIntoView({ block: "center" });
          await new Promise((resolve) => setTimeout(resolve, 40));
          const rect = el.getBoundingClientRect();
          const name = el.getAttribute("aria-label") || (el as HTMLInputElement).value || el.textContent?.trim() || el.tagName;
          if (!inView(rect)) { problems.push(`control ${name} is cut: ${JSON.stringify(rect)}`); continue; }
          if (el.getAttribute("aria-label") || (el.textContent?.trim().length ?? 0) > 0) continue;
          const label = labelFor(el);
          if (!label) { problems.push(`control ${name} has no label or heading`); continue; }
          const lr = label.getBoundingClientRect();
          const above = lr.bottom <= rect.top + rect.height / 2;
          const beside = lr.top < rect.bottom && lr.bottom > rect.top;
          if (!inView(lr) || (!above && !beside)) problems.push(`label for ${name} is cut or misplaced: ${JSON.stringify(lr)} control ${JSON.stringify(rect)}`);
        }
        return problems;
      });
      expect(failures).toEqual([]);
    }));

  it("a lock switches the section off and keeps the old value; the export and Play show the change", T, () =>
    inContext(async (page) => {
      const { id } = await open(page);
      await fit(page);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");

      // Give the instance its own fill first.
      await selectInstance(page);
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^box/ }).click();
      await page.getByRole("button", { name: "Add fill" }).first().click();
      const fillColour = page.getByRole("textbox", { name: "Fill 1: color" });
      await fillColour.fill("#0AA040");
      await fillColour.blur();
      await storedJsonWhen(page, id, (all, document) => Object.keys(instanceNode(document).overrides).some((key) => key.endsWith(".surface.fills")), "a fill value");

      // On the source, Fill may not change.
      await select(page, "box");
      const mayChange = page.getByTestId("instance-may-change");
      await mayChange.waitFor();
      await mayChange.getByRole("checkbox", { name: "Fill" }).uncheck();
      const locked = await storedJsonWhen(page, id, (_, document) => (document.components.find((item) => item.name === "Card") as unknown as { locked_overrides?: string[] }).locked_overrides?.some((key) => key.endsWith(".surface.fills")) ?? false, "the lock");
      expect((locked.components.find((item) => item.name === "Card") as unknown as { locked_overrides: string[] }).locked_overrides).toContain(`${templateId(locked, "box")}.surface.fills`);

      // The section is off on the instance, and the old value stays.
      await selectInstance(page);
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^box/ }).click();
      await page.getByText("The component does not allow this.").first().waitFor();
      expect(await page.getByRole("button", { name: "Add fill" }).first().isDisabled()).toBe(true);
      await shows(page, await boxCentre(page, id, "Card Instance"), GREEN, "the kept fill");
      await shot(page, "3-locked");

      // Play shows the same.
      await saved(page);
      await page.getByTestId("open-prototype-preview").click();
      const frame = page.getByTestId("play-frame-img").first();
      await frame.waitFor();
      const geometry = nodesOf((await storedJson(page, id)).document).find((node) => node.name === "Card Instance")!.geometry;
      const box = await frame.boundingBox();
      if (!box) throw new Error("no play frame box");
      const scale = box.width / 390;
      const seen = await until(async () => (await coloursOf(page, await frame.screenshot(), [[Math.round((geometry.x + 140) * scale), Math.round((geometry.y + 60) * scale)]]))[0]!, (now) => close(now, GREEN, 12), "the fill in Play");
      expect(seen).toBeTruthy();
      await page.keyboard.press("Escape");
      await canvasOf(page).waitFor();

      // The exported page carries the fill.
      const exported = await downloadOf(page, async () => {
        await page.goto(`${app.base}/p/${id}/deliver`);
        await page.getByText(/^Single files/).click();
        await page.getByRole("button", { name: /Download .*\.html/ }).first().click();
      });
      expect(exported.bytes.toString("utf8")).toMatch(/10,\s*160,\s*64|#0aa040/i);
    }));

  it("changes the main layer of a new component: a fill, a stroke and a shadow, with reset, push and a lock", T, () =>
    inContext(async (page) => {
      const { id } = await open(page);
      await fit(page);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
      await fit(page);
      await selectInstance(page);
      const mainRow = page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^Card/ });
      const held = (document: StoredDocument) => Object.keys(overridesOf(document)).sort();
      const corner = async (name: string): Promise<[number, number]> => {
        const { x, y } = nodesOf((await storedJson(page, id)).document).find((node) => node.name === name)!.geometry;
        return [x + 8, y + 8];
      };
      const colourFill = async (hex: string, what: string) => {
        await page.getByRole("button", { name: "Add fill" }).first().click();
        const colour = page.getByRole("textbox", { name: "Fill 1: color" });
        await colour.fill(hex);
        await colour.blur();
        await storedJsonWhen(page, id, (_, document) => held(document).includes("surface.fills"), what);
      };

      // Every list of the main layer may be changed, and the canvas follows.
      await mainRow.click();
      expect(await page.getByText("The component does not allow this.").count()).toBe(0);
      await colourFill("#0AA040", "the fill of the main layer");
      await shows(page, await corner("Card Instance"), GREEN, "the main layer in its own colour");
      await page.getByText("Changed on this instance: Fill of Card.").first().waitFor();
      await page.getByRole("button", { name: "Add stroke" }).first().click();
      await page.getByRole("button", { name: "Add outer shadow" }).click();
      await storedJsonWhen(page, id, (_, document) => held(document).join() === "surface.fills,surface.shadows,surface.strokes", "three own values on the main layer");
      expect(await mainRow.getAttribute("aria-label")).toMatch(/, changed$/);
      await fit(page);
      await shot(page, "4-main-layer");

      // Reset gives the component back.
      await page.getByRole("button", { name: "Reset layer" }).click();
      await storedJsonWhen(page, id, (_, document) => held(document).length === 0, "the main layer reset");
      await shows(page, await corner("Card Instance"), WHITE, "the main layer as in the component");

      // Push takes the value to the component, so its source shows it too.
      await colourFill("#1428C8", "the second fill of the main layer");
      await page.getByRole("button", { name: "Push Fill" }).first().click();
      expect(await page.getByTestId("inst-push-values").innerText()).toMatch(/^Fill of Card\s*$/);
      await page.getByTestId("inst-push-confirm").click();
      await storedJsonWhen(page, id, (_, document) => held(document).length === 0, "the value pushed");
      await shows(page, await corner("Card"), BLUE, "the source with the pushed fill");
      await shows(page, await corner("Card Instance"), BLUE, "the instance after the push");

      // A lock on the main layer keeps the present value and refuses a new one.
      const inherited = page.getByRole("textbox", { name: "Fill 1: color" });
      await inherited.fill("#0AA040");
      await inherited.blur();
      await storedJsonWhen(page, id, (_, document) => held(document).includes("surface.fills"), "the third fill of the main layer");
      await shows(page, await corner("Card Instance"), GREEN, "the pushed fill with another colour");
      await select(page, "Card");
      const fill = page.getByTestId("instance-may-change").getByRole("checkbox", { name: "Fill" });
      expect(await fill.isChecked()).toBe(true);
      await fill.uncheck();
      await storedJsonWhen(page, id, (_, document) => (document.components.find((item) => item.name === "Card") as unknown as { locked_overrides?: string[] }).locked_overrides?.some((key) => key.endsWith("surface.fills")) === true, "the lock");
      await selectInstance(page);
      await mainRow.click();
      await page.getByText("The component does not allow this.").first().waitFor();
      expect(await page.getByRole("button", { name: "Add fill" }).first().isDisabled()).toBe(true);
      expect(await page.getByRole("button", { name: "Add stroke" }).first().isDisabled()).toBe(false);
      await fit(page);
      await shot(page, "5-main-layer-locked");
      await shows(page, await corner("Card Instance"), GREEN, "the kept fill of the main layer");
    }));

  it("changes size, alignment, line height and letter spacing of a text in a new component", T, () =>
    inContext(async (page) => {
      const { id } = await open(page);
      await fit(page);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card,/ }).click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: "Create component" }).click();
      await storedJsonWhen(page, id, (_, document) => (document.components as unknown as Array<{ name: string }>).some((item) => item.name === "Card"), "the component");
      await page.getByRole("tab", { name: "Library", exact: true }).click();
      await page.getByTestId("library-section").selectOption("components");
      await page.getByTestId("component-library-list").getByRole("button", { name: /^Card\b/ }).first().click();
      await page.getByRole("button", { name: "Insert on the canvas" }).click();
      await storedJsonWhen(page, id, (all) => all.filter((node) => node.kind === "instance" && node.name === "Card Instance").length === 1, "an instance");
      await selectInstance(page);
      const look = page.getByTestId("instance-look");
      const row = page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^label/ });
      await row.click();
      const has = (suffix: string, value: unknown) => storedJsonWhen(page, id, (_, document) => overridesOf(document)[`${templateId(document, "label")}.${suffix}`] === value, `${suffix} on the instance`);
      for (const [name, suffix, value] of [["Size", "text.font_size", 28], ["Line height", "text.line_height", 40], ["Letter spacing", "text.letter_spacing", 3]] as const) {
        const field = look.getByLabel(name, { exact: true });
        await field.fill(String(value));
        await field.press("Enter");
        await has(suffix, value);
      }
      await look.getByLabel("Alignment", { exact: true }).selectOption("center");
      await has("text.align", "center");
      await fit(page);
      await shot(page, "6-text-size");

      // Off on the source: the fields stop, the values stay, and nothing raw is said.
      await select(page, "label");
      const may = page.getByTestId("instance-may-change").getByRole("checkbox", { name: "Text size and spacing" });
      expect(await may.isChecked()).toBe(true);
      await may.uncheck();
      await storedJsonWhen(page, id, (_, document) => ((document.components.find((item) => item.name === "Card") as unknown as { locked_overrides?: string[] }).locked_overrides ?? []).length === 5, "five locks: the four values and the language of the letters");
      await selectInstance(page);
      await row.click();
      expect(await look.getByLabel("Size", { exact: true }).isDisabled()).toBe(true);
      expect(await look.getByLabel("Size", { exact: true }).inputValue()).toBe("28");
      // Latin letters take no language, so no choice of one is shown.
      expect(await look.getByLabel("Language of the letters").count()).toBe(0);
      expect(await look.getByLabel("Text", { exact: true }).isDisabled()).toBe(false);
      expect(await page.locator("body").innerText()).not.toMatch(/overrides_whitelist|override key/);
    }));

  it("a component from an older file allows them after one choice on its source", T, () =>
    inContext(async (page) => {
      const { id } = await open(page);
      const look = page.getByTestId("instance-look");
      await select(page, "inner");
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^chip-label/ }).click();
      expect(await look.getByLabel("Size", { exact: true }).isDisabled()).toBe(true);
      await look.getByText("The component does not allow this.").first().waitFor();
      await page.getByTestId("edit-component").click();
      await page.getByRole("tree", { name: "Layers", exact: true }).getByRole("treeitem", { name: /^chip-label/ }).first().click();
      await page.getByTestId("instance-may-change").getByRole("checkbox", { name: "Text size and spacing" }).check();
      await select(page, "inner");
      await page.getByTestId("instance-look-tree").getByRole("treeitem", { name: /^chip-label/ }).click();
      const size = look.getByLabel("Size", { exact: true });
      await size.fill("22");
      await size.press("Enter");
      await storedJsonWhen(page, id, (all) => all.some((node) => node.name === "inner" && (node.overrides as Record<string, unknown>)["chip-label.text.font_size"] === 22), "the size on the instance");
    }));
});
