import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { ApprovalChannel, runApprovals, type ApprovalTerminal } from "./approvals";
import { buildMcpServeServer, main } from "./index";

let dir: string;
let file: string;
let root: string;

const doc = () => ({
  manifest: {
    format_version: FORMAT_VERSION,
    document_id: parseId("doc-1"),
    project_id: parseId("proj-1"),
    title: "Site",
    created_at: "2026-12-28T00:00:00Z",
    updated_at: "2026-12-28T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [], ordered_root_ids: [] }],
    active_branch: null,
    revision: 1,
  },
  tokens: [],
  components: [],
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-cli-site-files-"));
  file = path.join(dir, "site.json");
  root = path.join(dir, "approvals");
  fs.writeFileSync(file, JSON.stringify(doc()));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

async function runCli(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...parts: unknown[]) => out.push(parts.map(String).join(" "));
  console.error = (...parts: unknown[]) => err.push(parts.map(String).join(" "));
  try {
    const code = await main(args);
    return { code, out: out.join("\n"), err: err.join("\n") };
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
}

describe("CLI site-files and approvals preview", () => {
  it("lists, reads, sets (inline and from UTF-8 file), and deletes site files", async () => {
    const srcTxt = path.join(dir, "input.txt");
    fs.writeFileSync(srcTxt, "\uFEFF# Cześć\n", "utf-8");

    const setRes = await runCli(["site-files", "set", file, "--path", "llms.txt", "--from", srcTxt]);
    expect(setRes.code, setRes.err).toBe(0);
    expect(JSON.parse(setRes.out)).toMatchObject({ path: "llms.txt", size: 10, revision: 2 });

    const listRes = await runCli(["site-files", "list", file]);
    expect(listRes.code).toBe(0);
    expect(JSON.parse(listRes.out).files).toEqual([{ path: "llms.txt", size: 10 }]);

    const readRes = await runCli(["site-files", "read", file, "--path", "LLMS.TXT"]);
    expect(readRes.code).toBe(0);
    expect(JSON.parse(readRes.out)).toMatchObject({ path: "llms.txt", size: 10, text: "# Cześć\n" });

    const delRes = await runCli(["site-files", "delete", file, "--path", "llms.txt"]);
    expect(delRes.code).toBe(0);
    const after = await runCli(["site-files", "list", file]);
    expect(JSON.parse(after.out).files).toEqual([]);
  });

  it("shows the whole before and after text in mcp approvals show", async () => {
    await runCli(["site-files", "set", file, "--path", "verify.html", "--text", "old-".repeat(40)]);
    const agent = await buildMcpServeServer(file, new ApprovalChannel(file, root));
    const raw = await agent.server.handleRequest(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "set_site_file", arguments: { path: "verify.html", text: "new-".repeat(40) } },
      }),
    );
    const { proposal_id } = JSON.parse(JSON.parse(raw!).result.content[0].text) as { proposal_id: string };
    const lines: string[] = [];
    const terminal: ApprovalTerminal = { interactive: false, print: (line) => void lines.push(line), ask: async () => "" };
    await runApprovals({ action: "show", proposalId: proposal_id, file }, terminal, root);
    const shown = lines.join("\n");
    expect(shown).toContain("verify.html");
    expect(shown).toContain("old-".repeat(40));
    expect(shown).toContain("new-".repeat(40));
  });
});
