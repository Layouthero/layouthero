import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, FORMAT_VERSION } from "@layouthero/core";
import { buildMcpServeServer } from "./index";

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
const op = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } };

async function call(server: any, name: string, args: Record<string, unknown>) {
  const raw = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return JSON.parse((await server.handleRequest(raw))!);
}

describe("D01: mcp serve security defaults", () => {
  it("external client is non-owner, cannot apply without host approval, can after approval, and result persists atomically", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mcp-"));
    const file = path.join(dir, "doc.json");
    const initial = makeDoc();
    fs.writeFileSync(file, JSON.stringify(initial));
    const { server, store, approvals } = await buildMcpServeServer(file);

    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    const denied = await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "owner-1" });
    expect(denied.error.message).toMatch(/APPROVAL_REQUIRED/);
    expect(store.getRevision()).toBe(1);
    expect(JSON.parse(fs.readFileSync(file, "utf-8")).manifest.revision).toBe(1);

    const undo = await call(server, "undo", { proposal_id: p.proposal_id });
    expect(undo.error.code).toBe(-32001);

    const a = approvals.createApproval(1, p.operations_digest);
    const ok = await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "owner-1", approval_id: a.id });
    expect(ok.error).toBeUndefined();
    const saved = JSON.parse(fs.readFileSync(file, "utf-8"));
    expect(saved.manifest.revision).toBe(2);
    expect(fs.readdirSync(dir)).toEqual(["doc.json"]);
  });
});
