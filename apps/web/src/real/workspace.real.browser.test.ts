/**
 * @vitest-environment node
 *
 * Projects, Plan, Review, starter kits and widths on the real path: the built app, the real engine and IndexedDB.
 * The older tests mount single screens in jsdom with a hand-made store.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BrowserContext, Page } from "playwright";
import type { Node } from "@layouthero/core";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, coloursOf, createBlank, cutOffByNextPage, exportProject, importFile, layerNames, nodesOf, ownServer, pack, projectIdOf, readDb, saved, select, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 240_000 };
const RED: [number, number, number] = [210, 20, 30];
const BLUE: [number, number, number] = [20, 40, 200];
/** The addresses the app is opened at: its server, and the servers that a test cuts off. */
const bases = new Set<string>();
async function inContext(run: (page: Page, context: BrowserContext) => Promise<void>): Promise<void> {
  const context = await app.context();
  const page = await context.newPage();
  const problems: string[] = [];
  bases.add(app.base);
  page.on("pageerror", (error) => void ([...bases].some((base) => cutOffByNextPage(app.engine, base, String(error))) || problems.push(String(error))));
  try {
    await run(page, context);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
  }
}
/** The first visit stores the app; after that the network is cut. The walkthrough goes on at the address it returns. */
async function offline(page: Page, context: BrowserContext): Promise<string> {
  const own = await ownServer(app);
  bases.add(own.base);
  await page.goto(`${own.base}/projects`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(() => navigator.serviceWorker.controller !== null || caches.keys().then((keys) => keys.length > 0)), Boolean, "the app is stored");
  await page.reload();
  await own.cut(context);
  return own.base;
}
const undo = (page: Page) => page.getByRole("button", { name: /^Undo/ }).first().click();
const stage = (page: Page, name: string) => page.getByRole("navigation").getByRole("link", { name, exact: true }).first().click();

describe("the workspace on the real path", () => {
  it("M1-07.01, M1-07.02: offline and with no profile a named project is made, survives a restart and is in Recent; the tutorial goes on from Help", T, () =>
    inContext(async (page, context) => {
      const base = await offline(page, context);
      const id = await createBlank(page, base, "Made offline");
      const tutorial = page.getByRole("region", { name: "Project tutorial" });
      await tutorial.getByText("Step 1 of 3").waitFor();
      await tutorial.getByRole("button", { name: "Next" }).click();
      await tutorial.getByText("Step 2 of 3").waitFor();
      await tutorial.getByRole("button", { name: "Skip tutorial" }).click();
      await tutorial.waitFor({ state: "detached" });
      await page.reload();
      await canvasOf(page).waitFor();
      expect(await tutorial.count()).toBe(0);
      await page.getByRole("button", { name: /^Open help/ }).first().click();
      await page.getByRole("button", { name: "Resume tutorial" }).click();
      await tutorial.getByText("Step 2 of 3").waitFor();
      expect(projectIdOf(page)).toBe(id);
      await page.goto(`${base}/projects`);
      await page.getByTestId("project-card").first().waitFor();
      await page.getByTestId("library-recent").click();
      expect(await page.getByTestId("project-title").allInnerTexts()).toEqual(["Made offline"]);
      expect((await readDb(page)).projects).toHaveLength(1);
    }));

  it("M1-07.03: after a rename and a change of the first screen, search finds the new name with a picture of the new revision", T, () =>
    inContext(async (page) => {
      const id = await importFile(page, app.base, await pack(documentOf("Old name", [[layer("frame", "Screen", [0, 0, 400, 300], { rgb: RED })]])));
      const list = async () => {
        await page.goto(`${app.base}/projects`);
        await page.getByTestId("project-card").first().waitFor();
      };
      const middle = async () => {
        const image = page.getByTestId("project-thumbnail-image").first();
        await image.waitFor();
        const box = (await image.boundingBox())!;
        return (await coloursOf(page, await image.screenshot(), [[Math.round(box.width / 2), Math.round(box.height / 2)]]))[0]!;
      };
      await list();
      expect(close(await middle(), RED, 12)).toBe(true);
      await page.goto(`${app.base}/p/${id}`);
      await canvasOf(page).waitFor();
      await select(page, "Screen");
      await page.locator("[id$=\"-color\"]").first().fill("#1428c8");
      await page.keyboard.press("Enter");
      await until(async () => (await coloursAt(page, [[200, 150]]))[0]!, (colour) => close(colour, BLUE, 6), "blue on the canvas");
      await saved(page);
      await storedWhen(page, id, (all) => JSON.stringify(all[0]!.paint).includes('"b":200'), "the fill");
      await list();
      await page.getByTestId("project-menu-button").first().click();
      await page.getByRole("menuitem", { name: /^Rename/ }).click();
      await page.getByTestId("rename-dialog-input").fill("Brand new name");
      await page.getByTestId("rename-dialog-save").click();
      await page.getByText("Brand new name").first().waitFor();
      await page.getByTestId("projects-search").fill("old name");
      await page.getByTestId("projects-no-results").waitFor();
      await page.getByTestId("projects-search").fill("brand new");
      expect(await page.getByTestId("project-title").allInnerTexts()).toEqual(["Brand new name"]);
      await until(middle, (colour) => close(colour, BLUE, 12), "the picture of the last revision");
      const revision = (await storedProject(page, id)).document.manifest.revision;
      expect(await page.getByTestId("project-card").getAttribute("data-document-revision")).toBe(String(revision));
    }));

  it("M1-05.02: at 320 px the layers are a drawer that Esc closes, focus goes back and the canvas can be used", T, () =>
    inContext(async (page) => {
      await importFile(page, app.base, await pack(documentOf("Narrow", [[layer("rect", "Box", [0, 0, 120, 120], { rgb: RED })]])));
      await page.setViewportSize({ width: 320, height: 700 });
      const opener = page.getByRole("button", { name: "Layers", exact: true }).first();
      await opener.focus();
      await page.keyboard.press("Enter");
      const drawer = page.getByRole("dialog");
      await drawer.getByRole("treeitem", { name: /^Box/ }).waitFor();
      await page.keyboard.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      expect(await opener.evaluate((element) => element === document.activeElement)).toBe(true);
      const canvas = canvasOf(page);
      await canvas.scrollIntoViewIfNeeded();
      const box = (await canvas.boundingBox())!;
      expect(box.width).toBeGreaterThan(200);
      expect(box.x + box.width).toBeLessThanOrEqual(321);
      const at: [number, number] = [box.x + box.width / 2, box.y + Math.min(box.height, 700 - box.y) / 2];
      expect(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x!, y!)?.closest('[role="application"]')), at)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }));

  it("M2-01.03: a heading that wraps pushes the description down on the canvas, and undo brings the first picture back", T, () =>
    inContext(async (page) => {
      const column = { kind: "column", gap: 24, padding: { top: 40, right: 20, bottom: 20, left: 20 }, align: "start" } as Node["layout"];
      const id = await importFile(page, app.base, await pack(documentOf("Forma", [[
        layer("frame", "Forma", [0, 0, 390, 794], { rgb: [255, 255, 255], layout: column }),
        layer("text", "Heading", [20, 40, 350, 48], { inside: "Forma", rgb: [220, 0, 0], size_mode: ["fixed", "hug"], ...words("Forma", 40) }),
        layer("text", "Description", [20, 112, 350, 24], { inside: "Forma", rgb: [0, 0, 220], size_mode: ["fixed", "hug"], ...words("Meble na lata", 16) }),
      ]])));
      /** First and last row of the canvas picture with red (heading) and blue (description) ink, in document pixels. */
      const rows = async () => {
        const canvas = canvasOf(page);
        const [, cy, zoom] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
        const png = (await canvas.screenshot()).toString("base64");
        const found = await page.evaluate(async (data) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
          context.drawImage(bitmap, 0, 0);
          const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
          const range = { red: [1e9, -1], blue: [1e9, -1] };
          for (let i = 0; i < pixels.length; i += 4) {
            const [r, g, b] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
            const ink = r > 200 && g < 60 && b < 60 ? range.red : b > 200 && r < 60 && g < 60 ? range.blue : null;
            if (!ink) continue;
            const y = Math.floor(i / 4 / bitmap.width);
            ink[0] = Math.min(ink[0]!, y);
            ink[1] = Math.max(ink[1]!, y);
          }
          return range;
        }, png);
        const real = (y: number) => cy + y / zoom;
        return { heading: found.red.map(real), description: found.blue.map(real) };
      };
      await page.getByRole("button", { name: /^Fit/ }).first().click();
      const before = await until(rows, (now) => now.description[1]! < 1e6 && now.description[1]! > 0, "both texts are drawn");
      await select(page, "Heading");
      const content = page.locator("aside[data-panel=inspector] textarea").first();
      await content.fill("Przedmioty, które zmieniają przestrzeń");
      await content.press("Tab");
      await storedWhen(page, id, (all) => JSON.stringify(all).includes("zmieniają"), "the text");
      await page.keyboard.press("Escape");
      const after = await until(rows, (now) => now.description[0]! > before.description[0]! + 40, "the description moved down");
      // The ink of the last heading line may end above its box, so the gap between inks is at least the set gap.
      expect(after.description[0]! - after.heading[1]!).toBeGreaterThanOrEqual(24 - 1);
      await undo(page);
      await until(rows, (now) => Math.abs(now.description[0]! - before.description[0]!) < 1.5, "undo");
    }));

  it("M6-01.01, M6-01.02: a renamed requirement keeps its id and links, an empty one is marked in place; a new decision keeps the old one and marks what depends on it", T, () =>
    inContext(async (page) => {
      const id = await createBlank(page, app.base, "Plan");
      await page.goto(`${app.base}/p/${id}/plan`);
      await page.getByTestId("plan-mode-edit").click();
      await page.getByTestId("audience-new-name").fill("Shop owner");
      await page.getByTestId("audience-add").click();
      await page.getByTestId("scenario-new-title").fill("Buys a chair");
      await page.getByTestId("scenario-add").click();
      await page.getByTestId("requirement-new-title").fill("Basket");
      await page.getByTestId("requirement-new-acceptance").fill("The basket shows the total");
      await page.getByTestId("requirement-add").click();
      await page.getByTestId("create-frame-req-1").click();
      await page.getByTestId("requirement-frame-req-1").waitFor();
      const decide = async (decision: string) => {
        await page.getByTestId("decision-decision").fill(decision);
        await page.getByTestId("decision-rationale").fill(`Because of ${decision}`);
        await page.getByTestId("decision-submit").click();
      };
      await decide("One page");
      await page.getByTestId("requirement-scenarioIds-req-1").getByLabel("Buys a chair").check();
      await page.getByTestId("requirement-decisionIds-req-1").getByLabel("One page").check();
      const brief = async () => JSON.stringify((await readDb(page)).briefs);
      await until(brief, (text) => text.includes("One page"), "the decision is stored");
      const linked = await page.getByTestId("requirement-trace-req-1").innerText().catch(() => "");
      await page.getByLabel("Requirement title #1").fill("Shopping bag");
      await page.getByLabel("Requirement title #1").press("Enter");
      await until(brief, (text) => text.includes("Shopping bag"), "the new title is stored");
      await decide("Two pages");
      await until(brief, (text) => text.includes("Two pages"), "the second decision is stored");
      await page.waitForTimeout(700);
      await page.reload();
      await page.getByTestId("plan-mode").waitFor();
      if (await page.getByTestId("plan-mode-edit").count()) await page.getByTestId("plan-mode-edit").click();
      // The page shows a short number; the stored id is the one the links use.
      expect(await page.getByTestId("requirement-id-req-1").innerText()).toBe("#1");
      expect(await brief()).toContain('"id":"req-1"');
      expect(await page.getByLabel("Requirement title #1").inputValue()).toBe("Shopping bag");
      expect(await page.getByTestId("requirement-frame-req-1").innerText()).toContain("Basket");
      expect(await page.getByTestId("requirement-scenarioIds-req-1").getByLabel("Buys a chair").isChecked()).toBe(true);
      expect(await page.getByTestId("requirement-decisionIds-req-1").getByLabel(/^One page/).isChecked()).toBe(true);
      expect(await page.getByTestId("requirement-trace-req-1").innerText().catch(() => "")).toBe(linked);
      const decisions = page.getByTestId("decision-list").getByRole("listitem");
      expect(await decisions.evaluateAll((items) => items.map((item) => [item.getAttribute("data-decision-status"), /One page|Two pages/.exec(item.textContent!)![0]]))).toEqual([["superseded", "One page"], ["accepted", "Two pages"]]);
      await page.getByTestId("review-needed-req-1").waitFor();
      await page.getByTestId("resolve-review-req-1").click();
      await page.getByTestId("review-needed-req-1").waitFor({ state: "detached" });

      const acceptance = page.getByTestId("requirement-acceptance-req-1");
      const field = (await acceptance.evaluate((element) => element.matches("input, textarea"))) ? acceptance : acceptance.locator("input, textarea").first();
      await field.fill("");
      await field.press("Tab");
      await page.getByTestId("requirement-acceptance-error-req-1").waitFor();
      expect(await field.getAttribute("aria-invalid")).toBe("true");
    }));

  it("M4-01.05: a finding opens its layer on another page; after the fix Review shows a new audit without it", T, () =>
    inContext(async (page) => {
      const text = (name: string, rgb: [number, number, number], inside: string) => layer("text", name, [20, 20, 200, 30], { inside, rgb, ...words("Readable text", 16) });
      const id = await importFile(page, app.base, await pack(documentOf("Audit", [
        [layer("frame", "First", [0, 0, 390, 400], { rgb: [255, 255, 255] }), text("Good", [0, 0, 0], "First")],
        [layer("frame", "Second", [0, 0, 390, 400], { rgb: [255, 255, 255] }), text("Pale", [225, 225, 225], "Second")],
      ])));
      await page.goto(`${app.base}/p/${id}/review`);
      const pale = page.getByTestId("finding").filter({ has: page.locator('[data-node-id="Pale"]') });
      if (!(await pale.count())) await page.getByTestId("quality-audit-run").click();
      await pale.first().waitFor();
      expect(await page.getByTestId("quality-stale").count()).toBe(0);
      await pale.first().locator('[data-node-id="Pale"]').getByRole("link").or(pale.first().locator('[data-node-id="Pale"]').getByRole("button")).first().click();
      await page.waitForURL(/\/design\/page-2/);
      await until(() => page.getByRole("treeitem", { selected: true }).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))), (names) => names.length === 1 && names[0]!.startsWith("Pale"), "the layer is selected");
      await page.locator("[id$=\"-color\"]").first().fill("#000000");
      await page.keyboard.press("Enter");
      await storedWhen(page, id, (all) => JSON.stringify(all.find((node) => node.name === "Pale")!.paint).includes('"r":0'), "the fix");
      await stage(page, "Review");
      // Opening Review runs the audit again, so the old finding is not shown as current. That an old report open on the
      // screen is marked as out of date is proven by stage3PlanReview.browser.test.ts.
      await page.getByTestId("quality-scopes").waitFor();
      await until(() => pale.filter({ hasText: /contrast/i }).count(), (count) => count === 0, "the finding is gone");
      expect(await page.getByTestId("quality-stale").count()).toBe(0);
    }));

  it("PF20, PF21: three examples made offline look the same after export and import at three widths; the preview writes nothing; a variant by keyboard is one undo; a lost image can be attached again", T, () =>
    inContext(async (page, context) => {
      const base = await offline(page, context);
      const pictures = async () => {
        const seen: string[] = [];
        for (const width of [390, 768, 1440]) {
          await page.getByRole("group", { name: "Preview width" }).getByRole("button", { name: width === 1440 ? "Frames" : String(width), exact: true }).click();
          await canvasOf(page).focus();
          let last = "";
          await until(async () => {
            const now = (await canvasOf(page).screenshot()).toString("base64");
            const same = now === last;
            last = now;
            await page.waitForTimeout(250);
            return same;
          }, Boolean, "a still picture");
          seen.push(last);
        }
        return seen;
      };
      const without = (value: unknown) => JSON.stringify(value);
      for (const kit of ["example-landing", "example-dashboard", "example-mobile"]) {
        await page.goto(`${base}/projects/new`);
        await page.getByLabel(/Project name/i).fill(kit);
        await page.getByTestId(`starter-option-${kit}`).click();
        await page.getByRole("button", { name: /Create (empty )?project/i }).click();
        await page.waitForURL(/\/p\/[^/]+\/design\//);
        await canvasOf(page).waitFor();
        const id = projectIdOf(page);
        const start = await storedProject(page, id);
        const first = await pictures();
        expect(new Set(first).size, kit).toBeGreaterThan(1);
        expect(await storedProject(page, id), kit).toEqual(start);
        expect(await page.getByRole("button", { name: "Reattach asset" }).count(), kit).toBe(0);
        const file = await exportProject(page);
        const copy = await importFile(page, base, file.bytes);
        const second = await pictures();
        const stored = await storedProject(page, copy);
        expect(nodesOf(stored.document), kit).toEqual(nodesOf(start.document));
        expect(without(stored.document.components), kit).toBe(without(start.document.components));
        const differ = await page.evaluate(async ([left, right]) => {
          const read = async (data: string) => {
            const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
            const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
            context.drawImage(bitmap, 0, 0);
            return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
          };
          const counts: number[] = [];
          for (let i = 0; i < left!.length; i += 1) {
            const [a, b] = [await read(left![i]!), await read(right![i]!)];
            let count = a.length === b.length ? 0 : 1e9;
            for (let p = 0; p < a.length && count < 1e9; p += 4) if (Math.max(Math.abs(a[p]! - b[p]!), Math.abs(a[p + 1]! - b[p + 1]!), Math.abs(a[p + 2]! - b[p + 2]!)) > 8) count += 1;
            counts.push(count);
          }
          return counts;
        }, [first, second]);
        expect(differ, kit).toEqual([0, 0, 0]);

        if (kit === "example-dashboard") {
          const instance = nodesOf(stored.document).find((node) => node.kind === "instance")!;
          await select(page, instance.name);
          const tone = page.getByTestId("instance-variant-controls").getByRole("combobox").first();
          await tone.focus();
          await page.keyboard.press("q"); // "quiet": on macOS the arrow keys only open the system menu
          await storedWhen(page, copy, (all) => JSON.stringify(all.find((node) => node.id.value === instance.id.value)!.variant) !== JSON.stringify(instance.variant), "the variant");
          await undo(page);
          await storedWhen(page, copy, (all) => JSON.stringify(all.find((node) => node.id.value === instance.id.value)!.variant) === JSON.stringify(instance.variant), "undo");
        }
      }

      // The image of one project is lost from the browser's storage.
      const id = projectIdOf(page);
      const url = page.url();
      await page.goto(`${base}/projects`);
      await page.getByTestId("project-card").first().waitFor();
      await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve) => {
          const request = indexedDB.open("layouthero-checkpoints");
          request.onsuccess = () => resolve(request.result);
        });
        const stores = ["assets", "assetBlobs", "assetRefs"].filter((name) => db.objectStoreNames.contains(name));
        const tx = db.transaction(stores, "readwrite");
        for (const name of stores) tx.objectStore(name).clear();
        await new Promise((resolve) => (tx.oncomplete = resolve));
        db.close();
      });
      await page.goto(url);
      await canvasOf(page).waitFor();
      await page.getByRole("button", { name: /Reattach asset/ }).first().waitFor();
      expect(nodesOf((await storedProject(page, id)).document).some((node) => node.asset_ref)).toBe(true);
      expect((await layerNames(page)).length).toBeGreaterThan(0);
    }));
});
