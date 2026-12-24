// M3-08.02 against a real HTTP server on loopback: endless bodies, refused requests and the retry of reads.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DiagnosticsLog, McpClientImpl } from "@layouthero/mcp-client";

let server: http.Server;
let handler: (method: string, res: http.ServerResponse) => void;
let methods: string[];
let diagnostics: DiagnosticsLog;
let client: McpClientImpl;

beforeEach(async () => {
  methods = [];
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const { method } = JSON.parse(body);
      // The handshake is answered; what a server does to it is in mcp-strict-http.test.ts.
      if (method === "initialize") return void res.end(JSON.stringify({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } }));
      if (method.startsWith("notifications/")) return void res.writeHead(202).end();
      methods.push(method);
      handler(method, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  diagnostics = new DiagnosticsLog();
  client = new McpClientImpl({
    transport: "http",
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    ssrfPolicy: { allowedHosts: ["127.0.0.1"], blockPrivateRanges: false },
    maxResultBytes: 10_000,
    readRetryDelaysMs: [1, 1],
    timeoutMs: 2_000,
    diagnostics,
  });
  await client.connect();
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const tools = (res: http.ServerResponse) => res.end(JSON.stringify({ result: { tools: [{ name: "echo" }] } }));

describe("http answers of a foreign server", () => {
  it("stops reading an endless body without a declared length", async () => {
    let closed!: () => void;
    const hungUp = new Promise<void>((resolve) => (closed = resolve));
    handler = (_method, res) => {
      const timer = setInterval(() => res.write("x".repeat(5_000)), 1);
      res.on("close", () => {
        clearInterval(timer);
        closed();
      });
    };
    await expect(client.callTool("echo")).rejects.toThrow(/RESULT_TOO_LARGE/);
    await hungUp;
    expect(diagnostics.list()).toMatchObject([{ code: "RESULT_TOO_LARGE", tool: "echo" }]);
  });

  it("gives up on a body that never ends", async () => {
    handler = (_method, res) => void res.write("{");
    await expect(client.callTool("echo")).rejects.toThrow(/TIMEOUT/);
  });

  it("repeats a list that did not get through, at most twice", async () => {
    handler = (_method, res) => (methods.length < 3 ? res.writeHead(503).end() : tools(res));
    expect(await client.listTools()).toHaveLength(1);
    methods.length = 0;
    handler = (_method, res) => res.destroy();
    await expect(client.listTools()).rejects.toThrow(/NETWORK/);
    expect(methods).toHaveLength(3);
  });

  it("never repeats a tool call, a refusal or an answer that failed validation", async () => {
    handler = (_method, res) => res.destroy();
    await expect(client.callTool("echo")).rejects.toThrow(/NETWORK/);
    expect(methods).toEqual(["tools/call"]);
    for (const [respond, reason] of [
      [(res: http.ServerResponse) => res.writeHead(401).end(), /HTTP_STATUS: 401/],
      [(res: http.ServerResponse) => res.end('{"result":{"tools":"x"}}'), /TOOL_LIST_INVALID/],
      [(res: http.ServerResponse) => res.end("<html>"), /RESULT_BAD_SHAPE/],
    ] as const) {
      methods.length = 0;
      handler = (_method, res) => void respond(res);
      await expect(client.listTools()).rejects.toThrow(reason);
      expect(methods).toHaveLength(1);
    }
  });

  it("logs a server's error by its number, not by its text", async () => {
    handler = (_method, res) => res.end(JSON.stringify({ error: { code: -32000, message: "fake-secret-0123456789" } }));
    await expect(client.callTool("echo")).rejects.toThrow(/fake-secret/);
    expect(diagnostics.list()).toMatchObject([{ code: "SERVER_ERROR", detail: "rpc code -32000" }]);
  });
});
