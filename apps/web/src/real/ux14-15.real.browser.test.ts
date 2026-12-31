// @vitest-environment node
/**
 * UX14 and UX15 of docs/production-plan/audit/UX-RECHECK-2026-12-22.md: acceptance and negative case of each ID in the
 * production build, real Chromium, real engine and the browser's own IndexedDB. The model of UX14 is a stub server on
 * 127.0.0.1: the app talks to it over HTTP as to a local model. No provider and no outside host is reached.
 */
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document } from "@layouthero/core";
import { makeNode, makeTwoFrameDocument } from "../product/go14.browserFixtures.ts";
import { openDeliverPart } from "../test/browserApp.ts";
import { startStub } from "../test/aiStubServer.ts";
import { canvasOf, close, coloursOf, createBlank, cutOffByNextPage, downloadOf, draw, importFile, nodesOf, pack, saved, startRealApp, storedJson as storedProject, storedJsonWhen as storedWhen, until, type RealApp, type StoredNode } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
});

async function open(): Promise<{ page: Page; requests: string[]; end: () => Promise<void> }> {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  onTestFailed(async () => {
    if (process.env.UX_SHOT) await page.screenshot({ path: `${process.env.UX_SHOT}.png` }).catch(() => undefined);
    await context.close();
  });
  const problems: string[] = [];
  const requests: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  page.on("request", (request) => requests.push(`${request.method()} ${request.url()}`));
  return {
    page,
    requests,
    end: async () => {
      await context.close();
      expect(problems).toEqual([]);
      expect(app.outside).toEqual([]);
    },
  };
}

const row = (page: Page, name: string) => page.getByRole("tree", { name: "Layers" }).getByRole("treeitem", { name: new RegExp(`^${name},`) });
const byName = (nodes: StoredNode[], name: string) => nodes.find((node) => node.name === name)!;
const contentOf = async (page: Page, id: string) => JSON.stringify((await storedProject(page, id)).document);
const nameField = (page: Page) => page.getByLabel("Name", { exact: true });
async function pick(page: Page, name: string): Promise<void> {
  await page.getByRole("tab", { name: "Properties", exact: true }).click();
  await row(page, name).first().click();
  await until(() => nameField(page).inputValue().catch(() => ""), (value) => value === name, `the inspector shows ${name}`);
}
async function rename(page: Page, to: string): Promise<void> {
  await nameField(page).fill(to);
  await nameField(page).press("Enter");
  await row(page, to).waitFor();
}
const paintOf = (node: StoredNode | undefined) => {
  const solid = (node?.paint as { solid?: { r: number; g: number; b: number } } | undefined)?.solid;
  return solid ? [solid.r, solid.g, solid.b] : null;
};
const selected = (page: Page) => page.getByRole("tree", { name: "Layers" }).locator('[role="treeitem"][aria-selected="true"]').evaluateAll((items) => items.map((item) => (item.getAttribute("aria-label") ?? "").split(",")[0]!));

describe("UX recheck on the real path, UX14–UX15", () => {
  it("UX14: the assistant proposes for the selected frame, a part is approved, a direction is explored and undone; without a provider, after a cancel and on a changed document nothing is written", { timeout: 180_000 }, async () => {
    const { page, end } = await open();
    const GREEN = [16, 185, 129];
    const RED = [200, 30, 40];
    let ids = { Card: "", Badge: "" };
    let explored = 0;
    const paint = (id: string, [r, g, b]: number[]) => ({ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", r, g, b, a: 255 } });
    const stub = await startStub({
      delayMs: (input) => (input.prompt.includes("slowly") ? 6000 : 50),
      propose: (input) => {
        if (input.prompt.includes("Explore three")) {
          explored += 1;
          return { proposal_id: `direction-${explored}`, summary: `Direction ${explored}`, operations: [paint(ids.Card, [explored * 60, 20, 200])] };
        }
        return { proposal_id: "both", summary: "Two colours", operations: [paint(ids.Card, GREEN), paint(ids.Badge, RED)] };
      },
    });
    try {
      const id = await createBlank(page, app.base, "Assistant");
      await draw(page, "f", [150, 150], [450, 350]);
      await rename(page, "Card");
      await draw(page, "r", [520, 150], [600, 200]);
      await rename(page, "Badge");
      const nodes = nodesOf(await storedWhen(page, id, (list) => Boolean(byName(list, "Badge")), "both layers are stored"));
      ids = { Card: byName(nodes, "Card").id, Badge: byName(nodes, "Badge").id };
      const start = nodes.map(paintOf);

      // Without a provider: each of the three places says so and leads to the settings; the tools work.
      await page.getByRole("button", { name: "AI assistant", exact: true }).click();
      const dock = page.getByTestId("ai-dock");
      await dock.getByTestId("ai-dock-no-provider").waitFor();
      expect(await dock.getByRole("button", { name: "Run assistant" }).isDisabled()).toBe(true);
      await draw(page, "o", [60, 500], [140, 560]);
      await storedWhen(page, id, (list) => list.length === 3, "drawing without a provider");
      await saved(page);
      await page.goto(`${app.base}/p/${id}/explore`);
      await page.getByTestId("explore-no-provider").waitFor();
      expect(await page.getByTestId("explore-generate").count()).toBe(0);
      await page.goto(`${app.base}/p/${id}/review`);
      await page.getByTestId("ai-approval").locator("> details > summary").click();
      await page.getByTestId("ai-no-provider").waitFor();
      await page.getByTestId("ai-request").locator("> summary").click();
      expect(await page.getByRole("button", { name: "Propose change" }).isDisabled()).toBe(true);
      expect(stub.requests).toEqual([]);

      await page.getByTestId("ai-no-provider").getByRole("link").click();
      await page.getByLabel("Name in the list").fill("Local model");
      await page.getByLabel("Model server address").fill(stub.profile.endpoint);
      await page.getByLabel("Model", { exact: true }).fill("stub-model");
      await page.getByRole("button", { name: "Add the model and test the connection" }).click();
      await page.getByTestId("local-capabilities").waitFor();

      // The dock: the selected frame is the context. Preview and reject leave the document alone.
      await page.goto(`${app.base}/p/${id}/design/overview`);
      await canvasOf(page).waitFor();
      await pick(page, "Card");
      await page.getByRole("button", { name: "AI assistant", exact: true }).click();
      expect(await dock.getByTestId("ai-dock-selection").getAttribute("data-node-ids")).toBe(ids.Card);
      expect(await dock.getByTestId("ai-dock-selection").innerText()).toContain("Card");
      const before = await contentOf(page, id);
      const ask = async (text: string) => {
        await dock.getByLabel("Prompt for the assistant").fill(text);
        await dock.getByRole("button", { name: "Run assistant" }).click();
      };
      await ask("Make the card green");
      await dock.getByTestId("ai-dock-proposal").waitFor();
      expect(JSON.stringify(stub.requests.at(-1)!.body)).toContain(`selected_frames\\":[\\"${ids.Card}`);
      expect(await contentOf(page, id), "a proposal alone").toBe(before);
      // The card stands left of and above the corner of the page. The picture has all of it, and the badge beside it.
      const picture = dock.locator('[data-testid="ai-render-pair"] img').first();
      await picture.waitFor({ state: "attached" });
      expect(await picture.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([450, 200]);
      await dock.getByRole("button", { name: "Reject proposal" }).click();
      await dock.getByTestId("ai-dock-proposal").waitFor({ state: "detached" });
      expect(await contentOf(page, id), "a rejected proposal").toBe(before);

      // Approved: one step, undone in one step. The cursor is still in the field, which folds when it leaves: the first
      // click counts all the same.
      await ask("Make the card green");
      await dock.getByTestId("ai-dock-proposal").waitFor();
      await dock.getByLabel("Prompt for the assistant").click();
      await page.waitForTimeout(800);
      await dock.getByRole("button", { name: "Apply change" }).click();
      await storedWhen(page, id, (list) => close(paintOf(byName(list, "Card")) ?? [0], GREEN, 0) && close(paintOf(byName(list, "Badge")) ?? [0], RED, 0), "applied");
      await dock.getByRole("button", { name: "Undo applied change" }).click();
      await storedWhen(page, id, (list) => JSON.stringify(list.slice(0, 2).map(paintOf)) === JSON.stringify(start), "undone in one step");

      // A part of it in the dock: the operation left out is not in the document, and one undo takes the part back.
      await ask("Make the card green");
      const badge = dock.getByRole("checkbox", { name: /^Change style: Badge/ });
      await badge.uncheck();
      expect(await dock.getByTestId("ai-dock-chosen").innerText()).toContain("1 of 2");
      expect(await contentOf(page, id), "choosing alone").not.toContain(`"g":${GREEN[1]}`);
      if (process.env.LH_SHOTS) await dock.getByTestId("ai-dock-proposal").screenshot({ path: `${process.env.LH_SHOTS}/ai-dock-part.png` });
      await dock.getByRole("button", { name: "Apply change" }).click();
      const some = await storedWhen(page, id, (list) => close(paintOf(byName(list, "Card")) ?? [0], GREEN, 0), "the chosen part");
      expect(paintOf(byName(nodesOf(some), "Badge"))).toEqual(start[1]);
      await dock.getByRole("button", { name: "Undo applied change" }).click();
      await storedWhen(page, id, (list) => JSON.stringify(list.slice(0, 2).map(paintOf)) === JSON.stringify(start), "the part is undone in one step");

      // Cancelled: the slow answer is dropped, also after the time it would have arrived.
      const steady = await contentOf(page, id);
      const proposals = () => stub.requests.filter((request) => request.url === "/v1/propose").length;
      const sent = proposals();
      await ask("slowly: make the card green");
      await dock.getByTestId("ai-dock-running").waitFor();
      await until(async () => proposals(), (length) => length === sent + 1, "the request has arrived");
      await dock.getByRole("button", { name: "Cancel" }).click();
      await dock.getByTestId("ai-dock-error").waitFor();
      expect(await dock.getByTestId("ai-dock-error").getAttribute("data-failure")).toBe("cancelled");
      await until(async () => stub.aborted(), Boolean, "the request was ended");
      expect(await dock.getByRole("button", { name: "Apply change" }).count()).toBe(0);
      expect(await contentOf(page, id)).toBe(steady);

      // Changed by hand meanwhile: the old proposal is stale and can not be applied.
      await ask("Make the card green");
      await dock.getByTestId("ai-dock-proposal").waitFor();
      // The assistant has the place of the inspector, so the layer is moved on the canvas.
      const placed = byName(nodesOf((await storedProject(page, id)).document), "Card").geometry.x;
      await page.locator(".lh-canvas-view").focus();
      await page.keyboard.press("ArrowRight");
      await dock.getByTestId("ai-dock-stale").waitFor();
      const apply = dock.getByRole("button", { name: "Apply change" });
      expect((await apply.count()) === 0 || (await apply.isDisabled())).toBe(true);
      const moved = await storedWhen(page, id, (list) => byName(list, "Card").geometry.x === placed + 1, "the edit by hand is kept");
      expect(nodesOf(moved).slice(0, 2).map(paintOf)).toEqual(start);
      await saved(page);

      // Review: a part of the proposal. The rejected operation is not in the document.
      await page.goto(`${app.base}/p/${id}/review`);
      await page.getByTestId("ai-approval").locator("> details > summary").click();
      await page.getByTestId("ai-request").locator("> summary").click();
      await page.getByLabel("AI prompt").fill("Two colours, please");
      await page.getByRole("button", { name: "Propose change" }).click();
      await page.getByTestId("proposal-op-1").waitFor();
      await page.getByRole("button", { name: "Reject operation 2" }).click();
      await page.getByRole("button", { name: "Approve operation 1" }).click();
      const part = await storedWhen(page, id, (list) => close(paintOf(byName(list, "Card")) ?? [0], GREEN, 0), "the approved part");
      expect(paintOf(byName(nodesOf(part), "Badge"))).toEqual(start[1]);
      await page.getByRole("button", { name: "Undo operation 1" }).click();
      await storedWhen(page, id, (list) => JSON.stringify(paintOf(byName(list, "Card"))) === JSON.stringify(start[0]), "the part is undone");
      await saved(page);

      // Explore: three directions beside the document, which stays as it is until one is chosen.
      const baseline = await contentOf(page, id);
      await page.goto(`${app.base}/p/${id}/explore`);
      await page.getByLabel("Task description").fill("Explore three colours of the card");
      await page.getByTestId("explore-generate").click();
      await page.getByTestId("explore-results").waitFor();
      expect(explored).toBe(3);
      await until(() => page.getByTestId("explore-preview-image").count(), (count) => count === 4, "the document and three directions are drawn");
      await page.getByTestId("explore-pick-direction-2").check();
      expect(await contentOf(page, id), "directions do not write").toBe(baseline);
      await page.getByTestId("explore-apply").click();
      await page.getByTestId("explore-applied").waitFor();
      await storedWhen(page, id, (list) => paintOf(byName(list, "Card"))?.[2] === 200, "the chosen direction");
      await page.getByTestId("explore-undo").click();
      const back = await storedWhen(page, id, (list) => JSON.stringify(paintOf(byName(list, "Card"))) === JSON.stringify(start[0]), "the baseline is back");
      expect(nodesOf(back)).toEqual(nodesOf(JSON.parse(baseline)));
      await end();
    } finally {
      await stub.close();
    }
  });

  it("UX15: a finding leads to its layer, code and files are read, the canvas comes back as it was, A→B plays and returns; losses are named, a link goes with its screen, nothing is sent", { timeout: 180_000 }, async () => {
    const { page, requests, end } = await open();
    const base = makeTwoFrameDocument();
    const words = (nodeId: string, y: number, characters: string, extra: object = {}) =>
      makeNode({ id: parseId(nodeId), kind: "text", name: characters, parent_id: parseId("frame-a"), geometry: { x: 20, y, width: 160, height: 30, rotation: 0 }, paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, text: { characters, font_size: 18, font_id: "noto-sans-regular-2.004" }, ...extra });
    const source = structuredClone(base) as Document;
    const nodes = source.manifest.pages[0]!.nodes;
    nodes[0]!.name = "Screen A";
    nodes[1]!.name = "Screen B";
    nodes[0]!.children = [parseId("title"), parseId("intro")];
    // Two texts that overlap (a finding of the review); a shadow on a text is not exported to CSS (a diagnostic).
    nodes.push(
      words("title", 40, "Heading", { surface: { shadows: [{ id: "shadow", visible: true, kind: "outer", blur: 2, spread: 0, offset_x: 0, offset_y: 1, color: { r: 0, g: 0, b: 0, a: 128 } }] } }),
      words("intro", 50, "Intro"),
    );
    const id = await importFile(page, app.base, await pack(source));
    requests.length = 0;

    // The place on the canvas: a layer, a zoom and a position of the person's own.
    await pick(page, "Intro");
    await canvasOf(page).focus();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.mouse.wheel(60, 90);
    await page.waitForTimeout(400);
    const camera = (await canvasOf(page).getAttribute("data-camera"))!;
    const same = async (what: string) => {
      await until(async () => canvasOf(page).getAttribute("data-camera"), (value) => value === camera, `${what}: the camera`);
      expect(await selected(page), `${what}: the selection`).toEqual(["Intro"]);
    };
    const stage = (name: string) => page.getByRole("navigation", { name: /stages/i }).getByRole("link", { name, exact: true }).click();
    const before = await contentOf(page, id);

    // Review: the finding names the layers and leads to one of them.
    await stage("Review");
    const finding = page.getByTestId("finding").filter({ hasText: "OVERLAP" }).first();
    await finding.waitFor();
    expect(await finding.innerText()).toMatch(/Heading|Intro/);
    await stage("Design");
    await canvasOf(page).waitFor();
    await same("after the review");
    await stage("Review");
    await finding.getByRole("button", { name: /Show in Design/ }).first().click();
    await canvasOf(page).waitFor();
    const led = await until(() => selected(page), (names) => names.length === 1, "the layer of the finding is selected");
    expect(["Heading", "Intro"]).toContain(led[0]);
    await pick(page, "Intro");
    await page.waitForTimeout(500);
    const again = (await canvasOf(page).getAttribute("data-camera"))!;
    expect(again, "the view of the finding is another one").not.toBe(camera);

    // Code of the layer, the files, and a loss that is named.
    await stage("Deliver");
    await page.getByTestId("export-files").waitFor();
    await openDeliverPart(page, "code");
    await page.getByTestId("code-layer-select").selectOption({ label: await page.getByTestId("code-layer-select").locator("option", { hasText: "Intro" }).first().innerText() });
    await until(() => page.getByTestId("inspect-css-code").innerText(), (code) => /font-size:\s*18px/.test(code), "the CSS of the layer");
    await openDeliverPart(page, "diagnostics");
    const diagnostics = await page.getByTestId("deliver-diagnostic").allInnerTexts();
    expect(diagnostics.filter((line) => line.includes("Shadow of a text")), diagnostics.join("\n")).toHaveLength(1);
    expect(diagnostics.find((line) => line.includes("Shadow of a text"))).toContain("Heading");
    await openDeliverPart(page, "export");
    await page.getByTestId("export-files").locator(".lh-export-single > summary").click();
    const html = await downloadOf(page, () => page.getByTestId("export-file-html").first().getByRole("button").click());
    expect(html.bytes.toString("utf8")).toContain("Heading");
    const archive = await downloadOf(page, () => page.getByTestId("export-file-lhproj").getByRole("button").click());
    expect(archive.bytes.byteLength).toBeGreaterThan(0);
    await stage("Design");
    await canvasOf(page).waitFor();
    await until(async () => canvasOf(page).getAttribute("data-camera"), (value) => value === again, "after the export: the camera");
    expect(await selected(page)).toEqual(["Intro"]);
    expect(await contentOf(page, id), "looking, reading code and exporting change nothing").toBe(before);

    // Prototype: Intro leads from A to B.
    await page.getByRole("tab", { name: /^Prototyp(e)?$/ }).click();
    await page.getByTestId("prototype-open-form").click();
    await page.getByTestId("prototype-target").selectOption({ label: "Screen B" });
    await page.getByTestId("prototype-add").click();
    await until(() => page.getByTestId("prototype-links").innerText().catch(() => ""), (text) => text.includes("Screen B"), "the link");
    await saved(page);
    await page.getByTestId("open-prototype-preview").click();
    const shown = async (name: string, colour: number[]) => {
      await until(() => page.getByTestId("play-frame-name").innerText(), (text) => text === `Frame: ${name}`, name);
      const seen = await until(async () => (await coloursOf(page, await page.getByTestId("play-frame-img").first().screenshot(), [[8, 150]]))[0]!, (value) => close(value, colour, 6), `the picture of ${name}`);
      expect(seen).toHaveLength(3);
    };
    await shown("Screen A", [220, 38, 38]);
    await page.getByRole("button", { name: "Go to: Screen B (Intro)" }).first().click();
    await shown("Screen B", [37, 99, 235]);
    await page.getByTestId("play-back").click();
    await shown("Screen A", [220, 38, 38]);
    await page.keyboard.press("Escape");
    await canvasOf(page).waitFor();
    await until(async () => canvasOf(page).getAttribute("data-camera"), (value) => value === again, "after the preview: the camera");
    expect(await selected(page)).toEqual(["Intro"]);

    // The target is deleted: its link goes with it, the editor says so and the preview, which stays on A, has none.
    await pick(page, "Screen B");
    await canvasOf(page).focus();
    await page.keyboard.press("Delete");
    await storedWhen(page, id, (list) => !list.some((node) => node.name === "Screen B"), "B is deleted");
    await page.getByTestId("editor-notice").getByText("1 link removed with it.").waitFor();
    await pick(page, "Intro");
    await page.getByRole("tab", { name: /^Prototyp(e)?$/ }).click();
    await page.getByTestId("prototype-no-links").waitFor();
    await saved(page);
    await page.getByTestId("open-prototype-preview").click();
    await shown("Screen A", [220, 38, 38]);
    expect(await page.getByTestId("play-diagnostics").count()).toBe(0);
    expect(await page.getByRole("button", { name: /^Go to: Screen B/ }).count()).toBe(0);

    // No hidden writes: the whole way asked only for files of the app itself.
    expect(requests.filter((line) => !line.startsWith(`GET ${app.base}/`) && !/^GET (blob|data):/.test(line))).toEqual([]);
    await end();
  });
});
