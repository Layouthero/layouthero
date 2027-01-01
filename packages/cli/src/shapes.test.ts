// V5-F07: shapes and arrows from the command line and through `mcp serve`.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "./approvals";
import { buildMcpServeServer, main } from "./index";

const node = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const makeDoc = (): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
    pages: [{ id: parseId("pg"), name: "P", nodes: [node("plain")], ordered_root_ids: [parseId("plain")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
});

let folder: string;
let file: string;
let output: string[];
let errors: string[];
beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-shapes-"));
  file = path.join(folder, "doc.json");
  fs.writeFileSync(file, JSON.stringify(makeDoc()));
  output = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void output.push(line));
  vi.spyOn(console, "error").mockImplementation((line: string) => void errors.push(line));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(folder, { recursive: true, force: true });
});

const stored = () => JSON.parse(fs.readFileSync(file, "utf8"));
const layer = (id: string) => stored().manifest.pages[0].nodes.find((item: any) => (item.id.value ?? item.id) === id);
const last = () => JSON.parse(output.at(-1)!);

describe("layouthero shapes", () => {
  it("inserts a star, then changes its points and keeps the rest", async () => {
    expect(await main(["shapes", "insert", file, "--kind", "star", "--ratio", "0.5", "--x", "10", "--y", "20", "--width", "60", "--height", "40", "--color", "#c81414"])).toBe(0);
    const [id] = last().layers;
    expect(layer(id)).toMatchObject({ kind: "rect", shape: { kind: "star", points: 5, ratio: 0.5 } });
    expect(layer(id).geometry).toMatchObject({ x: 10, y: 20, width: 60, height: 40 });
    expect(stored().manifest.required_features).toContain("shapes.1");
    expect(await main(["shapes", "set", file, "--layer", id, "--points", "7", "--radius", "3"])).toBe(0);
    expect(layer(id).shape).toEqual({ kind: "star", points: 7, ratio: 0.5, radius: 3 });
    // Another kind starts from its usual values and keeps the rounding.
    expect(await main(["shapes", "set", file, "--layer", id, "--kind", "polygon"])).toBe(0);
    expect(layer(id).shape).toEqual({ kind: "polygon", sides: 5, radius: 3 });
    expect(await main(["shapes", "set", file, "--layer", id, "--kind", "none"])).toBe(0);
    expect(layer(id).shape).toBeUndefined();
    expect(stored().manifest.required_features ?? []).not.toContain("shapes.1");
  });

  it("inserts an arrow as a line with a head, and takes the head off again", async () => {
    expect(await main(["shapes", "insert", file, "--kind", "arrow", "--x", "10", "--y", "20", "--to-x", "110", "--to-y", "20"])).toBe(0);
    const [id] = last().layers;
    expect(layer(id).geometry).toMatchObject({ x: 8, y: 18, width: 104, height: 4 });
    expect(layer(id).surface.path_open).toBe(true);
    expect(layer(id).surface.curves).toHaveLength(1);
    expect(layer(id).surface.strokes[0]).toMatchObject({ thickness: 2, end_head: "arrow" });
    expect(await main(["shapes", "set", file, "--layer", id, "--start-head", "circle", "--end-head", "none"])).toBe(0);
    expect(layer(id).surface.strokes[0].start_head).toBe("circle");
    expect(layer(id).surface.strokes[0].end_head).toBeUndefined();
  });

  it("writes nothing when one layer cannot take the change, and says which values are wrong", async () => {
    await main(["shapes", "insert", file, "--kind", "arc"]);
    const [id] = last().layers;
    expect(layer(id)).toMatchObject({ kind: "ellipse", shape: { kind: "arc", start: 0, sweep: 270, inner: 0 } });
    const before = fs.readFileSync(file, "utf8");
    expect(await main(["shapes", "set", file, "--layer", id, "--layer", "plain", "--sweep", "90"])).toBe(1);
    expect(errors.at(-1)).toContain("plain");
    expect(await main(["shapes", "set", file, "--layer", "plain", "--kind", "polygon", "--sides", "2"])).toBe(1);
    expect(errors.at(-1)).toContain("shape.sides");
    expect(await main(["shapes", "set", file, "--layer", "plain", "--end-head", "arrow"])).toBe(1);
    expect(errors.at(-1)).toContain("no stroke");
    expect(await main(["shapes", "insert", file, "--kind", "blob"])).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });
});

describe("layouthero shapes: nothing is dropped without a word", () => {
  it.each([
    [["set", "--layer", "plain", "--kind", "star", "--width", "300"], "width"],
    [["set", "--layer", "plain", "--kind", "star", "--color", "#00ff00"], "color"],
    [["set", "--layer", "plain", "--kind", "none", "--sides", "5"], "sides"],
    [["insert", "--kind", "star", "--thickness", "9"], "thickness"],
    [["insert", "--kind", "polygon", "--to-x", "9"], "to_x"],
    [["insert", "--kind", "line", "--height", "80"], "height"],
    [["insert", "--kind", "arrow", "--width", "10", "--to-x", "200"], "width"],
  ])("refuses %j and leaves the file", async ([action, ...rest], named) => {
    const before = fs.readFileSync(file, "utf8");
    expect(await main(["shapes", action!, file, ...rest])).toBe(1);
    expect(errors.at(-1)).toContain(named);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  // A head nothing draws would still make the file need `shapes.1`.
  it("puts a head only where a path has an open end", async () => {
    const doc = makeDoc();
    const stroke = { id: "k", visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 0, g: 0, b: 0, a: 255 } };
    const corner = (x: number, y: number) => ({ x, y });
    const side = (id: string, from: [number, number], to: [number, number]) => ({ id, p0: corner(...from), c1: corner(...from), c2: corner(...to), p1: corner(...to) });
    doc.manifest.pages[0]!.nodes = [
      node("plain", { surface: { strokes: [stroke] } }),
      node("closed", { surface: { strokes: [stroke], curves: [side("a", [0, 0], [100, 0]), side("b", [100, 0], [50, 100]), side("c", [50, 100], [0, 0])] } }),
      node("star", { shape: { kind: "star", points: 5, ratio: 0.5 }, surface: { strokes: [stroke] } }),
    ];
    doc.manifest.pages[0]!.ordered_root_ids = doc.manifest.pages[0]!.nodes.map((item) => item.id);
    fs.writeFileSync(file, JSON.stringify(doc));
    const before = fs.readFileSync(file, "utf8");
    for (const id of ["plain", "closed", "star"]) {
      expect(await main(["shapes", "set", file, "--layer", id, "--start-head", "arrow"])).toBe(1);
      expect(errors.at(-1)).toContain("open end");
    }
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    // Taking a head off is allowed anywhere there is a stroke.
    expect(await main(["shapes", "set", file, "--layer", "plain", "--start-head", "none"])).toBe(0);
  });
});

describe("the shapes tool of mcp serve", () => {
  it("inserts only as a proposal that waits for approval", async () => {
    const built = await buildMcpServeServer(file, new ApprovalChannel(file, path.join(folder, "private")));
    let calls = 0;
    const call = async (name: string, args: Record<string, unknown>) => {
      const reply = JSON.parse((await built.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: ++calls, method: "tools/call", params: { name, arguments: args } })))!);
      if (!reply.result) throw new Error(JSON.stringify(reply));
      return JSON.parse(reply.result.content[0].text);
    };
    const before = fs.readFileSync(file, "utf8");
    const proposed = await call("shapes", { action: "insert", kind: "polygon", sides: 3 });
    expect(proposed).toMatchObject({ requires_approval: true });
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    // A value of the wrong type is refused, not replaced by the usual one.
    await expect(call("shapes", { action: "insert", kind: "polygon", sides: "8" })).rejects.toThrow(/sides/);
    await expect(call("shapes", { action: "set", layer_ids: ["plain", 7], kind: "star" })).rejects.toThrow(/layer_ids/);
    await runApprovals(
      { action: "approve", proposalId: proposed.proposal_id, file },
      { interactive: true, print: () => {}, ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! },
      path.join(folder, "private"),
    );
    expect(await call("apply", { proposal_id: proposed.proposal_id, actor_id: "agent" })).toMatchObject({ status: "applied" });
    expect(layer(proposed.layer_id).shape).toEqual({ kind: "polygon", sides: 3 });
    // `propose` takes the same fields as they are.
    const raw = await call("propose", { operations: [{ kind: "UpdateNode", id: parseId(proposed.layer_id), patch: { shape: { kind: "polygon", sides: 8 } } }], brief: "more sides" });
    expect(raw.proposal_id).toBeTruthy();
    built.close();
  });
});

describe("inspect of mcp serve", () => {
  it("says which layers are shapes", async () => {
    await main(["shapes", "insert", file, "--kind", "star"]);
    const [id] = last().layers;
    const built = await buildMcpServeServer(file, new ApprovalChannel(file, path.join(folder, "private")));
    const reply = JSON.parse((await built.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inspect", arguments: {} } })))!);
    const nodes = JSON.parse(reply.result.content[0].text).pages[0].nodes as Array<{ id: string; shape?: unknown }>;
    expect(nodes.find((item) => item.id === id)?.shape).toEqual({ kind: "star", points: 5, ratio: 0.382 });
    expect(nodes.find((item) => item.id === "plain")).not.toHaveProperty("shape");
    built.close();
  });
});
