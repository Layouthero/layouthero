// The assistant over a change of page and of stage in the built app: the request goes on, the answer comes to the page that is
// open by then, says what it was about, and Apply writes to the page it was made for.
import type { Locator, Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startStub } from "../test/aiStubServer.ts";
import { cutOffByNextPage, canvasOf, createBlank, draw, nodesOf, saved, startRealApp, storedJson, storedJsonWhen, until, type RealApp } from "../test/realApp.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
});

const connect = async (page: Page, endpoint: string) => {
  await page.goto(`${app.base}/settings/connections`);
  await page.getByLabel("Name in the list").fill("Local model");
  await page.getByLabel("Model server address").fill(endpoint);
  await page.getByLabel("Model", { exact: true }).fill("stub-model");
  await page.getByRole("button", { name: "Add the model and test the connection" }).click();
  await page.getByTestId("local-capabilities").waitFor();
};

it("a question goes on while another page is opened, and its answer is applied where it belongs", { timeout: 120_000 }, async () => {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  let card = "";
  const stub = await startStub({
    // Long enough to open another page meanwhile.
    delayMs: 6000,
    propose: () => ({ proposal_id: "p", summary: "Green card", operations: [{ kind: "SetStyle", id: { value: card }, paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 } }] }),
  });
  const shot = async (name: string) => {
    if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/${app.engine}-${name}.png` });
  };
  try {
    const id = await createBlank(page, app.base, "Assistant");
    await draw(page, "f", [150, 150], [450, 350]);
    card = nodesOf(await storedJsonWhen(page, id, (list) => list.length === 1, "the frame is stored"))[0]!.id;
    await saved(page);
    await connect(page, stub.profile.endpoint);
    await page.goto(`${app.base}/p/${id}/design/overview`);
    await canvasOf(page).waitFor();
    await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
    await page.getByRole("tree", { name: "Layers" }).getByRole("treeitem").first().click();
    await page.getByRole("button", { name: "AI assistant", exact: true }).click();
    const dock = page.getByTestId("ai-dock");
    await dock.getByLabel("Prompt for the assistant").fill("Make the card green");
    await dock.getByRole("button", { name: "Run assistant" }).click();
    const sent = () => stub.requests.filter((request) => request.url === "/v1/propose").length;
    await until(async () => sent(), (count) => count === 1, "the request has arrived");

    const first = page.url();
    await page.getByRole("button", { name: "New page" }).first().click();
    await until(async () => page.url(), (url) => url !== first, "the new page is open");
    await dock.getByTestId("ai-dock-running").waitFor();
    expect(await dock.getByTestId("ai-dock-asked").innerText()).toMatch(/^Asked: “Make the card green”\. Selected layers: /);
    await shot("running-other-page");
    await dock.getByTestId("ai-dock-proposal").waitFor();
    await dock.locator('[data-testid="ai-render-pair"] img').first().waitFor({ state: "attached" });
    expect(await dock.getByLabel("Prompt for the assistant").inputValue()).toBe("Make the card green");
    await shot("answer-other-page");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await shot("answer-other-page-390");
    await page.setViewportSize({ width: 1440, height: 900 });

    // A new page is an edit, so the answer is compared with the document as it is now.
    await dock.getByTestId("ai-dock-stale").waitFor();
    await shot("stale");
    await dock.getByRole("button", { name: "Compare with the current document" }).click();
    await dock.getByTestId("ai-compare-note").waitFor();
    await dock.getByRole("button", { name: "Apply change" }).click();
    await dock.getByTestId("ai-dock-applied").waitFor();
    await until(async () => JSON.stringify((await storedJson(page, id)).document), (json) => json.includes('"g":185'), "the card is green");
    await dock.getByRole("button", { name: "Undo applied change" }).click();
    await until(() => dock.getByTestId("ai-dock-applied").innerText(), (text) => text.includes("The applied change has been undone."), "the undo is said");
    await shot("undone");
    expect(sent()).toBe(1);

    // Escape closes the panel, and the keyboard is at the button that opens it.
    await dock.getByLabel("Prompt for the assistant").press("Escape");
    await dock.waitFor({ state: "detached" });
    await until(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label")), (label) => label === "AI assistant", "the focus is on the button");
    expect(problems).toEqual([]);
  } finally {
    await context.close();
    await stub.close();
  }
});

it("a page wider than the engine draws in one piece has a picture, and Review applies a proposal in parts", { timeout: 120_000 }, async () => {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  let ids: string[] = [];
  const paint = (id: string, r: number) => ({ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", r, g: 90, b: 129, a: 255 } });
  const stub = await startStub({ propose: () => ({ proposal_id: "p", summary: "Two cards", operations: [paint(ids[0]!, 16), paint(ids[1]!, 200)] }) });
  const shot = async (name: string) => {
    if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/${app.engine}-${name}.png` });
  };
  try {
    const id = await createBlank(page, app.base, "Wide");
    await draw(page, "f", [150, 150], [350, 350]);
    await draw(page, "f", [400, 150], [600, 350]);
    ids = nodesOf(await storedJsonWhen(page, id, (list) => list.length === 2, "two frames are stored")).map((node) => node.id);
    await page.getByLabel("X", { exact: true }).fill("5200");
    await page.getByLabel("X", { exact: true }).press("Enter");
    await storedJsonWhen(page, id, (list) => list.some((node) => node.geometry.x === 5200), "the second frame stands far to the right");
    await saved(page);
    await connect(page, stub.profile.endpoint);
    await page.goto(`${app.base}/p/${id}/design/overview`);
    await canvasOf(page).waitFor();
    await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "AI assistant", exact: true }).click();
    const dock = page.getByTestId("ai-dock");
    await dock.getByLabel("Prompt for the assistant").fill("Color both cards");
    await dock.getByRole("button", { name: "Run assistant" }).click();
    await dock.getByTestId("ai-dock-proposal").waitFor();
    await dock.locator('[data-testid="ai-render-pair"] img').first().waitFor({ state: "attached" });
    await shot("wide-page");
    await dock.getByRole("button", { name: "Reject proposal" }).click();

    await page.goto(`${app.base}/p/${id}/review`);
    const review = page.getByTestId("ai-approval");
    await page.locator("#ai-approval-heading").waitFor();
    // Both parts are folded until something waits in them. (WebKit calls what is folded visible.)
    const unfold = async (part: Locator, title: Locator) => {
      if (!(await part.evaluate((box) => (box as HTMLDetailsElement).open))) await title.click();
    };
    await unfold(review.locator("details").first(), page.locator("#ai-approval-heading"));
    await unfold(review.getByTestId("ai-request"), review.getByText("Ask for a new proposal"));
    await review.getByLabel("AI prompt").fill("Color both cards");
    await review.getByRole("button", { name: "Propose change" }).click();
    const proposal = review.getByTestId("ai-proposal");
    await proposal.waitFor();
    await review.getByRole("button", { name: "Approve operation 1" }).click();
    await until(() => proposal.innerText(), (text) => text.includes("status: applied in part"), "a part is applied");
    expect(await review.getByTestId("ai-stale").count()).toBe(0);
    await proposal.scrollIntoViewIfNeeded();
    await shot("review-part");
    await review.getByRole("button", { name: "Reject operation 2" }).click();
    await review.getByTestId("pending-empty").waitFor();
    expect(await review.getByTestId("ai-stale").count()).toBe(0);
    await shot("review-decided");
    expect(problems).toEqual([]);
  } finally {
    await context.close();
    await stub.close();
  }
});

it("a question goes on in Review, and its answer waits in Design, also after another visit to Review", { timeout: 120_000 }, async () => {
  const context = await app.context();
  context.setDefaultTimeout(15_000);
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  let ids: string[] = [];
  const stub = await startStub({
    delayMs: 5000,
    propose: () => ({ proposal_id: "p", summary: "Green cards", operations: ids.map((id) => ({ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 } })) }),
  });
  const shot = async (name: string) => {
    if (process.env.LH_SHOTS) await page.screenshot({ path: `${process.env.LH_SHOTS}/${app.engine}-${name}.png` });
  };
  try {
    const id = await createBlank(page, app.base, "Stages");
    await draw(page, "f", [150, 150], [350, 350]);
    await draw(page, "f", [400, 150], [600, 350]);
    ids = nodesOf(await storedJsonWhen(page, id, (list) => list.length === 2, "two frames are stored")).map((node) => node.id);
    await saved(page);
    await connect(page, stub.profile.endpoint);
    await page.goto(`${app.base}/p/${id}/design/overview`);
    await canvasOf(page).waitFor();
    await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
    await page.getByRole("button", { name: "AI assistant", exact: true }).click();
    const dock = page.getByTestId("ai-dock");
    await dock.getByLabel("Prompt for the assistant").fill("Make the cards green");
    await dock.getByRole("button", { name: "Run assistant" }).click();
    const sent = () => stub.requests.filter((request) => request.url === "/v1/propose").length;
    await until(async () => sent(), (count) => count === 1, "the request has arrived");

    const place = async (part: Locator) => (await part.boundingBox())!;
    const stage = (name: string) => page.getByRole("link", { name, exact: true }).first().click();
    await stage("Review");
    await page.locator("#ai-approval-heading").waitFor();
    await stage("Design");
    await dock.getByTestId("ai-dock-running").waitFor();
    await shot("running-after-review");
    await stage("Review");
    await page.locator("#ai-approval-heading").waitFor();
    // The answer comes while Design is not on the screen. (Review tells of it in a part that is folded.)
    await page.getByTestId("ai-unfinished-pointer").waitFor({ state: "attached" });
    await shot("answer-in-review");
    await stage("Design");
    await dock.getByTestId("ai-dock-proposal").waitFor();
    expect(await dock.getByLabel("Prompt for the assistant").inputValue()).toBe("Make the cards green");
    // The answers stand at the foot of the panel at once, so no picture moves them from under the pointer.
    const apply = dock.getByRole("button", { name: "Apply change" });
    const foot = (await place(dock)).y + (await place(dock)).height;
    expect(foot - (await place(apply)).y - (await place(apply)).height).toBeLessThanOrEqual(14);
    await dock.locator('[data-testid="ai-render-pair"] img').first().waitFor({ state: "attached" });
    expect(foot - (await place(apply)).y - (await place(apply)).height).toBeLessThanOrEqual(14);
    // A change in the list that moves between the press and the release is ticked all the same.
    const tick = dock.getByTestId("ai-dock-proposal").getByRole("checkbox").nth(1);
    const at = await place(tick);
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await dock.getByTestId("ai-dock-proposal").evaluate((result) => {
      const late = document.createElement("div");
      late.style.height = "66px";
      result.prepend(late);
    });
    await until(() => place(tick), (now) => now.y - at.y > 60, "the list has moved");
    await page.mouse.up();
    await until(() => tick.isChecked(), (checked) => !checked, "the press counts");
    await dock.getByTestId("ai-dock-chosen").waitFor();
    await stage("Review");
    await page.locator("#ai-approval-heading").waitFor();
    await stage("Design");
    await dock.getByTestId("ai-dock-chosen").waitFor();
    await shot("answer-after-review");
    expect(await dock.getByTestId("ai-dock-stale").count()).toBe(0);
    await page.getByTestId("canvas-loading").waitFor({ state: "detached" });
    await dock.getByRole("button", { name: "Apply change" }).click();
    await dock.getByTestId("ai-dock-applied").waitFor();
    await until(async () => JSON.stringify((await storedJson(page, id)).document), (json) => json.split('"g":185').length === 2, "one card is green");
    expect(sent()).toBe(1);

    // Leaving the project ends a request, and the panel says so on the way back.
    await dock.getByLabel("Prompt for the assistant").fill("Make them green again");
    await dock.getByRole("button", { name: "Run assistant" }).click();
    await until(async () => sent(), (count) => count === 2, "the second request has arrived");
    const design = new URL(page.url()).pathname;
    await page.locator('a[href="/projects"]').first().click();
    await until(async () => new URL(page.url()).pathname, (path) => path === "/projects", "the list is open");
    await page.locator(`a[href*="/p/${id}"]`).first().click();
    await until(async () => new URL(page.url()).pathname, (path) => path === design, "the project is open again");
    await until(() => dock.getByTestId("ai-dock-error").innerText(), (text) => text.includes("The request ended when the assistant was closed or the project was left."), "the ended request is told");
    expect(await dock.getByLabel("Prompt for the assistant").inputValue()).toBe("Make them green again");
    await shot("left-project");
    expect(problems).toEqual([]);
  } finally {
    await context.close();
    await stub.close();
  }
});
