// An agent connected with `mcp serve` is told nothing of hidden, private or confidential layers, or of what is
// inside them: not by the read tools, and not by the answers about its own proposals.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DocumentStore, parseId, FORMAT_VERSION, type Document, type Node, type Operation } from "@layouthero/core";
import { buildMcpServeServer } from "./index";

interface Layer {
  id: string;
  name: string;
  parent?: string;
  children?: string[];
  characters?: string;
  font?: string;
  visible?: boolean;
  role?: string;
}

const layer = (spec: Layer) => ({
  id: parseId(spec.id), kind: spec.characters !== undefined ? "text" : spec.children ? "frame" : "rect", name: spec.name,
  parent_id: spec.parent ? parseId(spec.parent) : null, children: (spec.children ?? []).map((id) => parseId(id)),
  visible: spec.visible ?? true, locked: false, geometry: { x: 0, y: 0, width: 80, height: 20, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: spec.role ?? null,
  ...(spec.characters !== undefined ? { text: { characters: spec.characters, font_size: 12, font_id: spec.font ?? "inter-regular-4.0" } } : {}),
});

const HIDDEN: Layer[] = [
  { id: "zz-hidden", name: "Zebra draft headline", parent: "board", characters: "Zebra draft copy", font: "Zebra Sans", visible: false },
  { id: "zz-hidden-group", name: "Zebra old block", parent: "board", children: ["zz-hidden-child"], visible: false },
  { id: "zz-hidden-child", name: "Zebra old line", parent: "zz-hidden-group", characters: "Zebra old figure" },
];
const PRIVATE: Layer[] = [
  { id: "zz-private", name: "Quokka private board", children: ["zz-private-child"], role: "private" },
  { id: "zz-private-child", name: "Quokka salary line", parent: "zz-private", characters: "Quokka salary figure", font: "Quokka Serif" },
  { id: "zz-confidential", name: "Walrus merger board", children: ["zz-confidential-child"], role: "confidential" },
  { id: "zz-confidential-child", name: "Walrus target", parent: "zz-confidential", characters: "Walrus target name" },
];
const PUBLIC: Layer[] = [
  { id: "board", name: "Board", children: ["title", "zz-hidden", "zz-hidden-group"] },
  { id: "title", name: "Title", parent: "board", characters: "Public title", font: "Open Fallback" },
];
const COMPONENT: Layer[] = [
  { id: "part", name: "Part", children: ["zz-part-private"] },
  { id: "zz-part-private", name: "Quokka inner note", parent: "part", role: "private" },
];

const SECRETS_OF_PRIVATE = [...PRIVATE, COMPONENT[1]!].flatMap((l) => [l.id, l.name, l.characters, l.font]).filter(Boolean) as string[];
const SECRETS_OF_HIDDEN = HIDDEN.flatMap((l) => [l.id, l.name, l.characters, l.font]).filter(Boolean) as string[];

const makeDoc = () => {
  const layers = [...PUBLIC, ...HIDDEN, ...PRIVATE];
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
      title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{
        id: parseId("page-1"), name: "p", nodes: layers.map(layer),
        ordered_root_ids: layers.filter((l) => !l.parent).map((l) => parseId(l.id)),
      }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [{ id: parseId("cmp-1"), name: "Part", root_node_id: parseId("part"), nodes: COMPONENT.map(layer), overrides_whitelist: [] }],
  };
};

let tmp: string;
let count = 0;
/** A fresh server over a fresh copy of the file: applying writes it. */
async function serve(includeHidden = false, document: unknown = makeDoc()) {
  const file = path.join(tmp, `doc-${++count}.json`);
  fs.writeFileSync(file, JSON.stringify(document));
  return buildMcpServeServer(file, undefined, false, includeHidden);
}
beforeAll(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mcpwithhold-")); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

type Served = Awaited<ReturnType<typeof serve>>;
async function call({ server }: Served, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; data: any; error?: string }> {
  const res = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
  if (res.error) return { text: JSON.stringify(res), data: undefined, error: res.error.message };
  return { text: res.result.content[0].text, data: JSON.parse(res.result.content[0].text) };
}
const toldNone = (text: string, secrets: string[]) => expect(secrets.filter((secret) => text.includes(secret))).toEqual([]);
const recolour = (id: string) => ({ kind: "SetStyle", id: parseId(id), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } });

/** Variables on the public title: one is called as a confidential layer is. */
function withVariables(): Document {
  const store = new DocumentStore({ document: makeDoc() as unknown as Document });
  const variable = (id: string, name: string) => ({ kind: "CreateToken", token: { id: parseId(id), name, kind: { kind: "number" }, value: 80, alias: null } });
  const operations = [
    variable("wide", "Walrus target"),
    variable("high", "title.high"),
    { kind: "BindToken", node_id: parseId("title"), property: "width", token_id: parseId("wide") },
    { kind: "BindToken", node_id: parseId("title"), property: "height", token_id: parseId("high") },
  ] as unknown as Operation[];
  const made = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!made.ok) throw new Error(made.error.message);
  return store.getDocument();
}
const colouredDoc = () => {
  const RED = { r: 200, g: 30, b: 40, a: 255 };
  const BLUE = { r: 10, g: 60, b: 220, a: 255 };
  const nodes = [
    layer({ id: "board", name: "Board", children: ["open", "zz-private-color", "zz-private-only"] }),
    layer({ id: "open", name: "Open", parent: "board" }),
    layer({ id: "zz-private-color", name: "Quokka private color", parent: "board", role: "private" }),
    layer({ id: "zz-private-only", name: "Quokka only color", parent: "board", role: "private" }),
  ];
  nodes[1]!.paint = { kind: "solid", ...RED };
  nodes[2]!.paint = { kind: "solid", ...RED };
  nodes[3]!.paint = { kind: "solid", ...BLUE };
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-2"), project_id: parseId("proj-1"),
      title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{
        id: parseId("page-1"), name: "p", nodes,
        ordered_root_ids: [parseId("board")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("t-brand"), name: "Brand", kind: { kind: "color" }, value: RED, alias: null }],
    components: [],
  };
};

describe("mcp serve leaves withheld layers out", () => {
  it("answers every read tool with nothing of them, and says how many there are", async () => {
    const served = await serve();
    const listed = JSON.parse((await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })))!)
      .result.tools.map((t: any) => t.name).sort();
    // A new tool must be sorted into one of these two lists.
    const reading = ["audit", "check_site", "colors", "inspect", "list_site_files", "read", "reload"];
    // "icons" searches the built-in sets and otherwise proposes; it has its own case below.
    // `export_picture` reads too, but answers with a picture: mcp-picture-withheld.test.ts covers what it shows.
    // `export_all` and `export_assets` answer with files: exportAllSvg.test.ts and exportAssets.test.ts compare them.
    expect(listed).toEqual([...reading, "apply", "change_color", "delete_site_file", "export_all", "export_assets", "export_picture", "icons", "missing_fonts", "outline", "propose", "read_site_file", "reject", "rename_layers", "replace_fonts", "set_site_file", "shapes", "undo", "values"].sort());
    for (const name of ["export_all", "export_assets"]) {
      const answer = await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { list_only: true } } }));
      toldNone(answer!, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
    }
    const drawn = JSON.parse((await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_picture", arguments: { layers: ["board"] } } })))!);
    // Nothing in this design has paint, so the answer is a sentence; it names no withheld layer either way.
    expect(drawn.error.message).toBe("There is nothing to draw in Board.");
    toldNone(JSON.stringify(drawn), [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
    for (const name of reading) {
      const answer = await call(served, name);
      expect(answer.error, name).toBeUndefined();
      toldNone(answer.text, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
    }
    const values = await call(served, "values", { page_id: "page-1", ids: ["board", "title", "zz-hidden", "zz-private"] });
    expect(values.error).toBeUndefined();
    toldNone(values.text, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
    expect(values.data.withheld).toBe("8 layers withheld");
    expect(values.data.rows.flatMap((row: any) => row.uses).map((use: any) => use.layer)).not.toContain("zz-hidden");
    const inspect = (await call(served, "inspect")).data;
    expect(inspect.withheld).toBe("8 layers withheld");
    expect(inspect.pages[0].nodes.map((n: any) => n.id)).toEqual(["board", "title"]);
    expect(inspect.pages[0]).toMatchObject({ node_count: 2, root_ids: ["board"] });
    const audit = (await call(served, "audit")).data;
    expect(audit.withheld).toBe("8 layers withheld");
    // The finding about the public layer's missing font is still told.
    expect(audit.findings.some((f: any) => f.message.includes("Open Fallback"))).toBe(true);
    expect(audit.finding_count).toBe(audit.findings.length);
  });

  it("with --include-hidden tells of hidden layers, never of private or confidential ones", async () => {
    const served = await serve(true);
    const inspect = await call(served, "inspect");
    expect(inspect.data.withheld).toBe("5 layers withheld");
    expect(inspect.data.pages[0].nodes.map((n: any) => n.id)).toEqual(["board", "title", "zz-hidden", "zz-hidden-group", "zz-hidden-child"]);
    const audit = await call(served, "audit");
    expect(audit.text).toContain("Zebra Sans");
    for (const name of ["audit", "colors", "inspect", "read", "reload"]) toldNone((await call(served, name)).text, SECRETS_OF_PRIVATE);
  });

  it("answers a proposal that names a withheld layer as it answers one that names no layer", async () => {
    const served = await serve();
    for (const id of ["zz-hidden", "zz-hidden-child", "zz-private", "zz-confidential-child", "zz-part-private"]) {
      for (const operation of [recolour, (target: string) => ({ kind: "DeleteNode", id: parseId(target) })]) {
        const withheld = await call(served, "propose", { operations: [operation(id)] });
        const missing = await call(served, "propose", { operations: [operation("no-such-layer")] });
        expect(withheld.error, id).toBeDefined();
        expect(withheld.error).toBe(missing.error!.replaceAll("no-such-layer", id));
      }
    }
    expect(served.store.getRevision()).toBe(1);
    // The person's flag opens the hidden one.
    const open = await call(await serve(true), "propose", { operations: [recolour("zz-hidden")] });
    expect(open.error).toBeUndefined();
  });

  it("tells a value that is also on a withheld layer, counting only the place the agent may see", async () => {
    const file = path.join(tmp, `coloured-${++count}.json`);
    fs.writeFileSync(file, JSON.stringify(colouredDoc()));
    const served = await buildMcpServeServer(file);
    const audit = await call(served, "audit");
    expect(audit.error).toBeUndefined();
    const red = (audit.data.findings as any[]).find((f) => f.ruleId === "VALUE_NOT_LINKED" && f.message.includes("color:#c81e28"));
    expect(red).toBeDefined();
    expect(red.message).toContain("in 1 place");
    expect((audit.data.findings as any[]).some((f) => f.message.includes("color:#0a3cdc"))).toBe(false);
    toldNone(audit.text, ["zz-private-color", "Quokka private color", "zz-private-only", "Quokka only color"]);
  });

  it("judges no contrast over a private layer: the answer would say how light that layer is", async () => {
    const over = async (shade: number, role: string | undefined) => {
      const nodes = [
        layer({ id: "board", name: "Board", children: ["back", "words"] }),
        layer({ id: "back", name: "Back", parent: "board", ...(role ? { role } : {}) }),
        layer({ id: "words", name: "Words", parent: "board", characters: "Dark words" }),
      ];
      nodes[1]!.paint = { kind: "solid", r: shade, g: shade, b: shade, a: 255 } as never;
      nodes[2]!.paint = { kind: "solid", r: 10, g: 10, b: 10, a: 255 } as never;
      const document = colouredDoc();
      const served = await serve(false, { ...document, tokens: [], manifest: { ...document.manifest, pages: [{ ...document.manifest.pages[0]!, nodes }] } });
      return (await call(served, "audit")).data;
    };
    const low = (audit: any) => audit.findings.filter((finding: any) => finding.ruleId.startsWith("CONTRAST")).length;
    expect(low(await over(20, undefined))).toBe(1);
    expect(low(await over(250, undefined))).toBe(0);
    expect(await over(20, "private")).toEqual(await over(250, "private"));
    expect(low(await over(20, "private"))).toBe(0);
  });

  it("says nothing of them when a color or the names change across the file", async () => {
    const file = path.join(tmp, "painted.json");
    const document = makeDoc();
    for (const node of [...document.manifest.pages[0]!.nodes, ...document.components[0]!.nodes]) node.paint = { kind: "solid", r: 9, g: 9, b: 9, a: 255 } as never;
    fs.writeFileSync(file, JSON.stringify(document));
    const served = await buildMcpServeServer(file);
    const secrets = [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE];
    const colored = await call(served, "change_color", { from: "#090909", to: "#FFFFFF" });
    const renamed = await call(served, "rename_layers", { mode: "case", to: "upper" });
    for (const answer of [colored, renamed, await call(served, "colors", { like: "#090909" })]) {
      expect(answer.error).toBeUndefined();
      expect(answer.data.withheld).toBe("8 layers withheld");
      toldNone(answer.text.toLowerCase(), secrets.map((secret) => secret.toLowerCase()));
    }
    // Two layers in sight and the component's open one.
    expect(colored.data).toMatchObject({ place_count: 3 });
    expect(colored.text).not.toContain("withheld_places");
    for (const id of ["zz-private", "zz-hidden"]) expect((await call(served, "rename_layers", { mode: "case", to: "upper", ids: [id] })).error).toContain(`Node ${id} not found`);
    // The hidden layers keep their color and their names.
    const approval = served.approvals.createApproval(1, colored.data.operations_digest);
    expect((await call(served, "apply", { proposal_id: colored.data.proposal_id, actor_id: "x", approval_id: approval.id })).error).toBeUndefined();
    const kept = served.store.getDocument().manifest.pages[0]!.nodes.filter((node) => node.paint.kind === "solid" && node.paint.r === 9);
    expect(kept.map((node) => node.id.value)).toEqual([...HIDDEN, ...PRIVATE].map((l) => l.id));
  });

  it("leaves withheld layers out of what it says about a change that reaches them", async () => {
    const served = await serve();
    const proposal = await call(served, "propose", { operations: [{ kind: "DeleteNode", id: parseId("board") }] });
    expect(proposal.error).toBeUndefined();
    toldNone(proposal.text, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
    expect(proposal.data.withheld).toBe("8 layers withheld");
    const approval = served.approvals.createApproval(1, proposal.data.operations_digest);
    const applied = await call(served, "apply", { proposal_id: proposal.data.proposal_id, actor_id: "x", approval_id: approval.id });
    expect(applied.error).toBeUndefined();
    toldNone(applied.text, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
  });

  it("tells no warning of a variable that would say the name of a withheld layer", async () => {
    const bigger = { kind: "UpdateNode", id: parseId("title"), patch: { geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } } };
    const served = await serve(false, withVariables());
    const proposal = await call(served, "propose", { operations: [bigger] });
    expect(proposal.error).toBeUndefined();
    const approval = served.approvals.createApproval(served.store.getRevision(), proposal.data.operations_digest);
    const applied = await call(served, "apply", { proposal_id: proposal.data.proposal_id, actor_id: "x", approval_id: approval.id });
    expect(applied.error).toBeUndefined();
    for (const answer of [proposal, applied]) {
      toldNone(answer.text, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
      expect(answer.data.warnings).toHaveLength(1);
      expect(answer.data.warnings[0]).toContain("title.high");
    }
  });

  it("takes an on/off variable for what a person sees, both ways", async () => {
    const store = new DocumentStore({ document: makeDoc() as unknown as Document });
    const onOff = (id: string, value: boolean) => ({ kind: "CreateToken", token: { id: parseId(id), name: id, kind: { kind: "boolean" }, value, alias: null } });
    const operations = [
      onOff("no", false),
      onOff("yes", true),
      { kind: "BindToken", node_id: parseId("title"), property: "visible", token_id: parseId("no") },
      { kind: "BindToken", node_id: parseId("zz-hidden"), property: "visible", token_id: parseId("yes") },
    ] as unknown as Operation[];
    const made = store.applyBatch({ expected_revision: store.getRevision(), operations });
    expect(made.ok ? "" : made.error.message).toBe("");
    const served = await serve(false, store.getDocument());
    const inspect = await call(served, "inspect");
    expect(inspect.data.pages[0].nodes.map((node: any) => node.id)).toEqual(["board", "zz-hidden"]);
    toldNone(inspect.text, ["Title", "Public title"]);
    const withheld = await call(served, "propose", { operations: [recolour("title")] });
    const missing = await call(served, "propose", { operations: [recolour("no-such-layer")] });
    expect(withheld.error).toBe(missing.error!.replaceAll("no-such-layer", "title"));
    expect((await call(served, "propose", { operations: [recolour("zz-hidden")] })).error).toBeUndefined();
  });

  it("puts and changes no shape in a withheld layer, and answers as for a missing one", async () => {
    const served = await serve();
    for (const id of ["zz-hidden", "zz-hidden-group", "zz-private", "zz-part-private"]) {
      for (const args of [
        (target: string) => ({ action: "insert", kind: "star", parent_id: target }),
        (target: string) => ({ action: "set", layer_ids: [target], kind: "star" }),
        (target: string) => ({ action: "set", layer_ids: [target], end_head: "arrow" }),
      ]) {
        const withheld = await call(served, "shapes", args(id));
        const missing = await call(served, "shapes", args("no-such-layer"));
        expect(withheld.error, id).toBeDefined();
        expect(withheld.error, id).toBe(missing.error!.replaceAll("no-such-layer", id));
      }
    }
    expect(served.store.getRevision()).toBe(1);
  });

  it("puts and swaps no icon in a withheld layer, and answers as for a missing one", async () => {
    const served = await serve();
    for (const id of ["zz-hidden-group", "zz-private", "zz-part-private"]) {
      for (const args of [
        (target: string) => ({ action: "insert", icon: "lucide:check", parent_id: target }),
        (target: string) => ({ action: "insert", icon: "lucide:check", parent_id: target, page_id: "page-1" }),
        (target: string) => ({ action: "swap", icon: "lucide:check", layer_ids: [target] }),
      ]) {
        const withheld = await call(served, "icons", args(id));
        const missing = await call(served, "icons", args("no-such-layer"));
        expect(withheld.error, id).toBeDefined();
        expect(withheld.error).toBe(missing.error!.replaceAll("no-such-layer", id));
      }
    }
    expect(served.store.getRevision()).toBe(1);
    const inside = await call(served, "icons", { action: "insert", icon: "lucide:check", parent_id: "board" });
    expect(inside.error).toBeUndefined();
    toldNone(inside.text, [...SECRETS_OF_HIDDEN, ...SECRETS_OF_PRIVATE]);
  });
});

it("counts and names only visible dependencies after a proposal", async () => {
  const document = makeDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const root = document.components[0]!.nodes[0]!;
  document.components.push({
    id: parseId("zz-component"), name: "Quokka hidden dependency", root_node_id: parseId("zz-root"),
    nodes: [{ ...root, id: parseId("zz-root"), children: [] }], overrides_whitelist: [],
  });
  const concealed = page.nodes.find((node) => node.id.value === "zz-private-child")!;
  concealed.kind = "instance";
  concealed.component_ref = parseId("zz-component");
  delete concealed.text;
  const served = await serve(false, document);
  const inspect = await call(served, "inspect");
  expect(inspect.data.component_count).toBe(1);
  expect(inspect.data.components.map((component: { id: string }) => component.id)).toEqual(["cmp-1"]);
  const proposal = await call(served, "propose", { operations: [
    { kind: "CreateInstance", id: parseId("new-part"), component_id: parseId("cmp-1"), page_id: page.id },
  ] });
  expect(proposal.error).toBeUndefined();
  expect(proposal.data.diff.dependency_counts).toEqual({ "cmp-1": 1 });
  expect(proposal.text).not.toContain("zz-component");
});

it.each(["hidden.note", "hidden/note"])("does not name the hidden boolean operand %s", async (id) => {
  const document = colouredDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const [board, open, old] = page.nodes;
  const hidden = { ...old!, id: parseId(id), visible: false, semantic_role: null };
  board!.kind = "group";
  board!.children = [open!.id, hidden.id];
  board!.surface = { boolean: { op: "union", argument_ids: [open!.id.value, id] } };
  page.nodes = [board!, open!, hidden];
  const answer = await call(await serve(false, document), "inspect");
  expect(answer.error).toBeUndefined();
  expect(answer.text).not.toContain(id);
});

it("refuses a layout without padding in the proposal reply", async () => {
  const served = await serve();
  const answer = await call(served, "propose", { operations: [
    { kind: "SetLayout", id: parseId("board"), layout: { kind: "column", gap: 8, align: "start" } },
  ] });
  expect(answer.error).toContain("layout.padding");
  expect(served.store.getRevision()).toBe(1);
});

it("lists both screens even when 200 child layers are between them", async () => {
  const document = colouredDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const board = page.nodes[0]!;
  const children = Array.from({ length: 200 }, (_, i) => layer({ id: `child-${i}`, name: `Child ${i}`, parent: "board" }));
  const screens = Array.from({ length: 1 }, (_, i) => ({
    ...layer({ id: `screen-${i}`, name: `Screen ${i}` }), kind: "frame",
  }));
  board.children = children.map((item) => item.id);
  page.nodes = [board, ...children, ...screens] as unknown as Node[];
  page.ordered_root_ids = [board, ...screens].map((item) => item.id);
  const result = await call(await serve(false, document), "inspect");
  expect(result.error).toBeUndefined();
  expect(result.data.truncated).toBe(true);
  expect(result.data.pages[0].root_ids).toEqual(page.ordered_root_ids.map((id) => id.value));
  expect(result.data.pages[0].nodes).toContainEqual(expect.objectContaining({ id: screens.at(-1)!.id.value, name: screens.at(-1)!.name }));
});

it("says that an existing surface was omitted", async () => {
  const document = colouredDoc() as unknown as Document;
  const visible = document.manifest.pages[0]!.nodes[1]!;
  visible.surface = { fills: [{ id: "paint", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 0, g: 100, b: 200, a: 255 } } }] };
  const answer = await call(await serve(false, document), "inspect");
  expect(answer.error).toBeUndefined();
  expect(answer.data.pages[0].nodes).toContainEqual(expect.objectContaining({ id: "open", surface_omitted: true }));
  expect(answer.data.pages[0].nodes.find((entry: { id: string }) => entry.id === "board")).not.toHaveProperty("surface_omitted");
});

it.each(["zz-hidden", "text"])("accepts a new layer name and text that spell the hidden id %s", async (hiddenId) => {
  const document = colouredDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const hidden = page.nodes[2]!;
  page.nodes[0]!.children[1] = hidden.id = parseId(hiddenId);
  hidden.visible = false;
  const served = await serve(false, document);
  const title = { ...layer({ id: "new-title", name: hiddenId, characters: hiddenId }), accessibility: { label: hiddenId } };
  const reply = await call(served, "propose", { operations: [{ kind: "CreateNode", page_id: page.id, node: title }] });
  expect(reply.error).toBeUndefined();
  expect(reply.data.diff.added_ids).toEqual([{ value: "new-title" }]);
});

it.each(["source", "ancestor"])("refuses unsupported prototype link changes when the %s is locked", async (locked) => {
  const document = colouredDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const [board, source] = page.nodes;
  (locked === "ancestor" ? board : source)!.locked = true;
  const link = { source_node_id: source!.id, target_frame_id: board!.id, trigger: "click" as const };
  page.prototype = { links: [{ ...link, id: parseId("link-old") }] };
  const served = await serve(false, document);
  const responses = await Promise.all([
    call(served, "propose", { operations: [{ kind: "CreatePrototypeLink", id: parseId("link-new"), page_id: page.id, ...link }] }),
    call(served, "propose", { operations: [{ kind: "DeletePrototypeLink", id: parseId("link-old"), page_id: page.id }] }),
  ]);
  expect(responses.map((reply) => reply.error)).toEqual([
    expect.stringMatching(/UNKNOWN_COMMAND: Command kind "CreatePrototypeLink"/),
    expect.stringMatching(/UNKNOWN_COMMAND: Command kind "DeletePrototypeLink"/),
  ]);
  expect(served.store.getRevision()).toBe(1);
});

it("reports visible instance and slot values while withholding hidden and private template parts", async () => {
  const document = makeDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const component = document.components[0]!;
  const template = component.nodes[0]!;
  const hidden = { ...component.nodes[1]!, id: parseId("hidden-template"), name: "Hidden template", visible: false, semantic_role: null };
  template.children.push(hidden.id);
  component.nodes.push(hidden);
  component.slots = [{ name: "content", node_id: template.id, allowed_kinds: ["rect"] }];
  const openColor = { r: 111, g: 71, b: 19, a: 255 };
  const slotColor = { r: 16, g: 97, b: 203, a: 255 };
  const instance = {
    ...layer({ id: "open-instance", name: "Open instance" }), kind: "instance", component_ref: component.id,
    children: [parseId("slot-fill")], paint: { kind: "solid", ...openColor },
  } as unknown as Node;
  const slot = {
    ...layer({ id: "slot-fill", name: "Slot fill", parent: "open-instance" }), paint: { kind: "solid", ...slotColor }, slot: "content",
  } as unknown as Node;
  page.nodes.push(instance, slot);
  page.ordered_root_ids.push(instance.id);
  const served = await serve(false, document);
  const values = await call(served, "values", { page_id: page.id.value, ids: [instance.id.value] });
  const inspected = await call(served, "inspect", { values_of: [instance.id.value] });
  expect(values.error).toBeUndefined();
  expect(inspected.error).toBeUndefined();
  expect(values.data.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ value: openColor }),
    expect.objectContaining({ value: slotColor }),
  ]));
  expect(inspected.data.selection_values).toMatchObject({
    layers_read: 2,
    values: expect.arrayContaining([expect.objectContaining({ color: openColor }), expect.objectContaining({ color: slotColor })]),
  });
  for (const answer of [values, inspected]) toldNone(answer.text, ["hidden-template", "Hidden template", ...SECRETS_OF_PRIVATE]);
});

it.each(["boolean", "mask"])("keeps visible values when a %s refers to a withheld layer", async (kind) => {
  const document = colouredDoc() as unknown as Document;
  const page = document.manifest.pages[0]!;
  const [board, open, hidden] = page.nodes;
  board!.children = [open!.id, hidden!.id];
  page.nodes = [board!, open!, hidden!];
  const color = { r: 10, g: 60, b: 220, a: 255 };
  open!.paint = { kind: "solid", ...color };
  if (kind === "boolean") {
    board!.kind = "group";
    board!.surface = { boolean: { op: "union", argument_ids: [open!.id.value, hidden!.id.value] } };
  } else {
    open!.surface = { mask: { kind: "alpha", mask_id: hidden!.id.value } };
  }
  const served = await serve(false, document);
  const values = await call(served, "values", { page_id: page.id.value, ids: [board!.id.value] });
  const inspect = await call(served, "inspect", { values_of: [board!.id.value] });
  expect(values.error).toBeUndefined();
  expect(inspect.error).toBeUndefined();
  expect(values.data.rows).toContainEqual(expect.objectContaining({ value: color, uses: [expect.objectContaining({ layer: "open" })] }));
  expect(inspect.data.selection_values.values).toContainEqual(expect.objectContaining({ color, layer_ids: ["open"] }));
  for (const answer of [values, inspect]) toldNone(answer.text, [hidden!.id.value, hidden!.name]);
});

it("keeps the dependency count empty after the last visible instance is removed", async () => {
  const served = await serve();
  const page = served.store.getDocument().manifest.pages[0]!;
  const make = await call(served, "propose", { operations: [
    { kind: "CreateInstance", id: parseId("only-instance"), component_id: parseId("cmp-1"), page_id: page.id },
  ] });
  expect(make.error).toBeUndefined();
  const approval = served.approvals.createApproval(1, make.data.operations_digest);
  expect((await call(served, "apply", { proposal_id: make.data.proposal_id, actor_id: "x", approval_id: approval.id })).error).toBeUndefined();
  const remove = await call(served, "propose", { operations: [{ kind: "DeleteNode", id: parseId("only-instance") }] });
  expect(remove.error).toBeUndefined();
  expect(remove.data.diff.dependency_counts).toBeUndefined();
});

it("can propose a public font replacement while private siblings stay withheld", async () => {
  const served = await serve();
  const proposed = await call(served, "replace_fonts", { replacements: [{ from: "Open Fallback", family: "Inter" }] });
  expect(proposed.error).toBeUndefined();
  expect(proposed.data.changed_layers).toBe(1);
  toldNone(proposed.text, [...SECRETS_OF_PRIVATE, ...SECRETS_OF_HIDDEN]);
  const approval = served.approvals.createApproval(1, proposed.data.operations_digest);
  const applied = await call(served, "apply", { proposal_id: proposed.data.proposal_id, actor_id: "x", approval_id: approval.id });
  expect(applied.error).toBeUndefined();
  const title = served.store.getDocument().manifest.pages[0]!.nodes.find((entry) => entry.id.value === "title");
  expect(title?.text).toMatchObject({ font_id: "inter-regular-4.0" });
});

it("does not offer a color change for a fill an instance gives only to a part it hides", async () => {
  const doc = colouredDoc() as unknown as Document;
  const page = doc.manifest.pages[0]!;
  const root = { ...page.nodes[0]!, id: parseId("tile-root"), children: [parseId("detail")] };
  const detail = { ...page.nodes[1]!, id: parseId("detail"), parent_id: root.id, paint: { kind: "none" as const } };
  doc.components.push({ id: parseId("tile"), name: "Tile", root_node_id: root.id, nodes: [root, detail], overrides_whitelist: ["detail.visible", "detail.paint"] });
  const placed = {
    ...layer({ id: "tile-instance", name: "Tile" }), kind: "instance", component_ref: parseId("tile"),
    overrides: { "detail.visible": false, "detail.paint": { kind: "solid", r: 17, g: 34, b: 51, a: 255 } },
  } as unknown as Node;
  page.nodes.push(placed);
  page.ordered_root_ids.push(placed.id);
  const served = await serve(false, doc);
  const answer = await call(served, "change_color", { from: "#112233", to: "#000000" });
  expect(answer.error).toBeUndefined();
  expect(answer.data).toMatchObject({ place_count: 0, proposed: false });
  expect(answer.data.operations_digest).toBeUndefined();
});

it("answers for a variable used only by a private layer as for a missing variable", async () => {
  const document = colouredDoc() as unknown as Document;
  const privateNode = document.manifest.pages[0]!.nodes[2]!;
  privateNode.token_bindings = { fill: document.tokens[0]!.id };
  const served = await serve(false, document);
  const rename = (id: string) => ({ operations: [{ kind: "UpdateToken", id: parseId(id), patch: { name: "Changed name" } }] });
  const withheld = await call(served, "propose", rename("t-brand"));
  const absent = await call(served, "propose", rename("no-such-token"));
  expect(absent.error).toBeDefined();
  expect(withheld.error).toBe(absent.error!.replaceAll("no-such-token", "t-brand"));
});

it("does not count public words spelling a private-only variable id as a use", async () => {
  const document = colouredDoc() as unknown as Document;
  const [_, open, concealed] = document.manifest.pages[0]!.nodes;
  const token = document.tokens[0]!;
  concealed!.token_bindings = { fill: token.id };
  open!.kind = "text";
  open!.text = { characters: token.id.value, font_size: 12, font_id: "inter-regular-4.0" };
  const served = await serve(false, document);
  const inspect = await call(served, "inspect");
  expect(inspect.error).toBeUndefined();
  expect(inspect.data.token_count).toBe(0);
  const change = await call(served, "change_color", { from: "#c81e28", to: "#000000" });
  expect(change.error).toBeUndefined();
  expect(change.data.variables).toEqual([]);
});
