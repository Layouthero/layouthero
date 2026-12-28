// Missing fonts over MCP: listed with their uses; a replacement is a proposal that a person approves.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type FontLetters, type Node, type TextBody } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildFontTools, createMcpServer } from "./index";

const layer = (id: string, fontId: string, locked = false): Node => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: { characters: "Zażółć", font_id: fontId, font_size: 16 },
});

function setup(nodes: Node[]) {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: nodes.map((node) => node.id) }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  const engine = new ProposalEngine();
  const tools = buildDefaultTools(store, null, engine);
  for (const tool of tools) server.registerTool(tool);
  const letters: FontLetters = (code) => "Za".includes(String.fromCodePoint(code));
  for (const tool of buildFontTools(store, tools.find((tool) => tool.name === "propose")!, async () => () => letters)) server.registerTool(tool);
  const text = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === id)!.text as TextBody;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    const response = JSON.parse(raw!) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return response.error ? { error: response.error.message } : (JSON.parse(response.result!.content[0]!.text) as Record<string, any>);
  };
  return { store, engine, text, call };
}

describe("missing fonts over MCP", () => {
  it("lists each missing name with its uses", async () => {
    const { call } = setup([layer("a", "Helvetica"), layer("b", "helvetica")]);
    const found = await call("missing_fonts");
    expect(found.missing).toEqual([{ name: "Helvetica", uses: [{ kind: "layer", id: "a", name: "a" }, { kind: "layer", id: "b", name: "b" }] }]);
    expect(found.typefaces).toContain("Inter");
  });

  it("proposes the replacement, says what it changes first, and applies it as one step", async () => {
    const { call, store, text } = setup([layer("a", "Helvetica"), layer("b", "Helvetica", true)]);
    const proposal = await call("replace_fonts", { replacements: [{ from: "Helvetica", family: "Amiri" }] });
    expect(proposal.changed_layers).toBe(1);
    expect(proposal.kept).toEqual([{ kind: "layer", id: "b", name: "b", from: "Helvetica", reason: "locked" }]);
    expect(proposal.missing_letters).toEqual([{ family: "Amiri", missing: ["ż", "ó", "ł", "ć"], boxes: ["ż", "ó", "ł", "ć"], unchecked: false }]);
    expect(text("a").font_id).toBe("Helvetica");
    await call("apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(text("a").font_id).toBe("amiri-regular-1.001");
    expect(text("b").font_id).toBe("Helvetica");
    expect(store.undo().ok).toBe(true);
    expect(text("a").font_id).toBe("Helvetica");
  });

  it("says in the brief that a person approves which letters become empty boxes and which places stay", async () => {
    const { call, store, engine } = setup([layer("a", "Helvetica"), layer("b", "Helvetica", true)]);
    const proposal = await call("replace_fonts", { replacements: [{ from: "Helvetica", family: "Amiri" }], brief: "Use Amiri." });
    expect(engine.getProposal(proposal.proposal_id)!.context.brief).toBe(
      "Use Amiri. Layers that change: 1. Amiri lacks: ż ó ł ć. Empty boxes, no bundled font has them: ż ó ł ć. Stay as they are: b (locked).",
    );
    expect(store.getRevision()).toBe(1);
  });

  it("refuses a typeface that is not there, and a replacement that would change nothing", async () => {
    const { call, store } = setup([layer("a", "Helvetica", true)]);
    expect((await call("replace_fonts", { replacements: [{ from: "Helvetica", family: "Nowhere" }] })).error).toMatch(/no typeface named "Nowhere"/);
    expect((await call("replace_fonts", { replacements: [{ from: "Helvetica", family: "Inter" }] })).error).toMatch(/NOTHING_TO_REPLACE/);
    expect((await call("replace_fonts", { replacements: [] })).error).toMatch(/at least one/);
    expect(store.getRevision()).toBe(1);
  });
});
