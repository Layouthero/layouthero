// A saved style, a variable and a component that only private layers use say what those layers look like and hold.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDocumentWideTools, buildFontTools, buildInspectTool, createMcpServer, mayTell, withholding } from "./index";

const layer = (id: string, kind: Node["kind"], parent: string | null, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});
const fill = (color: { r: number; g: number; b: number; a: number }, color_token?: string) => ({
  fills: [{ id: "f", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color, ...(color_token ? { color_token } : {}) } }],
});
const STYLE = { r: 171, g: 18, b: 52, a: 255 };
const INSIDE = { r: 18, g: 171, b: 52, a: 255 };
const VARIABLE = { r: 52, g: 18, b: 171, a: 255 };

/** A variable, a saved style and a component, used by the layer `user` alone. */
function setup(user: Partial<Node>) {
  const document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-30T00:00:00Z", updated_at: "2026-12-30T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [parseId("open"), parseId("box")], nodes: [
        layer("open", "rect", null),
        layer("box", "frame", null, { children: [parseId("placed")], style: "st-9", surface: fill(VARIABLE, "var-9"), ...user }),
        layer("placed", "instance", "box", { component_ref: parseId("comp-9") }),
      ] }],
    },
    tokens: [{ id: parseId("var-9"), name: "Salary accent", kind: { kind: "color" }, value: VARIABLE, alias: null }],
    styles: [{ id: parseId("st-9"), name: "Salary style", kind: "appearance", ...fill(STYLE) }],
    components: [{ id: parseId("comp-9"), name: "Salary card", root_node_id: parseId("card"), overrides_whitelist: [], nodes: [layer("card", "rect", null, { name: "Salary row", surface: fill(INSIDE) })] }],
  } as unknown as Document;
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio" });
  const propose = { name: "propose", version: "1", description: "", inputSchema: { type: "object" as const, properties: {}, required: [], additionalProperties: false }, requiredScope: "preview" as const, handler: async () => ({}) };
  for (const tool of [...buildDocumentWideTools(store, engine), ...buildFontTools(store, propose, async () => () => undefined), buildInspectTool(store)]) server.registerTool(tool);
  const say = async (name: string, args: Record<string, unknown> = {}) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    return (JSON.parse(raw!) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  return { store, say };
}
const PRIVATE = { semantic_role: "private" } as const;
const COLORS = ["#AB1234", "#12AB34", "#3412AB"];

describe("library items that only private layers use", () => {
  it("are not listed by colors or inspect", async () => {
    const { say } = setup(PRIVATE);
    for (const said of [await say("colors"), await say("inspect")]) expect(said).not.toMatch(/Salary|st-9|var-9|comp-9|#AB1234|#12AB34|#3412AB/i);
    expect(JSON.parse(await say("inspect"))).toMatchObject({ component_count: 0, components: [] });
  });

  it("are answered for by change_color as a color nothing has", async () => {
    const { say } = setup(PRIVATE);
    const told = async (from: string) => {
      const { from: _from, proposal_id: _id, ...rest } = JSON.parse(await say("change_color", { from, to: "#000000" })) as Record<string, unknown>;
      return rest;
    };
    for (const color of COLORS) expect(await told(color)).toEqual(await told("#010203"));
    expect(await told("#010203")).toMatchObject({ place_count: 0, proposed: false });
  });

  it("lets a description, a label and page words spell the id of a private layer", () => {
    const withheld = withholding(setup(PRIVATE).store.getDocument() as Document);
    const words = { alt: "card", label: "card", title: "card", description: "card" };
    expect(withheld.disguise([{ kind: "UpdateNode", id: parseId("open"), patch: { accessibility: words } }] as never)).toBeNull();
    expect(withheld.disguise([{ kind: "UpdateNode", id: parseId("card"), patch: { accessibility: words } }] as never)?.named).toBe("card");
  });

  it("have no findings in an audit", () => {
    const withheld = withholding(setup(PRIVATE).store.getDocument() as Document);
    expect(mayTell({ nodeId: parseId("card"), message: "low contrast" }, withheld)).toBe(false);
    expect(mayTell({ tokenId: parseId("var-9"), message: "Salary accent" }, withheld)).toBe(false);
    expect(mayTell({ nodeId: parseId("open"), message: "low contrast" }, withheld)).toBe(true);
  });

  it("are told and changed as before when a layer in sight uses them", async () => {
    const { say } = setup({});
    expect(await say("inspect")).toContain("Salary style");
    expect(await say("inspect")).toContain("Salary card");
    for (const color of COLORS.slice(0, 2)) expect(JSON.parse(await say("change_color", { from: color, to: "#000000" })).place_count).toBeGreaterThan(0);
    expect(JSON.parse(await say("change_color", { from: COLORS[2], to: "#000000" })).variables).toMatchObject([{ id: "var-9" }]);
  });
});

describe("a variable that is only written to a private part", () => {
  const value = (n: number) => ({ r: n, g: n, b: n, a: 255 });
  const variable = (id: string, n: number) => ({ id: parseId(id), name: `Salary ${id}`, kind: { kind: "color" as const }, value: value(n), alias: null });

  it("is not told, whether a variant or one instance writes it", async () => {
    const part = layer("part", "rect", "card", { semantic_role: "private" });
    const open = layer("label", "rect", "card");
    const document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-2"), project_id: parseId("proj-2"), title: "T",
        created_at: "2026-12-30T00:00:00Z", updated_at: "2026-12-30T00:00:00Z", active_branch: null, revision: 1,
        pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [parseId("one")], nodes: [
          layer("one", "instance", null, { component_ref: parseId("c"), overrides: { "part.token_bindings.fill": { token_id: "by-instance" }, "label.token_bindings.fill": { token_id: "in-sight" } } as never }),
        ] }],
      },
      tokens: [variable("by-variant", 17), variable("by-instance", 34), variable("in-sight", 51)],
      components: [{
        id: parseId("c"), name: "Card", root_node_id: parseId("card"), overrides_whitelist: ["part.token_bindings.fill", "label.token_bindings.fill"],
        variants: [{ combination: {}, properties: { "part.token_bindings.fill": { token_id: "by-variant" } } }],
        nodes: [layer("card", "frame", null, { children: [parseId("label"), parseId("part")] }), open, part],
      }],
    } as unknown as Document;
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const server = createMcpServer({ transport: "stdio" });
    for (const tool of buildDocumentWideTools(store, engine)) server.registerTool(tool);
    const variables = async (from: string) => {
      const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "change_color", arguments: { from, to: "#000000" } } }));
      return JSON.parse((JSON.parse(raw!) as { result: { content: { text: string }[] } }).result.content[0]!.text).variables;
    };
    expect(await variables("#111111")).toEqual([]);
    expect(await variables("#222222")).toEqual([]);
    expect(await variables("#333333")).toMatchObject([{ id: "in-sight" }]);
  });
});

describe("writes to parts withheld from an agent", () => {
  function sample() {
    const document = structuredClone(setup({}).store.getDocument());
    const component = document.components[0]!;
    component.nodes = [
      layer("card", "frame", null, { children: ["branch", "private-part", "open-part"].map(parseId) }),
      layer("branch", "frame", "card", { children: [parseId("off-part")] }),
      layer("off-part", "text", "branch", { text: { characters: "Off", font_id: "inter-regular-4.0", font_size: 12 } }),
      layer("open-part", "rect", "card"),
      layer("private-part", "text", "card", { semantic_role: "confidential", text: { characters: "Private", font_id: "inter-regular-4.0", font_size: 12 }, style: "quiet-style" }),
    ];
    component.properties = [
      { id: "show", name: "Show branch", type: "boolean", default: true, targets: ["branch.visible"] },
      { id: "caption", name: "Public caption", type: "text", default: "", targets: ["off-part.text.characters"] },
      { id: "secret", name: "Confidential caption", type: "text", default: "", targets: ["private-part.text.characters"] },
    ];
    component.overrides_whitelist = ["off-part.token_bindings.fill", "open-part.token_bindings.fill"];
    const placed = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "placed")!;
    placed.overrides = {
      show: false, caption: "Unannounced merger", secret: "Confidential salary",
      "off-part.token_bindings.fill": { token_id: "off-token" },
      "open-part.token_bindings.fill": { token_id: "open-token" },
    };
    document.tokens.push(...["off-token", "open-token"].map((id) => ({ id: parseId(id), name: id, kind: { kind: "color" as const }, value: INSIDE, alias: null })));
    document.styles!.push({ id: parseId("quiet-style"), name: "Confidential style", kind: "appearance", ...fill(STYLE) });
    return document;
  }

  it("counts the variables in inspect only where they can be read", async () => {
    const answer = await buildInspectTool(new DocumentStore({ document: sample() })).handler({}, {} as never);
    expect(answer).toMatchObject({ token_count: 2 });
    expect(JSON.stringify(answer)).not.toContain("Confidential style");
  });

  it("filters a finding about a variable written only to a part the instance hides", () => {
    const view = withholding(sample());
    expect(mayTell({ tokenId: parseId("off-token"), message: "Invalid variable off-token" }, view)).toBe(false);
    expect(mayTell({ tokenId: parseId("open-token"), message: "Invalid variable open-token" }, view)).toBe(true);
  });

  it.each([false, true])("filters instance writes in the reading copy with includeHidden=%s", (includeHidden) => {
    const { document } = withholding(sample(), { includeHidden });
    const text = JSON.stringify(document);
    expect(text).not.toMatch(/Confidential salary|quiet-style/);
    expect(text).toContain("open-token");
    if (includeHidden) {
      expect(text).toContain("Unannounced merger");
      expect(text).toContain("off-token");
    } else {
      expect(text).not.toMatch(/Unannounced merger|off-token/);
    }
  });
});
