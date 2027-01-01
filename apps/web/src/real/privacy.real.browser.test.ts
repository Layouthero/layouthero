/**
 * @vitest-environment node
 *
 * What leaves the app, on the real path: the built app sends to a server on this machine and the test reads the
 * bytes that arrived. Only the model's answer is invented; the older tests of M3-04.01, M3-05.02, M3-02.02, AI01,
 * AI06 and AI07 replace the request, the store or the page.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { decodeArchiveBytes, parseId, type Node } from "@layouthero/core";
import { startStub, type StubOptions } from "../test/aiStubServer.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { canvasOf, close, coloursAt, cutOffByNextPage, exportProject, importFile, nodesOf, pack, readDb, settledProject, startRealApp, storedProject, storedWhen, until, withScreen, type RealApp } from "../test/realApp.ts";
import { openAddModel } from "../test/addModel.ts";

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const T = { timeout: 180_000 };
const RED: [number, number, number] = [210, 20, 30];
const GREEN: [number, number, number] = [16, 185, 129];

function scene(title: string) {
  return documentOf(title, [[
    layer("frame", "frame-a", [0, 0, 200, 200], { rgb: RED }),
    layer("text", "text-a", [10, 150, 180, 30], { inside: "frame-a", rgb: [0, 0, 0], ...words("Public words") }),
    layer("frame", "frame-b", [240, 0, 200, 200], { rgb: [240, 240, 240], semantic_role: "private" } as Partial<Node>),
    layer("text", "text-b", [250, 10, 180, 30], { inside: "frame-b", rgb: [0, 0, 0], ...words("Private words") }),
  ]]);
}

/** Saves a loopback profile in Connections, as a person would. */
async function addProfile(page: Page, endpoint: string): Promise<void> {
  await page.goto(`${app.base}/settings/connections`);
  await openAddModel(page);
  await page.getByLabel("Name in the list").fill("Test server");
  await page.getByLabel("Model server address").fill(endpoint);
  await page.getByLabel("Model", { exact: true }).fill("stub-model");
  await page.getByRole("button", { name: "Add the model and test the connection" }).click();
}

async function withModel(options: StubOptions, run: (page: Page, stub: Awaited<ReturnType<typeof startStub>>, id: string) => Promise<void>): Promise<void> {
  const stub = await startStub(options);
  const context = await app.context();
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || problems.push(String(error))));
  try {
    const id = await importFile(page, app.base, await pack(scene("Privacy")));
    await addProfile(page, stub.profile.endpoint);
    await page.getByTestId("local-capabilities").waitFor();
    await page.goto(`${app.base}/p/${id}/review`);
    await openRequest(page);
    await run(page, stub, id);
    expect(problems).toEqual([]);
  } catch (error) {
    throw await withScreen(page, error);
  } finally {
    await context.close();
    await stub.close();
  }
}
/** The form for a new proposal waits closed in Review. */
const openRequest = async (page: Page) => {
  // The first result of the quality check takes its place above this form.
  await page.locator('[data-testid="quality-audit"]:not([data-first])').waitFor();
  await page.getByTestId("ai-approval").locator("> details > summary").click();
  await page.getByTestId("ai-request").locator("> summary").click();
  await page.getByTestId("ai-provider").waitFor();
};
const propose = async (page: Page) => {
  await page.getByLabel("AI prompt").fill("Make it green");
  await page.getByRole("button", { name: "Propose change" }).click();
};
const node = (id: string, component: string) => ({ ...layer("instance", id, [20, 20, 60, 60], { component_ref: parseId(component) }) });
const operations = [
  { kind: "SetStyle", id: parseId("frame-a"), paint: { kind: "solid", r: GREEN[0], g: GREEN[1], b: GREEN[2], a: 255 } },
  { kind: "CreateComponent", component: { id: parseId("comp-new"), name: "New", root_node_id: parseId("new-root"), nodes: [layer("frame", "new-root", [0, 0, 60, 60], { rgb: [20, 40, 200] })], overrides_whitelist: [] } },
  { kind: "CreateNode", node: node("made-by-ai", "comp-new") },
];

describe("what leaves the app", () => {
  it("M3-04.01, M3-05.02, AI07: the request holds nothing of private layer B; an instance waits for its component and the set is one undo", T, () =>
    withModel({ propose: () => ({ proposal_id: "p", summary: "Green", operations }) }, async (page, stub, id) => {
      const start = await storedProject(page, id);
      await page.getByTestId("context-preview").locator("> details > summary").click();
      await page.getByTestId("context-contents").locator("> summary").click();
      const preview = page.getByTestId("context-items");
      await until(() => preview.innerText(), (text) => text.includes("Public words"), "the preview shows A");
      expect(await preview.innerText()).not.toContain("Private words");
      await propose(page);
      await page.getByTestId("ai-proposal").waitFor();
      const sent = stub.requests.filter((request) => request.url === "/v1/propose");
      expect(sent).toHaveLength(1);
      const body = JSON.stringify(sent[0]!.body);
      expect(body).toContain("Public words");
      for (const secret of ["Private words", "text-b", "frame-b"]) expect(body).not.toContain(secret);
      expect((await settledProject(page, id)).document).toEqual(start.document);

      // Operation 3 (the instance) needs operation 2 (its component).
      expect(await page.getByTestId("proposal-op-2").innerText()).toContain("operation 2");
      const third = page.getByRole("button", { name: "Approve operation 3" });
      if (!(await third.isDisabled())) {
        await third.click();
        await page.waitForTimeout(900);
        expect((await settledProject(page, id)).document).toEqual(start.document);
      }
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      const done = await storedWhen(page, id, (all) => all.some((item) => item.id.value === "made-by-ai"), "the whole set");
      expect(done.components).toHaveLength(1);
      expect(done.manifest.revision).toBe(start.document.manifest.revision + 1);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      const undone = await storedWhen(page, id, (all) => !all.some((item) => item.id.value === "made-by-ai"), "one undo");
      expect(undone.components).toEqual(start.document.components);
      expect(nodesOf(undone)).toEqual(nodesOf(start.document));
      await page.goto(`${app.base}/p/${id}/design/page-1`);
      await canvasOf(page).waitFor();
      await until(async () => (await coloursAt(page, [[100, 100]]))[0]!, (colour) => close(colour, RED, 6), "the first colour is drawn again");
    }));

  it("AI06: one bad operation in the model's answer voids the whole answer", T, () =>
    withModel({ propose: () => ({ proposal_id: "p", summary: "Half", operations: [operations[0], { kind: "SetStyle", id: parseId("not-there"), paint: { kind: "none" } }] }) }, async (page, stub, id) => {
      const before = await readDb(page);
      await propose(page);
      await until(async () => stub.requests.filter((request) => request.url === "/v1/propose").length, (count) => count === 1, "asked");
      await page.getByRole("alert").first().waitFor();
      expect(await page.getByTestId("ai-proposal").count()).toBe(0);
      await page.waitForTimeout(900);
      expect((await readDb(page)).projects).toEqual(before.projects);
      expect((await storedProject(page, id)).document.manifest.revision).toBe(1);
    }));

  it("M3-02.02, AI01: a redirect is not followed, so no content reaches the other address; other hosts are refused before a request", T, async () => {
    const reached: string[] = [];
    const elsewhere = http.createServer((request, response) => {
      reached.push(`${request.method} ${request.url}`);
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "*");
      response.end("{}");
    });
    await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
    const target = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/v1/propose`;
    const asked: string[] = [];
    const model = http.createServer((request, response) => {
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "*");
      if (request.method === "OPTIONS") return void response.writeHead(204).end();
      asked.push(request.url!);
      if (request.url === "/v1/propose") return void response.writeHead(307, { location: target }).end();
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ model: "stub-model", supports_text: true, tools: ["read", "propose"] }));
    });
    await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
    const context = await app.context();
    const page = await context.newPage();
    try {
      const id = await importFile(page, app.base, await pack(scene("Redirect")));
      await addProfile(page, `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`);
      await page.getByTestId("local-capabilities").waitFor();
      await page.goto(`${app.base}/p/${id}/review`);
      await openRequest(page);
      const before = (await storedProject(page, id)).document;
      await propose(page);
      await until(async () => asked.includes("/v1/propose"), Boolean, "the allowed server was asked");
      await page.getByRole("alert").first().waitFor();
      expect(reached).toEqual([]);
      expect((await storedProject(page, id)).document).toEqual(before);

      // An address outside this machine never becomes a request (the shared guard counts those).
      await addProfile(page, "http://models.example.com/v1");
      await page.getByRole("alert").first().waitFor();
      expect(app.outside).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
      for (const server of [elsewhere, model]) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
    }
  });

  it("M3-02.01: after a failure the key is in no project, history, log or exported file, and a deleted key is no longer sent", T, async () => {
    const key = "fake-key-for-tests-0123456789abcdef";
    const seen: Array<string | undefined> = [];
    const server = http.createServer((request, response) => {
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "authorization, content-type");
      if (request.method === "OPTIONS") return void response.writeHead(204).end();
      seen.push(request.headers.authorization);
      response.setHeader("content-type", "application/json");
      if (request.headers.authorization !== `Bearer ${key}`) return void response.writeHead(401).end("{}");
      // The server repeats the key in its error, as a careless one would.
      if (request.method === "POST") return void response.writeHead(500).end(JSON.stringify({ error: { message: `bad key ${key}` } }));
      response.end(JSON.stringify({ object: "list", data: [{ id: "stub-model" }] }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const context = await app.context();
    try {
      const page = await context.newPage();
      const logged: string[] = [];
      page.on("console", (message) => logged.push(message.text()));
      const id = await importFile(page, app.base, await pack(scene("Keys")));
      await page.goto(`${app.base}/settings/connections#keys`);
      await page.getByLabel("Vault passphrase").fill("four plain words here");
      await page.getByLabel("Repeat passphrase").fill("four plain words here");
      await page.getByRole("button", { name: "Create vault" }).click();
      await page.locator('[data-testid=vault-state][data-state=unlocked]').waitFor();
      await page.getByTestId("connection-entry-model").click();
      await page.getByLabel("Server API type").selectOption("openai-chat");
      await page.getByLabel("Local server").selectOption("custom");
      await page.getByLabel("Model server address").fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      await page.getByLabel("Name in the list").fill("With key");
      await page.getByLabel("Model", { exact: true }).fill("stub-model");
      await page.getByLabel("API key (optional)").fill(key);
      await page.getByRole("button", { name: "Add the model and test the connection" }).click();
      await page.getByTestId("profile-key-tag").waitFor();

      // Client-side navigation keeps the vault open.
      const go = (path: string) => page.evaluate((to) => {
        history.pushState({}, "", to);
        dispatchEvent(new PopStateEvent("popstate"));
      }, path);
      await go(`/p/${id}/review`);
      await openRequest(page);
      await propose(page);
      await until(async () => seen.length, (count) => count >= 2, "the model was asked");
      await page.getByRole("alert").first().waitFor();
      expect(seen.at(-1)).toBe(`Bearer ${key}`);
      const everything = async () => [
        JSON.stringify(await readDb(page)),
        await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
        await page.locator("body").innerHTML(),
        logged.join("\n"),
      ].join("\n");
      expect(await everything()).not.toContain(key);
      await go(`/p/${id}/design/page-1`);
      await canvasOf(page).waitFor();
      const file = await exportProject(page);
      for (const entry of decodeArchiveBytes(new Uint8Array(file.bytes)).entries) expect(Buffer.from(entry.data).includes(key)).toBe(false);

      await go("/settings/connections#keys");
      await page.getByRole("button", { name: /^Delete key/ }).first().click();
      const sure = page.getByRole("alertdialog").getByRole("button", { name: /Delete/ });
      if (await sure.count()) await sure.click();
      await page.getByText("No saved keys.").waitFor();
      const count = seen.length;
      await go(`/p/${id}/review`);
      await openRequest(page);
      await propose(page);
      await page.getByRole("alert").first().waitFor();
      await page.waitForTimeout(500);
      expect(seen.slice(count).filter(Boolean)).toEqual([]);
      expect(await page.getByTestId("ai-proposal").count()).toBe(0);
    } finally {
      await context.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
