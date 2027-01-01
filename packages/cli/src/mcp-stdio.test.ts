// M3-07.01 / M3-08.01 / D01 / D17: `mcp serve` offers the real tool surface (no MockProvider),
// and a stdio `connect` (real child process, no shell) round-trips to the same tool list.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseId, FORMAT_VERSION } from "@layouthero/core";
import { createConnectionRegistry } from "@layouthero/mcp-client";
import { buildMcpServeServer, cmdMcpConnect } from "./index";
import { assertSafeSpec, nodeStdioLauncher, safeChildEnv } from "./stdioLauncher";

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REAL_TOOLS = ["apply", "audit", "change_color", "check_site", "colors", "delete_site_file", "export_all", "export_assets", "export_picture", "icons", "inspect", "list_site_files", "missing_fonts", "outline", "propose", "read", "read_site_file", "reject", "reload", "rename_layers", "replace_fonts", "set_site_file", "shapes", "undo", "values"];

const rect = (id: string) => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const makeDoc = () => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "p", nodes: [rect("n-1")], ordered_root_ids: [parseId("n-1")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

async function call(server: any, method: string, params?: Record<string, unknown>) {
  return JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })))!);
}

let tmp: string;
let built: string;
let docFile: string;

beforeAll(() => {
  // The bundled child cannot find the engine by its own location, so point
  // it at the built artifact the way a user would.
  const engine = path.resolve(pkgDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
  if (fs.existsSync(engine)) process.env.LAYOUTHERO_ENGINE_WASM = engine;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mcpstdio-"));
  built = path.join(tmp, "layouthero.mjs");
  execFileSync(path.join(pkgDir, "node_modules", ".bin", "rolldown"), ["-c", "rolldown.config.mjs", "--file", built], { cwd: pkgDir, stdio: "pipe" });
  docFile = path.join(tmp, "doc.json");
  fs.writeFileSync(docFile, JSON.stringify(makeDoc()));
}, 120_000);
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("mcp serve tool surface", () => {
  it("lists the real tools, no render, no mock provider", async () => {
    const { server } = await buildMcpServeServer(docFile);
    const list = await call(server, "tools/list");
    expect(list.result.tools.map((t: any) => t.name).sort()).toEqual(REAL_TOOLS);
    const call1 = await call(server, "tools/call", { name: "render", arguments: { format: "json" } });
    expect(call1.error.message).toMatch(/Unknown tool: render/);
  });

  it("inspect and audit return real document data under the preview scope", async () => {
    const { server } = await buildMcpServeServer(docFile);
    const inspect = JSON.parse((await call(server, "tools/call", { name: "inspect", arguments: {} })).result.content[0].text);
    expect(inspect).toMatchObject({ revision: 1, title: "T", page_count: 1 });
    expect(inspect.pages[0].nodes[0]).toMatchObject({ id: "n-1", kind: "rect" });
    expect(inspect.selection_values).toBeUndefined();
    // V5-F11: the values used by chosen layers, as an agent reads them.
    const values = JSON.parse((await call(server, "tools/call", { name: "inspect", arguments: { values_of: ["n-1"] } })).result.content[0].text);
    expect(values.selection_values).toMatchObject({ layers_read: 1, truncated: false });
    const audit = JSON.parse((await call(server, "tools/call", { name: "audit", arguments: {} })).result.content[0].text);
    expect(typeof audit.status).toBe("string");
    expect(audit.revision).toBe(1);
  });

  it("every call is permission-gated: mcp_tool cannot undo, apply needs a host approval, mutation stays one undoable revision", async () => {
    const { server, store, approvals } = await buildMcpServeServer(docFile);
    const op = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } };
    const p = JSON.parse((await call(server, "tools/call", { name: "propose", arguments: { operations: [op] } })).result.content[0].text);
    expect(store.getRevision()).toBe(1);
    const noApproval = await call(server, "tools/call", { name: "apply", arguments: { proposal_id: p.proposal_id, actor_id: "x" } });
    expect(noApproval.error.message).toMatch(/APPROVAL_REQUIRED/);
    expect((await call(server, "tools/call", { name: "undo", arguments: { proposal_id: p.proposal_id } })).error.code).toBe(-32001);
    const a = approvals.createApproval(1, p.operations_digest);
    const ok = await call(server, "tools/call", { name: "apply", arguments: { proposal_id: p.proposal_id, actor_id: "x", approval_id: a.id } });
    expect(JSON.parse(ok.result.content[0].text).revision).toBe(2);
    expect(store.getRevision()).toBe(2);
  });
});

describe("export rows through an agent", () => {
  it("are proposed, applied with an approval, and listed by export_all", async () => {
    const { server, store, approvals } = await buildMcpServeServer(docFile);
    const op = { kind: "UpdateNode", id: parseId("n-1"), patch: { export_settings: [{ format: "svg", suffix: "-agent" }] } };
    const proposed = await call(server, "tools/call", { name: "propose", arguments: { operations: [op] } });
    const p = JSON.parse(proposed.result.content[0].text);
    const approval = approvals.createApproval(store.getRevision(), p.operations_digest);
    await call(server, "tools/call", { name: "apply", arguments: { proposal_id: p.proposal_id, actor_id: "x", approval_id: approval.id } });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.export_settings).toEqual([{ format: "svg", suffix: "-agent" }]);
  });
});

describe("real stdio process round trip", () => {
  it("a client speaking JSON-RPC to `mcp serve` sees the real tool list", async () => {
    const child = spawn(process.execPath, [built, "mcp", "serve", "--file", docFile], { stdio: ["pipe", "pipe", "pipe"] });
    const out: string[] = [];
    child.stdout.on("data", (d) => out.push(String(d)));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n");
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("no reply")), 10_000);
      const iv = setInterval(() => {
        if (out.join("").includes("\n")) { clearTimeout(t); clearInterval(iv); resolve(); }
      }, 20);
    });
    child.stdin.end();
    const reply = JSON.parse(out.join("").split("\n")[0]!);
    expect(reply.result.tools.map((t: any) => t.name).sort()).toEqual(REAL_TOOLS);
  }, 30_000);

  it("answers one message for each line, also when a text in it holds a line separator, and a ping", async () => {
    const child = spawn(process.execPath, [built, "mcp", "serve", "--file", docFile], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    const ask = (id: number, method: string, params?: object) => `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
    const text = ask(1, "tools/call", { name: "rename_layers", arguments: { find: "a\u2028b", replace: "c" } });
    expect(text).toContain("\u2028");
    // Cut inside a message, as a pipe does.
    child.stdin.write(text.slice(0, 40));
    child.stdin.write(`${text.slice(40)}${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled" })}\n${ask(2, "ping")}${ask(3, "initialize")}`);
    child.stdin.end();
    await new Promise((resolve) => child.on("close", resolve));
    const replies = out.trim().split("\n").map((line) => JSON.parse(line));
    expect(replies.map((reply) => reply.id)).toEqual([1, 2, 3]);
    expect(replies[0].error?.message ?? "").not.toContain("Parse error");
    expect(replies[1].result).toEqual({});
    const { version } = JSON.parse(fs.readFileSync(path.join(pkgDir, "../../package.json"), "utf8"));
    expect(replies[2].result.serverInfo).toEqual({ name: "layouthero", version });
  }, 30_000);

  it("registry stdio connect with the node launcher binds the real tools (not an empty server)", async () => {
    const registry = createConnectionRegistry({ stdioLauncher: nodeStdioLauncher });
    const conn = registry.register("stdio", undefined, undefined, { command: process.execPath, args: [built, "mcp", "serve", "--file", docFile] });
    const client = await registry.connect(conn.id);
    const tools = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(REAL_TOOLS);
    const inspect = await client.callToolChecked("inspect", {});
    expect(JSON.parse(inspect.text[0]!.text).page_count).toBe(1);
    registry.disconnect(conn.id);
  }, 30_000);

  it("`mcp connect` prints the tool list and reports spawn failure without a shell", async () => {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (m: unknown) => void lines.push(String(m));
    try {
      expect(await cmdMcpConnect(["--command", process.execPath, "--arg", built, "--arg", "mcp", "--arg", "serve", "--arg", "--file", "--arg", docFile])).toBe(0);
    } finally {
      console.log = orig;
    }
    expect(JSON.parse(lines.join("\n")).tools.map((t: any) => t.name).sort()).toEqual(REAL_TOOLS);
    const err = console.error;
    console.error = () => undefined;
    try {
      expect(await cmdMcpConnect(["--command", "definitely-not-a-binary; rm -rf /"])).toBe(1);
    } finally {
      console.error = err;
    }
  }, 30_000);
});

describe("stdio launcher safety", () => {
  it("passes only an allowlisted environment (no tokens)", () => {
    const env = safeChildEnv({ PATH: "/bin", HOME: "/h", OPENAI_API_KEY: "fake-key", LH_TOKEN: "fake" } as any);
    expect(env).toEqual({ PATH: "/bin" });
  });
  it("rejects malformed specs", () => {
    expect(() => assertSafeSpec({ command: "", args: [] })).toThrow(/STDIO_SPEC_INVALID/);
    expect(() => assertSafeSpec({ command: "a\nb", args: [] })).toThrow(/STDIO_SPEC_INVALID/);
    expect(() => assertSafeSpec({ command: "ok", args: ["x\0y"] })).toThrow(/STDIO_SPEC_INVALID/);
  });
});
