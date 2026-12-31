// What a screen reader hears and the language of a page (`export.reading.1`) over MCP: an agent reads them, proposes
// changes like any other, and never gets the words of a private or hidden layer.
import { describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseDocumentJson } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import cases from "../../core/src/__fixtures__/screen-reader-cases.json";
import { buildDefaultTools, buildInspectTool, createMcpServer, type McpServer } from "./index";

type Layer = { id: string; accessibility?: unknown };
type Inspected = { language?: string; pages: { id: string; language?: string; nodes: Layer[] }[] };

function setup(change?: (raw: { manifest: Record<string, unknown> }) => void) {
  const raw = structuredClone(cases.document) as unknown as { manifest: Record<string, unknown> };
  change?.(raw);
  const parsed = parseDocumentJson(JSON.stringify(raw));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const store = new DocumentStore({ document: parsed.value, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  return { store, server };
}

async function call<T>(server: McpServer, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const answer = JSON.parse(raw!) as { result?: { content: { text: string }[] } };
  return JSON.parse(answer.result!.content[0]!.text) as T;
}

const said = (read: Inspected) =>
  Object.fromEntries(read.pages.flatMap((page) => page.nodes).filter((node) => node.accessibility).map((node) => [node.id, node.accessibility]));

describe("export.reading.1 over MCP", () => {
  it("tells an agent what a screen reader hears, but nothing of private or hidden layers", async () => {
    const { server } = setup((raw) => {
      raw.manifest.language = "pl";
      (raw.manifest.pages as Record<string, unknown>[])[1]!.language = "en-GB";
    });
    const read = await call<Inspected>(server, "inspect");
    expect(read.language).toBe("pl");
    expect(read.pages.map((page) => page.language)).toEqual([undefined, "en-GB"]);
    const layers = said(read);
    expect(Object.keys(layers).filter((id) => cases.withheld.agent.includes(id))).toEqual([]);
    expect(layers.face).toEqual({ alt: "A face" });
  });

  it("says nothing of a document that has none", async () => {
    const { server } = setup((raw) => {
      delete raw.manifest.language;
      for (const page of raw.manifest.pages as Record<string, unknown>[]) delete page.language;
    });
    const read = await call<Inspected>(server, "inspect");
    expect(read).not.toHaveProperty("language");
    for (const page of read.pages) expect(page).not.toHaveProperty("language");
  });

  it("proposes a language, and lists an instance whose changed drawing needs its own label", async () => {
    const { server, store } = setup();
    const drawing = {
      icon: { set: "lucide", name: "bell", version: "1", license: "ISC" },
      drawing_box: { width: 24, height: 24, line_width: 2 },
      curves: [{ id: "c1", p0: { x: 3, y: 3 }, p1: { x: 21, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 } }],
    };
    const swap = { kind: "SetOverride", instance_id: { value: "lens" }, key: "icon", value: drawing };
    const proposal = await call<{ proposal_id: string; needs_description?: string[] }>(server, "propose", {
      operations: [{ kind: "SetLanguage", language: "de" }, swap],
    });
    expect(proposal.needs_description).toEqual(["lens"]);
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().manifest.language).toBe("de");

    const plain = await call<Record<string, unknown>>(server, "propose", { operations: [{ kind: "SetLanguage", language: "pl" }] });
    expect(plain).not.toHaveProperty("needs_description");
  });
});
