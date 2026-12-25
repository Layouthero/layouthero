// The paint fields of 0.2.5 (`paint.strokes.2`, `paint.clip.1`, `paint.on-content.1`, `page.canvas.1`) over MCP (which
// `layouthero mcp serve` runs): proposed, applied, and undone like any other change.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, createMcpServer, type McpServer } from "./index";

const layer = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

const nodes = [
  layer("f", "frame"),
  layer("r", "rect"),
  layer("t", "text", { text: { characters: "Painted", font_id: "inter-regular-4.0", font_size: 16 } }),
];

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: structuredClone(nodes), ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((each) => each.id.value === id)!;
  return { store, server, node };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
}

const body = (response: Awaited<ReturnType<typeof call>>) => {
  if (!response.result) throw new Error(JSON.stringify(response));
  return JSON.parse(response.result.content[0]!.text) as Record<string, unknown>;
};

const black = { r: 0, g: 0, b: 0, a: 255 };
const stroke = { id: "s", visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color: black };
const gradient = {
  kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0,
  stops: [{ id: "a", offset: 0, color: black }, { id: "b", offset: 1, color: { r: 200, g: 0, b: 90, a: 255 } }],
};

describe("paint fields over MCP", () => {
  it("proposes, applies and undoes clip content, chosen sides and paint on text", async () => {
    const { server, store, node } = setup();
    const operations = [
      { kind: "UpdateNode", id: parseId("f"), patch: { clip_content: false } },
      { kind: "UpdateNode", id: parseId("r"), patch: { surface: { strokes: [{ ...stroke, sides: ["bottom"] }] } } },
      { kind: "UpdateNode", id: parseId("t"), patch: { surface: { on_content: true, fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient } }] } } },
    ];
    const proposal = body(await call(server, "propose", { operations }));
    expect(node("f").clip_content).toBeUndefined();
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(node("f").clip_content).toBe(false);
    expect(node("r").surface?.strokes?.[0]?.sides).toEqual(["bottom"]);
    expect(node("t").surface?.on_content).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toEqual(nodes);
  });

  it("sets the canvas color of a page, and refuses one that is not opaque with everything beside it", async () => {
    const { server, store, node } = setup();
    const page = () => store.getDocument().manifest.pages[0]!;
    const grey = { r: 32, g: 48, b: 64, a: 255 };
    const refused = await call(server, "propose", { operations: [
      { kind: "UpdateNode", id: parseId("f"), patch: { clip_content: false } },
      { kind: "SetPageCanvas", id: parseId("p"), color: { ...grey, a: 128 } },
    ] });
    expect(JSON.stringify(refused)).not.toContain("proposal_id");
    expect(node("f").clip_content).toBeUndefined();
    const proposal = body(await call(server, "propose", { operations: [{ kind: "SetPageCanvas", id: parseId("p"), color: grey }] }));
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(page().canvas_color).toEqual(grey);
    expect(store.undo().ok).toBe(true);
    expect(page()).not.toHaveProperty("canvas_color");
  });

  it("refuses the whole batch for one value out of range", async () => {
    const { server, store, node } = setup();
    const operations = [
      { kind: "UpdateNode", id: parseId("f"), patch: { clip_content: false } },
      { kind: "UpdateNode", id: parseId("r"), patch: { surface: { strokes: [{ ...stroke, sides: [] }] } } },
    ];
    const response = await call(server, "propose", { operations });
    expect(JSON.stringify(response)).toMatch(/sides/);
    expect(JSON.stringify(response)).not.toContain("proposal_id");
    expect(node("f").clip_content).toBeUndefined();
    expect(store.getRevision()).toBe(1);
  });
});

const shadow = { id: "d", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: black };

describe("shadows, blur and blend modes over MCP (0.2.6)", () => {
  it("proposes, applies and undoes them on a box and on text", async () => {
    const { server, store, node } = setup();
    const operations = [
      { kind: "UpdateNode", id: parseId("r"), patch: { surface: {
        shadows: [{ ...shadow, behind: true }],
        blur: { kind: "layer", radius: 2, progressive: { x0: 0.5, y0: 0, x1: 0.5, y1: 1, start: 0 } },
        more_blur: [{ kind: "background", radius: 6 }],
        blend: { mode: "soft-light", isolated: false },
      } } },
      { kind: "UpdateNode", id: parseId("t"), patch: { surface: { on_content: true, shadows: [shadow], blend: { mode: "difference", isolated: false } } } },
    ];
    const proposal = body(await call(server, "propose", { operations }));
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(node("r").surface).toEqual(operations[0]!.patch.surface);
    expect(node("t").surface).toEqual(operations[1]!.patch.surface);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toEqual(nodes);
  });

  it("refuses the whole batch for what cannot be drawn", async () => {
    const { server, store, node } = setup();
    for (const [surface, why] of [
      [{ blur: { kind: "layer", radius: 1 }, more_blur: Array(4).fill({ kind: "layer", radius: 1 }) }, /more_blur/],
      [{ shadows: [{ ...shadow, kind: "inner", behind: true }] }, /behind/],
      [{ blur: { kind: "layer", radius: 1, progressive: { x0: 0, y0: 0, x1: 0, y1: 0, start: 0 } } }, /progressive/],
    ] as const) {
      const response = await call(server, "propose", { operations: [
        { kind: "UpdateNode", id: parseId("f"), patch: { clip_content: false } },
        { kind: "UpdateNode", id: parseId("r"), patch: { surface } },
      ] });
      expect(JSON.stringify(response)).toMatch(why);
      expect(JSON.stringify(response)).not.toContain("proposal_id");
    }
    expect(node("f").clip_content).toBeUndefined();
    expect(store.getRevision()).toBe(1);
  });
});
