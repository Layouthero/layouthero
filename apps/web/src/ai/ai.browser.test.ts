/**
 * @vitest-environment node
 *
 * B2-AI browser check (real headless Chromium, production build, loopback only). A stub
 * model server on 127.0.0.1 speaks the local.ts API. Flow: Review without a profile shows the
 * honest state; Connections saves a profile that survives a reload; Review builds a real
 * proposal from the brief and applies/undoes it; the Design dock (closed by default) uses the
 * selected layer as context, shows the diff, applies one undoable batch, and Cancel aborts a
 * slow request while a manual tool still works. Output goes to an OS temp dir, or to
 * docs/production-plan/evidence/B2-AI with B2_BROWSER_WRITE=1.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium, type Browser } from "playwright";
import { startStub, type Stub } from "../test/aiStubServer.ts";
import { startOpenAiStub } from "../test/openaiStubServer.ts";
import { importKit } from "../test/kitProject.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "../..");
const repoDir = path.resolve(webDir, "../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const OUT = process.env.B2_BROWSER_WRITE === "1"
  ? path.join(repoDir, "docs/production-plan/evidence/B2-AI")
  : fs.mkdtempSync(path.join(os.tmpdir(), "b2-ai-browser-"));
fs.mkdirSync(OUT, { recursive: true });

let browser: Browser | null = null;
let skipReason: string | null = null;
let server: http.Server | null = null;
let base = "";
let distDir = "";
let externalRequests = 0;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

beforeAll(async () => {
  if (!fs.existsSync(wasmPath)) {
    skipReason = "missing lh_adapter.wasm";
    return;
  }
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    skipReason = `Chromium cannot launch: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    return;
  }
  try {
    distDir = fs.mkdtempSync(path.join(os.tmpdir(), "b2-ai-dist-"));
    await build({
      root: webDir,
      configFile: path.join(webDir, "vite.config.ts"),
      logLevel: "silent",
      build: { outDir: distDir, emptyOutDir: true },
    });
    server = http.createServer((req, res) => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0]!);
      let file = path.join(distDir, requested);
      if (!file.startsWith(distDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        file = path.join(distDir, "index.html");
      }
      res.setHeader("content-type", MIME[path.extname(file)] ?? "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  } catch (error) {
    skipReason = `production build unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  if (distDir) fs.rmSync(distDir, { recursive: true, force: true });
});

/**
 * A "model" that fills the first frame named in the prompt's context: green for the Review brief,
 * blue for the dock brief (so the dock proposal is a real change even after the Review step).
 */
function fillFirstFrame(input: { prompt: string }) {
  const match = /"selected_frames":\["([^"]+)"/.exec(input.prompt);
  const id = match?.[1] ?? "none";
  const dock = input.prompt.startsWith("Zmień kolor zaznaczonej");
  const paint = dock ? { kind: "solid", r: 40, g: 100, b: 200, a: 255 } : { kind: "solid", r: 16, g: 185, b: 129, a: 255 };
  return {
    proposal_id: "b2-stub",
    summary: dock ? "Niebieska ramka" : "Zielona ramka",
    operations: [{ kind: "SetStyle", id: { value: id }, paint }],
  };
}

describe("B2-AI browser: local model path, Review proposal and Design dock", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`profile -> Review proposal -> dock apply/undo/cancel (${theme})`, async (ctx) => {
      if (skipReason) {
        if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
        ctx.skip();
      }
      const stub: Stub = await startStub({
        propose: fillFirstFrame,
        delayMs: (input) => (input.prompt.startsWith("wolno") ? 8000 : 0),
      });
      const context = await browser!.newContext({
        viewport: { width: 1440, height: 1000 },
        locale: "pl-PL",
        colorScheme: theme,
      });
      context.setDefaultTimeout(60_000);
      await context.addInitScript(
        ([key, value]) => {
          if (!window.localStorage.getItem(key!)) window.localStorage.setItem(key!, value!);
        },
        ["layouthero:preferences-v1", JSON.stringify({ theme, density: "comfortable" })] as const,
      );
      await context.route("**/*", (route) => {
        const host = new URL(route.request().url()).hostname;
        if (host === "127.0.0.1" || host === "localhost") return route.continue();
        externalRequests += 1;
        return route.abort();
      });
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(String(e)));
      try {
        await importKit(page, base, "kit-saas", "B2 AI");
        const projectId = /\/p\/([^/]+)\//.exec(page.url())![1]!;

        // D02: no profile -> honest state, no fake proposal.
        await page.goto(`${base}/p/${projectId}/review`);
        await page.getByTestId("ai-approval").locator("> details > summary").click();
        await page.getByTestId("ai-no-provider").waitFor();
        expect(await page.getByTestId("ai-no-provider").innerText()).toContain("Brak skonfigurowanego dostawcy AI");
        await page.getByTestId("ai-request").locator("> summary").click();
        expect(await page.getByRole("button", { name: "Zaproponuj zmianę" }).isDisabled()).toBe(true);
        expect(await page.getByRole("link", { name: "Otwórz Połączenia" }).getAttribute("href")).toBe("/settings/connections");
        await page.getByTestId("ai-approval").scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(OUT, `review-no-provider-${theme}.png`) });

        // D56: save a profile in Connections; it survives a reload.
        await page.getByRole("link", { name: "Otwórz Połączenia" }).click();
        await page.getByLabel("Nazwa na liście").fill("Stub 127.0.0.1");
        await page.getByLabel("Adres serwera modelu").fill(stub.profile.endpoint);
        await page.getByLabel("Model", { exact: true }).fill("stub-model");
        await page.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }).click();
        await page.getByTestId("local-capabilities").waitFor();
        await page.getByTestId("saved-ai-profile-stub-127.0.0.1").waitFor();
        await page.reload();
        await page.getByTestId("saved-ai-profile-stub-127.0.0.1").waitFor();
        expect(await page.getByTestId("saved-ai-profile-stub-127.0.0.1").innerText()).toContain("Wybrany");
        const stored = await page.evaluate(() => window.localStorage.getItem("layouthero:preferences-v1") ?? "");
        expect(stored).toContain("stub-model");
        expect(stored).not.toMatch(/api[_-]?key|secret|token"/i);

        // D02: Review uses the saved profile; the brief reaches the model; apply is one revision; undo works.
        await page.goto(`${base}/p/${projectId}/review`);
        await page.getByTestId("ai-approval").locator("> details > summary").click();
        await page.getByTestId("ai-request").locator("> summary").click();
        await page.getByTestId("ai-provider").waitFor();
        await page.getByLabel("Polecenie AI").fill("Zrób pierwszą ramkę zieloną");
        await page.getByRole("button", { name: "Zaproponuj zmianę" }).click();
        const proposal = page.getByTestId("ai-proposal");
        await proposal.waitFor();
        expect(await proposal.getAttribute("data-proposal-status")).toBe("draft");
        const posted = stub.requests.filter((r) => r.url === "/v1/propose");
        expect(posted).toHaveLength(1);
        expect(JSON.stringify(posted[0]!.body)).toContain("Zrób pierwszą ramkę zieloną");
        expect(await page.getByTestId("ai-diff").innerText()).toMatch(/Zmienione: \S+/);
        await page.getByTestId("ai-approval").scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(OUT, `review-proposal-${theme}.png`) });
        await page.getByRole("button", { name: "Zatwierdź", exact: true }).click();
        await page.getByText(/wersji 2/).first().waitFor();
        await page.getByRole("button", { name: "Cofnij", exact: true }).click();
        await page.getByText(/Nowa wersja 3/).first().waitFor();
        // The undo is saved through the session; leaving before it lands would (correctly) leave a
        // close-time recovery copy and open the recovery prompt instead of the editor.
        await page.getByTestId("status-bar").getByText(/Zapisano lokalnie/).first().waitFor();

        // UX14: dock closed by default, opens from the toolbar, selection is the context.
        await page.goto(`${base}/p/${projectId}/design/overview`);
        await page.getByRole("button", { name: "Asystent AI", exact: true }).waitFor();
        expect(await page.getByTestId("ai-dock").count()).toBe(0);
        const firstLayer = page.getByRole("tree").getByRole("treeitem").first();
        await firstLayer.waitFor();
        await firstLayer.click();
        const layerId = (await firstLayer.getAttribute("data-node-id"))!;
        await page.getByRole("button", { name: "Asystent AI", exact: true }).click();
        const dock = page.getByTestId("ai-dock");
        await dock.waitFor();
        expect(await dock.getByTestId("ai-dock-selection").getAttribute("data-node-ids")).toBe(layerId);
        expect(await dock.getByTestId("ai-dock-selection").innerText(), "the layer is named, not shown by its id").not.toContain(layerId);
        expect(await dock.getByTestId("ai-dock-terms").innerText()).toBe("stub-model · na tym urządzeniu");
        await dock.getByTestId("ai-dock-terms").click();
        expect(await dock.getByTestId("ai-dock-provider").innerText()).toContain("stub-model");
        await dock.getByText("Co wolno asystentowi i limit tokenów").click();
        expect(await dock.getByTestId("ai-dock-permission").innerText()).toContain("tylko propozycja");
        await dock.getByLabel("Polecenie dla asystenta").fill("Zmień kolor zaznaczonej ramki");
        await dock.getByRole("button", { name: "Uruchom asystenta" }).click();
        await dock.getByTestId("ai-dock-proposal").waitFor();
        expect(await dock.locator(`[data-testid="ai-layer-diff"] [data-node-id="${layerId}"]`).textContent()).toMatch(/^Zmieniono: /);
        await dock.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(OUT, `dock-proposal-${theme}.png`) });
        await dock.getByRole("button", { name: "Zastosuj zmianę" }).click();
        await dock.getByTestId("ai-dock-applied").waitFor();
        await dock.getByRole("button", { name: "Cofnij zastosowaną zmianę" }).click();
        await page.getByRole("button", { name: "Cofnij", exact: true }).waitFor();
        await dock.getByTestId("ai-dock-applied").waitFor({ state: "attached" });

        // Cancel aborts the slow request; a manual tool stays usable while the dock is busy.
        await dock.getByLabel("Polecenie dla asystenta").fill("wolno: zmień kolor");
        await dock.getByRole("button", { name: "Uruchom asystenta" }).click();
        await dock.getByTestId("ai-dock-running").waitFor();
        // Cancel only once the slow request really reached the model server (Review + dock + this one).
        await poll(() => stub.requests.filter((r) => r.url === "/v1/propose").length).toBe(3);
        const frameTool = page.getByRole("button", { name: /^Ramka/ });
        expect(await frameTool.isEnabled()).toBe(true);
        await frameTool.click();
        expect(await frameTool.getAttribute("aria-pressed")).toBe("true");
        await dock.getByRole("button", { name: "Anuluj" }).click();
        const error = dock.getByTestId("ai-dock-error");
        await error.waitFor();
        expect(await error.getAttribute("data-failure")).toBe("cancelled");
        await dock.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(OUT, `dock-cancelled-${theme}.png`) });
        await poll(() => stub.aborted()).toBe(true);

        expect(problems).toEqual([]);
        expect(externalRequests).toBe(0);
      } finally {
        await context.close();
        await stub.close();
      }
    }, 240_000);
  }
});

describe("B3 browser: OpenAI-compatible server (stub), production build", () => {
  it("Connections preset + model list + CORS hint -> dock proposal -> apply -> undo", async (ctx) => {
    if (skipReason) {
      if (process.env.CI) throw new Error(`required in CI: ${skipReason}`);
      ctx.skip();
    }
    const stub = await startOpenAiStub({
      models: ["stub-model", "other-model"],
      content: (body) => {
        const user = body.messages.find((m) => m.role === "user")?.content ?? "";
        const id = /"selected_frames":\["([^"]+)"/.exec(user)?.[1] ?? "none";
        // Prose around the JSON on purpose: the client must extract the first object.
        return `Proszę bardzo:\n${JSON.stringify({
          summary: "Pomarańczowa ramka",
          operations: [{ kind: "SetStyle", id: { value: id }, paint: { kind: "solid", r: 240, g: 140, b: 20, a: 255 } }],
        })}`;
      },
    });
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 }, locale: "pl-PL", colorScheme: "light" });
    context.setDefaultTimeout(60_000);
    const external: string[] = [];
    await context.route("**/*", (route) => {
      const host = new URL(route.request().url()).hostname;
      if (host === "127.0.0.1" || host === "localhost") return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    try {
      await importKit(page, base, "kit-saas", "B3 OpenAI");
      const projectId = /\/p\/([^/]+)\//.exec(page.url())![1]!;

      await page.goto(`${base}/settings/connections`);
      await page.getByLabel("Typ API serwera").selectOption("openai-chat");
      // CORS hint: a closed loopback port is a network error.
      await page.getByLabel("Adres serwera modelu").fill("http://127.0.0.1:1");
      await page.getByRole("button", { name: "Pobierz listę modeli" }).click();
      const hint = page.getByTestId("local-cors-hint");
      await hint.waitFor();
      expect(await hint.innerText()).toContain(`OLLAMA_ORIGINS=${base} ollama serve`);

      await page.getByLabel("Adres serwera modelu").fill(stub.origin);
      await page.getByRole("button", { name: "Pobierz listę modeli" }).click();
      const list = page.getByTestId("local-model-list");
      await list.waitFor();
      expect(await list.locator("option").allInnerTexts()).toEqual(["Wybierz model…", "stub-model", "other-model"]);
      expect(await page.getByTestId("local-cors-hint").count()).toBe(0);
      await list.selectOption("stub-model");
      await page.getByLabel("Nazwa na liście").fill("Stub OpenAI");
      await page.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }).click();
      await page.getByTestId("saved-ai-profile-stub-openai").waitFor();
      expect(await page.getByTestId("saved-ai-profile-stub-openai").innerText()).toContain("API zgodne z OpenAI");
      // P2-B-04: saved at once, chosen when the connection test has succeeded.
      await page.getByTestId("saved-ai-profile-stub-openai").getByText("Wybrany", { exact: true }).waitFor();

      await page.goto(`${base}/p/${projectId}/design/overview`);
      const firstLayer = page.getByRole("tree").getByRole("treeitem").first();
      await firstLayer.waitFor();
      await firstLayer.click();
      const layerId = (await firstLayer.getAttribute("data-node-id"))!;
      await page.getByRole("button", { name: "Asystent AI", exact: true }).click();
      const dock = page.getByTestId("ai-dock");
      await dock.waitFor();
      await dock.getByLabel("Polecenie dla asystenta").fill("Zrób zaznaczoną ramkę pomarańczową");
      await dock.getByRole("button", { name: "Uruchom asystenta" }).click();
      await dock.getByTestId("ai-dock-proposal").waitFor();
      expect(await dock.locator(`[data-testid="ai-layer-diff"] [data-node-id="${layerId}"]`).textContent()).toMatch(/^Zmieniono: /);
      const chats = stub.requests.filter((r) => r.url === "/v1/chat/completions");
      expect(chats).toHaveLength(1);
      expect(chats[0]!.body).toMatchObject({ model: "stub-model", stream: false });
      expect(JSON.stringify(chats[0]!.body)).toContain("Zrób zaznaczoną ramkę pomarańczową");
      expect(stub.requests.some((r) => r.url === "/v1/models")).toBe(true);
      await dock.getByRole("button", { name: "Zastosuj zmianę" }).click();
      await dock.getByTestId("ai-dock-applied").waitFor();
      await dock.getByRole("button", { name: "Cofnij zastosowaną zmianę" }).click();
      await page.getByRole("button", { name: "Cofnij", exact: true }).waitFor();
      expect(problems).toEqual([]);
      expect(external).toEqual([]);
    } finally {
      await context.close();
      await stub.close();
    }
  }, 240_000);
});

function poll<T>(read: () => T | Promise<T>) {
  return {
    async toBe(expected: T) {
      const deadline = Date.now() + 10_000;
      let last: T | undefined;
      while (Date.now() < deadline) {
        last = await read();
        if (last === expected) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(last).toBe(expected);
    },
  };
}
