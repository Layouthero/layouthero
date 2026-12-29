// M3-07.01: `mcp serve --http` as a real process on a real (pseudo) terminal, used by a plain HTTP client that
// shares no code with this repository's MCP client, and attacked the way a web page or another program could.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "./approvals";
import { serveHttp, tokenHash, type HttpEndpoint } from "./httpTransport";
import { buildMcpServeServer } from "./index";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const doc = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "T", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
    pages: [{
      id: parseId("page-1"), name: "Home", ordered_root_ids: [parseId("n-1")],
      nodes: [{
        id: parseId("n-1"), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
        size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
        asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
};

let dir: string;
let file: string;
let built: string;

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: any;
}
/** One raw request; every header is exactly what the caller says. */
function send(url: string, options: { method?: string; headers?: http.OutgoingHttpHeaders; body?: string; path?: string } = {}): Promise<Reply> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: target.hostname, port: target.port, path: options.path ?? target.pathname, method: options.method ?? "POST", headers: { "content-type": "application/json", ...options.headers }, agent: false },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: text ? JSON.parse(text) : null }));
      },
    );
    // A refused large body may be cut off after the answer.
    req.on("error", (error: NodeJS.ErrnoException) => (error.code === "EPIPE" ? undefined : reject(error)));
    req.end(options.body);
  });
}
const rpc = (method: string, params?: unknown) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });

/** The client: bearer token, then the session id the server gave. */
async function connect(url: string, token: string) {
  const authorization = `Bearer ${token}`;
  const opened = await send(url, { headers: { authorization, accept: "application/json, text/event-stream" }, body: rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "plain", version: "1" } }) });
  const headers = { authorization, "mcp-session-id": opened.headers["mcp-session-id"] as string };
  const request = (method: string, params?: unknown) => send(url, { headers, body: rpc(method, params) });
  const call = async (name: string, args: unknown = {}) => {
    const { body } = await request("tools/call", { name, arguments: args });
    return body.error ? { error: body.error.message as string } : JSON.parse(body.result.content[0].text);
  };
  return { opened, headers, request, call };
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-http-"));
  file = path.join(dir, "doc.json");
  fs.writeFileSync(file, JSON.stringify(doc));
  built = path.join(dir, "layouthero.mjs");
  execFileSync(path.join(pkgDir, "node_modules", ".bin", "rolldown"), ["-c", "rolldown.config.mjs", "--file", built], { cwd: pkgDir, stdio: "pipe" });
}, 120_000);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

// Python 3.9 (macOS) keeps waiting for input after the program on its terminal has ended, unless the end is an error.
const PTY = `
import os, pty, sys
def read(fd):
    data = os.read(fd, 1024)
    if not data:
        raise OSError("the program ended")
    return data
pty.spawn(sys.argv[1:], read)`;

describe("the command", () => {
  let terminal: ChildProcessWithoutNullStreams | null = null;
  const exit = () => new Promise((resolve) => (terminal!.exitCode !== null ? resolve(null) : terminal!.once("exit", resolve)));
  afterEach(async () => {
    if (!terminal) return;
    const gone = exit();
    terminal.stdin.write("\u0003");
    await gone;
    terminal = null;
  });

  /** Starts the server on a pseudo-terminal, as a person does, and reads what it shows. */
  async function start() {
    terminal = spawn("python3", ["-c", PTY, process.execPath, built, "mcp", "serve", "--file", file, "--http"]);
    let shown = "";
    terminal.stdout.on("data", (chunk) => (shown += chunk));
    await expect.poll(() => shown, { timeout: 15_000 }).toMatch(/Ctrl\+C/);
    return {
      shown: () => shown,
      url: /http:\/\/127\.0\.0\.1:\d+\/mcp/.exec(shown)![0],
      token: /shown only now\): (\S+)/.exec(shown)![1]!,
      id: /Access ([0-9a-f]{8}) ends/.exec(shown)![1]!,
    };
  }
  const folder = () => (new ApprovalChannel(file) as unknown as { dir: string }).dir;

  it("is off by default and does not give a token to a program or a log", () => {
    for (const extra of [["--http"], ["--http", "--port", "x"], ["--http", "--minutes", "0"]]) {
      const run = spawnSync(process.execPath, [built, "mcp", "serve", "--file", file, ...extra], { encoding: "utf-8", input: "" });
      expect(run.status).toBe(1);
      expect(run.stdout).toBe("");
    }
    const plain = spawnSync(process.execPath, [built, "mcp", "serve", "--file", file], { encoding: "utf-8", input: `${rpc("tools/list")}\n` });
    expect(plain.stdout.trim().split("\n")).toHaveLength(1);
    expect(plain.stdout + plain.stderr).not.toMatch(/access token|127\.0\.0\.1/i);
  });

  it("gives an independent client the tools of stdio, with the same scopes and the same approval by a person", async () => {
    const { url, token, shown } = await start();
    const { opened, request, call } = await connect(url, token);
    expect(opened).toMatchObject({ status: 200, body: { result: { serverInfo: { name: "layouthero" } } } });
    expect(opened.headers["mcp-session-id"]).toMatch(/^[0-9a-f]{32}$/);
    const stdio = spawnSync(process.execPath, [built, "mcp", "serve", "--file", file], { encoding: "utf-8", input: `${rpc("tools/list")}\n` });
    expect((await request("tools/list")).body).toEqual(JSON.parse(stdio.stdout));

    const proposed = await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("n-1"), patch: { name: "Renamed" } }] });
    const apply = () => call("apply", { proposal_id: proposed.proposal_id, actor_id: "owner-1", approval_id: "x" });
    expect((await apply()).error).toMatch(/APPROVAL_(REQUIRED|DENIED)/);
    expect((await call("undo", { proposal_id: proposed.proposal_id })).error).toMatch(/Permission denied/);
    const lines: string[] = [];
    await runApprovals(
      { action: "approve", proposalId: proposed.proposal_id, file },
      { interactive: true, print: (line) => void lines.push(line), ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! },
    );
    expect(lines[0]).toContain("from mcp-remote-client");
    expect(await apply()).toMatchObject({ status: "applied", revision: 2 });
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).manifest.pages[0].nodes[0].name).toBe("Renamed");

    // The token was shown once and is in no file.
    expect(shown().split(token)).toHaveLength(2);
    for (const name of fs.readdirSync(folder())) expect(fs.readFileSync(path.join(folder(), name), "utf-8")).not.toContain(token);
  }, 60_000);

  it("ends for every session when the person revokes it, and leaves nothing behind when stopped", async () => {
    const { url, token, id } = await start();
    const { request } = await connect(url, token);
    const cli = (...args: string[]) => spawnSync(process.execPath, [built, "mcp", "remote", ...args, "--file", file], { encoding: "utf-8" });
    expect(cli("list").stdout).toContain(`${id}  ${url}`);
    expect((await request("tools/list")).status).toBe(200);
    expect(cli("revoke", "00000000").status).toBe(1);
    expect((await request("tools/list")).status).toBe(200);
    expect(cli("revoke", id)).toMatchObject({ status: 0 });
    const refused = await request("tools/list");
    expect(refused).toMatchObject({ status: 401, body: { error: { message: expect.stringMatching(/ACCESS_ENDED/) } } });
    expect((await connect(url, token)).opened.status).toBe(401);
    expect(cli("list").stdout).toBe("Active remote accesses (0):\n");

    const gone = exit();
    terminal!.stdin.write("\u0003");
    await gone;
    terminal = null;
    await expect(send(url)).rejects.toThrow(/ECONNREFUSED/);
    expect(fs.existsSync(folder())).toBe(false);
  }, 60_000);
});

describe("requests from outside", () => {
  const TOKEN = "fake-token-for-tests-000000000000000000000000";
  let endpoint: HttpEndpoint;
  let handled: string[];
  let granted: () => boolean;
  afterEach(() => endpoint.close());
  async function open(options: { idleMs?: number; expiresAt?: number } = {}) {
    const built = await buildMcpServeServer(file, undefined, true);
    handled = [];
    granted = () => true;
    const inner = built.server.handleRequest.bind(built.server);
    built.server.handleRequest = (raw) => {
      handled.push(raw);
      return inner(raw);
    };
    endpoint = await serveHttp(built.server, 0, { tokenHash: tokenHash(TOKEN), expiresAt: options.expiresAt ?? Date.now() + 60_000, isGranted: () => granted(), idleMs: options.idleMs });
    return endpoint.url;
  }

  it("refuses rebound names, web pages, guessed tokens, tokens in the address and other shapes before the server sees them", async () => {
    const url = await open();
    const port = new URL(url).port;
    const authorization = `Bearer ${TOKEN}`;
    const body = rpc("initialize", {});
    const cases: Array<[string, Parameters<typeof send>[1], number]> = [
      ["rebound name", { headers: { authorization, host: `evil.example.com:${port}` } }, 403],
      ["name with a loopback prefix", { headers: { authorization, host: `127.0.0.1.evil.example.com:${port}` } }, 403],
      ["another port", { headers: { authorization, host: "127.0.0.1:1" } }, 403],
      ["web page", { headers: { authorization, origin: "https://evil.example.com" } }, 403],
      ["local web page", { headers: { authorization, origin: `http://127.0.0.1:${port}` } }, 403],
      ["sandboxed page", { headers: { authorization, origin: "null" } }, 403],
      ["preflight", { method: "OPTIONS", body: undefined, headers: { origin: "https://evil.example.com", "access-control-request-method": "POST" } }, 403],
      ["no token", {}, 401],
      ["empty token", { headers: { authorization: "Bearer " } }, 401],
      ["prefix of the token", { headers: { authorization: `Bearer ${TOKEN.slice(0, -1)}` } }, 401],
      ["longer token", { headers: { authorization: `${authorization}0` } }, 401],
      ["other scheme", { headers: { authorization: `Basic ${TOKEN}` } }, 401],
      ["token in the address", { path: `/mcp?token=${TOKEN}` }, 404],
      ["right token, but an address with a query", { path: `/mcp?token=${TOKEN}`, headers: { authorization } }, 404],
      ["stream", { method: "GET", body: undefined, headers: { authorization } }, 405],
      ["form post", { headers: { authorization, "content-type": "text/plain" } }, 415],
      ["too large", { headers: { authorization }, body: "x".repeat(4 * 1024 * 1024 + 1) }, 413],
      ["no session", { headers: { authorization }, body: rpc("tools/list") }, 400],
      ["invented session", { headers: { authorization, "mcp-session-id": "0".repeat(32) }, body: rpc("tools/list") }, 404],
    ];
    for (const [name, options, status] of cases) {
      const reply = await send(url, { body, ...options });
      expect([name, reply.status]).toEqual([name, status]);
      expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
      expect(JSON.stringify(reply.body)).not.toContain(TOKEN);
    }
    expect(handled).toEqual([]);
    expect((await send(url, { headers: { authorization, host: `localhost:${port}` }, body })).status).toBe(200);
  });

  it("listens on loopback only", async () => {
    const url = await open();
    const outside = Object.values(os.networkInterfaces()).flat().find((address) => address && !address.internal && address.family === "IPv4");
    if (outside) await expect(send(url.replace("127.0.0.1", outside.address))).rejects.toThrow(/ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT/);
  });

  it("a session ends when idle or closed, the access at its time, also for a request already on its way", async () => {
    // Long enough for a busy computer: the requests that must still be in time follow at once.
    const url = await open({ idleMs: 1000 });
    const idle = await connect(url, TOKEN);
    expect((await idle.request("tools/list")).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await idle.request("tools/list")).toMatchObject({ status: 404, body: { error: { message: expect.stringMatching(/SESSION_ENDED/) } } });
    const closed = await connect(url, TOKEN);
    expect((await send(url, { method: "DELETE", headers: closed.headers })).status).toBe(204);
    expect((await closed.request("tools/list")).status).toBe(404);

    // Headers sent while access was valid, the body after it ended.
    const live = await connect(url, TOKEN);
    const before = handled.length;
    const late = new Promise<number>((resolve, reject) => {
      const req = http.request(url, { method: "POST", headers: { ...live.headers, "content-type": "application/json" } }, (res) => resolve(res.resume().statusCode!));
      req.on("error", reject);
      req.write(" ");
      setTimeout(() => {
        granted = () => false;
        req.end(rpc("tools/list"));
      }, 50);
    });
    expect(await late).toBe(401);
    expect(handled).toHaveLength(before);
    granted = () => {
      throw new Error("folder unsafe");
    };
    expect((await live.request("tools/list")).status).toBe(401);
    await endpoint.close();

    const short = await open({ expiresAt: Date.now() + 1000 });
    const expiring = await connect(short, TOKEN);
    expect((await expiring.request("tools/list")).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await expiring.request("tools/list")).status).toBe(401);
    expect((await connect(short, TOKEN)).opened.status).toBe(401);
  });

  it("answers a notification without a body and calls of parallel requests one after another", async () => {
    const url = await open();
    const { headers, call } = await connect(url, TOKEN);
    expect(await send(url, { headers, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) })).toMatchObject({ status: 202, body: null });
    const names = ["A", "B", "C"];
    const proposals = await Promise.all(names.map((name) => call("propose", { operations: [{ kind: "UpdateNode", id: parseId("n-1"), patch: { name } }] })));
    expect(new Set(proposals.map((p) => p.proposal_id)).size).toBe(3);
  });
});
