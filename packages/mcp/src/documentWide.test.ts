// V5-F11 (A175): layers renamed by a rule over MCP (which `layouthero mcp serve` runs). Planned inside the server,
// shown in full, applied and undone as one step.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildDocumentWideTools, createMcpServer, type BuildDocumentWideToolsOptions } from "./index";

const layer = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {},
  semantic_role: null, ...extra,
});

function setup(nodes: Node[], options: BuildDocumentWideToolsOptions = {}) {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("p"), name: "Main", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of [...buildDefaultTools(store, null, engine, options), ...buildDocumentWideTools(store, engine, options)]) server.registerTool(tool);
  const request = async (name: string, args: Record<string, unknown>) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    return { raw: raw!, response: JSON.parse(raw!) as { result?: { content: { text: string }[] }; error?: { message: string } } };
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const { raw, response } = await request(name, args);
    if (!response.result) throw new Error(response.error?.message ?? raw);
    return JSON.parse(response.result.content[0]!.text) as Record<string, any>;
  };
  const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
  return { store, call, request, node };
}

describe("renaming over MCP", () => {
  it("shows every new name, proposes them as one step and undoes them", async () => {
    const { store, call, node } = setup([layer("a", { name: "Frame 1" }), layer("b", { name: "Frame 2", locked: true }), layer("c", { name: "Frame 3" })]);
    const renamed = await call("rename_layers", { mode: "replace", find: "Frame (\\d)", replace: "Card $1", regex: false });
    expect(renamed).toMatchObject({ changed: 0, proposed: false });

    const numbered = await call("rename_layers", { mode: "number", pattern: "Row {n} {name}" });
    expect(numbered.entries).toEqual([
      { page_id: "p", node_id: "a", before: "Frame 1", after: "Row 1 Frame 1" },
      { page_id: "p", node_id: "b", before: "Frame 2", after: "Row 2 Frame 2", left: "locked" },
      { page_id: "p", node_id: "c", before: "Frame 3", after: "Row 2 Frame 3" },
    ]);
    expect(node("a").name).toBe("Frame 1");
    await call("apply", { proposal_id: numbered.proposal_id, actor_id: "owner-1" });
    expect([node("a").name, node("b").name, node("c").name]).toEqual(["Row 1 Frame 1", "Frame 2", "Row 2 Frame 3"]);
    expect(store.undo().ok).toBe(true);
    expect([node("a").name, node("c").name]).toEqual(["Frame 1", "Frame 3"]);
  });

  it("lists every new name and no more than 200 of those left", async () => {
    const locked = Array.from({ length: 300 }, (_, i) => layer(`l${i}`, { locked: true }));
    const { call } = setup([...locked, layer("a"), layer("b")]);
    const renamed = await call("rename_layers", { mode: "case", to: "upper" });
    expect(renamed).toMatchObject({ changed: 2, left: 300, truncated: true });
    expect(renamed.entries).toHaveLength(202);
    expect(renamed.entries.filter((entry: any) => !entry.left).map((entry: any) => entry.after)).toEqual(["A", "B"]);
  });

  it("runs a regular expression only where the host can stop it", async () => {
    const rule = { mode: "replace", find: "Frame (\\d)", replace: "Card $1", regex: true };
    const without = setup([layer("a", { name: "Frame 1" })]);
    await expect(without.call("rename_layers", rule)).rejects.toThrow(/REGEX_UNAVAILABLE/);

    let runs = 0;
    const within = setup([layer("a", { name: "Frame 1" })], { runBounded: (run) => { runs += 1; return run(); } });
    expect((await within.call("rename_layers", rule)).entries[0]).toMatchObject({ after: "Card 1" });
    expect(runs).toBe(1);
  });

  it("answers for a withheld layer as for one that does not exist", async () => {
    const { call } = setup([layer("a"), layer("secret-9", { semantic_role: "confidential" })]);
    for (const id of ["secret-9", "nothing"]) {
      await expect(call("rename_layers", { mode: "case", to: "upper", ids: [id] })).rejects.toThrow(`Node ${id} not found`);
    }
    expect(await call("rename_layers", { mode: "case", to: "upper" })).toMatchObject({ changed: 1, withheld: "1 layer withheld" });
  });

  it("says what is wrong with a rule", async () => {
    const { call } = setup([layer("a")]);
    await expect(call("rename_layers", { mode: "number", pattern: "Row" })).rejects.toThrow(/INVALID_RULE: .*\{n\}/);
    await expect(call("rename_layers", { mode: "shout" })).rejects.toThrow(/INVALID_RULE/);
    await expect(call("rename_layers", { mode: "case", to: "upper", page_id: "q" })).rejects.toThrow("Page q not found");
  });
});
