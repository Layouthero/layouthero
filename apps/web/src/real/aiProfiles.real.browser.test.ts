/**
 * @vitest-environment node
 *
 * P2-B-04: the states of a model profile in the built app. The server on 127.0.0.1 is a stub that answers like a
 * broken, limited or closed model server. This is a test of the protocol: no model is asked, none is rated.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { startRealApp, type RealApp } from "../test/realApp.ts";
import { openAddModel } from "../test/addModel.ts";

let app: RealApp;
let server: http.Server;
let endpoint = "";
let mode = "ok";
let asked = 0;
beforeAll(async () => {
  app = await startRealApp();
  server = http.createServer((request, response) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json", "retry-after": "60" };
    if (request.method === "OPTIONS") return void response.writeHead(204, headers).end();
    asked += 1;
    if (mode === "ok") return void response.writeHead(200, headers).end(JSON.stringify({ model: "stub-model", supports_text: true, tools: ["read", "propose"] }));
    if (mode === "html") return void response.writeHead(200, headers).end("<html>");
    response.writeHead(Number(mode), headers).end('{"error":"x"}');
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 180_000);
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const WORDS = {
  en: {
    name: "Name in the list", endpoint: "Model server address", add: "Add the model and test the connection", again: "Test again", chosen: "Chosen", connected: "Connected", failed: "No connection",
    reasons: { "401": "asks for a sign-in (status 401)", "429": "limiting requests (status 429)", "500": "answered with an error (status 500)", html: "not a model server", gone: "No connection to" },
  },
  pl: {
    name: "Nazwa na liście", endpoint: "Adres serwera modelu", add: "Dodaj model i sprawdź połączenie", again: "Sprawdź ponownie", chosen: "Wybrany", connected: "Połączony", failed: "Bez połączenia",
    reasons: { "401": "wymaga logowania (status 401)", "429": "ogranicza liczbę żądań (status 429)", "500": "odpowiedział błędem (status 500)", html: "nie jest to serwer modelu", gone: "Brak połączenia z" },
  },
} as const;

describe("P2-B-04 on the built app", () => {
  for (const locale of ["en", "pl"] as const) {
    it(`${locale}: a failed test gives a reason and a next step, and the profile is saved but not chosen`, { timeout: 120_000 }, async () => {
      const w = WORDS[locale];
      const context = await app.context();
      try {
        const page: Page = await context.newPage();
        await page.goto(`${app.base}/settings/connections`);
        await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.reload();
        const tags = (id: string) => page.getByTestId(`saved-ai-profile-${id}`).locator(".lh-dot-state").allInnerTexts();
        const add = async (name: string, address = endpoint) => {
          await openAddModel(page);
          await page.getByLabel(w.name).fill(name);
          await page.getByLabel(w.endpoint).fill(address);
          await page.getByLabel("Model", { exact: true }).fill("stub-model");
          await page.getByRole("button", { name: w.add }).click();
        };
        const error = page.getByTestId("local-model-error");

        for (const [index, [kind, reason]] of Object.entries(w.reasons).entries()) {
          if (kind !== "gone") mode = kind;
          await add(`Try ${kind}`, kind === "gone" ? "http://127.0.0.1:9" : endpoint);
          await error.filter({ hasText: reason }).waitFor();
          expect(await error.innerText()).not.toMatch(/\[[A-Z_]+\]|failed with|unreachable|Unexpected token/);
          await expect.poll(() => tags(`try-${kind}`)).toEqual([w.failed]);
          if (process.env.LH_SHOTS && index === 0) await page.getByTestId("local-model").screenshot({ path: `${process.env.LH_SHOTS}/ai-failed-${locale}.png` });
        }

        // Still so after a reload; the editor is told that a profile is saved and none is chosen.
        await page.reload();
        expect(await tags("try-500")).toEqual([w.failed]);

        // A server that works: the same form, and this profile becomes the chosen one.
        mode = "500";
        await add("Mine");
        await error.waitFor();
        mode = "ok";
        await error.getByRole("button", { name: w.again }).click();
        await error.waitFor({ state: "detached" });
        await expect.poll(() => tags("mine")).toEqual([w.chosen, w.connected]);
        // Added: the form is closed and empty, ready for the next one.
        expect(await page.getByTestId("add-model").isVisible()).toBe(false);
        expect(await page.getByLabel(w.name).inputValue()).toBe("");
        if (process.env.LH_SHOTS) await page.getByTestId("saved-ai-profiles").screenshot({ path: `${process.env.LH_SHOTS}/ai-states-${locale}.png` });

        // A later failure of another profile does not take its place.
        mode = "401";
        await add("Other");
        await error.waitFor();
        expect(await tags("mine")).toEqual([w.chosen, w.connected]);
        expect(await tags("other")).toEqual([w.failed]);

        // An address outside this computer is refused before any request.
        const before = asked;
        await add("Away", "https://example.com");
        await error.waitFor();
        expect(await page.getByTestId("saved-ai-profile-away").count()).toBe(0);
        expect(asked).toBe(before);
      } finally {
        await context.close();
      }
    });
  }
});
