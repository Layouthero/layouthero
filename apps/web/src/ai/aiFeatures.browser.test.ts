/**
 * @vitest-environment node
 *
 * The AI features where a person uses them, in real Chromium on the production build with stub model servers
 * on loopback: prices and limits in Settings, a decision, what the limit leaves out and an interrupted run in
 * the dock, several tasks and two models in Explore. AI_FEATURES_SHOTS=<directory> also writes screenshots.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { importDocument, serveApp } from "../test/browserApp.ts";
import { startOpenAiStub } from "../test/openaiStubServer.ts";

const SHOTS = process.env.AI_FEATURES_SHOTS;

const node = (id: string, kind: "frame" | "rect", name: string, parent: string | null, y: number, children: string[] = []): Node =>
  ({
    id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)), visible: true, locked: false,
    geometry: { x: 20, y, width: parent ? 60 : 400, height: parent ? 10 : 300, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 226, g: 232, b: 240, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  }) as Node;

function makeDocument(): Document {
  const rows = Array.from({ length: 60 }, (_unused, index) => `row-${index}`);
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-ai"), project_id: parseId("proj-ai"), title: "Sklep testowy", created_at: "2026-12-22T00:00:00.000Z", updated_at: "2026-12-22T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page-1"), name: "Strona", ordered_root_ids: [parseId("hero"), parseId("footer")],
        nodes: [node("hero", "frame", "Hero", null, 20, rows), ...rows.map((id, index) => node(id, "rect", `Wiersz ${index + 1}`, "hero", (index % 25) * 11)), node("footer", "frame", "Stopka", null, 360)],
      }],
    },
    tokens: [],
    components: [],
  };
}

let browser: Browser | null = null;
let app: Awaited<ReturnType<typeof serveApp>> | null = null;
let skipReason: string | null = null;
beforeAll(async () => {
  try {
    browser = await chromium.launch({ headless: true });
    app = await serveApp();
  } catch (error) {
    skipReason = error instanceof Error ? error.message.split("\n")[0]! : String(error);
  }
}, 180_000);
afterAll(async () => {
  await browser?.close();
  await app?.close();
});

async function look(page: Page, name: string): Promise<void> {
  // Nothing of the new parts may push the page sideways; a wide table scrolls in its own box.
  const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main, main *, [data-testid='ai-dock']")].filter((element) => element.scrollWidth > element.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(element).overflowX) && !element.matches(".lh-explore-table-wrap, pre, textarea")).map((element) => `${element.tagName}.${element.className}`));
  expect(wide, name).toEqual([]);
  if (!SHOTS) return;
  const size = page.viewportSize()!;
  await page.setViewportSize({ ...size, height: 3000 });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  await page.setViewportSize(size);
}

describe("AI features in the app", () => {
  for (const theme of ["light", "dark"] as const) {
    it.concurrent(`settings, dock and Explore (${theme})`, { timeout: 180_000 }, async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
      }
      let delayMs = 0;
      const options = (r: number) => ({
        content: (body: { messages: Array<{ content: string }> }) => {
          const id = /"selected_frames":\["([^"]+)"/.exec(body.messages.at(-1)!.content)?.[1] ?? "none";
          return JSON.stringify({ summary: "Nowe tło", operations: [{ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", r, g: 100, b: 200, a: 255 } }] });
        },
        usage: () => ({ prompt_tokens: 1200, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 200 } }),
        get delayMs() {
          return delayMs;
        },
      });
      const stubs = [await startOpenAiStub(options(40)), await startOpenAiStub(options(200))];
      const profiles = stubs.map((stub, index) => ({ ...stub.profile, id: `model-${index + 1}`, name: index === 0 ? "Mały model" : "Duży model" }));
      const rates = { input_per_million: 2, cached_input_per_million: 1, output_per_million: 8, tool_call: 0 };
      const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, locale: "pl-PL", colorScheme: theme });
      context.setDefaultTimeout(20_000);
      await context.addInitScript(
        ([key, value]) => {
          if (!window.localStorage.getItem(key!)) window.localStorage.setItem(key!, value!);
        },
        [
          "layouthero:preferences-v1",
          JSON.stringify({ theme, density: "comfortable", aiProfiles: { profiles, activeId: "model-1" }, aiModels: { "model-1|stub-model": { contextTokens: 4000, answerTokens: 500, prices: { date: "2026-01-01", currency: "TEST", rates } } } }),
        ] as const,
      );
      const outside: string[] = [];
      await context.route("**/*", (route) => {
        if (new URL(route.request().url()).hostname === "127.0.0.1") return route.continue();
        outside.push(route.request().url());
        return route.abort();
      });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(String(error)));
      try {
        const project = await importDocument(page, app!.base, makeDocument());

        // Dock: a decision, what does not fit, a reload in the middle of a run.
        await page.getByRole("tree").getByRole("treeitem", { name: "Hero" }).click();
        await page.getByRole("button", { name: "Asystent AI", exact: true }).click();
        const dock = page.getByTestId("ai-dock");
        await dock.getByLabel("Polecenie dla asystenta").fill("Zmień tło");
        await dock.getByTestId("ai-context-omitted").waitFor();
        await dock.getByTestId("ai-decisions").locator("summary").first().click();
        await dock.getByLabel("Decyzja", { exact: true }).fill("Tło zostaje jasne");
        await dock.getByRole("button", { name: "Zatwierdź decyzję" }).click();
        await dock.getByText("Decyzja zatwierdzona", { exact: false }).waitFor();
        await dock.getByTestId("ai-decisions").scrollIntoViewIfNeeded();
        await look(page, `dock-decision-${theme}`);
        await dock.getByTestId("ai-decisions").locator("summary").first().click();

        await dock.getByRole("button", { name: "Uruchom asystenta" }).click();
        await dock.getByTestId("ai-dock-proposal").waitFor();
        await dock.getByTestId("ai-dock-details").locator(":scope > summary").click();
        expect(await dock.getByTestId("ai-task-cost").innerText()).toContain("TEST");
        await dock.getByTestId("ai-task-cost").locator("summary").click();
        await dock.getByTestId("ai-task-cost").scrollIntoViewIfNeeded();
        await look(page, `dock-cost-${theme}`);
        expect(stubs[0]!.requests.at(-1)!.body!.messages.at(-1)!.content).toContain("Tło zostaje jasne");

        delayMs = 60_000;
        const sent = stubs[0]!.requests.length;
        await dock.getByLabel("Polecenie dla asystenta").fill("Zmień tło jeszcze raz");
        await dock.getByRole("button", { name: "Uruchom asystenta" }).click();
        await expect.poll(() => stubs[0]!.requests.slice(sent).filter((entry) => entry.method === "POST").length).toBe(1);
        await page.reload();
        delayMs = 0;
        await page.getByRole("button", { name: "Asystent AI", exact: true }).waitFor();
        if ((await dock.count()) === 0) await page.getByRole("button", { name: "Asystent AI", exact: true }).click();
        await dock.locator('[data-testid="ai-unfinished-run"][data-stage="unknown"]').waitFor();
        await dock.getByRole("button", { name: "Wyślij ponownie, koszt może być podwójny" }).waitFor();
        await dock.getByTestId("ai-unfinished").scrollIntoViewIfNeeded();
        await look(page, `dock-unfinished-${theme}`);

        // Explore: two tasks under one budget.
        await page.goto(`${app!.base}/p/${project}/explore`);
        await page.getByText("Kilka zadań naraz", { exact: true }).click();
        await page.getByLabel("Polecenie 1").fill("Zmień tło hero");
        await page.getByLabel("Polecenie 2").fill("Zmień tło stopki");
        await page.getByLabel("Ramka 2").selectOption("footer");
        await page.getByLabel("Wspólny budżet (tokeny)").fill("60000");
        await page.getByLabel("Najdłuższa odpowiedź na zadanie (tokeny)").fill("400");
        await page.getByRole("button", { name: "Uruchom zadania" }).click();
        await page.getByTestId("tasks-budget").waitFor();
        await page.getByTestId("explore-merge-preview").getByTestId("explore-preview-image").waitFor();
        await look(page, `explore-tasks-${theme}`);

        // Explore: the same command to two models, one answer applied.
        await page.getByText("Dwa modele", { exact: true }).click();
        const models = page.getByTestId("explore-models");
        await models.getByLabel("Opis zadania").fill("Zmień tło hero");
        await models.getByRole("button", { name: "Uruchom porównanie" }).click();
        // What is named as sent includes the decision approved in the dock.
        await models.getByTestId("ai-send-preview-line").click();
        for (const profile of profiles) expect(await models.getByTestId(`outbound-${profile.id}`).innerText()).toContain("Twoje decyzje");
        const first = page.getByTestId("compare-model-1-1");
        await first.getByTestId("explore-preview-image").waitFor();
        await page.getByTestId("compare-model-2-1").getByTestId("explore-preview-image").waitFor();
        await first.getByRole("radio", { name: "Nadaje się", exact: true }).check();
        await first.getByLabel("Ile minut zajęły Ci poprawki").fill("3");
        await page.getByTestId("compare-model-2-1").getByRole("radio", { name: "Nie nadaje się" }).check();
        await page.getByTestId("compare-table").getByText("1 z 1").waitFor();
        // A reload keeps the comparison: the same answers, drawn again by the engine, and the same decisions.
        await page.getByTestId("compare-table").getByText(/odrzucone 1/).waitFor();
        const table = await page.getByTestId("compare-table").innerText();
        await page.reload();
        await page.getByText("Dwa modele", { exact: true }).click();
        await first.getByTestId("explore-preview-image").waitFor();
        await page.getByTestId("compare-model-2-1").getByTestId("explore-preview-image").waitFor();
        await page.getByTestId("compare-table").getByText(/odrzucone 1/).waitFor();
        expect(await page.getByTestId("compare-table").innerText()).toBe(table);
        expect(await first.getByLabel("Ile minut zajęły Ci poprawki").inputValue()).toBe("3");
        expect(await page.getByTestId("compare-model-2-1").getByRole("radio", { name: "Nie nadaje się" }).isChecked()).toBe(true);
        await models.getByLabel("Opis zadania").fill("Zmień tło hero");
        await models.getByRole("checkbox").first().check();
        await models.getByTestId("explore-preview-image").nth(2).waitFor();
        await models.getByTestId("ai-recipes").locator("summary").click();
        await models.getByLabel("Nazwa przepisu").fill("Tło hero");
        await models.getByRole("button", { name: "Zapisz jako przepis" }).click();
        await look(page, `explore-compare-${theme}`);
        await models.getByTestId("explore-merge-apply").click();
        await page.getByTestId("compare-applied").waitFor();
        // Leaving before the save lands would (correctly) open the recovery prompt.
        await page.getByTestId("status-bar").getByText(/Zapisano lokalnie/).first().waitFor();

        // Settings: limits and prices of a model, and the memory of every project.
        await page.goto(`${app!.base}/settings/connections`);
        await page.getByTestId("ai-model-settings-model-1").locator("summary").first().click();
        await page.getByTestId("connection-entry-memory").click();
        await page.getByTestId("ai-memory-card").waitFor();
        await look(page, `settings-${theme}`);

        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${app!.base}/p/${project}/explore`);
        await page.getByText("Dwa modele", { exact: true }).click();
        // The applied answer changed the project, so the kept comparison has no pictures any more.
        await page.getByText(/Projekt zmienił się od tego porównania/).waitFor();
        await page.getByTestId("compare-table").waitFor();
        await look(page, `explore-compare-narrow-${theme}`);

        expect(problems).toEqual([]);
        expect(outside).toEqual([]);
      } finally {
        await context.close();
        await Promise.all(stubs.map((stub) => stub.close()));
      }
    });
  }
});
