// V5-F10: component properties over MCP: listed by `inspect`, changed and refused like any other change.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer, type McpServer } from "./index";

const layer = (id: string, kind: Node["kind"], parent: string | null, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});
const label = layer("label", "text", "root", { text: { characters: "Go", font_id: "inter-regular-4.0", font_size: 14 } });

function setup(change: (document: Document) => void = () => {}) {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [layer("one", "instance", null, { component_ref: parseId("cta") })], ordered_root_ids: [parseId("one")] }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [{
      id: parseId("cta"), name: "Call to action", root_node_id: parseId("root"),
      nodes: [layer("root", "frame", null, { children: [parseId("label")] }), label], overrides_whitelist: [],
      properties: [
        { id: "caption", name: "Button text", type: "text", default: "Go", targets: ["label.text.characters"] },
        { id: "size", name: "Size", type: "select", default: "small", options: ["small", "large"], targets: [] },
      ],
    }],
  };
  change(document);
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  return { store, server };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
}
const text = (response: Awaited<ReturnType<typeof call>>) => response.error?.message ?? response.result!.content[0]!.text;

describe("component properties over MCP", () => {
  it("lists the properties of each component", async () => {
    const summary = JSON.parse(text(await call(setup().server, "inspect", {}))) as { components: unknown[] };
    expect(summary.components).toEqual([{
      id: "cta",
      name: "Call to action",
      properties: [
        { key: "caption", name: "Button text", kind: "text", default: "Go" },
        { key: "size", name: "Size", kind: "select", default: "small", choices: ["small", "large"] },
      ],
    }]);
  });

  it("says nothing of what a private layer or a private component holds", async () => {
    const summary = JSON.parse(text(await call(setup((document) => {
      const [cta] = document.components;
      const secret = layer("secret", "text", "root", { name: "Codename", semantic_role: "private", text: { characters: "Launch on Monday", font_id: "inter-regular-4.0", font_size: 14 } });
      const other = { ...secret, id: parseId("other"), name: "other" };
      cta!.nodes = [{ ...cta!.nodes[0]!, children: [parseId("label"), parseId("secret"), parseId("other")] }, label, secret, other];
      cta!.properties = [
        // Drives the private layer only: the property is not there for an agent.
        { id: "code", name: "Codename", type: "text", default: "Launch on Monday", targets: ["secret.text.characters"] },
        // Drives both: it can be set for the layer in sight, and its words are left out.
        { id: "both", name: "Button text", type: "select", default: "Launch on Monday", options: ["Go", "Launch on Monday"], targets: ["other.text.characters", "label.text.characters"] },
        { id: "size", name: "Size", type: "select", default: "small", options: ["small", "large"], targets: [] },
      ];
      document.components.push({
        id: parseId("hush"), name: "Project Falcon", root_node_id: parseId("hush-root"), overrides_whitelist: [],
        nodes: [layer("hush-root", "frame", null, { semantic_role: "confidential" })],
      });
    }).server, "inspect", {}))) as { components: unknown[] };
    expect(summary.components).toEqual([{
      id: "cta",
      name: "Call to action",
      properties: [
        { key: "both", name: "Button text", kind: "select" },
        { key: "size", name: "Size", kind: "select", default: "small", choices: ["small", "large"] },
      ],
    }]);
    expect(JSON.stringify(summary.components)).not.toMatch(/Monday|Codename|Falcon/);
  });

  it("lists the switch of a layer that is off, and nothing else that stands on one", async () => {
    const summary = JSON.parse(text(await call(setup((document) => {
      const [cta] = document.components;
      const off = (id: string, more: Partial<Node> = {}) => layer(id, "rect", "root", { name: `Codename ${id}`, visible: false, ...more });
      const inside = layer("inside", "rect", "group", { visible: false });
      const group = layer("group", "frame", "root", { semantic_role: "confidential", children: [parseId("inside")] });
      const words = layer("words", "text", "root", { visible: false, text: { characters: "Launch on Monday", font_id: "inter-regular-4.0", font_size: 14 } });
      cta!.nodes = [{ ...cta!.nodes[0]!, children: ["label", "badge", "secret", "group", "words"].map(parseId) }, label, off("badge"), off("secret", { semantic_role: "private" }), group, inside, words];
      const shown = (id: string) => ({ id, name: `Show ${id}`, type: "boolean" as const, default: false, targets: [`${id}.visible`] });
      cta!.properties = [shown("badge"), shown("secret"), shown("inside"), { id: "words", name: "Words", type: "text", default: "Launch on Monday", targets: ["words.text.characters"] }];
    }).server, "inspect", {}))) as { components: unknown[] };
    expect(summary.components).toEqual([{ id: "cta", name: "Call to action", properties: [{ key: "badge", name: "Show badge", kind: "boolean", default: false }] }]);
    expect(JSON.stringify(summary.components)).not.toMatch(/Codename|Monday/);
  });

  it("cuts long lists and says so", async () => {
    const choices = Array.from({ length: 100 }, (_, i) => `${i} `.padEnd(200, "x"));
    const { server } = setup((document) => {
      const cta = document.components[0]!;
      cta.properties = [{ id: "size", name: "Size", type: "select", default: choices[0]!, options: choices, targets: [] }];
    });
    const summary = JSON.parse(text(await call(server, "inspect", {}))) as {
      truncated: boolean;
      components: Array<{ properties: Array<{ choices: string[]; choice_count?: number }> }>;
    };
    const [size] = summary.components[0]!.properties;
    expect(size!.choices).toEqual(choices.slice(0, 20));
    expect(size!.choice_count).toBe(100);
    expect(summary.truncated).toBe(true);
  });

  it("keeps the listing of many full components small and names every component", async () => {
    const choices = Array.from({ length: 100 }, (_, i) => `${i} `.padEnd(200, "x"));
    const { server } = setup((document) => {
      const [cta] = document.components;
      document.components = Array.from({ length: 30 }, (_, index) => {
        const id = `c${index}`;
        const nodes = cta!.nodes.map((node) => ({ ...structuredClone(node), id: parseId(`${id}-${node.id.value}`), parent_id: node.parent_id ? parseId(`${id}-${node.parent_id.value}`) : null, children: node.children.map((child) => parseId(`${id}-${child.value}`)) }));
        return {
          ...cta!,
          id: parseId(id),
          root_node_id: nodes[0]!.id,
          nodes,
          properties: Array.from({ length: 30 }, (_, at) => ({ id: `p${at}`, name: `Property ${at}`, type: "select" as const, default: choices[0]!, options: choices, targets: [] })),
        };
      });
      document.manifest.pages[0]!.nodes[0]!.component_ref = parseId("c0");
    });
    const answer = text(await call(server, "inspect", {}));
    const summary = JSON.parse(answer) as { truncated: boolean; components: Array<{ id: string; property_count?: number; properties?: unknown[] }> };
    expect(answer.length).toBeLessThan(200_000);
    expect(summary.components.map((component) => component.id)).toEqual(Array.from({ length: 30 }, (_, i) => `c${i}`));
    expect(summary.components.at(-1)).toMatchObject({ property_count: 30 });
    expect(summary.components.at(-1)!.properties).toBeUndefined();
    expect(summary.truncated).toBe(true);
  });

  it("sets a property and refuses to remove one in use without a confirmation", async () => {
    const { server, store } = setup();
    const set = [{ kind: "SetOverride", instance_id: parseId("one"), key: "caption", value: "Buy" }];
    const proposal = JSON.parse(text(await call(server, "propose", { operations: set }))) as { proposal_id: string };
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.overrides).toEqual({ caption: "Buy" });

    const remove = [{ kind: "UpdateComponent", id: parseId("cta"), patch: { properties: null } }];
    expect(text(await call(server, "propose", { operations: remove }))).toContain("without confirmation");
  });
});
