// V5-F09: icons from the command line and through `mcp serve`, on the data the program ships.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "./approvals";
import { loadIconSets } from "./icons";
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
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-icons-"));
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

describe("layouthero icons", () => {
  it("searches both sets", async () => {
    expect(await main(["icons", "search", "house", "--limit", "2"])).toBe(0);
    expect(last().results.map((item: any) => item.icon)).toEqual(["lucide:house", "phosphor:house"]);
    expect(await main(["icons", "search", "arrow", "up", "--set", "phosphor"])).toBe(0);
    expect(last().results[0]).toMatchObject({ icon: "phosphor:arrow-up", license: "MIT", weights: ["thin", "light", "regular", "bold", "fill"] });
    expect((await loadIconSets()).map((set) => set.names.length)).toEqual([expect.any(Number), expect.any(Number)]);
  });

  it("inserts an icon and swaps it for one of the other set, keeping size and color", async () => {
    expect(await main(["icons", "insert", file, "--icon", "lucide:house", "--size", "48", "--color", "#c81414"])).toBe(0);
    const [id] = last().layers;
    expect(layer(id).icon).toMatchObject({ set: "lucide", name: "house", license: "ISC" });
    expect(stored().manifest.required_features).toContain("icons.1");
    expect(await main(["icons", "swap", file, "--icon", "phosphor:bell", "--weight", "bold", "--layer", id])).toBe(0);
    expect(layer(id).icon).toMatchObject({ set: "phosphor", name: "bell", weight: "bold", license: "MIT" });
    expect(layer(id).geometry).toMatchObject({ width: 48, height: 48 });
    expect(layer(id).paint).toEqual({ kind: "solid", r: 200, g: 20, b: 20, a: 255 });
  });

  it("gives a swapped icon the label it is given", async () => {
    expect(await main(["icons", "insert", file, "--icon", "lucide:house", "--label", "Home"])).toBe(0);
    const [id] = last().layers;
    expect(layer(id).icon).toMatchObject({ set: "lucide", name: "house", label: "Home" });
    expect(await main(["icons", "swap", file, "--icon", "phosphor:bell", "--layer", id, "--label", "Ring"])).toBe(0);
    expect(layer(id).icon).toMatchObject({ set: "phosphor", name: "bell", label: "Ring" });
    // A swap without a label keeps the one the layer had.
    expect(await main(["icons", "swap", file, "--icon", "lucide:bell", "--layer", id])).toBe(0);
    expect(layer(id).icon).toMatchObject({ set: "lucide", name: "bell", label: "Ring" });
  });

  it("writes nothing when one layer of a swap is no icon", async () => {
    await main(["icons", "insert", file, "--icon", "lucide:house"]);
    const [id] = last().layers;
    const before = fs.readFileSync(file, "utf8");
    expect(await main(["icons", "swap", file, "--icon", "lucide:bell", "--layer", id, "--layer", "plain"])).toBe(1);
    expect(errors.at(-1)).toContain("not an icon");
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("says what is wrong with a name", async () => {
    expect(await main(["icons", "insert", file, "--icon", "house"])).toBe(1);
    expect(errors.at(-1)).toContain("set:name");
    expect(await main(["icons", "insert", file, "--icon", "lucide:no-such-thing"])).toBe(1);
    expect(errors.at(-1)).toContain('has no icon "no-such-thing"');
  });
});

describe("the icons tool of mcp serve", () => {
  const channel = () => new ApprovalChannel(file, path.join(folder, "private"));
  /** The person at a terminal, typing the phrase they are asked for. */
  const approve = (id: string) =>
    runApprovals(
      { action: "approve", proposalId: id, file },
      { interactive: true, print: () => {}, ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! },
      path.join(folder, "private"),
    );
  const serve = async () => {
    const built = await buildMcpServeServer(file, channel());
    let id = 0;
    const call = async (name: string, args: Record<string, unknown>) =>
      JSON.parse((await built.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } })))!);
    return { ...built, call };
  };
  const value = (reply: any) => {
    if (!reply.result) throw new Error(JSON.stringify(reply));
    return JSON.parse(reply.result.content[0].text);
  };

  it("searches, and inserts only as a proposal that waits for approval", async () => {
    const server = await serve();
    const found = value(await server.call("icons", { action: "search", query: "bell", limit: 3 }));
    expect(found.results[0].icon).toBe("lucide:bell");
    const before = fs.readFileSync(file, "utf8");
    const proposed = value(await server.call("icons", { action: "insert", icon: "phosphor:bell", size: 32 }));
    expect(proposed).toMatchObject({ requires_approval: true });
    expect(proposed.layer_id).toBeTruthy();
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    await approve(proposed.proposal_id);
    expect(value(await server.call("apply", { proposal_id: proposed.proposal_id, actor_id: "agent" }))).toMatchObject({ status: "applied" });
    expect(layer(proposed.layer_id).icon).toMatchObject({ set: "phosphor", name: "bell", license: "MIT" });
    expect(layer(proposed.layer_id).geometry).toMatchObject({ width: 32, height: 32 });
    server.close();
  });

  it("gives a swapped icon the label it is given, as a proposal", async () => {
    expect(await main(["icons", "insert", file, "--icon", "lucide:house"])).toBe(0);
    const [id] = last().layers;
    const server = await serve();
    const proposed = value(await server.call("icons", { action: "swap", icon: "phosphor:bell", layer_ids: [id], label: "Ring" }));
    expect(proposed).toMatchObject({ requires_approval: true });
    expect(layer(id).icon).toMatchObject({ set: "lucide", name: "house" });
    await approve(proposed.proposal_id);
    expect(value(await server.call("apply", { proposal_id: proposed.proposal_id, actor_id: "agent" }))).toMatchObject({ status: "applied" });
    expect(layer(id).icon).toMatchObject({ set: "phosphor", name: "bell", label: "Ring" });
    server.close();
  });

  it("refuses a swap of a layer that is no icon", async () => {
    const server = await serve();
    const reply = await server.call("icons", { action: "swap", icon: "lucide:bell", layer_ids: ["plain"] });
    expect(JSON.stringify(reply)).toContain("not an icon");
    server.close();
  });
});
