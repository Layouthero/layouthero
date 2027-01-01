// A person's approvals for agents connected to `mcp serve`: the agent side only speaks JSON-RPC, the
// person side only runs `mcp approvals`, and they meet in a private folder.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, toJson, type Document } from "@layouthero/core";
import { APPROVAL_TTL_MS, ApprovalChannel, runApprovals, type ApprovalTerminal } from "./approvals";
import { describeChanges, safeText } from "./changePreview";
import { buildMcpServeServer } from "./index";

const rect = (id: string) => ({
  id: parseId(id), kind: "rect", name: `Card ${id}`, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const makeDoc = () => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "T", created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [rect("n-1")], ordered_root_ids: [parseId("n-1")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});
const rename = (name: string) => ({ kind: "UpdateNode", id: parseId("n-1"), patch: { name } });

let dir: string;
let file: string;
let root: string;
let agent: Awaited<ReturnType<typeof buildMcpServeServer>>;

/** One tool call as the MCP client makes it: the result, or the error text. */
async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const raw = await agent.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const reply = JSON.parse(raw!);
  return reply.error ? { error: reply.error.message as string } : JSON.parse(reply.result.content[0].text);
}
const propose = async (name = "Renamed"): Promise<string> => (await call("propose", { operations: [rename(name)], brief: "tidy up" })).proposal_id;
const apply = (proposal_id: string, extra: Record<string, unknown> = {}) => call("apply", { proposal_id, actor_id: "agent", ...extra });

/** The person at a terminal. By default they type the phrase they are asked for. */
function person(answer: (question: string) => string | Promise<string> = (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]!, interactive = true) {
  const lines: string[] = [];
  const terminal: ApprovalTerminal = { interactive, print: (line) => void lines.push(line), ask: async (question) => answer(question) };
  return { lines, run: (action: string, proposalId?: string) => runApprovals({ action, proposalId, file }, terminal, root) };
}
const savedName = () => JSON.parse(fs.readFileSync(file, "utf-8")).manifest.pages[0].nodes[0].name;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-approvals-"));
  file = path.join(dir, "doc.json");
  root = path.join(dir, "private");
  fs.writeFileSync(file, JSON.stringify(makeDoc()));
  agent = await buildMcpServeServer(file, new ApprovalChannel(file, root));
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a person approves an agent's proposal", () => {
  it("shows the change, applies it once after the typed approval, and then the next one", async () => {
    const id = await propose();
    expect((await apply(id)).error).toMatch(/APPROVAL_REQUIRED/);
    const { lines, run } = person();
    await run("approve", id);
    const shown = lines.join("\n");
    expect(shown).toContain('~ change layer "Card n-1" (n-1) on page "Home"');
    expect(shown).toContain('name: "Card n-1" -> "Renamed"');
    expect(shown).toContain(JSON.stringify(rename("Renamed")));
    lines.length = 0;
    await run("list");
    expect(lines.join("\n")).toMatch(new RegExp(`Active approvals \\(1\\):\\n  ${id}  scope: apply once, project proj-1, revision 1; expires 20`));

    expect(await apply(id)).toMatchObject({ status: "applied", revision: 2 });
    expect(savedName()).toBe("Renamed");
    await expect(run("revoke", id)).rejects.toThrow(/already|is used/);

    // The document as saved and read again still matches what the server holds.
    const second = await propose("Again");
    await run("approve", second);
    expect(await apply(second)).toMatchObject({ status: "applied", revision: 3 });
  });

  it("says in the preview what a variable keeps from showing", async () => {
    const bound = makeDoc() as unknown as { tokens: unknown[]; manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    bound.tokens = [{ id: parseId("wide"), name: "card.wide", kind: { kind: "number" }, value: 40, alias: null }];
    bound.manifest.pages[0]!.nodes[0]!.token_bindings = { width: parseId("wide") };
    fs.writeFileSync(file, JSON.stringify(bound));
    agent = await buildMcpServeServer(file, new ApprovalChannel(file, root));
    const id = (await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("n-1"), patch: { geometry: { x: 0, y: 0, width: 90, height: 10, rotation: 0 } } }] })).proposal_id as string;
    const { lines, run } = person();
    await run("show", id);
    const shown = lines.join("\n");
    expect(shown).toContain("Will not show:");
    expect(shown).toContain('width was stored but does not show, because the token "card.wide" sets it');
  });

  it("reads a file with ids written as plain text as the server does", async () => {
    const written = toJson(makeDoc() as unknown as Document);
    expect(written).toContain('"id":"n-1"');
    fs.writeFileSync(file, written);
    agent = await buildMcpServeServer(file, new ApprovalChannel(file, root));
    const id = await propose();
    const { run } = person();
    await run("approve", id);
    expect(await apply(id)).toMatchObject({ status: "applied" });
    expect(savedName()).toBe("Renamed");
  });

  it("refuses to approve without an interactive terminal or with another answer", async () => {
    const id = await propose();
    await expect(person(undefined, false).run("approve", id)).rejects.toThrow(/NOT_INTERACTIVE/);
    for (const answer of ["", "y", "yes", "approve", "approve 000000x"]) {
      await expect(person(() => answer).run("approve", id)).rejects.toThrow(/not approved/);
    }
    expect((await apply(id)).error).toMatch(/APPROVAL_REQUIRED/);
    expect(savedName()).toBe("Card n-1");
  });

  it("lists, rejects and revokes; both take effect on the agent's next call", async () => {
    const rejected = await propose("A");
    const revoked = await propose("B");
    const { lines, run } = person();
    await run("list");
    expect(lines[0]).toBe("Waiting for a decision (2):");
    await run("reject", rejected);
    expect((await apply(rejected)).error).toMatch(/APPROVAL_DENIED: a person rejected/);
    await expect(run("approve", rejected)).rejects.toThrow(/already rejected/);
    await run("approve", revoked);
    await run("revoke", revoked);
    expect((await apply(revoked)).error).toMatch(/APPROVAL_DENIED: approval revoked/);
    expect(agent.store.getRevision()).toBe(1);
  });
});

describe("changes across the file wait for the same approval (A175, C100)", () => {
  it("a color changed everywhere and a rename by pattern are shown to the person and saved once approved", async () => {
    const document = makeDoc();
    document.manifest.pages[0]!.nodes[0] = { ...rect("n-1"), paint: { kind: "solid", r: 200, g: 30, b: 40, a: 255 } } as never;
    fs.writeFileSync(file, JSON.stringify(document));
    await call("reload", {});

    expect(await call("change_color", { from: "#000001", to: "#000000" })).toMatchObject({ proposed: false });
    const colored = await call("change_color", { from: "#C81E28", to: "#00FF00", brief: "brand" });
    expect((await apply(colored.proposal_id)).error).toMatch(/APPROVAL_REQUIRED/);
    const first = person();
    await first.run("approve", colored.proposal_id);
    expect(first.lines.join("\n")).toContain('~ change layer "Card n-1" (n-1) on page "Home"');
    expect(await apply(colored.proposal_id)).toMatchObject({ status: "applied" });
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).manifest.pages[0].nodes[0].paint).toMatchObject({ r: 0, g: 255, b: 0 });

    const renamed = await call("rename_layers", { mode: "replace", find: "Card (.+)", replace: "Tile $1", regex: true });
    const second = person();
    await second.run("approve", renamed.proposal_id);
    expect(second.lines.join("\n")).toContain('name: "Card n-1" -> "Tile n-1"');
    expect(await apply(renamed.proposal_id)).toMatchObject({ status: "applied" });
    expect(savedName()).toBe("Tile n-1");
  });

  it("stops a regular expression that does not end", async () => {
    const document = makeDoc();
    document.manifest.pages[0]!.nodes[0]!.name = `${"a".repeat(60)}!`;
    fs.writeFileSync(file, JSON.stringify(document));
    await call("reload", {});
    const started = Date.now();
    expect((await call("rename_layers", { mode: "replace", find: "^(a+)+$", replace: "x", regex: true })).error).toMatch(/^PATTERN_TOO_SLOW/);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(await call("read", {})).toMatchObject({ title: "T" });
  }, 20_000);

  it("proposes nothing for a file changed under its feet", async () => {
    fs.writeFileSync(file, JSON.stringify({ ...makeDoc(), tokens: [], manifest: { ...makeDoc().manifest, title: "Other" } }));
    expect((await call("rename_layers", { mode: "case", to: "upper" })).error).toMatch(/DOCUMENT_CHANGED/);
  });
});

describe("an agent cannot approve itself", () => {
  it("has no approving tool, and invented ids, scopes or identities do not help", async () => {
    const tools = JSON.parse((await agent.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })))!);
    expect(tools.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual(["apply", "audit", "change_color", "check_site", "colors", "delete_site_file", "export_all", "export_assets", "export_picture", "icons", "inspect", "list_site_files", "missing_fonts", "outline", "propose", "read", "read_site_file", "reject", "reload", "rename_layers", "replace_fonts", "set_site_file", "shapes", "undo", "values"]);
    const id = await propose();
    for (const extra of [{ approval_id: id }, { approval_id: "id-1" }, { approved: true, actor_id: "owner-1", scope: "owner" }]) {
      expect((await apply(id, extra)).error).toMatch(/APPROVAL_(REQUIRED|DENIED)/);
    }
    expect((await call("undo", { proposal_id: id })).error).toMatch(/Permission denied/);
    for (const forged of [`../${id}`, "../../etc/passwd", ""]) expect((await apply(forged)).error).toMatch(/not found/);
    expect(agent.store.getRevision()).toBe(1);
  });

  it("an old approval covers neither a repeat, a changed proposal, another session nor another tool", async () => {
    const { run } = person();
    const first = await propose("A");
    const changed = await propose("B");
    await run("approve", first);
    const channel = new ApprovalChannel(file, root);
    // The approval of the first proposal, copied to the changed one.
    channel.decide(changed, channel.decision(first)!);
    expect((await apply(changed)).error).toMatch(/APPROVAL_DENIED: digest mismatch/);
    const granted = channel.decision(first)!;
    channel.decide(first, { ...granted, approval: { ...granted.approval!, id: "other", tool: "undo" as never } });
    expect((await apply(first)).error).toMatch(/APPROVAL_DENIED: tool mismatch/);
    channel.decide(first, granted);
    expect(await apply(first)).toMatchObject({ status: "applied" });
    expect((await apply(first)).error).toMatch(/PROPOSAL_ALREADY_APPLIED/);

    // Same change proposed again: a new proposal, so the used approval does not reach it.
    const repeat = await propose("A2");
    expect((await apply(repeat)).error).toMatch(/APPROVAL_REQUIRED/);
    channel.decide(repeat, granted);
    expect((await apply(repeat)).error).toMatch(/APPROVAL_DENIED: approval already consumed/);

    agent = await buildMcpServeServer(file, channel);
    expect((await apply(first)).error).toMatch(/not found/);
  });

  it("a request rewritten after the preview is not what gets applied, and an outdated one cannot be approved", async () => {
    const id = await propose("Harmless");
    const channel = new ApprovalChannel(file, root);
    const rewritten = { ...channel.request(id)!, operations: [rename("Other")] as never };
    // Rewritten while the person reads: the approval holds what they saw, which is what the server has.
    await person((question) => {
      channel.addRequest(rewritten);
      return /"(approve [0-9a-f]{6})"/.exec(question)![1]!;
    }).run("approve", id);
    expect(channel.decision(id)!.approval!.operations_digest).toContain("Harmless");
    // Rewritten before the preview: the person approves "Other", the server holds "Harmless" and refuses.
    const second = await propose("Harmless 2");
    channel.addRequest({ ...rewritten, proposal_id: second });
    await person().run("approve", second);
    expect((await apply(second)).error).toMatch(/digest mismatch/);

    const outdated = await propose("Late");
    expect(await apply(id)).toMatchObject({ status: "applied" });
    await expect(person().run("approve", outdated)).rejects.toThrow(/OUTDATED/);
  });

  it("a change that turns on a newer feature of the format does not make every later proposal outdated", async () => {
    const first = (await call("propose", { operations: [{ kind: "SetFallbackFonts", emoji: true }] })).proposal_id as string;
    await person().run("approve", first);
    expect(await apply(first)).toMatchObject({ status: "applied" });
    // The save writes the feature into the file; the server still holds the document without it.
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).manifest.required_features).toContain("text.emoji.1");
    const next = await propose("After");
    const reader = person();
    await reader.run("show", next);
    await reader.run("list");
    expect(reader.lines.join("\n")).toContain("Waiting for a decision (1):");
    await person().run("approve", next);
    expect(await apply(next)).toMatchObject({ status: "applied" });
    expect(savedName()).toBe("After");
  });

  it("what another terminal decided or saved while the question stood is not written over", async () => {
    const phrase = (question: string) => /"(approve [0-9a-f]{6})"/.exec(question)![1]!;
    const channel = new ApprovalChannel(file, root);
    const refused = await propose("Refused");
    await expect(person(async (question) => {
      await person().run("reject", refused);
      return phrase(question);
    }).run("approve", refused)).rejects.toThrow(/the proposal is rejected by now/);
    expect(channel.decision(refused)?.state).toBe("rejected");

    const revoked = await propose("Revoked");
    await expect(person(async (question) => {
      await person().run("approve", revoked);
      await person().run("revoke", revoked);
      return phrase(question);
    }).run("approve", revoked)).rejects.toThrow(/the proposal is revoked by now/);
    expect(channel.decision(revoked)?.state).toBe("revoked");

    const first = await propose("First");
    const late = await propose("Late");
    const reader = person(async (question) => {
      await person().run("approve", first);
      expect(await apply(first)).toMatchObject({ status: "applied" });
      return phrase(question);
    });
    await expect(reader.run("approve", late)).rejects.toThrow(/OUTDATED/);
    expect(reader.lines.join("\n")).not.toMatch(/^Approved /m);
    expect(channel.decision(late)).toBeNull();
  });

  it("an approval expires", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const id = await propose();
    const { lines, run } = person();
    await run("approve", id);
    vi.setSystemTime(Date.now() + APPROVAL_TTL_MS + 1);
    expect((await apply(id)).error).toMatch(/APPROVAL_DENIED: approval expired/);
    lines.length = 0;
    await run("list");
    expect(lines.join("\n")).toContain("earlier approval expired");
    await run("approve", id);
    expect(await apply(id)).toMatchObject({ status: "applied" });
  });

  it("decisions in a folder others can write are not trusted", async () => {
    const id = await propose();
    await person().run("approve", id);
    fs.chmodSync(root, 0o777);
    expect((await apply(id)).error).toMatch(/APPROVALS_UNSAFE/);
    expect(agent.store.getRevision()).toBe(1);
  });
});

describe("the preview and the folder", () => {
  it("escapes control and direction characters an agent could use to fake the preview", async () => {
    expect(safeText("a\u001b[2Kb\u202Ec\n\u009b")).toBe("a\\u{1b}[2Kb\\u{202e}c\\u{a}\\u{9b}");
    const id = await propose("x\u001b[1A\u202Ey");
    const { lines, run } = person();
    await run("show", id);
    expect(lines.join("")).not.toMatch(/[\u001b\u202e]/);
  });

  it("lists added, removed and changed items", () => {
    const before = makeDoc() as any;
    const after = structuredClone(before);
    after.manifest.pages[0].nodes = [rect("n-2")];
    after.manifest.breakpoints = [{ id: parseId("bp"), name: "Mobile", min_width: 0, max_width: 600 }];
    const text = describeChanges(before, after).join("\n");
    expect(text).toContain('+ add layer "Card n-2" (n-2)');
    expect(text).toContain('- remove layer "Card n-1" (n-1)');
    expect(text).toContain('breakpoints: (none) -> [{"id":{"value":"bp"}');
  });

  it("tells a color as a person reads it, and no move of the layers of a renamed page", () => {
    const before = makeDoc() as any;
    before.manifest.pages[0].nodes[0].paint = { kind: "solid", r: 30, g: 0, b: 255, a: 255 };
    const after = structuredClone(before);
    after.manifest.pages[0].name = "Start";
    after.manifest.pages[0].nodes[0].paint = { kind: "solid", r: 170, g: 0, b: 255, a: 128 };
    expect(describeChanges(before, after)).toEqual([
      '  ~ change page "Home" (page-1)', '    name: "Home" -> "Start"',
      '  ~ change layer "Card n-1" (n-1) on page "Home"', "    paint: #1E00FF -> #AA00FF80",
    ]);
  });

  it("lists apart what no longer fits the document, and still lets a person reject it", async () => {
    const id = await propose();
    const { lines, run } = person();
    const other = makeDoc();
    other.manifest.title = "Changed elsewhere";
    fs.writeFileSync(file, JSON.stringify(other));
    await run("list");
    expect(lines[0]).toBe("Waiting for a decision (0):");
    expect(lines[1]).toMatch(/^Outdated \(1\): the document changed/);
    expect(lines[2]).toContain(id);
    await run("reject", id);
    lines.length = 0;
    await run("list");
    expect(lines).toEqual(["Waiting for a decision (0):", "Active approvals (0):"]);
  });

  it("holds only this session's requests, readable by this user only, and is emptied when the server closes", async () => {
    const id = await propose();
    await call("reject", { proposal_id: await propose("dropped") });
    const [folder] = fs.readdirSync(root);
    const inside = path.join(root, folder!);
    expect(fs.readdirSync(inside)).toEqual([`${id}.request.json`]);
    if (process.getuid) expect(fs.statSync(path.join(inside, `${id}.request.json`)).mode & 0o077).toBe(0);
    agent.close();
    expect(fs.readdirSync(root)).toEqual([]);
  });
});

describe("the built command", () => {
  it("does not approve when a program runs it", () => {
    const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const built = path.join(dir, "layouthero.mjs");
    execFileSync(path.join(pkgDir, "node_modules", ".bin", "rolldown"), ["-c", "rolldown.config.mjs", "--file", built], { cwd: pkgDir, stdio: "pipe" });
    const run = (...args: string[]) => spawnSync(process.execPath, [built, "mcp", "approvals", ...args], { input: "approve 000000\n", encoding: "utf-8" });
    // This document has no requests under the real home folder; listing only reads.
    expect(run("list", "--file", file)).toMatchObject({ status: 0, stdout: "Waiting for a decision (0):\nActive approvals (0):\n" });
    expect(run("approve", "prop-x", "--file", file).status).toBe(1);
    expect(run("approve").status).toBe(1);
  }, 120_000);
});
