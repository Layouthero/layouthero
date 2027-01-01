import { describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseDocumentJson } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, buildSiteFileTools, createMcpServer, type McpServer } from "./index";

function setup(initialSite?: unknown) {
  const raw = {
    manifest: {
      format_version: 1,
      document_id: "doc-1",
      project_id: "proj-1",
      title: "Site",
      created_at: "2026-12-28T00:00:00.000Z",
      updated_at: "2026-12-28T00:00:00.000Z",
      active_branch: null,
      revision: 1,
      ...(initialSite ? { site: initialSite } : {}),
      pages: [{ id: "page-1", name: "Home", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  };
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const store = new DocumentStore({ document: parsed.value, defaultActor: createOwnerActor("owner-1") });
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, null, engine)) server.registerTool(tool);
  for (const tool of buildSiteFileTools(store, engine)) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  return { store, server };
}

async function call<T>(server: McpServer, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const reply = JSON.parse(raw!) as { error?: { message: string }; result?: { content: { text: string }[] } };
  if (reply.error) throw new Error(reply.error.message);
  return JSON.parse(reply.result!.content[0]!.text) as T;
}

describe("site files over MCP (site.files.1)", () => {
  it("lists files with path and size, reads one, and proposes set and delete", async () => {
    const { store, server } = setup({ files: [{ path: "llms.txt", text: "# Cześć\n" }] });

    const listed = await call<{ files: Array<{ path: string; size: number }> }>(server, "list_site_files");
    expect(listed.files).toEqual([{ path: "llms.txt", size: 10 }]);

    const read = await call<{ path: string; size: number; text: string }>(server, "read_site_file", { path: "LLMS.TXT" });
    expect(read).toMatchObject({ path: "llms.txt", size: 10, text: "# Cześć\n" });

    const setProp = await call<{ proposal_id: string }>(server, "set_site_file", { path: "robots.txt", text: "User-agent: *\n" });
    await call(server, "apply", { proposal_id: setProp.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().manifest.site?.files?.map((f) => f.path)).toEqual(["llms.txt", "robots.txt"]);

    const delProp = await call<{ proposal_id: string }>(server, "delete_site_file", { path: "LLMS.TXT" });
    await call(server, "apply", { proposal_id: delProp.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().manifest.site?.files).toEqual([{ path: "robots.txt", text: "User-agent: *\n" }]);
  });

  it("refuses invalid paths and missing reads", async () => {
    const { server } = setup();
    await expect(call(server, "read_site_file", { path: "missing.txt" })).rejects.toThrow(/missing\.txt/);
    await expect(call(server, "set_site_file", { path: "styles.css", text: "x" })).rejects.toThrow(/export writes itself/);
    await expect(call(server, "set_site_file", { path: "index.html", text: "x" })).rejects.toThrow(/Home/);
  });
});
