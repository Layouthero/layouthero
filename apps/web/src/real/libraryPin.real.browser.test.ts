/**
 * @vitest-environment node
 *
 * DS11 in the built app: a pinned library version is what the canvas and the preview of the prototype show.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Page } from "playwright";
import { DocumentStore, parseId, type Component, type Document, type Operation } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { close, coloursAt, coloursOf, importFile, pack, startRealApp, storedProject, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const RED = [200, 40, 40];
const BLUE = [40, 80, 200];
const solid = ([r, g, b]: number[]) => ({ kind: "solid" as const, r: r!, g: g!, b: b!, a: 255 });
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  fs.mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};

/** Version v1 has a red button; the button is blue now, and a second component came later. */
function project(): Document {
  const button = (id: string, name: string): Component => ({
    id: parseId(id), name, group: "Buttons", root_node_id: parseId(`${id}-root`), nodes: [layer("frame", `${id}-root`, [0, 0, 160, 48], { rgb: [200, 40, 40] })],
    overrides_whitelist: [], variant_axes: [], variants: [],
  });
  const main = button("button", "Main button");
  const store = new DocumentStore({
    document: documentOf("Pinned", [[layer("frame", "Home", [0, 0, 320, 400], { rgb: [255, 255, 255] }), layer("instance", "Buy", [80, 60, 160, 48], { inside: "Home", component_ref: main.id })]], [main]),
  });
  for (const operation of [
    { kind: "PublishLibraryRelease", version: "v1" },
    { kind: "UpdateComponent", id: main.id, patch: { node_patches: [{ id: main.root_node_id, patch: { paint: solid(BLUE) } }] } },
    { kind: "CreateComponent", component: button("later", "Later button") },
  ] as Operation[]) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  return store.getDocument();
}

it("instances follow the pin on the canvas and in the preview, and the panel says what that means", { timeout: 120_000 }, async () => {
  const context = await app.context();
  const page = await context.newPage();
  try {
    const id = await importFile(page, app.base, await pack(project()));
    const shows = (colour: number[], what: string) => until(async () => (await coloursAt(page, [[160, 84]]))[0]!, (seen) => close(seen, colour, 6), what);
    await shows(BLUE, "without a pin the instance is the current component");

    await page.getByRole("tab", { name: "Library", exact: true }).click();
    await page.getByTestId("library-section").selectOption({ label: "Versions and code" });
    await page.getByRole("button", { name: "Pin version v1" }).click();
    await shows(RED, "pinned to v1");
    const said = await page.getByTestId("release-pin-state").innerText();
    expect(said).toMatch(/Instances show version v1 \(components: 1/);
    expect(said).toContain("shows on them after you remove the pin");
    expect(said).toContain("Not in this version, shown as they are now: Later button.");
    await shot(page, "pinned");
    await until(async () => (await storedProject(page, id)).document.library?.pin, (pin) => pin === "v1", "the pin is saved");

    // The preview of the prototype: the button in it has the colour of v1 too.
    const editor = page.url();
    await page.getByTestId("open-prototype-preview").click();
    // The only frame of the project is where the preview begins.
    await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === "Frame: Home", "the preview shows the frame");
    const grid = Array.from({ length: 60 * 40 }, (_, i): [number, number] => [(i % 60) * 20 + 100, Math.floor(i / 60) * 20 + 60]);
    const has = (seen: number[][], colour: number[]) => seen.some((point) => close(point, colour, 6));
    const played = await until(async () => coloursOf(page, await page.screenshot(), grid), (seen) => has(seen, RED) || has(seen, BLUE), "the button in the preview");
    expect([has(played, RED), has(played, BLUE)]).toEqual([true, false]);
    await shot(page, "preview");
    await page.goto(editor);

    await shows(RED, "still v1 after the page is loaded again");
    await page.getByRole("tab", { name: "Library", exact: true }).click();
    await page.getByTestId("library-section").selectOption({ label: "Versions and code" });
    await page.getByRole("button", { name: "Remove pin" }).click();
    await shows(BLUE, "the current component again");
    await shot(page, "without-pin");
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
});
