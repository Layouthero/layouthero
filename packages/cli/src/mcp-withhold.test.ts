// An agent connected with `mcp serve` is told nothing of hidden, private or confidential layers, or of what is
// inside them: not by the read tools, and not by the answers about its own proposals.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DocumentStore, parseId, FORMAT_VERSION, type Document, type Operation } from "@layouthero/core";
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
    const reading = ["audit", "colors", "inspect", "read", "reload"];
    // "icons" searches the built-in sets and otherwise proposes; it has its own case below.
    // `export_picture` reads too, but answers with a picture: mcp-picture-withheld.test.ts covers what it shows.
    // `export_all` and `export_assets` answer with files: exportAllSvg.test.ts and exportAssets.test.ts compare them.
    expect(listed).toEqual([...reading, "apply", "change_color", "export_all", "export_assets", "export_picture", "icons", "missing_fonts", "propose", "reject", "rename_layers", "replace_fonts", "undo", "values"].sort());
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
