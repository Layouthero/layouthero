/**
 * @vitest-environment node
 *
 * Settings → Connections of the built app against a local MCP server that follows the specification to the letter.
 * It checks the protocol, not a model.
 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStrictServer } from "../../../../packages/cli/src/strictMcpServer.test.util.ts";
import { cutOffByNextPage, startRealApp, until, withScreen, type RealApp } from "../test/realApp.ts";

const SHOTS = process.env.LH_SHOTS;
let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

describe("an external MCP server on the real path", () => {
  it("P1-B-15: connects with a session, calls a tool after consent, and tells why a server cannot be used", { timeout: 120_000 }, async () => {
    const server = await startStrictServer({ cors: { origin: app.base, expose: true } });
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    try {
      await page.goto(`${app.base}/settings/connections#mcp`);
      const card = page.getByTestId("mcp-servers");
      await card.getByLabel("Server name").fill("Strict");
      await card.getByLabel("Server address").fill(server.url);
      await card.getByRole("button", { name: "Add server" }).click();
      const test = card.getByRole("button", { name: /Test connection/ });
      await test.click();
      await card.getByText(/Last test passed/).waitFor();
      await until(async () => server.log.at(-1), (last) => last === "DELETE", "the session is ended");
      expect(server.log).toEqual(["initialize", "notifications/initialized", "tools/list", "DELETE"]);

      // Nothing is sent before the person allows the call.
      server.log.length = 0;
      await card.getByRole("button", { name: /echo/ }).click();
      const consent = page.getByTestId("mcp-consent");
      await consent.waitFor();
      expect(server.log).toEqual([]);
      await consent.getByRole("button", { name: "Allow once" }).click();
      await until(() => page.getByTestId("mcp-result-text").innerText(), (text) => text === "hello", "the result");
      expect(server.log.slice(0, 4)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call"]);

      const reasons: Array<[() => void, RegExp]> = [
        [() => (server.options.cors!.expose = false), /has to let this page read the Mcp-Session-Id header/],
        [() => ((server.options.cors!.expose = true), (server.options.version = "2199-01-01")), /a version of MCP that this app does not know/],
        [() => ((server.options.version = undefined), (server.options.token = "right")), /The server refused the request/],
      ];
      for (const [change, reason] of reasons) {
        change();
        await test.click();
        await card.getByText(reason).waitFor();
        if (SHOTS) fs.writeFileSync(`${SHOTS}/mcp-${reasons.findIndex((item) => item[1] === reason)}.png`, await card.screenshot());
      }
      server.options.token = undefined;
      await test.click();
      await card.getByText(/Last test passed/).waitFor();
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, new Error(`${String(error)}\n${server.log.join("\n")}`));
    } finally {
      await context.close();
      await server.close();
    }
  });
});
