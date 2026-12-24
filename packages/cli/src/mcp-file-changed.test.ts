// P0-A1: `mcp serve` keeps the document in memory. The file is also edited by other servers and by the person,
// so a save must never replace work this server has not read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "./approvals";
import { buildMcpServeServer } from "./index";

const node = (id: string) => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const makeDoc = () => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "T", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [node("n-1")], ordered_root_ids: [parseId("n-1")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});
const add = (id: string) => ({ operations: [{ kind: "CreateNode", page_id: parseId("page-1"), parent_id: null, index: 0, node: node(id) }] });

type Server = Awaited<ReturnType<typeof buildMcpServeServer>>;
let dir: string;
let file: string;
let root: string;
let open: Server[];
let warnings: string[];

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-changed-")));
  file = path.join(dir, "doc.json");
  root = path.join(dir, "private");
  open = [];
  warnings = [];
  vi.spyOn(console, "error").mockImplementation((line) => void warnings.push(String(line)));
  fs.writeFileSync(file, JSON.stringify(makeDoc()));
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const server of open) server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const serve = async (): Promise<Server> => {
  const server = await buildMcpServeServer(file, new ApprovalChannel(file, root));
  open.push(server);
  return server;
};
async function call({ server }: Server, name: string, args: Record<string, unknown> = {}): Promise<any> {
  const reply = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
  return reply.error ? { error: reply.error.message as string } : JSON.parse(reply.result.content[0].text);
}
const approve = (proposalId: string) =>
  runApprovals(
    { action: "approve", proposalId, file },
    { interactive: true, print: () => {}, ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! },
    root,
  );
const approved = async (server: Server, id: string): Promise<string> => {
  const { proposal_id } = await call(server, "propose", add(id));
  await approve(proposal_id);
  return proposal_id;
};
const apply = (server: Server, proposal_id: string) => call(server, "apply", { proposal_id, actor_id: "agent" });
const layers = () => JSON.parse(fs.readFileSync(file, "utf-8")).manifest.pages[0].nodes.map((n: any) => n.name).sort();
const leftovers = () => fs.readdirSync(dir).filter((name) => name !== "doc.json" && name !== "private");

describe("the file changed after the server read it", () => {
  it("two servers: the second approved change is refused, and goes in after a reload", async () => {
    const [a, b] = [await serve(), await serve()];
    const [fromA, fromB] = [await approved(a, "from-a"), await approved(b, "from-b")];
    expect(await apply(a, fromA)).toMatchObject({ status: "applied", revision: 2 });
    const bytes = fs.readFileSync(file);

    expect((await apply(b, fromB)).error).toMatch(/DOCUMENT_CHANGED: .*reload/);
    expect(fs.readFileSync(file).equals(bytes)).toBe(true);
    expect(b.store.getRevision()).toBe(1);
    expect(warnings.join("\n")).toMatch(/changed outside this server/);
    // Asking again does not wear the refusal out, and a new proposal on the old state is refused too.
    expect((await apply(b, fromB)).error).toMatch(/DOCUMENT_CHANGED/);
    expect((await call(b, "propose", add("again"))).error).toMatch(/DOCUMENT_CHANGED/);

    expect(await call(b, "reload")).toMatchObject({ revision: 2 });
    // The proposal was made for the old document: it is gone, not applied to another one.
    expect((await apply(b, fromB)).error).toMatch(/not found/);
    expect(await apply(b, await approved(b, "from-b"))).toMatchObject({ status: "applied", revision: 3 });
    expect(layers()).toEqual(["from-a", "from-b", "n-1"]);
    expect(leftovers()).toEqual([]);
  });

  it("a person's own edit stays, whatever its revision says", async () => {
    const server = await serve();
    const proposal = await approved(server, "from-agent");
    for (const revision of [1, 2, 7]) {
      const mine = makeDoc();
      mine.manifest.pages[0]!.nodes.push(node("my-own-work"));
      mine.manifest.pages[0]!.ordered_root_ids.push(parseId("my-own-work"));
      mine.manifest.revision = revision;
      const bytes = JSON.stringify(mine);
      fs.writeFileSync(file, bytes);
      expect((await apply(server, proposal)).error).toMatch(/DOCUMENT_CHANGED/);
      expect(fs.readFileSync(file, "utf-8")).toBe(bytes);
      expect(server.store.getRevision()).toBe(1);
    }
  });

  it("a deleted, moved or damaged file is neither recreated nor replaced; a failed reload keeps the state", async () => {
    const server = await serve();
    const proposal = await approved(server, "from-agent");
    fs.renameSync(file, `${file}.away`);
    expect((await apply(server, proposal)).error).toMatch(/DOCUMENT_CHANGED/);
    expect(fs.existsSync(file)).toBe(false);
    expect((await call(server, "reload")).error).toBeTruthy();
    fs.writeFileSync(file, "{ half a file");
    expect((await apply(server, proposal)).error).toMatch(/DOCUMENT_CHANGED/);
    expect((await call(server, "reload")).error).toBeTruthy();
    expect(fs.readFileSync(file, "utf-8")).toBe("{ half a file");
    expect(server.store.getRevision()).toBe(1);
    // The original file is back, so nothing was lost and the same approval still counts.
    fs.renameSync(`${file}.away`, file);
    expect(await apply(server, proposal)).toMatchObject({ status: "applied", revision: 2 });
  });

  it("a write that fails changes nothing, in the file or in memory", async () => {
    const server = await serve();
    const proposal = await approved(server, "from-agent");
    fs.chmodSync(dir, 0o500);
    try {
      expect((await apply(server, proposal)).error).toBeTruthy();
    } finally {
      fs.chmodSync(dir, 0o700);
    }
    expect(server.store.getRevision()).toBe(1);
    expect(layers()).toEqual(["n-1"]);
    expect(leftovers()).toEqual([]);
  });

  it("servers in several processes that save at the same moment never lose an approved change", async () => {
    const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const built = path.join(dir, "private-build.mjs");
    execFileSync(path.join(pkgDir, "node_modules", ".bin", "rolldown"), ["-c", "rolldown.config.mjs", "--file", built], { cwd: pkgDir, stdio: "pipe" });
    // Each process opens the file, then all of them save their own layer at the same moment.
    const program = path.join(dir, "private-saver.mjs");
    fs.writeFileSync(program, `
      import { DocumentFile } from ${JSON.stringify(built)};
      import { createInterface } from "node:readline";
      const held = new DocumentFile(${JSON.stringify(file)});
      let document = await held.load();
      for await (const line of createInterface({ input: process.stdin })) {
        const name = line;
        const next = structuredClone(document);
        next.manifest.title += "," + name;
        next.manifest.revision += 1;
        let answer = "saved";
        try { held.save(next); document = next; } catch (error) { answer = error.message; document = await held.load(); }
        console.log(answer);
      }
    `);
    const savers = [0, 1, 2, 3].map(() => {
      const child = spawn(process.execPath, [program], { stdio: ["pipe", "pipe", "inherit"] });
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
      return { child, save: async (name: string) => { child.stdin.write(`${name}\n`); return (await lines.next()).value as string; } };
    });
    try {
      const saved: string[] = [];
      for (let round = 0; round < 40; round += 1) {
        const names = savers.map((_, index) => `r${round}s${index}`);
        const answers = await Promise.all(savers.map((saver, index) => saver.save(names[index]!)));
        for (const [index, answer] of answers.entries()) {
          if (answer === "saved") saved.push(names[index]!);
          else expect(answer).toMatch(/DOCUMENT_CHANGED|DOCUMENT_BUSY/);
        }
      }
      expect(saved.length).toBeGreaterThan(0);
      const { title, revision } = JSON.parse(fs.readFileSync(file, "utf-8")).manifest;
      expect(title.split(",").slice(1).sort()).toEqual([...saved].sort());
      expect(revision).toBe(1 + saved.length);
    } finally {
      for (const { child } of savers) child.kill();
    }
    expect(fs.readdirSync(dir).filter((name) => name.startsWith("doc.json"))).toEqual(["doc.json"]);
  }, 60_000);
});
