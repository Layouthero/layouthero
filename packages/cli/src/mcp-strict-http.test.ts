// P1-B-15: the MCP client over HTTP against a server that follows the specification to the letter.
import { afterEach, describe, expect, it } from "vitest";
import { DiagnosticsLog, McpClientImpl, type McpClientOptions } from "@layouthero/mcp-client";
import { createMcpServer } from "@layouthero/mcp";
import { createToken, serveHttp, tokenHash } from "./httpTransport";
import { startStrictServer, type StrictOptions, type StrictServer } from "./strictMcpServer.test.util";

let server: StrictServer | null = null;
let client: McpClientImpl | null = null;
const diagnostics = new DiagnosticsLog();
afterEach(async () => {
  client?.close();
  await server?.close();
  server = client = null;
});
const HANDSHAKE = ["initialize", "notifications/initialized"];
const connectTo = async (url: string, extra: Partial<McpClientOptions> = {}): Promise<McpClientImpl> => {
  client = new McpClientImpl({ transport: "http", url, ssrfPolicy: { allowedHosts: ["127.0.0.1"], blockPrivateRanges: false }, readRetryDelaysMs: [1, 1], timeoutMs: 2_000, diagnostics, ...extra });
  await client.connect();
  return client;
};
const open = async (options: StrictOptions = {}, extra: Partial<McpClientOptions> = {}) => {
  server = await startStrictServer(options);
  return connectTo(server.url, extra);
};
const settled = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(ok()).toBe(true);
};

describe("the MCP client over HTTP", () => {
  it.each([
    ["with sessions", {}],
    ["without sessions", { sessions: false }],
    ["with event streams", { stream: true }],
    ["of version 2025-03-26", { version: "2025-03-26" }],
    ["of version 2024-11-05, without sessions", { version: "2024-11-05", sessions: false }],
  ] as Array<[string, StrictOptions]>)("a server %s gets the messages in order", async (_name, options) => {
    const mcp = await open(options);
    expect(server!.log).toEqual(HANDSHAKE);
    expect((await mcp.listTools()).map((tool) => tool.name)).toEqual(["echo"]);
    expect((await mcp.callToolChecked("echo")).text[0]!.text).toBe("hello");
    if (options.stream) await settled(() => server!.log.includes("answer")); // the ping was answered
    expect(server!.log.filter((name) => name !== "answer")).toEqual([...HANDSHAKE, "tools/list", "tools/call"]);
    mcp.close();
    if (options.sessions !== false) await settled(() => server!.live() === 0 && server!.log.at(-1) === "DELETE");
    else expect(server!.log).not.toContain("DELETE");
  });

  it("a server of an unknown version, or one without tools, is not asked for tools", async () => {
    await expect(open({ version: "2199-01-01" })).rejects.toThrow(/PROTOCOL_VERSION/);
    expect(client!.isConnected()).toBe(false);
    expect(server!.log[0]).toBe("initialize");
    expect(server!.log).not.toContain("notifications/initialized");
    await server!.close();
    const mcp = await open({ capabilities: { resources: {} } });
    expect(await mcp.listTools()).toEqual([]);
    expect(server!.log).toEqual(HANDSHAKE);
  });

  it("a refusal is told by its number and nothing more is sent", async () => {
    await expect(open({ token: "right" }, { getAuthToken: () => "wrong" })).rejects.toThrow("HTTP_STATUS: 401");
    expect(server!.log).toEqual(["initialize 401 token"]);
    expect(client!.isConnected()).toBe(false);
  });

  it("an expired session is opened again for a list, and a tool call is not repeated", async () => {
    const mcp = await open();
    server!.forget();
    expect(await mcp.listTools()).toHaveLength(1);
    expect(server!.log).toEqual([...HANDSHAKE, "tools/list 404 unknown session", ...HANDSHAKE, "tools/list"]);
    server!.forget();
    server!.log.length = 0;
    await expect(mcp.callTool("echo")).rejects.toThrow(/SESSION_ENDED/);
    expect(server!.log).toEqual(["tools/call 404 unknown session"]);
    // The next call opens a new session first.
    expect(JSON.stringify(await mcp.callTool("echo"))).toContain("hello");
    expect(server!.log.slice(1)).toEqual([...HANDSHAKE, "tools/call"]);
  });

  it("two requests that need a new session open one", async () => {
    const mcp = await open();
    server!.forget();
    await expect(mcp.callTool("echo")).rejects.toThrow(/SESSION_ENDED/);
    server!.log.length = 0;
    await Promise.all([mcp.listTools(), mcp.listTools()]);
    expect(server!.log.filter((name) => name === "initialize")).toHaveLength(1);
  });

  it("cancelling and the time limit tell the server, and the connection stays usable", async () => {
    const mcp = await open({ onCall: () => false }, { timeoutMs: 150 });
    const stop = new AbortController();
    const waiting = mcp.callTool("echo", {}, { signal: stop.signal });
    await settled(() => server!.log.includes("tools/call"));
    stop.abort();
    await expect(waiting).rejects.toThrow(/CANCELLED/);
    await settled(() => server!.log.at(-1) === "notifications/cancelled");
    await expect(mcp.callTool("echo")).rejects.toThrow(/TIMEOUT/);
    await settled(() => server!.log.filter((name) => name === "notifications/cancelled").length === 2);
    server!.options.onCall = undefined;
    expect(JSON.stringify(await mcp.callTool("echo"))).toContain("hello");
    await expect(mcp.callTool("echo", {}, { signal: AbortSignal.abort() })).rejects.toThrow(/CANCELLED/);
    expect(server!.log.at(-1)).toBe("tools/call");
  });

  it("a broken connection is told, a call is sent once, and connecting again works", async () => {
    const mcp = await open({ onCall: (res) => (res.destroy(), false) });
    await expect(mcp.callTool("echo")).rejects.toThrow(/NETWORK/);
    expect(server!.log.filter((name) => name === "tools/call")).toHaveLength(1);
    server!.options.onCall = () => false;
    const waiting = mcp.callTool("echo");
    await settled(() => server!.log.filter((name) => name === "tools/call").length === 2);
    mcp.close();
    await expect(waiting).rejects.toThrow(/closed/i);
    await expect(mcp.listTools()).rejects.toThrow(/not connected/);
    server!.log.length = 0;
    await mcp.connect();
    expect(await mcp.listTools()).toHaveLength(1);
    expect(server!.log.filter((name) => name !== "DELETE" && !name.startsWith("notifications/cancelled"))).toEqual([...HANDSHAKE, "tools/list"]);
  });

  it("an answer to another request, or a session id with unsafe characters, is refused", async () => {
    const fake = (headers: Record<string, string>, body: object) => (async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json", ...headers } })) as typeof fetch;
    const result = { protocolVersion: "2025-06-18", capabilities: { tools: {} } };
    await expect(connectTo("http://127.0.0.1:9/mcp", { fetchImpl: fake({}, { jsonrpc: "2.0", id: "someone-else", result }) })).rejects.toThrow(/RESULT_BAD_SHAPE/);
    await expect(connectTo("http://127.0.0.1:9/mcp", { fetchImpl: fake({ "mcp-session-id": "a b" }, { jsonrpc: "2.0", result }) })).rejects.toThrow(/RESULT_BAD_SHAPE/);
  });

  it("works with this program's own server and frees its session", async () => {
    const own = createMcpServer({ transport: "http" });
    own.registerTool({ name: "echo", version: "1.0.0", description: "x", inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false }, requiredScope: "preview", handler: async () => ({ hello: true }) });
    const token = createToken();
    const endpoint = await serveHttp(own, 0, { tokenHash: tokenHash(token), expiresAt: Date.now() + 60_000, isGranted: () => true });
    try {
      // More connections than the server keeps sessions.
      for (let i = 0; i < 20; i += 1) {
        const mcp = await connectTo(endpoint.url, { getAuthToken: () => token });
        expect(await mcp.listTools()).toHaveLength(1);
        mcp.close();
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      await expect(connectTo(endpoint.url, { getAuthToken: () => "wrong" })).rejects.toThrow("HTTP_STATUS: 401");
    } finally {
      await endpoint.close();
    }
  });
});
