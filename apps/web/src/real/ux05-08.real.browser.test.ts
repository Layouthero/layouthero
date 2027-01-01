// @vitest-environment node
/**
 * UX05–UX08 of docs/production-plan/audit/UX-RECHECK-2026-12-22.md: acceptance and negative case of each ID in the
 * production build, real Chromium, real engine and the browser's own IndexedDB. One test per ID.
 */
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from "vitest";
import type { Page } from "playwright";
import { NEEDS_DEVTOOLS, canvasOf, close, coloursAt, createBlank, cutOffByNextPage, draw, layerNames, nodesOf, pointAt, saved, select, settledJson, startRealApp, storedJson as storedProject, storedJsonWhen as storedWhen, until, type RealApp, type StoredNode } from "../test/realApp.ts";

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
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: app.base });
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
/** Names of the selected layers as the tree shows them, and the ids the canvas outlines. */
const selectedNames = (page: Page) =>
  page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) => items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!).sort());
const selectedIds = (page: Page) => page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) => items.map((item) => item.getAttribute("data-node-id")!).sort());
const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const geometry = (node: StoredNode) => [node.geometry.x, node.geometry.y, node.geometry.width, node.geometry.height].map((value) => Math.round(value * 100) / 100);
const field = (page: Page, name: "x" | "y" | "width" | "height") => page.locator(`[data-geometry-field="${name}"]`);

async function place(page: Page, name: string, x: number, y: number, width: number, height: number): Promise<void> {
  await select(page, name);
  for (const [key, value] of Object.entries({ x, y, width, height }) as Array<["x" | "y" | "width" | "height", number]>) {
    await field(page, key).fill(String(value));
    await field(page, key).press("Enter");
  }
}
/** Undo and redo are read from the store, so the count of undo steps is exact. */
const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
async function clickAt(page: Page, x: number, y: number, options: { shift?: boolean; double?: boolean } = {}): Promise<void> {
  const [px, py] = await pointAt(page, x, y);
  if (options.shift) await page.keyboard.down("Shift");
  await page.mouse.click(px, py, { clickCount: options.double ? 2 : 1 });
  if (options.shift) await page.keyboard.up("Shift");
}
async function drag(page: Page, from: [number, number], to: [number, number], release = true): Promise<void> {
  const [ax, ay] = await pointAt(page, ...from);
  const [bx, by] = await pointAt(page, ...to);
  await page.mouse.move(ax, ay);
  await page.mouse.down();
  await page.mouse.move(bx, by, { steps: 8 });
  if (release) await page.mouse.up();
}

/** Two rectangles at known places and a frame, all drawn with the tools and set with the inspector. */
async function scene(page: Page, title: string): Promise<string> {
  const id = await createBlank(page, app.base, title);
  await draw(page, "f", [60, 60], [260, 260]);
  await draw(page, "r", [320, 60], [380, 120]);
  await draw(page, "r", [440, 60], [500, 120]);
  await place(page, "Frame 1", 0, 0, 200, 200);
  await place(page, "Rectangle 1", 300, 0, 80, 60);
  await place(page, "Rectangle 2", 300, 140, 80, 60);
  await saved(page);
  await canvasOf(page).focus();
  await page.keyboard.press("v");
  await page.keyboard.press("Shift+1");
  return id;
}

describe("UX recheck on the real path, UX05–UX08", () => {
  it("UX05: canvas, tree, Shift, marquee, order and groups keep exact ids and geometry; locked, hidden and cyclic moves are refused", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await scene(page, "Selection");
    const start = nodesOf((await storedProject(page, id)).document);
    const idOf = (name: string) => byName(start, name).id;

    // Nest a rectangle by dragging its row onto the frame: it keeps its place on the page.
    await place(page, "Rectangle 1", 40, 40, 80, 60);
    await row(page, "Rectangle 1").dragTo(row(page, "Frame 1"));
    const nested = nodesOf(await storedWhen(page, id, (nodes) => byName(nodes, "Rectangle 1").parent_id === idOf("Frame 1"), "nested"));
    expect(geometry(byName(nested, "Rectangle 1"))).toEqual([40, 40, 80, 60]);
    expect(await page.evaluate(() => window.getSelection()!.toString()), "dragging a row marks no text").toBe("");
    // The same nested layer selected on the canvas (double click enters the frame), then in the tree.
    await canvasOf(page).focus();
    await page.keyboard.press("Escape");
    await clickAt(page, 80, 70, { double: true });
    await until(() => selectedIds(page), (ids) => ids.join() === idOf("Rectangle 1"), "nested layer from the canvas");
    await row(page, "Frame 1").click();
    await row(page, "Rectangle 1").click();
    expect(await selectedIds(page)).toEqual([idOf("Rectangle 1")]);

    // Shift adds and removes on the canvas; the marquee takes what it touches.
    await clickAt(page, 340, 170);
    await until(() => selectedNames(page), (names) => names.join() === "Rectangle 2", "one layer");
    await clickAt(page, 170, 170, { shift: true });
    await until(() => selectedNames(page), (names) => names.join() === "Frame 1,Rectangle 2", "two layers");
    await clickAt(page, 170, 170, { shift: true });
    await until(() => selectedNames(page), (names) => names.join() === "Rectangle 2", "one layer again");
    await drag(page, [280, 120], [400, 220]);
    await until(() => selectedNames(page), (names) => names.join() === "Rectangle 2", "marquee over one layer");

    // Order by keyboard in the tree, then a group by keyboard; geometry on the page does not move.
    await row(page, "Rectangle 2").click();
    const rootsBefore = (await storedProject(page, id)).document.manifest.pages[0]!.ordered_root_ids;
    await row(page, "Rectangle 2").press("Alt+ArrowDown");
    const reordered = await until(async () => (await storedProject(page, id)).document.manifest.pages[0]!.ordered_root_ids, (roots) => roots.join() !== rootsBefore.join(), "order changed");
    expect(reordered).toEqual([...rootsBefore].reverse());
    await select(page, "Frame 1", "Rectangle 2");
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+g");
    const grouped = nodesOf(await storedWhen(page, id, (nodes) => nodes.some((node) => node.kind === "group"), "grouped"));
    const group = grouped.find((node) => node.kind === "group")!;
    expect(group.name).toBe("Group 1");
    expect(geometry(group)).toEqual([0, 0, 380, 200]);
    expect([...group.children].sort()).toEqual([idOf("Frame 1"), idOf("Rectangle 2")].sort());
    for (const name of ["Frame 1", "Rectangle 1", "Rectangle 2"]) expect(byName(grouped, name).id).toBe(idOf(name));

    // Cyclic: the group cannot be dropped into its own frame.
    const before = JSON.stringify((await storedProject(page, id)).document);
    const from = (await row(page, "Group 1").boundingBox())!;
    const to = (await row(page, "Frame 1").boundingBox())!;
    await page.mouse.move(from.x + 60, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 6 });
    await page.getByTestId("layer-drop-hint").getByText(/Can't drop here/).waitFor();
    await page.mouse.up();
    // Escape during a drag on the canvas leaves everything where it was.
    await row(page, "Group 1").click();
    await drag(page, [340, 170], [420, 260], false);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(JSON.stringify((await settledJson(page, id)).document)).toBe(before);

    // Locked and hidden: the canvas does not pick them and Delete does not remove them.
    await row(page, "Rectangle 2").hover();
    await page.getByRole("button", { name: "Lock Rectangle 2" }).click();
    await row(page, "Rectangle 1").hover();
    await page.getByRole("button", { name: "Hide Rectangle 1" }).click();
    const guarded = JSON.stringify(nodesOf(await storedWhen(page, id, (nodes) => byName(nodes, "Rectangle 2").locked === true && byName(nodes, "Rectangle 1").visible === false, "locked and hidden")));
    await canvasOf(page).focus();
    await page.keyboard.press("Escape");
    await clickAt(page, 340, 170, { double: true });
    await clickAt(page, 80, 70, { double: true });
    expect(await selectedNames(page)).not.toEqual(expect.arrayContaining(["Rectangle 1"]));
    expect(await selectedNames(page)).not.toEqual(expect.arrayContaining(["Rectangle 2"]));
    // A press on the locked row chooses nothing; the list has the focus, and Delete there is about that row.
    await row(page, "Rectangle 2").click({ force: true });
    await page.keyboard.press("Delete");
    await page.getByText("Can't delete: Rectangle 2 is locked.").first().waitFor({ state: "attached" });
    expect(JSON.stringify(nodesOf((await settledJson(page, id)).document))).toBe(guarded);
    // On the canvas a press on the locked layer leaves nothing chosen that Delete could take.
    await canvasOf(page).focus();
    await clickAt(page, 340, 170);
    expect(await selectedNames(page)).toEqual([]);
    await page.keyboard.press("Delete");
    expect(JSON.stringify(nodesOf((await settledJson(page, id)).document))).toBe(guarded);
    await end();
  });

  it("UX06: duplicate, Alt-drag, style, paste in place and into another project are one undo each; a blocked parent, unsafe SVG and a missing image are refused", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await scene(page, "Copies");
    const nodes = async () => nodesOf((await storedProject(page, id)).document);
    const before = JSON.stringify(await nodes());
    const undone = async (what: string) => {
      await canvasOf(page).focus();
      await undo(page);
      await until(async () => JSON.stringify(await nodes()), (now) => now === before, `${what}: one undo restores everything`);
    };

    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+d");
    const duplicated = nodesOf(await storedWhen(page, id, (list) => list.length === 4, "duplicated"));
    expect(new Set(duplicated.map((node) => node.id)).size).toBe(4);
    await undone("duplicate");

    await row(page, "Rectangle 2").click();
    await canvasOf(page).focus();
    await page.keyboard.down("Alt");
    await drag(page, [340, 170], [440, 170], false);
    await page.locator('[data-alt-duplicate="on"]').waitFor();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    const copies = nodesOf(await storedWhen(page, id, (list) => list.length === 4, "Alt-drag copy"));
    expect(geometry(byName(copies, "Rectangle 2"))).toEqual([300, 140, 80, 60]);
    await undone("Alt-drag");

    // Copy, then paste in place: the same coordinates, a new id.
    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+c");
    await page.getByText("Copied to the clipboard.").first().waitFor();
    await page.keyboard.press("ControlOrMeta+Shift+v");
    const inPlace = nodesOf(await storedWhen(page, id, (list) => list.length === 4, "pasted in place"));
    expect(inPlace.filter((node) => geometry(node).join() === "300,0,80,60")).toHaveLength(2);
    await undone("paste in place");

    // Style from the blue ellipse to a white rectangle: paint and nothing else.
    await draw(page, "o", [500, 420], [560, 480]);
    await storedWhen(page, id, (list) => list.some((node) => node.name === "Ellipse 1"), "an ellipse");
    await row(page, "Ellipse 1").click();
    await page.locator('[id$="-color"]').first().fill("#1428c8");
    await page.keyboard.press("Enter");
    await storedWhen(page, id, (list) => JSON.stringify(byName(list, "Ellipse 1")?.paint).includes('"r":20'), "with its own colour");
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+Alt+c");
    await page.getByText("Style copied.").first().waitFor();
    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+Alt+v");
    await page.getByText(/Style pasted\./).first().waitFor();
    const styled = nodesOf(await storedWhen(page, id, (list) => JSON.stringify(byName(list, "Rectangle 1").paint) !== JSON.stringify(byName(list, "Rectangle 2").paint), "style applied"));
    expect(byName(styled, "Rectangle 1").paint).toEqual(byName(styled, "Ellipse 1").paint);
    expect(geometry(byName(styled, "Rectangle 1"))).toEqual([300, 0, 80, 60]);

    // A blocked parent: the paste asks for another place and the cancelled paste changes nothing.
    await row(page, "Rectangle 1").click();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+c");
    await page.getByText("Copied to the clipboard.").first().waitFor();
    await row(page, "Frame 1").click();
    await page.getByRole("button", { name: "Lock Frame 1" }).click();
    await storedWhen(page, id, (list) => byName(list, "Frame 1").locked === true, "frame locked");
    const locked = JSON.stringify(await nodes());
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+v");
    const chooser = page.getByRole("dialog").filter({ hasText: "Choose a parent" });
    await chooser.waitFor();
    expect(JSON.stringify(await nodes())).toBe(locked);
    await chooser.getByRole("button", { name: "Page (root)" }).click();
    await storedWhen(page, id, (list) => list.length === 5, "pasted on the page instead");

    // Plain text from the system clipboard becomes a layer named in the language of the app.
    await page.evaluate(() => navigator.clipboard.writeText("Hello"));
    await canvasOf(page).focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+v");
    await until(nodes, (list) => list.some((node) => node.kind === "text" && node.name === "Text 1"), "pasted text");
    await undo(page);
    await until(nodes, (list) => !list.some((node) => node.kind === "text"), "undone");

    // Unsafe SVG text on the system clipboard is refused with a reason.
    const count = (await nodes()).length;
    await page.evaluate(() => navigator.clipboard.writeText('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'));
    await canvasOf(page).focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+v");
    await page.getByText(/Rejected clipboard data:/).first().waitFor();
    expect((await nodes()).length).toBe(count);
    await saved(page);

    // Another project takes the copied layer; the source stays as it is.
    await row(page, "Rectangle 2").click();
    await canvasOf(page).focus();
    // Safari's engine does not let a test read the clipboard, so what the app writes is kept on its way there.
    await page.evaluate(() => {
      const kept = window as unknown as { copied?: Promise<string> };
      const write = navigator.clipboard.write.bind(navigator.clipboard);
      navigator.clipboard.write = (items) => {
        kept.copied = items[0]!.getType("text/plain").then((blob) => blob.text());
        return write(items);
      };
    });
    await page.keyboard.press("ControlOrMeta+c");
    await page.getByText("Copied to the clipboard.").first().waitFor();
    const copied = await page.evaluate(() => (window as unknown as { copied?: Promise<string> }).copied ?? "");
    const source = JSON.stringify(await nodes());
    const other = await createBlank(page, app.base, "Receiver");
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+v");
    const received = nodesOf(await storedWhen(page, other, (list) => list.length === 1, "pasted in the other project"));
    expect(received[0]!.name).toBe("Rectangle 2");
    expect([received[0]!.geometry.width, received[0]!.geometry.height]).toEqual([80, 60]);
    expect(JSON.stringify(await nodes())).toBe(source);
    // An image whose bytes are in neither project cannot be pasted.
    await page.evaluate(async (text) => {
      const payload = JSON.parse(text) as { subtrees: Array<{ root: Record<string, unknown>; nodes: Array<Record<string, unknown>> }>; assets: Record<string, unknown> };
      const hash = "a".repeat(64);
      for (const node of [payload.subtrees[0]!.root, payload.subtrees[0]!.nodes[0]!]) Object.assign(node, { kind: "image", asset_ref: hash });
      payload.assets = { [hash]: { sha256: hash, mime_type: "image/png", byte_size: 10, dimensions: { width: 1, height: 1 } } };
      await navigator.clipboard.writeText(JSON.stringify(payload));
    }, copied);
    await page.reload();
    await canvasOf(page).focus();
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForTimeout(800);
    expect(nodesOf((await settledJson(page, other)).document)).toHaveLength(1);
    expect(await page.locator("main").innerText()).toMatch(/file is missing|Rejected clipboard data|No supported data/);
    await end();
  });

  it("UX07: the same document point at 25, 100 and 400%; fit at a negative origin, resize with Shift, measure, snapping override; a cancelled drag changes nothing", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const id = await scene(page, "Camera");
    await place(page, "Frame 1", -500, -300, 200, 200);
    await storedWhen(page, id, (nodes) => geometry(byName(nodes, "Frame 1")).join() === "-500,-300,200,200", "negative origin");
    const canvas = canvasOf(page);
    const camera = async () => (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];

    // Fit selection shows the whole frame although it starts left of and above zero.
    await row(page, "Frame 1").click();
    await canvas.focus();
    await page.keyboard.press("Shift+2");
    const inView = async () => {
      const box = (await canvas.boundingBox())!;
      const [ax, ay] = await pointAt(page, -500, -300);
      const [bx, by] = await pointAt(page, -300, -100);
      return ax >= box.x && ay >= box.y && bx <= box.x + box.width && by <= box.y + box.height;
    };
    await until(inView, Boolean, "the frame is in view");

    // The outline of the selection is where the document says, at every zoom; the stored document does not change.
    const before = JSON.stringify((await storedProject(page, id)).document);
    for (const percent of [25, 100, 400]) {
      await zoomTo(page, percent);
      const [x, y, zoom] = await camera();
      const box = (await canvas.boundingBox())!;
      const outline = (await page.locator("[data-selection-id]").first().boundingBox())!;
      expect(Math.abs(outline.x - (box.x + (-500 - x) * zoom)), `${percent}% x`).toBeLessThanOrEqual(3);
      expect(Math.abs(outline.y - (box.y + (-300 - y) * zoom)), `${percent}% y`).toBeLessThanOrEqual(3);
      expect(await page.locator("[data-selection-id]").first().getAttribute("data-selection-bounds")).toBe("-500,-300,200,200");
    }
    // Pan with the wheel and with Space: the camera moves, the frame is drawn at its new place without a trail.
    await zoomTo(page, 100);
    await page.keyboard.press("Shift+1");
    await page.waitForTimeout(300);
    const [x0] = await camera();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + 300, box.y + 300);
    await page.mouse.wheel(60, 0);
    const [x1] = await until(camera, (value) => value[0] !== x0, "wheel pan");
    await page.keyboard.down("Space");
    await page.mouse.down();
    await page.mouse.move(box.x + 360, box.y + 330, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Space");
    await until(camera, (value) => value[0] !== x1, "Space pan");
    const empty = await until(async () => coloursAt(page, [[-250, -200], [-400, -200], [340, 30]]), (colours) => close(colours[1]!, [255, 255, 255], 2) && close(colours[2]!, [217, 217, 227], 2), "layers drawn");
    expect(close(empty[0]!, [255, 255, 255], 2), "no trail beside the frame").toBe(false);
    expect(JSON.stringify((await settledJson(page, id)).document)).toBe(before);

    // Resize from the corner with Shift keeps the proportion.
    await row(page, "Rectangle 1").click();
    await canvas.focus();
    await page.keyboard.press("Shift+1");
    await page.waitForTimeout(300);
    await page.keyboard.down("Shift");
    await drag(page, [380, 60], [440, 80]);
    await page.keyboard.up("Shift");
    const resized = byName(nodesOf(await storedWhen(page, id, (nodes) => byName(nodes, "Rectangle 1").geometry.width !== 80, "resized")), "Rectangle 1");
    expect(resized.geometry.width / resized.geometry.height).toBeCloseTo(80 / 60, 2);
    await canvas.focus();
    await undo(page);
    await storedWhen(page, id, (nodes) => geometry(byName(nodes, "Rectangle 1")).join() === "300,0,80,60", "resize undone");

    // Alt over another layer measures the distance in document units.
    await page.keyboard.press("Shift+1");
    await page.waitForTimeout(300);
    await row(page, "Rectangle 1").click();
    await canvas.focus();
    await page.keyboard.down("Alt");
    await page.mouse.move(...(await pointAt(page, 340, 170)));
    await page.locator("[data-measure-side]").first().waitFor({ state: "attached" });
    expect(await page.locator("[data-measure-label]").allTextContents()).toContain("80");
    await page.keyboard.up("Alt");

    // Snapping: near the edge of another layer the move lands on it; with Ctrl or ⌘ it stays where it was dropped.
    const dropX = async (withKey: boolean): Promise<number> => {
      await row(page, "Rectangle 1").click();
      const [ax, ay] = await pointAt(page, 340, 30);
      const zoom = (await camera())[2];
      await page.mouse.move(ax, ay);
      await page.mouse.down();
      await page.mouse.move(ax + 40 * zoom, ay, { steps: 4 });
      if (withKey) await page.keyboard.down("ControlOrMeta");
      await page.mouse.move(ax + 3 / zoom * zoom, ay + 0.5, { steps: 4 });
      await page.mouse.up();
      if (withKey) await page.keyboard.up("ControlOrMeta");
      const at = byName(nodesOf((await settledJson(page, id)).document), "Rectangle 1").geometry.x;
      if (at !== 300) {
        await canvas.focus();
        await undo(page);
        await storedWhen(page, id, (nodes) => byName(nodes, "Rectangle 1").geometry.x === 300, "move undone");
      }
      return at;
    };
    expect(await dropX(false)).toBe(300);
    expect(await dropX(true)).toBeGreaterThan(300);

    // A lost pointer in the middle of a drag: no change in the document and the next drag works.
    const steady = JSON.stringify((await storedProject(page, id)).document);
    await row(page, "Rectangle 2").click();
    await drag(page, [340, 170], [400, 260], false);
    await canvas.evaluate((element) => element.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 })));
    await page.mouse.up();
    expect(JSON.stringify((await settledJson(page, id)).document)).toBe(steady);
    await row(page, "Rectangle 2").click();
    await drag(page, [340, 170], [400, 260]);
    await storedWhen(page, id, (nodes) => byName(nodes, "Rectangle 2").geometry.x > 340, "the next drag moves");
    await end();
  });

  it("UX08: mixed values, typed and scrubbed numbers, Polish text and IME are stored; a wrong value or a broken composition changes nothing", { timeout: 180_000 }, async ({ skip }) => {
    const { page, end } = await open();
    const id = await scene(page, "Values");
    const nodes = async () => nodesOf((await storedProject(page, id)).document);

    // Two layers with different widths: the field shows no single value, a typed one goes to both in one step.
    await place(page, "Rectangle 2", 300, 140, 120, 60);
    await select(page, "Rectangle 1", "Rectangle 2");
    const inspector = page.getByRole("complementary", { name: "Inspector" });
    await until(() => inspector.innerText(), (text) => /mixed/i.test(text), "mixed is shown");
    const width = field(page, "width");
    expect(Number.isFinite(Number.parseFloat(await width.inputValue()))).toBe(false);
    await width.fill("150");
    await width.press("Enter");
    await storedWhen(page, id, (list) => byName(list, "Rectangle 1").geometry.width === 150 && byName(list, "Rectangle 2").geometry.width === 150, "both widths");
    await canvasOf(page).focus();
    await undo(page);
    await storedWhen(page, id, (list) => byName(list, "Rectangle 1").geometry.width === 80 && byName(list, "Rectangle 2").geometry.width === 120, "one undo for both");

    // Scrub the label: the value follows the pointer and is one undo step.
    await row(page, "Rectangle 1").click();
    await until(() => field(page, "width").inputValue(), (value) => value === "80", "one layer in the inspector");
    const label = (await inspector.getByText("Width", { exact: true }).first().boundingBox())!;
    await page.mouse.move(label.x + 10, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(label.x + 50, label.y + label.height / 2, { steps: 8 });
    await page.mouse.up();
    const scrubbed = byName(nodesOf(await storedWhen(page, id, (list) => byName(list, "Rectangle 1").geometry.width > 80, "scrubbed")), "Rectangle 1").geometry.width;
    await canvasOf(page).focus();
    await undo(page);
    await storedWhen(page, id, (list) => byName(list, "Rectangle 1").geometry.width === 80, "scrub undone");
    expect(scrubbed).toBeGreaterThan(80);

    // A value that is not a number is explained and leaves the old one.
    const steady = JSON.stringify(await nodes());
    await field(page, "width").fill("wide");
    await field(page, "width").press("Enter");
    const reason = inspector.getByRole("alert").first();
    await reason.waitFor();
    expect(await reason.innerText()).toMatch(/number/i);
    const [panel, line] = [(await inspector.boundingBox())!, (await reason.boundingBox())!];
    expect(line.y >= panel.y && line.y + line.height <= panel.y + panel.height + 1, "the reason is in view beside the field").toBe(true);
    await field(page, "width").press("Escape");
    expect(JSON.stringify(await nodes())).toBe(steady);
    expect(await field(page, "width").inputValue()).toBe("80");

    // Polish text and a real IME composition in the layer on the canvas.
    await draw(page, "t", [600, 400], [800, 460]);
    const text = page.getByLabel("Text content");
    await text.fill("Zażółć gęślą jaźń");
    await text.blur();
    await storedWhen(page, id, (list) => list.some((node) => (node.text as { characters?: string } | undefined)?.characters === "Zażółć gęślą jaźń"), "Polish text");
    await text.focus();
    await page.keyboard.press("End");
    // Everything above is walked in every engine; the composition of an input method only where it can be made.
    if (app.engine !== "chromium") {
      await end();
      skip(true, NEEDS_DEVTOOLS);
    }
    const ime = await page.context().newCDPSession(page);
    const count = (await nodes()).length;
    await ime.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await ime.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
    // Keys during the composition are not shortcuts: no layer is made or deleted.
    await text.evaluate((element) => {
      for (const key of ["r", "Delete", "d"]) element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: true, keyCode: 229 } as KeyboardEventInit));
    });
    expect((await nodes()).length).toBe(count);
    await ime.send("Input.insertText", { text: "日本" });
    await text.blur();
    await storedWhen(page, id, (list) => list.some((node) => (node.text as { characters?: string } | undefined)?.characters === "Zażółć gęślą jaźń日本"), "composed text");
    // An interrupted composition: the text before it stays.
    await text.focus();
    await page.keyboard.press("End");
    await ime.send("Input.imeSetComposition", { text: "か", selectionStart: 1, selectionEnd: 1 });
    await ime.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
    await text.blur();
    await page.waitForTimeout(400);
    expect((await nodes()).length).toBe(count);
    await saved(page);
    await page.reload();
    await canvasOf(page).waitFor();
    await until(() => layerNames(page), (names) => names.includes("Text 1"), "reopened");
    await row(page, "Text 1").click();
    await until(() => page.getByLabel("Text content").inputValue(), (value) => value === "Zażółć gęślą jaźń日本", "text after reopening");
    await end();
  });
});

/** Zooms with the + and − keys until the toolbar shows the percentage nearest to the wanted one, then sets it exactly. */
async function zoomTo(page: Page, percent: number): Promise<void> {
  const canvas = canvasOf(page);
  await canvas.focus();
  const zoom = async () => Number((await canvas.getAttribute("data-camera"))!.split(",")[2]) * 100;
  for (let step = 0; step < 60; step += 1) {
    const now = await zoom();
    if (now / percent > 1.12) await page.keyboard.press("-");
    else if (percent / now > 1.12) await page.keyboard.press("+");
    else break;
    await page.waitForTimeout(40);
  }
  expect(Math.abs((await zoom()) / percent - 1), `zoom near ${percent}%`).toBeLessThan(0.2);
}
