// V5-F11: an agent connected with `mcp serve` moves layers to another page and duplicates a page. The person's
// preview says in words what moves where, and a withheld layer does not move for an agent.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseId, FORMAT_VERSION, type Document, type Operation } from "@layouthero/core";
import { DocumentStore, parseDocumentJson } from "@layouthero/core";
import { describeChanges } from "./changePreview";
import { buildMcpServeServer } from "./index";

const layer = (id: string, name: string, parent: string | null = null, children: string[] = [], role: string | null = null) => ({
  id: parseId(id), kind: children.length > 0 ? "frame" : "rect", name, parent_id: parent ? parseId(parent) : null,
  children: children.map((child) => parseId(child)), visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 80, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: role,
});

const makeDoc = () => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
    created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
    pages: [
      {
        id: parseId("p-a"), name: "Home",
        nodes: [layer("screen", "Sign in"), layer("board", "Board", null, ["zz-secret"]), layer("zz-secret", "Quokka salary", "board", [], "private")],
        ordered_root_ids: [parseId("screen"), parseId("board")],
        prototype: { links: [{ id: parseId("l-1"), source_node_id: parseId("screen"), trigger: "click", target_frame_id: parseId("board") }] },
      },
      { id: parseId("p-b"), name: "Archive", nodes: [], ordered_root_ids: [] },
    ],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

const move = (id: string, extra: Record<string, unknown> = {}) => ({ kind: "MoveNodeToPage", id: parseId(id), page_id: parseId("p-b"), ...extra });

let tmp: string;
let count = 0;
beforeAll(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mcppages-")); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function serve() {
  const file = path.join(tmp, `doc-${++count}.json`);
  fs.writeFileSync(file, JSON.stringify(makeDoc()));
  return buildMcpServeServer(file);
}
async function call({ server }: Awaited<ReturnType<typeof serve>>, name: string, args: Record<string, unknown>) {
  const res = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
  if (res.error) return { text: JSON.stringify(res), data: undefined as any, error: res.error.message as string };
  return { text: res.result.content[0].text as string, data: JSON.parse(res.result.content[0].text), error: undefined };
}

describe("an agent and pages", () => {
  it("moves a layer after a person's approval, once it says the link may go", async () => {
    const served = await serve();
    expect((await call(served, "propose", { operations: [move("screen")] })).error).toMatch(/Links cannot cross pages: l-1/);
    const proposal = await call(served, "propose", { operations: [move("screen", { remove_links: true })] });
    expect(proposal.error).toBeUndefined();
    const approval = served.approvals.createApproval(1, proposal.data.operations_digest);
    const applied = await call(served, "apply", { proposal_id: proposal.data.proposal_id, actor_id: "x", approval_id: approval.id });
    expect(applied.error).toBeUndefined();
    expect(served.store.getDocument().manifest.pages[1]!.nodes.map((node) => node.id.value)).toEqual(["screen"]);
  });

  it("does not move a withheld layer, by name or inside a frame", async () => {
    const served = await serve();
    const named = await call(served, "propose", { operations: [move("zz-secret")] });
    expect(named.error).toBe("Node zz-secret not found");
    const inside = await call(served, "propose", { operations: [move("board", { remove_links: true })] });
    expect(inside.error).toMatch(/withheld from you/);
    const along = await call(served, "propose", { operations: [move("screen", { with: [parseId("board")] })] });
    expect(along.error).toMatch(/withheld from you/);
    expect(along.text + inside.text).not.toContain("Quokka");
    expect(served.store.getRevision()).toBe(1);
  });

  it("duplicates a page and names none of the copies of withheld layers", async () => {
    const served = await serve();
    const proposal = await call(served, "propose", { operations: [{ kind: "DuplicatePage", id: parseId("p-a"), new_id: parseId("p-c"), name: "Home copy" }] });
    expect(proposal.error).toBeUndefined();
    const added = proposal.data.diff.added_ids.map((id: any) => id.value);
    expect(added).toContain("p-c-1");
    expect(added).not.toContain("p-c-3");
    expect(proposal.text).not.toContain("Quokka");
  });

  it("says to the person what moves where and which links go", () => {
    const parsed = parseDocumentJson(JSON.stringify(makeDoc()));
    if (!parsed.ok) throw parsed.error;
    const before: Document = parsed.value;
    const store = new DocumentStore({ document: before });
    const result = store.applyBatch({ expected_revision: 1, operations: [move("screen", { remove_links: true })] as unknown as Operation[] });
    expect(result.ok).toBe(true);
    const words = describeChanges(before, store.getDocument() as Document).join("\n");
    expect(words).toContain('> move layer "Sign in" (screen) from page "Home" to page "Archive"');
    expect(words).toContain('- remove link from "Sign in" to "Board" (l-1)');
  });
});
