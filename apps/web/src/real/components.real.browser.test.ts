/**
 * @vitest-environment node
 *
 * Components on the real path: the panels of the built app, the canvas drawn by the real engine and the stored
 * document. The older tests mount single panels in jsdom, with no drawing and no saving.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Component, type Node, type Token } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, downloadOf, importFile, nodesOf, pack, select, settledProject, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
async function inContext(run: (page: Page) => Promise<void>): Promise<void> {
  const context = await app.context();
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

const RED: [number, number, number] = [210, 20, 30];
const BLUE: [number, number, number] = [20, 40, 200];
const GREEN: [number, number, number] = [10, 160, 60];

function component(id: string, name: string, nodes: Node[], extra: Partial<Component> = {}): Component {
  for (const node of nodes) if (node.parent_id) nodes.find((item) => item.id.value === node.parent_id!.value)!.children.push(node.id);
  return { id: parseId(id), name, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [], ...extra };
}
const tones = {
  variant_axes: [
    { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
    { name: "size", values: ["small", "large"], default_value: "small" },
  ],
  variants: [
    { combination: { tone: "primary", size: "small" }, properties: {} },
    { combination: { tone: "secondary", size: "small" }, properties: { paint: { kind: "solid", r: GREEN[0], g: GREEN[1], b: GREEN[2], a: 255 } } },
    { combination: { tone: "primary", size: "large" }, properties: {} },
  ],
} as Partial<Component>;
const button = () => component("comp-button", "Button", [
  layer("frame", "button-root", [0, 0, 160, 40], { rgb: BLUE }),
  layer("rect", "button-icon", [10, 10, 20, 20], { inside: "button-root", rgb: RED }),
  layer("text", "button-label", [40, 8, 110, 24], { inside: "button-root", rgb: [255, 255, 255], ...words("Continue", 14) }),
], {
  ...tones,
  overrides_whitelist: ["button-label.text.characters", "paint"],
  properties: [
    { name: "showIcon", type: "boolean", default: true, target: "button-icon.visible" },
    { name: "label", type: "text", default: "Continue", target: "button-label.text.characters" },
  ],
} as Partial<Component>);
const link = () => component("comp-link", "Link", [
  layer("frame", "link-root", [0, 0, 160, 40], { rgb: [230, 230, 60] }),
  layer("text", "link-label", [10, 8, 140, 24], { inside: "link-root", rgb: [0, 0, 0], ...words("Learn more", 14) }),
], { ...tones, properties: [{ name: "label", type: "text", default: "Learn more", target: "link-label.text.characters" }] } as Partial<Component>);
const card = () => component("comp-card", "Card", [
  layer("frame", "card-root", [0, 0, 200, 120], { rgb: [250, 250, 250] }),
  layer("frame", "card-body", [0, 0, 200, 120], { inside: "card-root" }),
  layer("rect", "card-example", [0, 0, 200, 120], { inside: "card-body", rgb: RED }),
], { slots: [{ name: "content", node_id: parseId("card-body"), allowed_kinds: ["frame", "text", "instance"], min: 0, max: 2 }] } as unknown as Partial<Component>);
const use = (name: string, of: string, x: number, y: number, size: [number, number], extra: Partial<Node> = {}) => layer("instance", name, [x, y, ...size], { component_ref: parseId(of), ...extra });

const open = async (page: Page, title: string, nodes: Node[], components: Component[], tokens: never[] = []) => importFile(page, app.base, await pack(documentOf(title, [nodes], components, tokens)));
const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const get = async (page: Page, id: string, name: string) => byName(nodesOf((await storedProject(page, id)).document), name);
const undo = (page: Page) => page.getByRole("button", { name: /^Undo/ }).first().click();
const shows = (page: Page, x: number, y: number, colour: [number, number, number], what: string) => until(async () => (await coloursAt(page, [[x, y]]))[0]!, (now) => close(now, colour, 6), what);
const library = async (page: Page, tab: string) => {
  await page.getByRole("tab", { name: "Library", exact: true }).click();
  await page.getByTestId("library-section").selectOption(tab);
};
const pick = (page: Page, name: string) => page.getByTestId("component-library-list").getByRole("button", { name: new RegExp(`^${name}\\b`) }).first().click();
/** Opens the row that holds the forms of the chosen component; it is open already while something is amiss. */
const manage = async (page: Page) => {
  const row = page.getByTestId("component-manage");
  if (!(await row.evaluate((node) => (node as HTMLDetailsElement).open))) await row.locator("> summary").click();
};

describe("components on the real path", () => {
  it("a changed property keeps its name in whole words, with the way back in reach", T, () =>
    inContext(async (page) => {
      const names = ["Material", "Description", "Tag"];
      const part = component("comp-long", "Bowl", [layer("frame", "bowl", [0, 0, 160, 40], { rgb: BLUE }), ...names.map((name, index) => layer("text", `text-${index}`, [0, index * 12, 110, 12], { inside: "bowl", ...words(name, 10) }))], {
        overrides_whitelist: names.map((_, index) => `text-${index}.text.characters`),
        properties: names.map((name, index) => ({ name, type: "text", default: name, target: `text-${index}.text.characters` })),
      } as Partial<Component>);
      await open(page, "Names", [use("Copy", "comp-long", 0, 0, [160, 40], { overrides: Object.fromEntries(names.map((name) => [name, "Mine"])) })], [part]);
      await select(page, "Copy");
      const panel = page.getByTestId("instance-properties");
      await panel.scrollIntoViewIfNeeded();
      const seen = await panel.locator(".lh-inspector-row").evaluateAll((rows) =>
        rows.map((row) => {
          const label = row.querySelector("label")!;
          const text = label.firstChild as Text;
          const broken = [...text.data.matchAll(/\S+/g)].filter(({ 0: word, index }) => {
            const range = document.createRange();
            range.setStart(text, index);
            range.setEnd(text, index + word.length);
            return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size > 1;
          }).map(([word]) => word);
          const [name, field, back] = [label, row.querySelector("input, textarea")!, row.querySelector("button[title]")!].map((item) => item.getBoundingClientRect());
          const range = document.createRange();
          range.selectNodeContents(text);
          const covered = [...range.getClientRects()].some((line) => line.right > back!.left + 0.5 && line.bottom > back!.top + 4 && line.top < back!.bottom - 4);
          return { name: text.data.trim(), broken, covered, before: back!.right <= field!.left + 0.5 && name!.left < field!.left };
        }),
      );
      expect(seen).toEqual(names.map((name) => ({ name, broken: [], covered: false, before: true })));
      if (process.env.LH_SHOTS) await panel.screenshot({ path: `${process.env.LH_SHOTS}/override-names-${app.engine}.png` });
    }));

  it("DS05, M2-04.02, M2-04.03: properties, variants and single resets change the drawing, keep the link and survive a restart", T, () =>
    inContext(async (page) => {
      const id = await open(page, "DS05", [use("Call", "comp-button", 0, 0, [160, 40], { variant: { tone: "primary", size: "small" } }), use("Second", "comp-button", 0, 100, [160, 40], { variant: { tone: "primary", size: "small" } })], [button()]);
      await shows(page, 20, 20, RED, "the icon");
      await select(page, "Call");
      const props = page.getByTestId("instance-properties");
      await props.getByLabel(/^showIcon/).uncheck();
      await props.getByLabel(/^label/).fill("Pay now");
      await props.getByLabel(/^label/).press("Tab");
      await storedWhen(page, id, (all) => (byName(all, "Call").overrides as Record<string, unknown>).label === "Pay now", "the label");
      await shows(page, 20, 20, BLUE, "the icon is off");
      await shows(page, 20, 120, RED, "the other instance keeps it");
      const variants = page.getByTestId("instance-variant-controls");
      await variants.getByLabel("tone").selectOption("secondary");
      await shows(page, 5, 5, GREEN, "the variant is drawn");
      const changed = await storedWhen(page, id, (all) => (byName(all, "Call").variant as { tone: string }).tone === "secondary", "the variant");
      expect(byName(nodesOf(changed), "Call")).toMatchObject({ kind: "instance", component_ref: { value: "comp-button" }, overrides: { showIcon: false, label: "Pay now" } });

      // secondary + large does not exist: it cannot be chosen and says why.
      const large = variants.getByLabel("size").locator("option", { hasText: "large" });
      if (!(await large.isDisabled())) {
        await variants.getByLabel("size").selectOption("large").catch(() => undefined);
        await page.waitForTimeout(900);
      }
      expect((await get(page, id, "Call")).variant).toEqual({ tone: "secondary", size: "small" });

      // The source colour changes; resetting the label keeps the other override.
      await library(page, "Components");
      await pick(page, "Button");
      await manage(page);
      await page.locator("summary", { hasText: "Change the component and its instances" }).click();
      await page.getByLabel("Background color (hex)").fill("#a01e96");
      const ack = page.getByLabel("I understand the impact of the change on the dependencies above");
      if (await ack.count()) await ack.check();
      await page.getByRole("button", { name: /^Save changes/ }).click();
      await shows(page, 5, 105, [160, 30, 150], "the instance follows the source");
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Call");
      await props.getByRole("button", { name: "Reset property label" }).focus();
      await page.keyboard.press("Enter");
      await storedWhen(page, id, (all) => !("label" in (byName(all, "Call").overrides as object)), "the label is reset");
      // The button took itself away: the focus stays in the panel, on a button above it.
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[data-panel=inspector]")) && document.activeElement?.tagName)).toBe("BUTTON");
      expect((await get(page, id, "Call")).overrides).toEqual({ showIcon: false });
      await page.reload();
      await canvasOf(page).waitFor();
      await shows(page, 20, 20, GREEN, "after a restart the icon is still off");
      await select(page, "Call");
      expect(await props.getByLabel(/^label/).inputValue()).toBe("Continue");
    }));

  it("DS06: content in a slot replaces the example on the canvas and goes back to it; the frame around a card cannot go into that card", T, () =>
    inContext(async (page) => {
      const id = await open(page, "DS06", [
        layer("frame", "Host", [0, 0, 500, 200]),
        use("Holder", "comp-card", 0, 0, [200, 120], { parent_id: parseId("Host") }),
        use("Full", "comp-card", 300, 0, [200, 120], { parent_id: parseId("Host") }),
        layer("frame", "Form", [0, 0, 200, 120], { inside: "Full" }),
        layer("rect", "Field", [0, 0, 200, 120], { inside: "Form", rgb: BLUE }),
      ], [card(), link()]);
      await shows(page, 100, 60, RED, "the example");
      await shows(page, 400, 60, BLUE, "the form instead of the example");
      const before = await storedProject(page, id);
      const row = (name: string) => page.locator(`[data-node-id="${name}"]`).first();
      for (const name of ["Host", "Full"]) {
        await row(name).focus();
        await page.keyboard.press("ArrowRight");
      }
      const [from, to] = [(await row("Host").boundingBox())!, (await row("Form").boundingBox())!];
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 - 2, { steps: 6 });
      await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2);
      await page.getByText(/Can't drop here/).first().waitFor();
      await page.mouse.up();
      await page.waitForTimeout(900);
      expect((await settledProject(page, id)).document).toEqual(before.document);

      await select(page, "Holder");
      const slots = page.getByTestId("instance-slots");
      await slots.getByLabel("Content type of slot content").selectOption("comp:comp-link");
      await slots.getByRole("button", { name: "Add to slot content" }).click();
      await storedWhen(page, id, (all) => all.length === 6, "the slot has content");
      await until(async () => (await coloursAt(page, [[100, 100]]))[0]!, (now) => !close(now, RED, 6), "the example is gone");
      await slots.getByRole("button", { name: "Restore the example of slot content" }).click();
      await storedWhen(page, id, (all) => all.length === 5, "the slot is empty");
      await shows(page, 100, 60, RED, "the example is back");
    }));

  it("DS08: Button becomes Link with its label and variant; a state that does not fit waits for a yes", T, () =>
    inContext(async (page) => {
      const id = await open(page, "DS08", [use("Fits", "comp-button", 0, 0, [160, 40], { variant: { tone: "secondary", size: "small" }, overrides: { label: "Docs" } }), use("Loses", "comp-button", 0, 100, [160, 40], { overrides: { label: "Docs", showIcon: false } })], [button(), link()]);
      const swap = page.getByTestId("instance-swap");
      await select(page, "Fits");
      await swap.getByLabel("Swap for").selectOption("comp-link");
      expect(await page.getByTestId("swap-diff").innerText()).toContain("Component: Button → Link");
      await swap.getByRole("button", { name: "Swap instance", exact: true }).click();
      const done = await storedWhen(page, id, (all) => (byName(all, "Fits").component_ref as { value: string }).value === "comp-link", "swapped");
      expect(byName(nodesOf(done), "Fits")).toMatchObject({ overrides: { label: "Docs" }, variant: { tone: "secondary", size: "small" } });
      await select(page, "Loses");
      await swap.getByLabel("Swap for").selectOption("comp-link");
      await page.getByTestId("swap-mismatches").getByText(/showIcon/).first().waitFor();
      // Plain words only: no stored key, no JSON.
      expect(await page.getByTestId("swap-diff").innerText()).not.toMatch(/override\.|[{}[\]]/);
      await swap.getByRole("button", { name: /^Swap instance/ }).click();
      const ask = page.getByRole("alertdialog", { name: "Confirm the swap that loses state" });
      await ask.getByRole("button", { name: "Cancel" }).click();
      await page.waitForTimeout(900);
      expect((await storedProject(page, id)).document).toEqual(done);
      await swap.getByRole("button", { name: /^Swap instance/ }).click();
      await ask.getByRole("button", { name: "Confirm the swap and discard the mismatches" }).click();
      await storedWhen(page, id, (all) => (byName(all, "Loses").component_ref as { value: string }).value === "comp-link", "swapped after a yes");
      expect((await get(page, id, "Loses")).overrides).toEqual({ label: "Docs" });
      await shows(page, 5, 105, [230, 230, 60], "the link is drawn");
    }));

  it("DS09: changing the icon names the button, the card and every frame, and reaches the drawing two levels up; a cycle is refused with its chain", T, () =>
    inContext(async (page) => {
      const icon = component("comp-icon", "Icon", [layer("frame", "icon-root", [0, 0, 20, 20], { rgb: RED })]);
      const small = component("comp-small", "Small button", [layer("frame", "small-root", [0, 0, 80, 40], { rgb: [240, 240, 240] }), layer("instance", "small-icon", [10, 10, 20, 20], { inside: "small-root", component_ref: parseId("comp-icon") })]);
      const big = component("comp-big", "Big card", [layer("frame", "big-root", [0, 0, 200, 100], { rgb: [250, 250, 250] }), layer("instance", "big-button", [20, 20, 80, 40], { inside: "big-root", component_ref: parseId("comp-small") })]);
      const id = await open(page, "DS09", [layer("frame", "Hero", [0, 0, 400, 300], { rgb: [255, 255, 255] }), layer("instance", "Card in hero", [0, 0, 200, 100], { inside: "Hero", component_ref: parseId("comp-big") })], [icon, small, big]);
      await shows(page, 40, 40, RED, "the nested icon");
      await library(page, "Components");
      await pick(page, "Icon");
      await manage(page);
      await page.locator("summary", { hasText: "Change the component and its instances" }).click();
      expect(await page.getByTestId("impact-components").innerText()).toMatch(/Big card \(indirectly: Icon → Small button → Big card\).*Small button \(directly: Icon → Small button\)/s);
      expect(await page.getByTestId("impact-frames").innerText()).toContain("Hero");
      await page.getByLabel("Background color (hex)").fill("#0aa03c");
      await page.getByRole("button", { name: /^Save changes/ }).click();
      await page.waitForTimeout(900);
      expect(JSON.stringify((await storedProject(page, id)).document.components)).toContain('"r":210');
      await page.getByLabel("I understand the impact of the change on the dependencies above").check();
      await page.getByRole("button", { name: /^Save changes/ }).click();
      await shows(page, 40, 40, GREEN, "the change reaches the card");
      // The canvas shows the change before it is stored: what is compared below starts from the stored one.
      await storedWhen(page, id, (_, document) => !JSON.stringify(document.components).includes('"r":210'), "the change is stored");

      // The small button's nested icon cannot point at the card that holds the button.
      await pick(page, "Small button");
      const target = page.getByLabel(/^Source of nested instance/).first();
      const values = await target.locator("option").evaluateAll((options) => options.map((option) => ({ value: (option as HTMLOptionElement).value, disabled: (option as HTMLOptionElement).disabled })));
      const cyclic = values.find((option) => option.value === "comp-big");
      if (cyclic && !cyclic.disabled) {
        const before = (await storedProject(page, id)).document.components;
        await target.selectOption("comp-big");
        await page.getByText(/Component cycle: .*(Small button|Big card).*→/).first().waitFor();
        expect((await settledProject(page, id)).document.components).toEqual(before);
      }
    }));

  it("DS10, DS12: equal cards are merged only on a yes, another contract is not; a deprecated card still works and suggests its replacement", T, () =>
    inContext(async (page) => {
      const plain = (id: string, name: string, extra: Partial<Component> = {}, rgb = RED) => component(id, name, [layer("frame", `${id}-root`, [0, 0, 100, 50], { rgb }), layer("text", `${id}-text`, [5, 5, 90, 30], { inside: `${id}-root`, rgb: [0, 0, 0], ...words("Hello", 14) })], extra);
      const id = await open(page, "DS10", [use("Use A", "card-a", 0, 0, [100, 50]), use("Use B", "card-b", 0, 100, [100, 50]), use("Use C", "card-c", 0, 200, [100, 50])], [
        plain("card-a", "Card A"),
        plain("card-b", "Card B"),
        plain("card-c", "Card C", { properties: [{ name: "raised", type: "boolean", default: false }] } as Partial<Component>),
        plain("card-new", "New card", {}, BLUE),
      ]);
      await library(page, "Components");
      const panel = page.getByTestId("library-duplicates");
      expect(await panel.getByTestId("merge-blocked").first().innerText()).toMatch(/contract differs/);
      const merge = panel.getByRole("button", { name: /^Merge Card (A|B) into Card (A|B)/ });
      const before = (await storedProject(page, id)).document;
      await merge.click();
      const ask = page.getByRole("alertdialog", { name: "Confirm duplicate merge" });
      await ask.getByRole("button", { name: "Cancel" }).click();
      await page.waitForTimeout(900);
      expect((await settledProject(page, id)).document).toEqual(before);
      await merge.click();
      await ask.getByRole("button", { name: "Confirm merge" }).click();
      const merged = await until(async () => (await storedProject(page, id)).document, (document) => (document.components as unknown[]).length === 3, "merged");
      const refs = ["Use A", "Use B", "Use C"].map((name) => (byName(nodesOf(merged), name).component_ref as { value: string }).value);
      expect(refs[0]).toBe(refs[1]);
      expect(refs[2]).toBe("card-c");
      await shows(page, 90, 145, RED, "the moved instance is drawn");
      await undo(page);
      await until(async () => (await storedProject(page, id)).document.components as unknown[], (all) => all.length === 4, "undo");

      await pick(page, "Card C");
      await manage(page);
      await page.getByTestId("component-detail-panel").locator("summary", { hasText: "Component deprecation" }).click();
      const deprecation = page.getByTestId("component-deprecation");
      await deprecation.getByLabel("Deprecation message").fill("Use the new card");
      await deprecation.getByLabel(/^Deprecation date/).fill("2026-12-22");
      await deprecation.getByLabel("Replacement").selectOption({ label: "New card" });
      await deprecation.getByRole("button", { name: "Deprecate component" }).click();
      await page.getByTestId("deprecated-badge-card-c").waitFor();
      await storedWhen(page, id, (all, document) => JSON.stringify(document.components).includes("Use the new card") && all.length === 3, "stored, nothing removed");
      await shows(page, 90, 245, RED, "the old one still draws");
      await page.getByRole("tab", { name: "Layers", exact: true }).click();
      await select(page, "Use C");
      expect(await page.getByTestId("instance-replacement").innerText()).toContain("New card");
      await until(() => page.getByTestId("instance-swap").getByLabel("Swap for").inputValue(), (value) => value === "card-new", "the replacement is chosen");
      expect(((await get(page, id, "Use C")).component_ref as { value: string }).value).toBe("card-c");
    }));

  it("DS13: twenty instances move at once with their own texts, one undo brings all back; one open conflict stops the whole set", T, () =>
    inContext(async (page) => {
      const labelled = (id: string, name: string, property: string, rgb: [number, number, number]) => component(id, name, [layer("frame", `${id}-root`, [0, 0, 100, 20], { rgb }), layer("text", `${id}-text`, [5, 2, 90, 16], { inside: `${id}-root`, rgb: [0, 0, 0], ...words("x", 10) })], { properties: [{ name: property, type: "text", default: "x", target: `${id}-text.text.characters` }] } as Partial<Component>);
      const id = await open(page, "DS13", Array.from({ length: 20 }, (_, index) => use(`Item ${index}`, "old", (index % 4) * 120, Math.floor(index / 4) * 30, [100, 20], { overrides: { label: `Text ${index}`, ...(index === 19 ? { flag: true } : {}) } })), [labelled("old", "Old row", "label", RED), labelled("new", "New row", "caption", BLUE)]);
      await library(page, "Components");
      await pick(page, "Old row");
      const section = page.getByTestId("component-detail-panel");
      const target = section.getByLabel("New component");
      await manage(page);
      if (!(await target.isVisible())) await section.getByText(/^Move instances/).first().click();
      await target.selectOption("new");
      await section.getByLabel("Field label").selectOption("caption");
      const before = (await storedProject(page, id)).document;
      await section.getByText(/Migration blocked: /).waitFor();
      expect(await section.getByRole("button", { name: /^Confirm migration/ }).isDisabled()).toBe(true);
      await section.getByLabel("Field flag").selectOption({ label: "Discard field" });
      await section.getByRole("button", { name: "Confirm migration (20 instances)" }).click();
      const moved = await storedWhen(page, id, (all) => all.every((node) => (node.component_ref as { value: string }).value === "new"), "all twenty");
      for (let index = 0; index < 20; index += 1) expect(byName(nodesOf(moved), `Item ${index}`).overrides).toEqual({ caption: `Text ${index}` });
      await shows(page, 98, 1, BLUE, "the new row is drawn");
      await undo(page);
      await until(async () => nodesOf((await storedProject(page, id)).document), (all) => JSON.stringify(all) === JSON.stringify(nodesOf(before)), "one undo");
    }));

  it("M2-03.04: a renamed token goes out as a file and comes back with the same type, alias, value and use, here and in another project", T, () =>
    inContext(async (page) => {
      const token = (id: string, name: string, alias: string | null) => ({ id: parseId(id), name, kind: { kind: "color" }, value: alias ? null : { r: 20, g: 40, b: 200, a: 255 }, alias: alias ? parseId(alias) : null }) as unknown as Token;
      const painted = (name: string, x: number) => layer("rect", name, [x, 0, 80, 80], { rgb: BLUE, token_bindings: { fill: parseId("t-brand") } } as Partial<Node>);
      const first = await importFile(page, app.base, await pack(documentOf("Tokens", [[painted("One", 0), painted("Two", 100)]], [], [token("t-indigo", "base.indigo", null), token("t-brand", "semantic.brand", "t-indigo")])));
      const tokensOf = async (id: string) => (await storedProject(page, id)).document.tokens as Token[];
      await library(page, "Colors");
      await page.getByRole("button", { name: /semantic\.brand/ }).first().click();
      await page.getByLabel("Color token name").fill("semantic.main");
      await page.getByRole("button", { name: "Save color" }).click();
      const source = await until(() => tokensOf(first), (all) => all.some((item) => item.name === "semantic.main"), "renamed");
      const use = page.getByRole("button", { name: /semantic\.main[\s\S]*uses: 2/ });
      await use.waitFor();

      await library(page, "Token system");
      const load = async (bytes: Buffer) => {
        await page.getByTestId("token-exchange").waitFor();
        if (await page.locator("[data-testid=token-exchange]:not([open])").count()) await page.locator("[data-testid=token-exchange] > summary").click();
        await page.getByLabel("Load a token file").setInputFiles({ name: "tokens.json", mimeType: "application/json", buffer: bytes });
        await page.getByRole("button", { name: "Show what will change" }).click();
      };
      await page.locator("[data-testid=token-exchange] > summary").click();
      await page.getByRole("button", { name: "Save the tokens to a file" }).click();
      const file = await downloadOf(page, () => page.getByRole("link", { name: "Download JSON file" }).click());
      const before = (await storedProject(page, first)).document;
      await load(file.bytes);
      await page.waitForTimeout(900);
      const again = page.getByRole("button", { name: /^Merge \(/ });
      if ((await again.count()) && (await again.isEnabled())) await again.click();
      await page.waitForTimeout(900);
      expect(nodesOf((await storedProject(page, first)).document)).toEqual(nodesOf(before));
      expect(await tokensOf(first)).toEqual(before.tokens);
      await library(page, "Colors");
      await use.waitFor();

      const second = await open(page, "Target", [layer("rect", "Painted", [0, 0, 80, 80], { rgb: RED })], []);
      await library(page, "Token system");
      await load(file.bytes);
      await page.getByRole("button", { name: /^Merge \(/ }).click();
      const got = await until(() => tokensOf(second), (all) => all.length === 2, "two imported tokens");
      const target = (all: Token[], item: Token) => all.find((other) => other.id.value === item.alias?.value);
      // The colour of an alias is that of its target; only the reference goes into the file.
      const plain = (all: Token[]) => all.map((item) => ({ name: item.name, kind: item.kind, value: (target(all, item) ?? item).value, alias: target(all, item)?.name ?? null })).sort((a, b) => a.name.localeCompare(b.name));
      expect(plain(got)).toEqual(plain(source));
    }));

  it("a component and one of its looks are dragged from the library into a frame; one undo each", T, () =>
    inContext(async (page) => {
      const id = await open(page, "Drag", [layer("frame", "Board", [0, 0, 600, 400], { rgb: [250, 250, 250] })], [button()]);
      await library(page, "Components");
      const canvas = canvasOf(page);
      const box = (await canvas.boundingBox())!;
      const [x, y, zoom] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
      /** A point of the page inside the canvas. */
      const at = (px: number, py: number) => ({ x: (px - x) * zoom, y: (py - y) * zoom });
      expect(box.width).toBeGreaterThan(300);
      const cardOf = page.getByTestId("component-library-list").getByRole("listitem").filter({ hasText: "Button" });
      await cardOf.getByRole("img", { includeHidden: true }).or(cardOf.locator("img")).first().waitFor({ state: "attached" });
      await cardOf.dragTo(canvas, { targetPosition: at(200, 100) });
      const first = nodesOf(await storedWhen(page, id, (all) => all.some((node) => node.kind === "instance"), "the dropped component")).find((node) => node.kind === "instance")!;
      const board = byName(nodesOf((await storedProject(page, id)).document), "Board");
      expect(first.parent_id).toEqual(board.id);
      const middle = { x: first.geometry.x + first.geometry.width / 2, y: first.geometry.y + first.geometry.height / 2 };
      expect(Math.abs(middle.x - 200)).toBeLessThan(4);
      expect(Math.abs(middle.y - 100)).toBeLessThan(4);
      await shows(page, Math.round(first.geometry.x) + 4, Math.round(first.geometry.y) + 4, BLUE, "the button is drawn where it was dropped");

      await pick(page, "Button");
      const look = page.getByTestId("component-matrix-cell").filter({ hasText: "secondary" }).first().getByTestId("component-matrix-look");
      // The pictures of the looks come one by one and move what lies below them.
      const looks = page.getByTestId("component-matrix").getByTestId("component-matrix-look");
      await until(() => looks.locator("img").count(), (count) => count === 3, "the pictures of three looks");
      await look.scrollIntoViewIfNeeded();
      await look.dragTo(canvas, { targetPosition: at(200, 300) });
      const both = nodesOf(await storedWhen(page, id, (all) => all.filter((node) => node.kind === "instance").length === 2, "the dropped look")).filter((node) => node.kind === "instance");
      expect(both.map((node) => (node.variant as { tone?: string } | undefined)?.tone).sort()).toContain("secondary");
      await undo(page);
      await storedWhen(page, id, (all) => all.filter((node) => node.kind === "instance").length === 1, "one undo takes the last one away");
    }));

  it("a component put in an auto layout from a phone is in sight, where the layout took it", T, () =>
    inContext(async (page) => {
      const row = layer("rect", "Above", [40, 40, 400, 200], { inside: "Board", rgb: RED });
      const id = await open(page, "Phone", [layer("frame", "Board", [0, 0, 1200, 900], { rgb: [250, 250, 250], layout: { kind: "column", gap: 24, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" } }), row], [button()]);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(".lh-design-panel-controls").getByRole("button", { name: "Library", exact: true }).click();
      await page.getByRole("dialog").getByTestId("library-section").selectOption("components");
      await page.getByRole("dialog").getByRole("button", { name: /^Insert/ }).first().click();
      const now = nodesOf(await storedWhen(page, id, (all) => all.some((node) => node.kind === "instance"), "the component"));
      expect(now.find((node) => node.kind === "instance")!.parent_id).toEqual(byName(now, "Board").id);
      const canvas = (await canvasOf(page).boundingBox())!;
      const corner = page.locator('.lh-canvas-stage [data-handle="se"]').first();
      const name = page.getByTestId("selected-bar");
      await until(async () => [await corner.boundingBox(), await name.boundingBox()] as const, ([box, bar]) => Boolean(box && bar && box.x > canvas.x && box.x + box.width < canvas.x + canvas.width && box.y > canvas.y && box.y + box.height < bar.y), "the new layer stands clear of the edges and the tools");
      // The notes of the canvas do not lie on the name of the layer.
      const notes = page.getByTestId("canvas-notes");
      if (await notes.count()) expect((await notes.boundingBox())!.y + (await notes.boundingBox())!.height).toBeLessThanOrEqual((await name.boundingBox())!.y);
    }));

  // Names for a screen reader in the long inspector stood outside its scrolling part: they made the whole editor
  // scroll, and Safari moved it up as soon as the list of layers got the focus.
  it("making a component leaves the editor in its place", T, () =>
    inContext(async (page) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, "In place", [layer("frame", "Card", [40, 40, 300, 200], { rgb: RED }), { ...layer("text", "Title", [20, 20, 200, 30], { inside: "Card", rgb: BLUE, ...words("Bowl") }) }], []);
      await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: /^Card/ }).first().click({ button: "right" });
      await page.getByRole("menu").getByRole("menuitem", { name: /^Create component/ }).click();
      await page.getByTestId("instance-may-change").waitFor({ state: "attached" });
      const place = () => page.locator("#main").evaluate((main) => ({ up: main.scrollTop, hidden: main.scrollHeight - main.clientHeight }));
      await page.waitForTimeout(500);
      expect(await place()).toEqual({ up: 0, hidden: 0 });
    }));
});
