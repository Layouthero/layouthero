// @vitest-environment node
/**
 * UX09–UX12 of docs/production-plan/audit/UX-RECHECK-2026-12-22.md: acceptance and negative case of each ID in the
 * production build, real Chromium, real engine and the browser's own IndexedDB. One test per ID.
 */
import { fromProjectMenu } from "../test/designBarPage.ts";
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from "vitest";
import type { Page } from "playwright";
import { parseId, validateStrict, type Document } from "@layouthero/core";
import { instanceOf, makeDsDoc, plainComponent } from "../canvas/dsUi.fixture.tsx";
import { makeNode } from "../product/go14.browserFixtures.ts";
import { formatShortcut } from "../editor/commands.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { canvasOf, chooseFile, close, coloursAt, createBlank, cutOffByNextPage, downloadOf, draw, importFile, layerNames, nodesOf, ownServer, pack, projectIdOf, readDb, saved, startRealApp, storedJson as storedProject, storedJsonWhen as storedWhen, until, type RealApp, type StoredDocument, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
});

async function open(): Promise<{ page: Page; end: () => Promise<void> }> {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  onTestFailed(async () => {
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}.png` }).catch(() => undefined);
    await context.close();
  });
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  return {
    page,
    end: async () => {
      await context.close();
      expect(problems).toEqual([]);
      expect(app.outside).toEqual([]);
    },
  };
}

const row = (page: Page, name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) });
const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const contentOf = async (page: Page, id: string) => JSON.stringify(await storedProject(page, id));
const inspectorOf = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const nameField = (page: Page) => page.getByLabel("Name", { exact: true });
async function pick(page: Page, name: string): Promise<void> {
  await row(page, name).first().click();
  await until(() => nameField(page).inputValue().catch(() => ""), (value) => value === name, `the inspector shows ${name}`);
}
async function number(page: Page, label: string, value: number): Promise<void> {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(String(value));
  await input.press("Enter");
}
async function rename(page: Page, to: string): Promise<void> {
  await nameField(page).fill(to);
  await nameField(page).press("Enter");
  await row(page, to).waitFor();
}

describe("UX recheck on the real path, UX09–UX12", () => {
  it("UX09: palette, toolbar and shortcut run one command; the profile survives a reload and matches the frozen table; a taken key, a field and a dialog block it", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const mac = process.platform === "darwin";
    const id = await createBlank(page, app.base, "Shortcuts");
    const url = page.url();
    await draw(page, "r", [200, 200], [300, 280]);
    await saved(page);
    const count = async () => nodesOf((await storedProject(page, id)).document).length;
    const undone = async () => {
      await canvasOf(page).focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => nodes.length === 1, "undone in one step");
    };
    const viaPalette = async (query: string, option: RegExp) => {
      await page.getByRole("combobox", { name: "Search commands" }).or(page.getByLabel("Search commands")).first().fill(query);
      await page.getByRole("option", { name: option }).first().click();
    };

    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+d");
    await storedWhen(page, id, (nodes) => nodes.length === 2, "by shortcut");
    await undone();
    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Duplicate selection" }).click();
    await storedWhen(page, id, (nodes) => nodes.length === 2, "by the menu of the layer");
    await undone();
    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+k");
    await viaPalette("duplicate", /Duplicate selection/);
    await storedWhen(page, id, (nodes) => nodes.length === 2, "by palette");
    await undone();

    // The table of the settings against a frozen copy, for this platform.
    const frozen: Record<string, Record<string, string>> = {
      default: { frame: "F", rect: "R", duplicate: "Mod+D", palette: "Mod+K", undo: "Mod+Z", redo: "Mod+Shift+Z", group: "Mod+G", "fit-page": "Shift+1", "toggle-left-panel": "Mod+Alt+1" },
      figma: { frame: "A", rect: "R", duplicate: "Mod+D", palette: "Mod+/", undo: "Mod+Z", redo: "Mod+Shift+Z", group: "Mod+G", "fit-page": "Shift+1", "toggle-left-panel": "Alt+1" },
      sketch: { frame: "A", rect: "R", duplicate: "Mod+D", palette: "Mod+Shift+E", undo: "Mod+Z", redo: "Mod+Shift+Z", group: "Mod+G", "fit-page": "Shift+0", "toggle-left-panel": "Mod+Alt+1" },
    };
    const table = async (profile: string) => {
      for (const [command, combo] of Object.entries(frozen[profile]!)) {
        const wanted = formatShortcut(combo, mac ? "MacIntel" : "Linux x86_64")!;
        if (!mac) expect(wanted).toBe(combo.replace("Mod", "Ctrl"));
        await until(() => page.getByTestId(`keymap-binding-${command}`).textContent(), (text) => text === wanted, `${profile} ${command}`);
      }
    };
    const before = await contentOf(page, id);
    await page.goto(`${app.base}/settings/preferences`);
    await table("default");
    for (const profile of ["sketch", "figma"]) {
      await page.getByTestId("keymap-profile-select").selectOption(profile);
      await table(profile);
    }
    await page.reload();
    await table("figma");

    // A key that another command has: refused, with both named; the table stays as it was.
    await page.locator("summary").filter({ hasText: "Tools" }).click();
    await page.getByRole("button", { name: "Change shortcut: Rectangle" }).first().click();
    await page.keyboard.press("ControlOrMeta+d");
    await page.getByRole("alert").filter({ hasText: /is already assigned to “Duplicate selection”/ }).waitFor();
    await page.keyboard.press("Escape");
    // The keys of the panels count as well.
    await page.locator("summary").filter({ hasText: "Edit" }).click();
    await page.getByRole("button", { name: "Change shortcut: Duplicate selection" }).click();
    await page.keyboard.press("ControlOrMeta+\\");
    await page.getByRole("alert").filter({ hasText: /is already assigned to “Focus mode”/ }).waitFor();
    await page.keyboard.press("Escape");
    await table("figma");
    expect(await contentOf(page, id), "the shortcut table is not part of the project").toBe(before);

    // The new profile in the editor: A draws a frame, F does nothing.
    await page.goto(url);
    await canvasOf(page).waitFor();
    await canvasOf(page).focus();
    await page.keyboard.press("f");
    expect(await page.getByRole("button", { name: /^Frame(?!s)/ }).first().getAttribute("aria-pressed")).toBe("false");
    await page.keyboard.press("a");
    expect(await page.getByRole("button", { name: /^Frame(?!s)/ }).first().getAttribute("aria-pressed")).toBe("true");
    await page.keyboard.press("Escape");

    // Typing in a field or an open dialog does not run commands of the canvas.
    const steady = await count();
    await pick(page, "Rectangle 1");
    // "End" does not move the caret in a field on macOS.
    await nameField(page).focus();
    await nameField(page).evaluate((field) => (field as HTMLInputElement).setSelectionRange(99, 99));
    await nameField(page).pressSequentially(" rat");
    await storedWhen(page, id, (nodes) => nodes[0]!.name === "Rectangle 1 rat", "typed as text");
    await nameField(page).press("Backspace");
    expect(await count()).toBe(steady);
    expect(await page.getByRole("button", { name: /^Rectangle/ }).first().getAttribute("aria-pressed")).toBe("false");
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+/");
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await page.keyboard.press("ControlOrMeta+d");
    await page.keyboard.press("Delete");
    await page.waitForTimeout(400);
    expect(await count()).toBe(steady);
    await page.keyboard.press("Escape");
    // Without a selection the menu leaves the command out, and the palette has it but off, and says why.
    await canvasOf(page).focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menu").waitFor();
    expect(await page.getByRole("menuitem", { name: "Duplicate selection" }).count()).toBe(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+/");
    await page.getByLabel("Search commands").first().fill("duplicate");
    const off = page.getByRole("option", { name: /Duplicate selection/ }).first();
    expect(await off.getAttribute("aria-disabled")).toBe("true");
    expect(await off.innerText()).toMatch(/No layer is selected/);
    await end();
  });

  it("UX10: a card with padding, gap, Hug, Fill and Fixed fits at 320, 390, 768 and 1440; a clipped button becomes a finding; the preview changes nothing", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await createBlank(page, app.base, "Card");
    const canvas = canvasOf(page);
    // Below the row of view tools that lies on the canvas.
    await draw(page, "f", [40, 90], [360, 350]);
    await rename(page, "Card");
    for (const [label, value] of [["X", 0], ["Y", 0], ["Width", 320], ["Height", 200]] as const) await number(page, label, value);
    await draw(page, "t", [420, 90], [560, 120]);
    await rename(page, "Heading");
    await draw(page, "t", [420, 160], [560, 190]);
    await rename(page, "Body");
    await draw(page, "f", [420, 260], [560, 300]);
    await rename(page, "Button");
    for (const name of ["Heading", "Body", "Button"]) {
      await row(page, name).dragTo(row(page, "Card"));
      await storedWhen(page, id, (nodes) => byName(nodes, name)?.parent_id === byName(nodes, "Card")?.id, `${name} is in the card`);
    }
    await pick(page, "Card");
    await page.getByRole("radio", { name: "Column", exact: true }).check();
    for (const side of ["top", "right", "bottom", "left"]) await number(page, `Padding ${side}`, 16);
    await number(page, "Gap", 12);
    const text = async (name: string, value: string) => {
      await pick(page, name);
      await page.getByLabel("Text content").fill(value);
      await page.getByLabel("Text content").blur();
      await storedWhen(page, id, (nodes) => (byName(nodes, name)?.text as { characters: string } | undefined)?.characters === value, `${name} text`);
    };
    await text("Heading", "Product card");
    await text("Body", "A short description of the card that wraps into several lines on a narrow phone screen.");
    const modes = async (name: string, width: string, height: string) => {
      await pick(page, name);
      await page.getByLabel("Width mode", { exact: true }).selectOption(width);
      await page.getByLabel("Height mode", { exact: true }).selectOption(height);
    };
    await modes("Heading", "fill", "hug");
    await modes("Body", "fill", "hug");
    await modes("Button", "fill", "fixed");
    await number(page, "Height", 44);
    await modes("Card", "fill", "hug");
    const document = await storedWhen(page, id, (nodes) => (byName(nodes, "Card").size_mode as string[]).join() === "fill,hug", "modes");
    const ids = Object.fromEntries(nodesOf(document).map((node) => [node.name, node.id]));
    expect(await layerNames(page)).toHaveLength(4);

    interface Scene { previewWidth: number; nodes: Array<{ id: string; x: number; y: number; width: number; height: number }> | null }
    const boxes = async (width: number) => {
      await page.getByRole("button", { name: width === 1440 ? "Frames" : String(width), exact: true }).click();
      const scene = await until(
        () => canvas.evaluate((element) => (element as unknown as { __lhProbe: () => Scene }).__lhProbe()),
        (value) => value.previewWidth === width && Math.abs((value.nodes?.find((node) => node.id === ids.Card)?.width ?? 0) - width) < 0.1,
        `laid out at ${width}`,
      );
      return Object.fromEntries(["Card", "Heading", "Body", "Button"].map((name) => [name, scene.nodes!.find((node) => node.id === ids[name])!]));
    };
    const fits = async (width: number) => {
      const { Card, Heading, Body, Button } = (await boxes(width)) as Record<string, { x: number; y: number; width: number; height: number }>;
      for (const child of [Heading!, Body!, Button!]) {
        expect(child.x, `x at ${width}`).toBeCloseTo(16, 1);
        expect(child.width, `Fill at ${width}`).toBeCloseTo(width - 32, 1);
      }
      expect(Heading!.y).toBeCloseTo(16, 1);
      expect(Body!.y, `gap at ${width}`).toBeCloseTo(Heading!.y + Heading!.height + 12, 1);
      expect(Button!.y, `gap at ${width}`).toBeCloseTo(Body!.y + Body!.height + 12, 1);
      expect(Button!.height).toBeCloseTo(44, 1);
      expect(Card!.height, `Hug at ${width}`).toBeCloseTo(Button!.y + 44 + 16, 1);
      return { heading: Heading!.height, body: Body!.height };
    };
    await saved(page);
    const before = await contentOf(page, id);
    const short: Record<number, { heading: number; body: number }> = {};
    for (const width of [320, 390, 768, 1440]) short[width] = await fits(width);
    expect(short[320]!.body).toBeGreaterThan(short[1440]!.body);
    expect(await contentOf(page, id), "looking at widths changes nothing").toBe(before);
    await text("Heading", "A very long product card heading that certainly wraps into many lines on the narrow screen of a phone");
    for (const width of [320, 390, 768, 1440]) await fits(width);
    expect((await fits(320)).heading).toBeGreaterThan(short[320]!.heading * 2);

    const findings = async () => {
      await saved(page);
      await page.goto(`${app.base}/p/${id}/review`);
      await page.getByTestId("quality-summary").or(page.getByText(/Version \d+ · findings/)).first().waitFor();
      return page.getByTestId("finding").allInnerTexts();
    };
    expect((await findings()).filter((line) => /Layer leaves its frame|overlap/.test(line))).toEqual([]);
    await page.goto(`${app.base}/p/${id}/design/overview`);
    await canvas.waitFor();
    await modes("Button", "fixed", "fixed");
    await number(page, "Width", 400);
    await storedWhen(page, id, (nodes) => byName(nodes, "Button").geometry.width === 400, "a button wider than a phone");
    const clipped = (await findings()).filter((line) => /Layer leaves its frame/.test(line));
    expect(clipped).toHaveLength(1);
    expect(clipped[0]).toContain("Button");
    expect(clipped[0]).toContain("320, 390");
    await end();
  });

  it("UX11: a button component with two variants, own label, shared colour and one reset override on two pages; a cycle, a missing source and a missing variant never detach", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await createBlank(page, app.base, "Button");
    const inspector = inspectorOf(page);
    const layers = page.getByRole("complementary", { name: "Layers" });
    const showLayers = () => layers.getByRole("tab", { name: "Layers" }).click();
    const library = async (tab: string) => {
      await layers.getByRole("tab", { name: "Library" }).click();
      await layers.getByTestId("library-section").selectOption(tab);
    };
    const doc = async () => (await storedProject(page, id)).document as StoredDocument & { components: Array<{ name: string; variant_axes?: Array<{ name: string; values: string[] }> }>; tokens: Array<{ name: string }> };
    const instances = async () => (await doc()).manifest.pages.map((item) => item.nodes.find((node) => node.kind === "instance"));

    await draw(page, "f", [150, 150], [350, 210]);
    await rename(page, "Button");
    for (const [label, value] of [["X", 0], ["Y", 0], ["Width", 160], ["Height", 48]] as const) await number(page, label, value);
    await draw(page, "t", [500, 336], [600, 362]);
    await rename(page, "Label");
    await page.getByLabel("Text content").fill("Buy now");
    await page.getByLabel("Text content").blur();
    await row(page, "Label").dragTo(row(page, "Button"));
    await storedWhen(page, id, (nodes) => Boolean(byName(nodes, "Label")?.parent_id), "the label is in the button");

    const colour = async (name: string, value: string) => {
      await library("Colors");
      await page.getByRole("button", { name: "New color token" }).click();
      await page.getByLabel("Color token name").fill(name);
      await page.getByLabel("Light theme", { exact: true }).fill(value);
      await page.getByRole("button", { name: "Create color" }).click();
      await until(async () => (await doc()).tokens.some((token) => token.name === name), Boolean, `token ${name}`);
    };
    await colour("Brand", "#2563eb");
    await colour("Accent", "#16a34a");
    await showLayers();
    await pick(page, "Button");
    await library("Components");
    const section = page.getByTestId("component-library-section");
    const details = page.getByTestId("component-detail-panel");
    await section.getByLabel("Component name").fill("Buy button");
    await section.getByRole("button", { name: "Create component" }).click();
    await until(async () => (await doc()).components.length, (length) => length === 1, "component");
    await details.locator("summary", { hasText: "Manage the component" }).click();
    await details.locator("summary", { hasText: "Change the component and its instances" }).click();
    await details.getByLabel("Color from token").selectOption({ label: "Brand" });
    await details.getByRole("button", { name: /Save changes/ }).click();
    await details.locator("summary", { hasText: "Add variant" }).click();
    await details.getByLabel("Variant name").fill("Second");
    await details.getByLabel("Variant color — token").selectOption({ label: "Accent" });
    await details.getByRole("button", { name: "Add variant", exact: true }).click();
    const axis = (await until(async () => (await doc()).components[0]!.variant_axes ?? [], (axes) => axes.length === 1, "two variants"))[0]!;
    expect(axis.values).toHaveLength(2);

    // An instance on this page with its own label, one on a second page with the second variant.
    await showLayers();
    await pick(page, "Button");
    await number(page, "Y", 300);
    await library("Components");
    await section.getByRole("button", { name: "Insert instance" }).first().click();
    await until(async () => (await instances())[0] !== undefined, Boolean, "instance");
    // An instance has its exact place in the inspector as any other layer.
    await number(page, "X", 24);
    await number(page, "Y", 20);
    await until(async () => (await instances())[0]!.geometry, ({ x, y }) => x === 24 && y === 20, "the instance is placed by number");
    await page.getByRole("button", { name: "Fit page" }).first().click();
    const label = inspector.getByLabel("Text", { exact: true });
    const inside = (name: RegExp) => inspector.getByTestId("instance-look-tree").getByRole("treeitem", { name }).click();
    await inside(/^Label/);
    await label.fill("Pay");
    await label.blur();
    const labelOf = (node: StoredNode | undefined) => Object.entries((node?.overrides ?? {}) as Record<string, unknown>).find(([key]) => key.endsWith(".text.characters"))?.[1];
    await until(async () => labelOf((await instances())[0]), (value) => value === "Pay", "own label");
    await library("Colors");
    await page.getByRole("button", { name: /Brand/ }).first().click();
    await page.getByLabel("Light theme", { exact: true }).fill("#7c3aed");
    await page.getByRole("button", { name: "Save color" }).click();
    await until(async () => (await coloursAt(page, [[30, 40]]))[0]!, (seen) => close(seen, [124, 58, 237], 6), "the instance follows the shared colour");
    await page.getByRole("button", { name: "New page" }).click();
    await until(async () => (await doc()).manifest.pages.length, (length) => length === 2, "second page");
    await library("Components");
    await section.getByRole("button", { name: "Insert instance" }).first().click();
    await until(async () => (await instances())[1] !== undefined, Boolean, "instance on the second page");
    await number(page, "X", 24);
    await number(page, "Y", 20);
    await page.getByRole("button", { name: "Fit page" }).first().click();
    await inspector.getByLabel(axis.name, { exact: true }).selectOption("Second");
    await inside(/^Label/);
    await label.fill("Next");
    await label.blur();
    await inside(/^Button/);
    await inspector.getByLabel(/^Color token/).selectOption({ label: "Brand" });
    await until(async () => Object.keys((await instances())[1]!.overrides as object).length, (length) => length === 2, "two overrides");
    await until(async () => (await coloursAt(page, [[30, 40]]))[0]!, (seen) => close(seen, [124, 58, 237], 6), "the override wins over the variant");
    await inspector.getByRole("button", { name: "Reset color token" }).click();
    await until(async () => (await coloursAt(page, [[30, 40]]))[0]!, (seen) => close(seen, [22, 163, 74], 6), "the variant colour is back");
    const second = (await until(async () => (await instances())[1], (node) => Object.keys(node!.overrides as object).length === 1, "one override is left"))!;
    expect(labelOf(second)).toBe("Next");
    expect(second.variant).toEqual({ [axis.name]: "Second" });
    expect(labelOf((await instances())[0])).toBe("Pay");
    await saved(page);

    // Negative: files with a component that holds itself, and with an instance of nothing, are refused as a whole.
    const frame = (rootId: string, child: string) => makeNode({ id: parseId(rootId), kind: "frame", name: "Root", geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 }, children: [parseId(child)] });
    const inner = (nodeId: string, parent: string, component: string) => ({ ...instanceOf(nodeId, component), parent_id: parseId(parent) });
    const cyclic = makeDsDoc({ components: [plainComponent("a", "A", [frame("a-root", "a-in"), inner("a-in", "a-root", "b")], "a-root"), plainComponent("b", "B", [frame("b-root", "b-in"), inner("b-in", "b-root", "a")], "b-root")], nodes: [instanceOf("x", "a")] });
    const orphan = makeDsDoc({ components: [], nodes: [instanceOf("x", "nothing")] });
    const alias = (tokenId: string, target: string) => ({ id: parseId(tokenId), name: tokenId, kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: parseId(target) });
    const tokens = { ...makeDsDoc({ components: [], nodes: [frame("root", "none")].map((node) => ({ ...node, children: [] })) }), tokens: [alias("one", "two"), alias("two", "one")] } as unknown as Document;
    const reasons: string[] = [];
    for (const [what, broken] of [["cycle", cyclic], ["missing source", orphan], ["token cycle", tokens]] as Array<[string, Document]>) {
      const packed = await pack(broken);
      await page.goto(`${app.base}/projects`);
      await page.getByTestId("library-trash").waitFor();
      const stored = await readDb(page);
      await chooseFile(page, app.base, packed);
      await page.locator(".lh-projects-banner[role=alert]").waitFor();
      expect(await readDb(page), what).toEqual(stored);
      const checked = validateStrict(broken);
      reasons.push(checked.ok ? "valid" : `${checked.error.code} ${checked.error.message}`);
    }
    // Each file is refused for its own fault and nothing else.
    expect(reasons).toEqual([expect.stringMatching(/cycle/i), expect.stringMatching(/^DANGLING_REFERENCE .*nothing/), expect.stringMatching(/^ALIAS_CYCLE/)]);

    // The chosen variant disappears from the component: the instance stays, says so and keeps its label.
    await page.goto(`${app.base}/p/${id}/design/overview`);
    await canvasOf(page).waitFor();
    await library("Components");
    const list = section.getByTestId("component-library-list").getByRole("button", { name: /Buy button/ }).first();
    if (await list.isVisible()) await list.click();
    await details.locator("summary", { hasText: "Manage the component" }).click();
    await details.locator("summary", { hasText: "Variant axes" }).click();
    await details.getByRole("button", { name: /Remove axis/ }).first().click();
    const dialog = page.getByRole("dialog");
    expect(await dialog.innerText()).toMatch(/Instances that chose their own value on it: [12]/);
    await dialog.getByRole("button", { name: /Remove axis/ }).click();
    await until(async () => (await doc()).components[0]!.variant_axes?.length ?? 0, (length) => length === 0, "axis removed");
    const kept = await instances();
    expect(kept.map((node) => node?.kind)).toEqual(["instance", "instance"]);
    expect([labelOf(kept[0]), labelOf(kept[1])]).toEqual(["Pay", "Next"]);
    await end();
  });

  it("undo and save work where the last edit was made: in a field, a list and a slider; letters that are not stored yet stay with the field", { timeout: 120_000 }, async () => {
    const { page, end } = await open();
    const id = await createBlank(page, app.base, "Fields");
    await draw(page, "r", [200, 200], [300, 280]);
    await saved(page);
    const node = async () => nodesOf((await storedProject(page, id)).document)[0]!;
    const width = page.getByLabel("Width", { exact: true });
    const before = await node();
    await width.fill("240");
    await width.press("Enter");
    await until(async () => (await node()).geometry.width, (value) => value === 240, "the width is stored");
    await width.press("ControlOrMeta+z");
    await until(async () => (await node()).geometry.width, (value) => value === before.geometry.width, "undone from the field");
    expect(await width.inputValue()).toBe(String(before.geometry.width));
    await width.press("ControlOrMeta+Shift+z");
    await until(async () => (await node()).geometry.width, (value) => value === 240, "redone from the field");

    // What is being typed is not an edit of the document yet.
    await width.fill("999");
    await width.press("ControlOrMeta+z");
    await page.waitForTimeout(300);
    expect((await node()).geometry.width).toBe(240);
    // Save takes the typed value with it, and the browser's own window for saving a page does not open.
    await width.fill("312");
    const own = page.evaluate(() => new Promise<boolean>((done) => window.addEventListener("keydown", (event) => event.key === "s" && setTimeout(() => done(event.defaultPrevented), 0))));
    await width.press("ControlOrMeta+s");
    expect(await own).toBe(true);
    await until(async () => (await node()).geometry.width, (value) => value === 312, "saved with the typed width");
    expect(await width.evaluate((field) => field === document.activeElement)).toBe(true);

    const blend = page.getByLabel("Layer blend mode", { exact: true });
    for (const part of ["more", "blend"]) if (!(await blend.isVisible())) await inspectorOf(page).locator(`details[data-section="${part}"] > summary`).click();
    await blend.selectOption("multiply");
    await until(node, (stored) => JSON.stringify(stored).toLowerCase().includes("multiply"), "the blend is stored");
    await blend.press("ControlOrMeta+z");
    await until(node, (stored) => !JSON.stringify(stored).toLowerCase().includes("multiply"), "undone from the list");
    expect((await node()).geometry.width).toBe(312);
    await end();
  });

  it("UX12: PNG and SVG with a font go through edit, export and an empty offline profile unchanged; an unsafe SVG is refused and a missing font is named", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await createBlank(page, app.base, "Pictures");
    const give = async (name: string, mimeType: string, buffer: Buffer) => {
      await fromProjectMenu(page, "Import…");
      const drawer = page.getByRole("dialog");
      await drawer.locator('input[type="file"]').setInputFiles({ name, mimeType, buffer });
      return drawer;
    };
    const png = Buffer.from(encodePng(40, 40, gridRgba(40, 40, () => [220, 30, 40, 255])));
    await (await give("red.png", "image/png", png)).getByRole("button", { name: "Confirm import" }).click();
    await storedWhen(page, id, (nodes) => nodes.length === 1, "the PNG is a layer");
    // The gradient keeps the file one picture; a plain rectangle would become an editable layer.
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><linearGradient id="g"><stop stop-color="#0a64c8"/><stop offset="1" stop-color="#0a64c8"/></linearGradient><rect width="40" height="40" fill="url(#g)"/></svg>');
    await (await give("blue.svg", "image/svg+xml", svg)).getByRole("button", { name: "Confirm import" }).click();
    await storedWhen(page, id, (nodes) => nodes.length > 1, "the SVG is a layer");
    expect(await layerNames(page), "a picture is named after its file").toEqual(["blue", "red"]);
    // The new picture is selected; it goes to the side so that both can be seen.
    await number(page, "X", 900);
    await storedWhen(page, id, (nodes) => nodes.some((node) => node.geometry.x === 900), "the SVG is moved");

    // Unsafe SVG: refused or cleaned with a message; no script and no outside address gets into the project.
    const before = nodesOf((await storedProject(page, id)).document).length;
    const drawer = await give("bad.svg", "image/svg+xml", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>alert(1)</script><image href="http://example.com/x.png"/></svg>'));
    await drawer.getByText(/SVG refused|Unsafe content|can't be imported/).first().waitFor();
    const confirm = drawer.getByRole("button", { name: "Confirm import" });
    if ((await confirm.count()) > 0) expect(await confirm.isDisabled()).toBe(true);
    await page.keyboard.press("Escape");
    expect(nodesOf((await storedProject(page, id)).document)).toHaveLength(before);
    expect(JSON.stringify(await readDb(page))).not.toMatch(/<script|example\.com/);

    await draw(page, "f", [600, 120], [700, 220]);
    await rename(page, "Edited frame");
    await draw(page, "t", [600, 300], [760, 340]);
    await rename(page, "Words");
    await page.getByLabel("Text content").fill("Zażółć");
    await page.getByLabel("Text content").blur();
    await storedWhen(page, id, (nodes) => (byName(nodes, "Words")?.text as { characters?: string } | undefined)?.characters === "Zażółć", "text");
    await saved(page);
    const stored = (await storedProject(page, id)).document;
    const images = (list: StoredNode[]) => list.filter((node) => node.asset_ref);
    const hashes = async (target: Page) => (await readDb(target)).assetBlobs!.map((item) => JSON.stringify(item)).map((text) => /[0-9a-f]{64}/.exec(text)![0]).sort();
    const sourceHashes = await hashes(page);
    expect(images(nodesOf(stored)).length).toBeGreaterThanOrEqual(1);
    const picture = async (target: Page) => {
      await canvasOf(target).focus();
      await target.keyboard.press("Escape");
      await target.keyboard.press("Shift+1");
      await target.waitForTimeout(500);
      const points = nodesOf(stored).filter((node) => node.parent_id === null).map((node): [number, number] => [node.geometry.x + node.geometry.width / 2, node.geometry.y + node.geometry.height / 4]);
      return coloursAt(target, points);
    };
    const seen = await until(() => picture(page), (colours) => colours.some((value) => close(value, [220, 30, 40])), "the PNG is drawn");
    await page.goto(`${app.base}/p/${id}/deliver`);
    const file = await downloadOf(page, () => page.getByTestId("export-file-lhproj").getByRole("button").click());

    // An empty profile without a network after the app has loaded.
    const clean = await app.context();
    clean.setDefaultTimeout(15_000);
    const offline = await clean.newPage();
    const own = await ownServer(app);
    await offline.goto(`${own.base}/projects`);
    await offline.getByTestId("library-trash").waitFor();
    await offline.evaluate(async () => void (await navigator.serviceWorker.ready));
    await offline.reload();
    await offline.getByTestId("library-trash").waitFor();
    await own.cut(clean);
    await offline.getByLabel(".lhproj archive file").setInputFiles({ name: file.name, mimeType: "application/octet-stream", buffer: file.bytes });
    await offline.waitForURL(/\/p\/[^/]+\/design\//);
    await canvasOf(offline).waitFor();
    const copy = (await storedProject(offline, projectIdOf(offline))).document;
    expect(JSON.stringify(nodesOf(copy))).toBe(JSON.stringify(nodesOf(stored)));
    expect(await hashes(offline)).toEqual(sourceHashes);
    const again = await until(() => picture(offline), (colours) => colours.every((value, index) => close(value, seen[index]!, 3)), `the same picture offline as ${JSON.stringify(seen)}`);
    expect(again).toHaveLength(seen.length);
    await clean.close();

    // A font that is not there: the layer keeps its font id and the editor names it.
    const missing = structuredClone(textDocument("missing-font-1.0"));
    const withFont = await importFile(page, app.base, await pack(missing));
    await row(page, "Words").click();
    await inspectorOf(page).getByRole("alert").filter({ hasText: "missing-font-1.0" }).waitFor();
    expect((byName(nodesOf((await storedProject(page, withFont)).document), "Words").text as { font_id: string }).font_id).toBe("missing-font-1.0");
    await end();
  });
});

function textDocument(font: string): Document {
  const base = makeDsDoc({ components: [], nodes: [makeNode({ id: parseId("words"), kind: "text", name: "Words", geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, text: { characters: "Words", font_size: 20, font_id: font } })] });
  return base;
}
