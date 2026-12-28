/**
 * @vitest-environment node
 *
 * Control states in Preview, by hand: a form of real looks (fill, stroke, label, icon, shadow), a
 * card with a button in it twice, a link, a disabled button, a button that carries a prototype link
 * and one that opens an overlay with controls. Mouse over, down, up, out; Tab through all, Space
 * held and let go; a tap with no hover left behind; disabled skipped; the overlay opened and
 * closed; back in the history gives the frame at rest. The colour of a pixel in the control and
 * one beside it is checked for every state, and the saved project has not changed.
 *
 * Pictures at 1440 and 390, light and dark, English and Polish, one for each state. With
 * `LH_CONTROL_STATES_PLAY_WRITE=1` they are written to
 * docs/production-plan/evidence/038-control-states-play.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import { parseId, type Component, type Document, type Node } from "@layouthero/core";
import { close, coloursOf, cutOffByNextPage, importFile, pack, saved, startRealApp, storedJson, until, withScreen, type RealApp } from "../test/realApp.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

const OUT = process.env.LH_CONTROL_STATES_PLAY_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/038-control-states-play") : null;
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: path.join(OUT, `${name}.png`) });
};

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
async function inContext(run: (page: Page) => Promise<void>, options: Parameters<RealApp["context"]>[0] = {}): Promise<void> {
  const context = await app.context(options);
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    await run(page);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}

type Rgb = [number, number, number];
/** The fill of each look, and the stroke that goes with it. */
const LOOKS: Record<string, { fill: Rgb; stroke: Rgb; shadow?: boolean }> = {
  Default: { fill: [37, 99, 235], stroke: [23, 37, 84] },
  Hover: { fill: [29, 78, 216], stroke: [255, 255, 255], shadow: true },
  Focus: { fill: [16, 185, 129], stroke: [250, 204, 21] },
  Down: { fill: [23, 37, 84], stroke: [23, 37, 84] },
  Off: { fill: [203, 213, 225], stroke: [148, 163, 184] },
};
const LINK_LOOKS: Record<string, { fill: Rgb; stroke: Rgb }> = {
  Default: { fill: [255, 255, 255], stroke: [37, 99, 235] },
  Hover: { fill: [219, 234, 254], stroke: [37, 99, 235] },
  Down: { fill: [191, 219, 254], stroke: [23, 37, 84] },
};

const strokeLayer = (rgb: Rgb, width: number) => ({
  id: "s1", visible: true, thickness: width, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
});
const shadow = { id: "sh1", visible: true, kind: "outer" as const, blur: 8, spread: 0, offset_x: 0, offset_y: 4, color: { r: 15, g: 23, b: 42, a: 90 } };

/** A button member: a filled frame with a stroke, a label and an icon. */
function buttonMember(value: string): Component {
  const look = LOOKS[value]!;
  const root = layer("frame", `${value}-root`, [0, 0, 200, 56], { rgb: look.fill, surface: { strokes: [strokeLayer(look.stroke, 2)], ...(look.shadow ? { shadows: [shadow] } : {}) } });
  root.children = [parseId(`${value}-label`), parseId(`${value}-icon`)];
  const label = layer("text", `${value}-label`, [40, 18, 120, 20], { inside: `${value}-root`, rgb: [255, 255, 255], ...words("Continue", 14) });
  const icon = layer("rect", `${value}-icon`, [16, 20, 12, 12], { inside: `${value}-root`, rgb: [255, 255, 255] });
  return {
    id: parseId(`btn-${value.toLowerCase()}`),
    name: `Button/${value}`,
    root_node_id: parseId(`${value}-root`),
    nodes: [root, label, icon],
    overrides_whitelist: [`${value}-label.text.characters`],
  };
}

/** The words each look of a button shows: a person reads the same word in every state. */
const buttonWords = (word: string) =>
  Object.fromEntries(["Default", "Hover", "Focus", "Down", "Off"].map((value) => [`${value}-label.text.characters`, word]));

function linkMember(value: string): Component {
  const look = LINK_LOOKS[value]!;
  const root = layer("frame", `${value}-link-root`, [0, 0, 160, 40], { rgb: look.fill, surface: { strokes: [strokeLayer(look.stroke, 2)] }, semantic_role: "link" });
  root.children = [parseId(`${value}-link-label`)];
  const label = layer("text", `${value}-link-label`, [16, 11, 120, 18], { inside: `${value}-link-root`, rgb: [37, 99, 235], ...words("Help", 14) });
  return {
    id: parseId(`lnk-${value.toLowerCase()}`),
    name: `Link/${value}`,
    root_node_id: parseId(`${value}-link-root`),
    nodes: [root, label],
    overrides_whitelist: [`${value}-link-label.text.characters`],
  };
}

/** The words each look of a link shows. */
const linkWords = (word: string) =>
  Object.fromEntries(["Default", "Hover", "Down"].map((value) => [`${value}-link-label.text.characters`, word]));

/** A card with a button in it: the button is a control of its own, inside the card. */
function cardComponent(): Component {
  const root = layer("frame", "card-root", [0, 0, 260, 130], { rgb: [255, 255, 255] });
  root.children = [parseId("card-title"), parseId("card-button")];
  const title = layer("text", "card-title", [16, 14, 160, 20], { inside: "card-root", ...words("Card", 14) });
  const buttonInstance = layer("instance", "card-button", [16, 52, 200, 56], { inside: "card-root", component_ref: parseId("btn-default") });
  return {
    id: parseId("card"),
    name: "Card",
    root_node_id: parseId("card-root"),
    nodes: [root, title, buttonInstance],
    overrides_whitelist: [],
  };
}

const instance = (name: string, box: [number, number, number, number], component: string, inside: string, extra: Partial<Node> = {}): Node =>
  layer("instance", name, box, { inside, component_ref: parseId(component), ...extra });

/** A card with two buttons and a title of its own: the page instance renames the title. */
function pairCardComponent(): Component {
  const root = layer("frame", "pair-root", [0, 0, 440, 130], { rgb: [255, 255, 255] });
  root.children = [parseId("pair-title"), parseId("pair-first"), parseId("pair-second")];
  const title = layer("text", "pair-title", [16, 14, 200, 20], { inside: "pair-root", rgb: [15, 23, 42], ...words("Pair", 14) });
  const first = layer("instance", "pair-first", [16, 52, 200, 56], { inside: "pair-root", component_ref: parseId("btn-default") });
  const second = layer("instance", "pair-second", [224, 52, 200, 56], { inside: "pair-root", component_ref: parseId("btn-default") });
  return {
    id: parseId("pair-card"),
    name: "Pair card",
    root_node_id: parseId("pair-root"),
    nodes: [root, title, first, second],
    overrides_whitelist: ["pair-title.text.characters"],
  };
}

/** A wrapper that holds a card: the button in it stands two deep. */
function wrapperComponent(): Component {
  const root = layer("frame", "wrapper-root", [0, 0, 480, 200], { rgb: [248, 250, 252] });
  root.children = [parseId("wrapper-card")];
  const card = layer("instance", "wrapper-card", [16, 16, 260, 130], { inside: "wrapper-root", component_ref: parseId("card") });
  return {
    id: parseId("wrapper"),
    name: "Wrapper",
    root_node_id: parseId("wrapper-root"),
    nodes: [root, card],
    overrides_whitelist: [],
  };
}

function fixture(): Document {
  const buttonValues = ["Default", "Hover", "Focus", "Down", "Off"];
  const linkValues = ["Default", "Hover", "Down"];
  const components = [...buttonValues.map(buttonMember), ...linkValues.map(linkMember), cardComponent(), pairCardComponent(), wrapperComponent()];
  const document = documentOf("States in Preview", [
    [
      layer("frame", "Form", [0, 0, 1200, 800], { rgb: [248, 250, 252] }),
      instance("Submit", [40, 40, 200, 56], "btn-default", "Form", { overrides: buttonWords("Submit") }),
      instance("Cancel", [280, 40, 200, 56], "btn-default", "Form", { overrides: buttonWords("Cancel") }),
      instance("Help", [520, 40, 160, 40], "lnk-default", "Form", { overrides: linkWords("Help") }),
      instance("Archived", [720, 40, 200, 56], "btn-off", "Form", { overrides: buttonWords("Archived") }),
      instance("Go", [40, 140, 200, 56], "btn-default", "Form", { overrides: buttonWords("Go") }),
      instance("Details", [280, 140, 200, 56], "btn-default", "Form", { overrides: buttonWords("Details") }),
      instance("CardOne", [40, 260, 260, 130], "card", "Form"),
      instance("CardTwo", [340, 260, 260, 130], "card", "Form"),
      instance("Pair", [620, 260, 440, 130], "pair-card", "Form", { overrides: { "pair-title.text.characters": "Pair card" } }),
      instance("Wrapped", [620, 480, 480, 200], "wrapper", "Form"),
      instance("Dual", [40, 480, 200, 56], "btn-default", "Form", { overrides: buttonWords("Dual") }),
      layer("frame", "Second", [2000, 0, 1200, 800], { rgb: [255, 255, 255] }),
      instance("Back", [40, 40, 200, 56], "btn-default", "Second", { overrides: buttonWords("Back") }),
      layer("frame", "DetailsFrame", [2000, 1000, 480, 320], { rgb: [255, 255, 255] }),
      instance("CloseDetails", [40, 40, 200, 56], "btn-default", "DetailsFrame", { overrides: buttonWords("Close") }),
    ],
  ], components);
  document.component_sets = [
    {
      id: parseId("buttons"),
      name: "Button",
      axes: [{ name: "State", values: buttonValues, states: { hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" } }],
      members: buttonValues.map((value) => ({ component_id: parseId(`btn-${value.toLowerCase()}`), values: [value] })),
    },
    {
      id: parseId("links"),
      name: "Link",
      axes: [{ name: "State", values: linkValues, states: { hover: "Hover", pressed: "Down" } }],
      members: linkValues.map((value) => ({ component_id: parseId(`lnk-${value.toLowerCase()}`), values: [value] })),
    },
  ];
  const prototype = (page: NonNullable<Document["manifest"]["pages"][number]>, links: unknown[]) => {
    page.prototype = { links, start_frame_id: parseId("Form") } as NonNullable<Document["manifest"]["pages"][number]["prototype"]>;
  };
  prototype(document.manifest.pages[0]!, [
    { id: parseId("link-go"), source_node_id: parseId("Go"), target_frame_id: parseId("Second"), trigger: "click" },
    { id: parseId("link-dual-hover"), source_node_id: parseId("Dual"), target_frame_id: parseId("DetailsFrame"), trigger: "hover" },
    { id: parseId("link-dual-click"), source_node_id: parseId("Dual"), target_frame_id: parseId("Second"), trigger: "click" },
    { id: parseId("link-details"), source_node_id: parseId("Details"), target_frame_id: parseId("DetailsFrame"), trigger: "click", action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } },
    { id: parseId("link-help-overlay"), source_node_id: parseId("Help"), target_frame_id: parseId("DetailsFrame"), trigger: "click", action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } },
    { id: parseId("link-back"), source_node_id: parseId("Back"), target_frame_id: parseId("Form"), trigger: "click" },
  ]);
  return document;
}

const control = (page: Page, name: string) => page.getByTestId(`play-control-${name.includes("/") ? name : `${name}/`}`).first();
const centre = async (locator: ReturnType<typeof control>) => {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
};

/** The fill at the middle of the control's picture, and the colour beside it. */
async function pictureOf(page: Page, name: string, imgTestId = "play-frame-img"): Promise<[number[], number[]]> {
  const img = page.getByTestId(imgTestId).first();
  const box = await img.boundingBox();
  expect(box).not.toBeNull();
  const hotspot = await control(page, name).boundingBox();
  expect(hotspot).not.toBeNull();
  const inside = [Math.round(hotspot!.x + hotspot!.width / 2 - box!.x), Math.round(hotspot!.y + hotspot!.height / 2 - box!.y)];
  const beside = [Math.round(Math.min(box!.width - 2, hotspot!.x + hotspot!.width + 16 - box!.x)), inside[1]!];
  const [seenInside, seenBeside] = await coloursOf(page, await img.screenshot(), [inside, beside]);
  return [seenInside!, seenBeside!];
}

/** The Pair card's own title ("Pair card", set by an override) is still there after a look. */
async function ownTitleStillThere(page: Page): Promise<void> {
  const img = page.getByTestId("play-frame-img").first();
  const box = await img.boundingBox();
  expect(box).not.toBeNull();
  const scale = box!.width / 1200;
  const points: Array<[number, number]> = [];
  for (let x = 620 + 60; x <= 620 + 110; x += 5) for (let y = 260 + 20; y <= 260 + 28; y += 2) points.push([Math.round(x * scale), Math.round(y * scale)]);
  const colours = await coloursOf(page, await img.screenshot(), points);
  expect(colours.some((rgb) => rgb[0]! < 128 && rgb[1]! < 128 && rgb[2]! < 128)).toBe(true);
}

async function openPreview(page: Page): Promise<void> {
  await saved(page);
  await page.getByTestId("open-prototype-preview").click();
  await page.getByTestId("play-frame-img").first().waitFor();
  await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame");
}

describe("control states in Preview", () => {

  it("hover, press, focus and a tap draw their looks, and a disabled control is skipped", T, async () => {
    await inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(fixture()));
      const before = (await storedJson(page, id)).document;
      await openPreview(page);

      const submit = control(page, "Submit");
      await submit.waitFor({ state: "visible" });
      // Rest: the Default fill, and the frame background beside it.
      let [inside, beside] = await pictureOf(page, "Submit");
      expect(close(inside, LOOKS.Default!.fill)).toBe(true);
      expect(close(beside, [248, 250, 252])).toBe(true);
      await shot(page, "state-rest");

      // Mouse over: the Hover fill; away: rest again.
      const at = await centre(submit);
      await page.mouse.move(at.x, at.y);
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "the hover look");
      const [, besideHover] = await pictureOf(page, "Submit");
      expect(close(besideHover, [248, 250, 252])).toBe(true);
      await shot(page, "state-hover");
      await page.mouse.move(20, 20);
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Default!.fill), "rest again");

      // Down: pressed while held, hover on release, rest on leaving.
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Down!.fill), "the pressed look");
      const [, besidePressed] = await pictureOf(page, "Submit");
      expect(close(besidePressed, [248, 250, 252])).toBe(true);
      await shot(page, "state-pressed");
      await page.mouse.up();
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "hover on release");
      await page.mouse.move(20, 20);
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Default!.fill), "rest on leaving");

      // Tab through the controls: focus draws the Focus look; the disabled one is skipped.
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      const seen: string[] = [];
      for (let step = 0; step < 20; step++) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(150);
        const active = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
        seen.push(active);
      }
      expect(seen).toContain("play-control-Submit/");
      expect(seen).toContain("play-control-Help/");
      expect(seen).toContain("play-control-CardOne/card-button");
      expect(seen).toContain("play-control-CardTwo/card-button");
      expect(seen).not.toContain("play-control-Archived/");
      await page.getByTestId("play-control-Submit/").first().focus();
      await until(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""), (id) => id === "play-control-Submit/", "Submit has the focus");
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seenColour) => close(seenColour, LOOKS.Focus!.fill), "the focus look");
      await shot(page, "state-focus");
      // Space held: pressed; let go: the focus look again.
      await page.keyboard.down("Space");
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seenColour) => close(seenColour, LOOKS.Down!.fill), "pressed by Space");
      await page.keyboard.up("Space");
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seenColour) => close(seenColour, LOOKS.Focus!.fill), "focus after Space");

      // The disabled control shows its Off fill and takes no Tab stop.
      const [disabledInside] = await pictureOf(page, "Archived");
      expect(close(disabledInside, LOOKS.Off!.fill)).toBe(true);
      await shot(page, "state-disabled");

      // A press with the mouse: pressed while held, hover on release, rest on leaving.
      const { x, y } = await centre(control(page, "Cancel"));
      await page.mouse.move(x, y);
      await page.mouse.down();
      await until(async () => (await pictureOf(page, "Cancel"))[0]!, (seenColour) => close(seenColour, LOOKS.Down!.fill), "pressed by the mouse");
      await page.mouse.up();
      await until(async () => (await pictureOf(page, "Cancel"))[0]!, (seenColour) => close(seenColour, LOOKS.Hover!.fill), "hover on release");
      await page.mouse.move(20, 20);
      await until(async () => (await pictureOf(page, "Cancel"))[0]!, (seenColour) => close(seenColour, LOOKS.Default!.fill), "rest on leaving");

      // A button inside a card is a control of its own, and reacts on its own.
      const inner = page.getByTestId("play-control-CardOne/card-button").first();
      await inner.waitFor({ state: "visible" });
      const innerAt = await centre(inner);
      await page.mouse.move(innerAt.x, innerAt.y);
      await until(async () => (await pictureOf(page, "CardOne/card-button"))[0]!, (seenColour) => close(seenColour, LOOKS.Hover!.fill), "the inner button hover look");
      await page.mouse.move(20, 20);

      // The link draws its hover look and is an <a>.
      const help = control(page, "Help");
      expect(await help.evaluate((element) => element.tagName)).toBe("A");
      const helpAt = await centre(help);
      await page.mouse.move(helpAt.x, helpAt.y);
      await until(async () => (await pictureOf(page, "Help"))[0]!, (seenColour) => close(seenColour, LINK_LOOKS.Hover!.fill), "the link hover look");
      await shot(page, "state-link");

      // The saved project has not changed.
      expect((await storedJson(page, id)).document).toEqual(before);
    });
  });

  it("pictures of each state at 1440 and 390, light and dark, English and Polish", T, async () => {
    for (const width of [1440, 390]) {
      for (const theme of ["light", "dark"] as const) {
        for (const locale of ["en-US", "pl-PL"] as const) {
          const tag = `${width}-${locale.split("-")[0]}-${theme}`;
          await inContext(
            async (page) => {
              await importFile(page, app.base, await pack(fixture()));
              // At 390 the project list hides its side column, so the import waits for it in
              // vain: import wide, then narrow the window for the pictures.
              if (width === 390) await page.setViewportSize({ width: 390, height: 844 });
              await openPreview(page);
              const submit = control(page, "Submit");
              await submit.waitFor({ state: "visible" });
              await shot(page, `matrix-${tag}-rest`);
              const at = await centre(submit);
              await page.mouse.move(at.x, at.y);
              await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "the hover look");
              await shot(page, `matrix-${tag}-hover`);
              await page.mouse.down();
              await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Down!.fill), "the pressed look");
              await shot(page, `matrix-${tag}-pressed`);
              await page.mouse.up();
              await page.getByTestId("play-control-Archived/").first().waitFor({ state: "attached" });
              await shot(page, `matrix-${tag}-disabled`);
            },
            { viewport: { width: 1440, height: 900 }, colorScheme: theme, locale },
          );
        }
      }
    }
  });

  it("a tap presses and leaves no hover behind", T, async () => {
    await inContext(
      async (page) => {
        await importFile(page, app.base, await pack(fixture()));
        await openPreview(page);
        const cancel = control(page, "Cancel");
        await cancel.waitFor({ state: "visible" });
        const at = await centre(cancel);
        await page.touchscreen.tap(at.x, at.y);
        await until(async () => (await pictureOf(page, "Cancel"))[0]!, (seen) => close(seen, LOOKS.Default!.fill), "rest after a tap");
        await shot(page, "state-tap");
      },
      { hasTouch: true },
    );
  });

  it("a prototype link on a control follows, and back in the history gives the frame at rest", T, async () => {
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(fixture()));
      await openPreview(page);
      await control(page, "Go").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Second"), "the Second frame");
      await page.getByTestId("play-back").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame again");
      const [inside] = await pictureOf(page, "Submit");
      expect(close(inside, LOOKS.Default!.fill)).toBe(true);
    });
  });

  it("an overlay with controls opens and closes, and its controls react", T, async () => {
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(fixture()));
      await openPreview(page);
      await control(page, "Details").click();
      await page.getByTestId("play-overlay").waitFor();
      const closeButton = page.getByTestId("play-control-CloseDetails/").first();
      await closeButton.waitFor({ state: "visible" });
      const at = await centre(closeButton);
      await page.mouse.move(at.x, at.y);
      await until(async () => (await pictureOf(page, "CloseDetails", "play-overlay-img"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "the overlay control hover look");
      await page.getByTestId("play-overlay-close").click();
      await page.getByTestId("play-overlay").waitFor({ state: "detached" });
    });
  });

  it("an overlay opened and closed with Enter stays closed, however long Enter is held", T, async () => {
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(fixture()));
      await openPreview(page);
      const help = control(page, "Help");
      await help.waitFor({ state: "visible" });
      await help.first().focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("play-overlay").waitFor();
      // Close with Enter: the keyup lands on the opener, whose keydown happened on the close
      // button, so it must not open the overlay again.
      await page.getByTestId("play-overlay-close").first().focus();
      await page.keyboard.press("Enter");
      await page.getByTestId("play-overlay").waitFor({ state: "detached" });
      await page.waitForTimeout(500);
      await expect.poll(() => page.getByTestId("play-overlay").count()).toBe(0);
      // Holding Enter down opens it once.
      await help.first().focus();
      await page.keyboard.down("Enter");
      await page.waitForTimeout(400);
      await page.keyboard.up("Enter");
      await page.getByTestId("play-overlay").waitFor();
      await page.waitForTimeout(400);
      await expect.poll(() => page.getByTestId("play-overlay").count()).toBe(1);
      await shot(page, "state-enter-overlay");
    });
  });

  it("keyboard links, two links on one control, letting go outside, a pair card, leaving and coming back, and a control two deep", T, async () => {
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(fixture()));
      await openPreview(page);
      await control(page, "Submit").waitFor({ state: "visible" });
      await ownTitleStillThere(page);

      // A button with a link follows by Enter and by Space: the browser clicks by itself.
      await control(page, "Go").first().focus();
      await until(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""), (id) => id === "play-control-Go/", "Go has the focus");
      await page.keyboard.press("Enter");
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Second"), "the Second frame by Enter");
      await page.getByTestId("play-back").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame again");
      await control(page, "Go").first().focus();
      await page.keyboard.press("Space");
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Second"), "the Second frame by Space");
      await page.getByTestId("play-back").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame again");

      // Two links on one control: the element carries both, hover takes one, Enter the other.
      const dual = control(page, "Dual");
      await dual.waitFor({ state: "visible" });
      const openers = (await dual.getAttribute("data-link-openers")) ?? "";
      expect(openers.split(" ")).toContain("link-dual-hover");
      expect(openers.split(" ")).toContain("link-dual-click");
      const dualAt = await centre(dual);
      await page.waitForTimeout(400);
      await page.mouse.move(dualAt.x, dualAt.y);
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("DetailsFrame"), "the DetailsFrame by hover");
      await page.getByTestId("play-back").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame again");
      await dual.first().focus();
      await page.keyboard.press("Enter");
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Second"), "the Second frame by Enter on Dual");
      await page.getByTestId("play-back").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame again");

      // Press and let go outside: rest, not pressed.
      const cancel = control(page, "Cancel");
      const cancelAt = await centre(cancel);
      await page.mouse.move(cancelAt.x, cancelAt.y);
      await page.mouse.down();
      await until(async () => (await pictureOf(page, "Cancel"))[0]!, (seen) => close(seen, LOOKS.Down!.fill), "pressed by the mouse");
      await page.mouse.move(20, 20);
      await page.mouse.up();
      await until(async () => (await pictureOf(page, "Cancel"))[0]!, (seen) => close(seen, LOOKS.Default!.fill), "rest after letting go outside");
      await shot(page, "state-let-go-outside");

      // A pair card: focus one button, hover the other; both looks draw, and the title stays.
      const first = page.getByTestId("play-control-Pair/pair-first").first();
      const second = page.getByTestId("play-control-Pair/pair-second").first();
      await first.waitFor({ state: "visible" });
      // Tab to it: a programmatic focus after a mouse press is pointer focus, with no focus look.
      await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      for (let step = 0; step < 20; step++) {
        await page.keyboard.press("Tab");
        await page.waitForTimeout(100);
        if ((await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "")) === "play-control-Pair/pair-first") break;
      }
      await until(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""), (id) => id === "play-control-Pair/pair-first", "pair-first has the focus");
      await until(async () => (await pictureOf(page, "Pair/pair-first"))[0]!, (seen) => close(seen, LOOKS.Focus!.fill), "pair-first focus look");
      const secondAt = await centre(second);
      await page.mouse.move(secondAt.x, secondAt.y);
      await until(async () => (await pictureOf(page, "Pair/pair-second"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "pair-second hover look");
      const [firstStill] = await pictureOf(page, "Pair/pair-first");
      expect(close(firstStill, LOOKS.Focus!.fill)).toBe(true);
      await shot(page, "state-pair");
      await ownTitleStillThere(page);

      // A control two deep: hover draws its look.
      const deep = page.getByTestId("play-control-Wrapped/wrapper-card/card-button").first();
      await deep.waitFor({ state: "visible" });
      const deepAt = await centre(deep);
      await page.mouse.move(deepAt.x, deepAt.y);
      await until(async () => (await pictureOf(page, "Wrapped/wrapper-card/card-button"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "the two-deep hover look");
      await shot(page, "state-two-deep");
      await page.mouse.move(20, 20);

      // Leave the frame hovered and come back: the look has ended.
      const submitAt = await centre(control(page, "Submit"));
      await page.mouse.move(submitAt.x, submitAt.y);
      await until(async () => (await pictureOf(page, "Submit"))[0]!, (seen) => close(seen, LOOKS.Hover!.fill), "the hover look before leaving");
      await control(page, "Go").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Second"), "the Second frame");
      await page.getByTestId("play-back").click();
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text.includes("Form"), "the Form frame again");
      const [backInside] = await pictureOf(page, "Submit");
      expect(close(backInside, LOOKS.Default!.fill)).toBe(true);
    });
  });
});

// The look to the pixel. A project whose button is stored on a member is the whole frame redrawn for
// that look: the picture under a pointer must be that picture, at every scale.

const effects = {
  strokes: [{ ...strokeLayer([250, 204, 21], 14), align: "outer" as const }],
  shadows: [{ id: "far", visible: true, kind: "outer" as const, blur: 60, spread: 0, offset_x: 40, offset_y: 40, color: { r: 15, g: 23, b: 42, a: 160 } }],
};

/** A button whose look reaches far out of it, or has less ink than at rest; a mark sticks out of both. */
function farMember(value: "rest" | "far", size: [number, number]): Component {
  const key = `${value}-${size[0]}`;
  const root = layer("frame", `${key}-root`, [0, 0, ...size], { rgb: value === "far" ? [29, 78, 216] : [37, 99, 235], surface: value === "far" ? effects : {} });
  root.children = [parseId(`${key}-label`)];
  const label = layer("text", `${key}-label`, [24, 18, 120, 20], { inside: `${key}-root`, rgb: [255, 255, 255], ...words("Continue", 14) });
  return { id: parseId(key), name: `Far/${key}`, root_node_id: root.id, nodes: [root, label], overrides_whitelist: [] };
}

interface Case {
  /** Width and height of the button. */
  size: [number, number];
  /** Where the button stands. */
  in: "frame" | "card" | "overlay";
  /** The frame has no fill, and the look has less ink than the rest. */
  clear?: boolean;
  /** The height of the frame, where it is not 800. */
  tall?: number;
}

function lookDocument(the: Case, stored: "rest" | "look"): Document {
  const [rest, look] = the.clear ? (["far", "rest"] as const) : (["rest", "far"] as const);
  const member = `${stored === "rest" ? rest : look}-${the.size[0]}`;
  const card = layer("frame", "holder-root", [0, 0, 700, 300], { rgb: [255, 255, 255] });
  card.children = [parseId("holder-button")];
  // Inside a component the button stands twice: the second one is the one under the pointer.
  const other = layer("instance", "holder-other", [24, 40, ...the.size], { inside: "holder-root", component_ref: parseId(`${rest}-${the.size[0]}`) });
  const inner = layer("instance", "holder-button", [320, 40, ...the.size], { inside: "holder-root", component_ref: parseId(member) });
  card.children = [other.id, inner.id];
  const holder: Component = { id: parseId("holder"), name: "Holder", root_node_id: card.id, nodes: [card, other, inner], overrides_whitelist: [] };
  const outer = layer("frame", "outer-root", [0, 0, 760, 340], { rgb: [241, 245, 249] });
  outer.children = [parseId("outer-holder")];
  const held = layer("instance", "outer-holder", [30, 20, 700, 300], { inside: "outer-root", component_ref: parseId("holder") });
  const wrapping: Component = { id: parseId("outer"), name: "Outer", root_node_id: outer.id, nodes: [outer, held], overrides_whitelist: [] };
  const form = layer("frame", "Form", [0, 0, 1200, the.tall ?? 800], the.clear ? {} : { rgb: [248, 250, 252] });
  const details = layer("frame", "Details", [2000, 0, 480, 320], { rgb: [255, 255, 255] });
  const button = (inside: string, box: [number, number]) => layer("instance", "Target", [...box, ...the.size], { inside, component_ref: parseId(member) });
  const open = layer("rect", "Open", [20, 20, 40, 40], { inside: "Form", rgb: [100, 116, 139] });
  const nodes =
    the.in === "card"
      ? [form, layer("instance", "Wrapped", [200, 200, 760, 340], { inside: "Form", component_ref: parseId("outer") })]
      : the.in === "overlay"
        ? [form, open, details, button("Details", [(480 - the.size[0]) / 2, (320 - the.size[1]) / 2])]
        : [form, button("Form", [400, 300])];
  const components = [farMember("rest", the.size), farMember("far", the.size), holder, wrapping];
  const document = documentOf("A look to the pixel", [nodes], components);
  document.component_sets = [
    {
      id: parseId("far"),
      name: "Far",
      axes: [{ name: "State", values: ["Rest", "Hover"], states: { hover: "Hover" } }],
      members: [
        { component_id: parseId(`${rest}-${the.size[0]}`), values: ["Rest"] },
        { component_id: parseId(`${look}-${the.size[0]}`), values: ["Hover"] },
      ],
    },
  ];
  document.manifest.pages[0]!.prototype = {
    start_frame_id: parseId("Form"),
    links: the.in === "overlay" ? [{ id: parseId("open"), source_node_id: parseId("Open"), target_frame_id: parseId("Details"), trigger: "click", action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } }] : [],
  } as NonNullable<Document["manifest"]["pages"][number]["prototype"]>;
  return document;
}

/** How many pixels of two screenshots differ by more than `by` grey levels in a channel. */
async function differing(page: Page, a: Buffer, b: Buffer, by = 0): Promise<number> {
  return page.evaluate(
    async ([first, second, allowed]) => {
      const pixels = async (data: string) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      };
      const [x, y] = [await pixels(first as string), await pixels(second as string)];
      if (x.width !== y.width || x.height !== y.height) return -1;
      let count = 0;
      for (let at = 0; at < x.data.length; at += 4) if ([0, 1, 2].some((channel) => Math.abs(x.data[at + channel]! - y.data[at + channel]!) > (allowed as number))) count += 1;
      return count;
    },
    [a.toString("base64"), b.toString("base64"), by] as const,
  );
}

/** The marks Preview lays over a place say where to press. A control under the pointer with a look of its own has none, so it stays as it is. */
const BARE = ".lh-play-hotspot:not([data-own-look]), .lh-play-textlink { opacity: 0 !important; } .lh-play-hotspot { transition: none !important; }";

describe("the look under the pointer is the look of the design, to the pixel", () => {
  const picture = async (page: Page, testId: string): Promise<Buffer> => {
    const img = page.getByTestId(testId).first();
    // Drawn for exactly the pixels on the screen: the first picture where it fits them already, else the sharp one.
    await until(
      () => img.evaluate((element: HTMLImageElement) => element.hasAttribute("data-sharp") || Math.abs(element.naturalWidth - element.getBoundingClientRect().width * window.devicePixelRatio) < 0.5),
      Boolean,
      "a picture for the pixels on the screen",
    );
    await page.waitForTimeout(250);
    return img.screenshot();
  };

  async function open(page: Page, the: Case, stored: "rest" | "look", size: "73%" | "actual" | "fit"): Promise<string> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await importFile(page, app.base, await pack(lookDocument(the, stored)));
    await openPreview(page);
    await page.addStyleTag({ content: BARE });
    if (size === "73%") {
      await page.getByTestId("play-size").selectOption("width");
      const frameWide = 1200;
      // The window is narrowed by as much as the frame is wider than 73% of itself.
      await until(() => page.getByTestId("play-scale").innerText(), (text) => text !== "", "the size in use");
      await page.setViewportSize({ width: 1000, height: 900 });
      await page.waitForTimeout(300);
      const shown = (await page.locator(".lh-play-screen").boundingBox())!.width;
      await page.setViewportSize({ width: 1000 + Math.round(frameWide * 0.73 - shown), height: 900 });
      await until(() => page.getByTestId("play-scale").innerText(), (text) => text === "73%", "73%");
    } else if (size === "actual") await page.getByTestId("play-size").selectOption("actual");
    if (the.in !== "overlay") return "play-frame-img";
    await page.locator('[data-link-opener="open"]').click();
    await page.getByTestId("play-overlay-img").waitFor();
    return "play-overlay-img";
  }

  const cases: Array<[string, Case, "73%" | "actual" | "fit", number]> = [
    ["a far shadow and stroke at 73%", { size: [200, 56], in: "frame" }, "73%", 1],
    ["a far shadow and stroke at two device pixels per pixel", { size: [200, 56], in: "frame" }, "fit", 2],
    ["the second copy, two components deep, at 100% of a dense screen", { size: [200, 56], in: "card" }, "actual", 2],
    ["a button that fills most of an overlay", { size: [400, 260], in: "overlay" }, "fit", 1],
    ["less ink than at rest on a frame with no fill", { size: [200, 56], in: "frame", clear: true }, "73%", 1],
  ];

  it.each(cases)("%s", T, async (name, the, size, ratio) => {
    const control = the.in === "card" ? "play-control-Wrapped/outer-holder/holder-button" : "play-control-Target/";
    let truth!: Buffer;
    await inContext(
      async (page) => {
        const img = await open(page, the, "look", size);
        await page.mouse.move(1, 1);
        truth = await picture(page, img);
      },
      { deviceScaleFactor: ratio },
    );
    await inContext(
      async (page) => {
        const img = await open(page, the, "rest", size);
        await page.mouse.move(1, 1);
        const rest = await picture(page, img);
        expect(await differing(page, rest, truth), "the look changes the picture").toBeGreaterThan(100);
        const button = page.getByTestId(control).first();
        const before = { box: await button.boundingBox(), name: await button.getAttribute("aria-label") };
        const at = await centre(button);
        await page.mouse.move(at.x, at.y);
        await page.getByTestId("play-region").waitFor();
        await page.waitForTimeout(600);
        const seen = await page.getByTestId(img).first().screenshot();
        await shot(page, `look-${name.replace(/[^a-z0-9]+/gi, "-")}`);
        expect(await differing(page, seen, truth), "pixels that are not those of the design").toBe(0);
        // The control keeps its place and its name.
        expect({ box: await button.boundingBox(), name: await button.getAttribute("aria-label") }).toEqual(before);
        await page.mouse.move(1, 1);
        await page.getByTestId("play-region").waitFor({ state: "detached" });
        expect(await differing(page, await page.getByTestId(img).first().screenshot(), rest)).toBe(0);
      },
      { deviceScaleFactor: ratio },
    );
  });

  it("keeps the place, the name and the look of a button two components deep while the window changes", T, async () => {
    const the: Case = { size: [200, 56], in: "card" };
    await inContext(
      async (page) => {
        const img = await open(page, the, "rest", "actual");
        await page.mouse.move(1, 1);
        await picture(page, img);
        const button = page.getByTestId("play-control-Wrapped/outer-holder/holder-button");
        /** The control's place on the picture, its name, and the fill left of its words. */
        const seen = async () => {
          const [frame, box] = [await page.getByTestId(img).boundingBox(), await button.boundingBox({ timeout: 2000 })];
          const at = [Math.round(box!.x - frame!.x + 10), Math.round(box!.y - frame!.y + box!.height / 2)];
          const [fill] = await coloursOf(page, await page.getByTestId(img).screenshot({ scale: "css" }), [at]);
          return { place: [Math.round(box!.x - frame!.x), Math.round(box!.y - frame!.y), box!.width, box!.height], name: await button.getAttribute("aria-label"), hover: close(fill!, [29, 78, 216]) };
        };
        const rest = await seen();
        const at = await centre(button);
        await page.mouse.move(at.x, at.y);
        await page.waitForTimeout(1500);
        expect(await seen()).toEqual({ ...rest, hover: true });
        await page.setViewportSize({ width: 1400, height: 890 });
        await page.waitForTimeout(1500);
        expect(await seen()).toEqual({ ...rest, hover: true });
      },
      { deviceScaleFactor: 2 },
    );
  });

  it("shows the look on a frame too large for a sharp picture", T, async () => {
    // At two device px per px its sharp picture would be 2400 by 30000: more than one picture holds.
    const the: Case = { size: [200, 56], in: "frame", tall: 15_000 };
    const seen = async (stored: "rest" | "look", hover: boolean): Promise<Buffer[]> => {
      const out: Buffer[] = [];
      await inContext(
        async (page) => {
          await page.setViewportSize({ width: 1440, height: 900 });
          await importFile(page, app.base, await pack(lookDocument(the, stored)));
          await openPreview(page);
          await page.addStyleTag({ content: BARE });
          await page.getByTestId("play-size").selectOption("actual");
          const button = page.getByTestId("play-control-Target/");
          await button.waitFor();
          await page.mouse.move(1, 1);
          await page.waitForTimeout(1500);
          const box = (await button.boundingBox())!;
          /** The button and what its look reaches around it. */
          const around = () => page.screenshot({ clip: { x: box.x - 60, y: box.y - 40, width: box.width + 200, height: box.height + 160 } });
          out.push(await around());
          if (!hover) return;
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.getByTestId("play-region").waitFor({ timeout: 60_000 });
          await page.waitForTimeout(600);
          out.push(await around());
          await shot(page, "look-huge-frame");
          expect(await differing(page, out[1]!, out[0]!), "the look changes the picture").toBeGreaterThan(100);
          expect(await button.boundingBox()).toEqual(box);
        },
        { deviceScaleFactor: 2 },
      );
      return out;
    };
    const [truth] = await seen("look", false);
    const [, hovered] = await seen("rest", true);
    await inContext(async (page) => {
      // Both pictures are stretched by the browser here. WebKit rounds a part stretched on its own one grey level
      // apart from the whole in a few pixels of a soft shadow; no picture of this size can be exact.
      expect(await differing(page, hovered!, truth!, 1), "pixels that are not those of the design").toBe(0);
    });
  });
});

const WIDE: Rgb = [29, 78, 216];
/** A filled button `width` wide, with no words: only its size tells the looks apart. */
const bar = (id: string, width: number, rgb: Rgb): Component => ({
  id: parseId(id),
  name: id,
  root_node_id: parseId(`${id}-root`),
  nodes: [layer("frame", `${id}-root`, [0, 0, width, 56], { rgb })],
  overrides_whitelist: [],
});

/** A screen and a popup that hug their buttons; one button is larger under the pointer, one smaller. */
function huggingFixture(): Document {
  const hug = (name: string, box: [number, number, number, number]): Node =>
    layer("frame", name, box, { rgb: [248, 250, 252], size_mode: ["hug", "hug"], layout: { kind: "row", gap: 20, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" } });
  const document = documentOf("Looks that change the size", [
    [
      hug("Form", [0, 0, 600, 136]),
      instance("Grow", [0, 0, 200, 56], "grow", "Form"),
      instance("Shrink", [0, 0, 200, 56], "shrink", "Form"),
      layer("rect", "Open", [0, 0, 80, 56], { inside: "Form", rgb: [15, 23, 42] }),
      hug("Popup", [2000, 0, 280, 136]),
      instance("PopShrink", [0, 0, 200, 56], "shrink", "Popup"),
    ],
  ], [bar("grow", 200, [37, 99, 235]), bar("grow-over", 320, WIDE), bar("shrink", 200, [37, 99, 235]), bar("shrink-over", 120, WIDE)]);
  document.component_sets = ["grow", "shrink"].map((name) => ({
    id: parseId(`${name}-set`),
    name,
    axes: [{ name: "State", values: ["Default", "Hover"], states: { hover: "Hover" } }],
    members: [{ component_id: parseId(name), values: ["Default"] }, { component_id: parseId(`${name}-over`), values: ["Hover"] }],
  }));
  const page = document.manifest.pages[0]!;
  page.prototype = {
    start_frame_id: parseId("Form"),
    links: [{ id: parseId("link-open"), source_node_id: parseId("Open"), target_frame_id: parseId("Popup"), trigger: "click", action: "open_overlay", overlay: { position: "center", close_on_outside_click: true, modal: true } }],
  } as NonNullable<typeof page.prototype>;
  return document;
}

/** How often the drawn look came and went since the last call. */
const comings = (page: Page) =>
  page.evaluate(() => {
    const seen = window as unknown as { lhLooks?: { added: number; removed: number } };
    if (!seen.lhLooks) {
      seen.lhLooks = { added: 0, removed: 0 };
      const looks = (nodes: NodeList) => [...nodes].filter((node) => node instanceof Element && node.getAttribute("data-testid") === "play-region").length;
      new MutationObserver((records) => {
        for (const record of records) {
          seen.lhLooks!.added += looks(record.addedNodes);
          seen.lhLooks!.removed += looks(record.removedNodes);
        }
      }).observe(document.body, { childList: true, subtree: true });
    }
    const now = { ...seen.lhLooks };
    seen.lhLooks.added = 0;
    seen.lhLooks.removed = 0;
    return now;
  });

/**
 * The pointer on the rim of the control, two px inside its left and then its right edge: the look comes once, stays,
 * and the frame around it is `frameWidth` wide; away, it goes once and the frame is as at rest.
 */
async function holdsAtTheRim(page: Page, name: string, img: string, frameWidth: number): Promise<void> {
  const wrapWidth = async () => Math.round((await page.getByTestId(img).first().boundingBox())!.width);
  const rest = await wrapWidth();
  const box = (await control(page, name).boundingBox())!;
  for (const x of [box.x + 2, box.x + box.width - 2]) {
    await comings(page);
    await page.mouse.move(x, box.y + box.height / 2);
    await until(wrapWidth, (width) => Math.abs(width - frameWidth) <= 1, `${name}: the frame ${frameWidth} wide`);
    await page.waitForTimeout(800);
    // A look that blinks would have come and gone many times by now; a second move there changes nothing.
    await page.mouse.move(x, box.y + box.height / 2 + 1);
    await page.waitForTimeout(200);
    expect(await comings(page), `${name} at ${x}`).toEqual({ added: 1, removed: 0 });
    await page.mouse.move(5, 5);
    await until(wrapWidth, (width) => Math.abs(width - rest) <= 1, `${name}: the frame at rest again`);
    await page.waitForTimeout(300);
    expect(await comings(page), `${name} left`).toEqual({ added: 0, removed: 1 });
  }
}

describe("a look that changes the size of its frame", () => {
  it("is seen whole and does not blink at the edge, on a screen and in a popup in the middle", T, async () => {
    await inContext(async (page) => {
      await importFile(page, app.base, await pack(huggingFixture()));
      await openPreview(page);
      await control(page, "Grow").waitFor({ state: "visible" });
      // 600 wide at rest; 720 with the wide button, 520 with the narrow one.
      await holdsAtTheRim(page, "Grow", "play-frame-img", 720);
      await holdsAtTheRim(page, "Shrink", "play-frame-img", 520);
      // The end of the wide button, which the frame at rest did not have room for, is there to see.
      const at = await centre(control(page, "Grow"));
      await page.mouse.move(at.x, at.y);
      const region = page.getByTestId("play-region");
      await region.waitFor();
      const shown = (await region.boundingBox())!;
      const [end] = await coloursOf(page, await region.screenshot(), [[Math.round((shown.width * 350) / 720), Math.round(shown.height / 2)]]);
      expect(close(end!, WIDE)).toBe(true);
      await shot(page, "state-grown");
      await page.mouse.move(5, 5);
      await region.waitFor({ state: "detached" });

      await page.getByTestId("play-hotspot-link-open").click();
      await page.getByTestId("play-overlay").waitFor();
      await control(page, "PopShrink").waitFor({ state: "visible" });
      const middle = async () => {
        const box = (await page.getByTestId("play-overlay-img").boundingBox())!;
        return box.x + box.width / 2;
      };
      const before = await middle();
      await holdsAtTheRim(page, "PopShrink", "play-overlay-img", 200);
      const pop = await centre(control(page, "PopShrink"));
      await page.mouse.move(pop.x, pop.y);
      await region.waitFor();
      expect(Math.abs((await middle()) - before)).toBeLessThanOrEqual(1);
      await shot(page, "state-popup-shrunk");
    });
  });
});
