// M3-07.02, AI06: the agent's side and the person's side as two real processes of the built program, with a real
// pseudo-terminal for the person. The other tests call the server and the approval in one process.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId } from "@layouthero/core";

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
const rename = (id: string, name: string) => ({ kind: "UpdateNode", id: parseId(id), patch: { name } });

let dir: string;
let built: string;
let file: string;
const children: ChildProcessWithoutNullStreams[] = [];
const env = () => ({ PATH: process.env.PATH ?? "", HOME: dir, TERM: "dumb" });
const start = (command: string, args: string[]) => {
  const child = spawn(command, args, { stdio: "pipe", env: env() });
  children.push(child);
  return child;
};

beforeAll(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-mcp-process-")));
  built = path.join(dir, "layouthero.mjs");
  file = path.join(dir, "doc.json");
  execFileSync(path.join(pkgDir, "node_modules", ".bin", "rolldown"), ["-c", "rolldown.config.mjs", "--file", built], { cwd: pkgDir, stdio: "pipe" });
  fs.writeFileSync(file, JSON.stringify(doc));
}, 120_000);
afterAll(() => {
  for (const child of children) child.kill("SIGKILL");
  fs.rmSync(dir, { recursive: true, force: true });
});

function until<T>(read: () => T | undefined | null, what: () => string): Promise<T> {
  const end = Date.now() + 15_000;
  return new Promise((resolve, reject) => {
    const look = () => {
      const value = read();
      if (value !== undefined && value !== null) return resolve(value);
      if (Date.now() > end) return reject(new Error(what()));
      setTimeout(look, 20);
    };
    look();
  });
}

/** An agent: it only writes JSON-RPC lines to the server's input. */
function agent() {
  const child = start(process.execPath, [built, "mcp", "serve", "--file", file]);
  let out = "";
  let err = "";
  child.stdout.on("data", (data) => (out += data));
  child.stderr.on("data", (data) => (err += data));
  let last = 0;
  return async (name: string, args: Record<string, unknown>): Promise<any> => {
    const id = (last += 1);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })}\n`);
    const reply = await until(() => out.split("\n").slice(0, -1).map((line) => JSON.parse(line)).find((line) => line.id === id), () => `no reply to ${name}: ${err}`);
    return reply.error ? { error: reply.error.message as string } : JSON.parse(reply.result.content[0].text);
  };
}

/** The person approves in a terminal of their own and types the phrase they are asked for. */
async function approveInTerminal(proposal: string): Promise<string> {
  const command = [process.execPath, built, "mcp", "approvals", "approve", proposal, "--file", file];
  const quoted = command.map((part) => `'${part}'`).join(" ");
  // `cat |`: `script` needs a plain pipe as its input, Node gives a socket.
  const child = start("/bin/sh", ["-c", process.platform === "darwin" ? `cat | script -q /dev/null ${quoted}` : `cat | script -qec "${quoted}" /dev/null`]);
  let out = "";
  child.stdout.on("data", (data) => (out += data));
  child.stderr.on("data", (data) => (out += data));
  const phrase = await until(() => /"(approve [0-9a-f]{6})"/.exec(out)?.[1], () => `no question: ${out}`);
  const asked = out.length;
  child.stdin.write(`${phrase}\n`);
  await until(() => /approved/i.exec(out.slice(asked)), () => `no answer: ${out}`);
  child.stdin.end();
  await until(() => child.exitCode, () => `still open: ${out}`);
  return out;
}

const saved = () => JSON.parse(fs.readFileSync(file, "utf8"));

describe("an agent and a person as separate processes", () => {
  it("reading writes nothing, an approved proposal is applied once, a repeat makes no second revision", async () => {
    const call = agent();
    const bytes = fs.readFileSync(file);
    expect(await call("inspect", {})).toMatchObject({ revision: 1 });
    await call("read", {});
    await call("audit", {});
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);

    // One bad operation voids the whole set.
    expect((await call("propose", { operations: [rename("n-1", "Half"), rename("not-there", "x")] })).error).toBeTruthy();
    const { proposal_id } = await call("propose", { operations: [rename("n-1", "Renamed")], brief: "tidy up" });
    expect((await call("apply", { proposal_id, actor_id: "owner-1" })).error).toMatch(/APPROVAL_REQUIRED/);
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);

    expect(await approveInTerminal(proposal_id)).toContain("Renamed");
    expect(await call("apply", { proposal_id, actor_id: "agent" })).toMatchObject({ status: "applied", revision: 2 });
    const after = fs.readFileSync(file);
    expect(saved().manifest).toMatchObject({ revision: 2, pages: [{ nodes: [{ name: "Renamed" }] }] });

    expect((await call("apply", { proposal_id, actor_id: "agent" })).error).toBeTruthy();
    expect((await call("undo", { proposal_id })).error).toMatch(/Permission denied/);
    // A second session cannot use the first one's approval either.
    expect((await agent()("apply", { proposal_id, actor_id: "agent" })).error).toBeTruthy();
    expect(fs.readFileSync(file).equals(after)).toBe(true);
  }, 90_000);
});
