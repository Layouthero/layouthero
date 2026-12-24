// P2-B-04: what a failed connection test says about its reason. A real HTTP server on 127.0.0.1 stands for the
// model server: this checks the protocol, not a model.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ProviderConnectionLog } from "./connection-log";
import { LocalModelProvider, detectLocalModelCapabilities, type LocalModelProfile } from "./local";
import { probeOpenAiModels } from "./openaiChat";

const open: http.Server[] = [];
afterEach(async () => {
  for (const server of open.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function serve(handler: http.RequestListener): Promise<LocalModelProfile> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  open.push(server);
  const address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { id: "p", name: "P", endpoint: `http://${address}/v1`, model: "m", allowed_addresses: [address] };
}
const status = (code: number) => serve((_req, res) => void res.writeHead(code, { "content-type": "application/json" }).end('{"error":"x"}'));

/** Both kinds of server API are asked the same way in Connections. */
const PROBES = { layouthero: detectLocalModelCapabilities, "openai-chat": probeOpenAiModels };

for (const [api, probe] of Object.entries(PROBES)) {
  describe(`failed connection test, ${api}`, () => {
    it("a server that answers with an error is not reported as out of reach, and the status is kept", async () => {
      for (const code of [500, 404]) {
        const log = new ProviderConnectionLog();
        await expect(probe(await status(code), { log })).rejects.toMatchObject({ code: "INTERNAL_ERROR", details: { status: code } });
        expect(log.list().map((entry) => entry.outcome), "one attempt, one entry").toEqual(["error"]);
      }
    });

    it("a refused sign-in and a rate limit keep their status and leave one log entry", async () => {
      for (const code of [401, 403]) {
        const log = new ProviderConnectionLog();
        await expect(probe(await status(code), { log })).rejects.toMatchObject({ code: expect.stringMatching(/^AUTHENTICATION_/), details: { status: code } });
        expect(log.list()).toHaveLength(1);
      }
      const limited = await serve((_req, res) => void res.writeHead(429, { "retry-after": "60" }).end());
      await expect(probe(limited)).rejects.toMatchObject({ code: "RATE_LIMITED", details: { status: 429 } });
    });

    it("an answer that is not JSON is a wrong answer, not a missing server", async () => {
      const page = await serve((_req, res) => void res.writeHead(200, { "content-type": "text/html" }).end("<html>hello</html>"));
      await expect(probe(page)).rejects.toMatchObject({ code: "SCHEMA_VALIDATION_ERROR", message: expect.not.stringMatching(/unreachable|<html/) });
    });

    it("no server at all is out of reach", async () => {
      const gone = await status(200);
      const server = open.pop()!;
      await new Promise((resolve) => server.close(resolve));
      await expect(probe(gone)).rejects.toMatchObject({ code: "ENDPOINT_UNREACHABLE" });
    });

    it("a body that never ends is a timeout", { timeout: 5000 }, async () => {
      const hanging = await serve((_req, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.write("{");
      });
      await expect(probe(hanging, { timeoutMs: 200 })).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
    });
  });
}

it("a proposal that is not JSON is a wrong answer too", async () => {
  const profile = await serve((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(req.method === "GET" ? '{"supports_text":true}' : "<html>");
  });
  const provider = new LocalModelProvider({ profile, capabilities: await detectLocalModelCapabilities(profile), log: new ProviderConnectionLog() });
  await expect(provider.propose({ prompt: "x", context: { actor_id: "a", document_id: "d", project_id: "p", revision: 1 } })).rejects.toMatchObject({ code: "SCHEMA_VALIDATION_ERROR" });
});
