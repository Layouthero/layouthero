// 0.4.5: faults of the MCP server that were found and repaired after it was cut, brought back.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId } from "@layouthero/core";
import { ApprovalChannel } from "./approvals";
import { buildMcpServeServer } from "./index";

vi.setConfig({ testTimeout: 60_000 });

const id = parseId;
type Over = Record<string, unknown>;
const solid = (r: number, g: number, b: number) => ({ kind: "solid", r, g, b, a: 255 });
const layer = (name: string, parent: string | null, over: Over = {}) => ({
  id: id(name), kind: "rect", name: `${name} layer`, parent_id: parent ? id(parent) : null, children: [] as unknown[], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: solid(30, 90, 200), asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const frame = (children: string[], over: Over = {}) => ({ kind: "frame", children: children.map(id), ...over });
const component = (name: string, root: Over = {}, more: ReturnType<typeof layer>[] = []) => ({
  id: id(name), name: `${name} component`, root_node_id: id(`${name}-root`), overrides_whitelist: [],
  nodes: [layer(`${name}-root`, null, frame(more.map((node) => node.id.value), root)), ...more],
});

function design(nodes: ReturnType<typeof layer>[], components: unknown[] = []) {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id), nodes }],
    },
    tokens: [],
    components,
  };
}

let tmp: string;
let count = 0;
beforeAll(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-oldfaults-")); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function serve(document: unknown) {
  const file = path.join(tmp, `doc-${++count}.json`);
  fs.writeFileSync(file, JSON.stringify(document));
  return buildMcpServeServer(file, new ApprovalChannel(file, path.join(tmp, `approvals-${count}`)));
}
type Served = Awaited<ReturnType<typeof serve>>;
async function said(served: Served, name: string, args: Over = {}): Promise<any> {
  const answer = JSON.parse((await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
  if (answer.error) throw new Error(answer.error.message);
  return JSON.parse(answer.result.content[0].text);
}
const propose = (served: Served, operations: unknown[]) => said(served, "propose", { operations });
/** The answer to a proposal, taken or refused, without the ids that differ from run to run. */
const answered = (served: Served, operations: unknown[]): Promise<string> =>
  propose(served, operations).then(() => "accepted", (error: Error) => error.message);

const board = layer("board", null, frame(["title"]));
const title = layer("title", "board");

describe("a component whose root layer is withheld", () => {
  const secret = () => design([board, title], [component("vault", { semantic_role: "private" }), component("plain")]);
  it.each([
    ["an instance of it", (name: string) => ({ kind: "CreateInstance", id: id("copy"), component_id: id(name), parent_id: id("board"), page_id: id("home") })],
    ["a new name for it", (name: string) => ({ kind: "UpdateComponent", id: id(name), patch: { name: "Renamed" } })],
    ["its removal", (name: string) => ({ kind: "DeleteComponent", id: id(name) })],
  ])("is answered as one that is not there: %s", async (_way, command) => {
    const served = await serve(secret());
    const hidden = await answered(served, [command("vault")]);
    const missing = await answered(served, [command("nothing")]);
    expect(missing).not.toBe("accepted");
    expect(hidden.replaceAll("vault", "nothing")).toBe(missing);
  });

  it("is neither named nor counted", async () => {
    const used = layer("use", "board", { kind: "instance", paint: { kind: "none" }, component_ref: id("vault") });
    const served = await serve(design([layer("board", null, frame(["title", "use"])), title, used], [component("vault", { semantic_role: "private" }), component("plain")]));
    const seen = await said(served, "inspect");
    expect(seen.component_count).toBe(1);
    const answer = await propose(served, [{ kind: "UpdateNode", id: id("title"), patch: { name: "New" } }, { kind: "UpdateComponent", id: id("plain"), patch: { name: "Still plain" } }]);
    expect(JSON.stringify(answer)).not.toContain("vault");
  });
});

describe("a locked layer", () => {
  const fixed = () => design([layer("board", null, frame(["title"])), layer("title", "board", { locked: true })], [component("card", {}, [layer("line", "card-root", { locked: true })])]);
  const unlock = { kind: "UpdateNode", id: id("title"), patch: { locked: false } };
  it.each([
    ["unlocked", [unlock]],
    ["unlocked and renamed in one proposal", [unlock, { kind: "UpdateNode", id: id("title"), patch: { name: "Mine now" } }]],
    ["of a component, patched through the component", [{ kind: "UpdateComponent", id: id("card"), patch: { node_patches: [{ id: id("line"), patch: { name: "Mine now" } }] } }]],
    ["of a component, unlocked through the component", [{ kind: "UpdateComponent", id: id("card"), patch: { node_patches: [{ id: id("line"), patch: { locked: false } }] } }]],
    ["of a component, replaced with the layers of the component", [{ kind: "UpdateComponent", id: id("card"), patch: { nodes: component("card", {}, [layer("line", "card-root", { name: "Mine now" })]).nodes } }]],
    ["of a component, removed with the layers of the component", [{ kind: "UpdateComponent", id: id("card"), patch: { nodes: component("card").nodes } }]],
  ])("is not changed by a detour: %s", async (_way, operations) => {
    await expect(propose(await serve(fixed()), operations)).rejects.toThrow(/locked/i);
  });

  it("stays as it is while the layers of its component are replaced around it", async () => {
    const [root, line] = component("card", {}, [layer("line", "card-root", { locked: true })]).nodes;
    await propose(await serve(fixed()), [{ kind: "UpdateComponent", id: id("card"), patch: { nodes: [{ ...root, name: "Card face" }, line] } }]);
  });

  it("may still be locked by an agent, and its component renamed", async () => {
    const served = await serve(fixed());
    await propose(served, [{ kind: "UpdateNode", id: id("board"), patch: { locked: true } }]);
    await propose(served, [{ kind: "UpdateComponent", id: id("card"), patch: { name: "Card two" } }]);
  });
});

describe("words that spell the id of a withheld layer", () => {
  const secret = () => design([layer("board", null, frame(["secret", "other"])), layer("secret", "board", { semantic_role: "private" }), layer("other", "board")]);
  it.each([
    ["the name of a new layer", [{ kind: "CreateNode", page_id: id("home"), node: layer("fresh", "board", { name: "secret" }) }]],
    ["a new name", [{ kind: "UpdateNode", id: id("other"), patch: { name: "secret" } }]],
    ["the words of a new layer", [{ kind: "CreateNode", page_id: id("home"), node: layer("fresh", "board", { kind: "text", text: { characters: "secret", font_size: 14, font_id: "inter-regular-4.0" } }) }]],
    ["the name of a new page", [{ kind: "CreatePage", id: id("second"), name: "secret" }]],
  ])("are taken: %s", async (_way, operations) => {
    await propose(await serve(secret()), operations);
  });

  it("a new layer with that id is not answered as a layer that is missing", async () => {
    const answer = await answered(await serve(secret()), [{ kind: "CreateNode", page_id: id("home"), node: layer("secret", "board") }]);
    expect(answer).toMatch(/Duplicate or deleted/);
  });

  it("a copy of a page with that id is not answered as a layer that is missing", async () => {
    const answer = await answered(await serve(secret()), [{ kind: "DuplicatePage", id: id("home"), new_id: id("secret"), name: "Home 2" }]);
    expect(answer).toMatch(/Duplicate or deleted/);
  });
});

describe("a refusal of the core", () => {
  it.each([
    ["a changed layer", { kind: "UpdateNode", id: id("after"), patch: { paint: { kind: "solid" } } }],
    ["a new layer", { kind: "CreateNode", page_id: id("home"), node: layer("fresh", "board", { geometry: { x: 0 } }) }],
  ])("does not tell how many layers stand before %s", async (_way, command) => {
    const answers = await Promise.all(
      [[], ["one", "two"]].map(async (hidden) => {
        const nodes = [layer("board", null, frame([...hidden, "after"])), ...hidden.map((name) => layer(name, "board", { semantic_role: "private" })), layer("after", "board")];
        return answered(await serve(design(nodes)), [command]);
      }),
    );
    expect(answers[0]).not.toBe("accepted");
    expect(answers[1]).toBe(answers[0]);
    expect(answers[0]).not.toContain("nodes[");
  });
});

describe("a picture or a font that has no file", () => {
  const sha = "b".repeat(64);
  const fill = { id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha, status: "ok", mode: "fill" } };
  it.each([
    ["an image layer", { kind: "CreateNode", page_id: id("home"), node: layer("photo", "board", { kind: "image", asset_ref: sha }) }],
    ["a changed image", { kind: "UpdateNode", id: id("title"), patch: { asset_ref: sha } }],
    ["a fill", { kind: "CreateNode", page_id: id("home"), node: layer("photo", "board", { surface: { fills: [fill] } }) }],
    ["a saved style", { kind: "CreateStyle", style: { id: id("look"), name: "Look", kind: "appearance", fills: [fill] } }],
    ["a font", { kind: "AddProjectFont", font: { family: "Missing", name: "missing.ttf", weight: 400, sha256: sha, license: "OFL", source: { kind: "file" } } }],
  ])("is refused when it is proposed: %s", async (_way, command) => {
    const answer = await answered(await serve(design([board, title])), [command]);
    expect(answer).toMatch(/does not hold/);
  });

  it("is not asked for when the design already names it", async () => {
    const old = layer("old", "board", { kind: "image", asset_ref: sha });
    const served = await serve(design([layer("board", null, frame(["old"])), old]));
    await propose(served, [{ kind: "CreateNode", page_id: id("home"), node: layer("again", "board", { kind: "image", asset_ref: sha }) }]);
  });
});

describe("a list that is no list", () => {
  it.each([
    ["component.nodes", { kind: "CreateComponent", component: { ...component("card"), nodes: "none" } }],
    ["patch.nodes", { kind: "UpdateComponent", id: id("plain"), patch: { nodes: 5 } }],
    ["patch.node_patches", { kind: "UpdateComponent", id: id("plain"), patch: { node_patches: "none" } }],
  ])("is refused by the name of the field, not with an error of the program: %s", async (field, command) => {
    const answer = await answered(await serve(design([board, title], [component("plain")])), [command]);
    expect(answer).not.toBe("accepted");
    expect(answer).not.toMatch(/is not a function|is not iterable|Cannot read|undefined/);
    expect(answer).toContain(field.split(".")[1]);
  });
});

describe("inspect of a large page", () => {
  it("lists every screen, also one made after the layers of another", async () => {
    const names = Array.from({ length: 205 }, (_, at) => `item-${at}`);
    const nodes = [layer("first", null, frame(names)), ...names.map((name) => layer(name, "first")), layer("second", null, frame([]))];
    const seen = await said(await serve(design(nodes)), "inspect");
    expect(seen.truncated).toBe(true);
    expect(seen.pages[0].nodes.map((node: { id: string }) => node.id)).toContain("second");
  });
});

describe("what inspect says of an instance", () => {
  it("names no withheld layer that stands in a slot", async () => {
    const used = layer("use", "board", { kind: "instance", paint: { kind: "none" }, component_ref: id("card"), children: [id("put"), id("open")] });
    const nodes = [layer("board", null, frame(["use"])), used, layer("put", "use", { semantic_role: "private" }), layer("open", "use")];
    const card = { ...component("card"), slots: [{ name: "content", node_id: id("card-root"), allowed_kinds: ["rect"] }] };
    const seen = JSON.stringify(await said(await serve(design(nodes, [card])), "inspect"));
    expect(seen).toContain('"open"');
    expect(seen).not.toContain('"put"');
  });
});

describe("the font tools and withheld layers", () => {
  const text = (characters: string, over: Over = {}) => ({ kind: "text", text: { characters, font_size: 14, font_id: "Ghost Sans" }, ...over });
  const secret = { semantic_role: "private" };
  /** A visible text with a missing font, and the same in private layers, one of them locked and one in a component. */
  const made = () => {
    const nodes = [
      layer("board", null, frame(["open", "payroll", "kept", "use"])),
      layer("open", "board", text("abc")),
      layer("payroll", "board", text("\u4e00", secret)),
      layer("kept", "board", text("x", { ...secret, locked: true })),
      layer("use", "board", { kind: "instance", paint: { kind: "none" }, component_ref: id("card") }),
    ];
    return design(nodes, [component("card", {}, [layer("salary", "card-root", text("\u4e8c", secret))])]);
  };

  it("name no withheld layer and count none", async () => {
    const seen = await said(await serve(made()), "missing_fonts");
    expect(seen.missing).toEqual([{ name: "Ghost Sans", uses: [{ kind: "layer", id: "open", name: "open layer" }] }]);
    expect(seen.withheld).toBeDefined();
  });

  it("replace the font of what is in sight and say nothing of the rest", async () => {
    const answer = await said(await serve(made()), "replace_fonts", { replacements: [{ from: "Ghost Sans", family: "Inter" }] });
    expect(answer.changed_layers).toBe(1);
    expect(answer.kept).toEqual([]);
    expect(answer.missing_letters).toEqual([]);
    expect(answer.diff.modified_ids).toEqual([{ value: "open" }]);
    for (const word of ["payroll", "salary", "kept layer", "\u4e00", "\u4e8c"]) expect(JSON.stringify(answer)).not.toContain(word);
  });

  it("answer a font that only withheld layers name as one that is not missing", async () => {
    const nodes = [layer("board", null, frame(["payroll"])), layer("payroll", "board", text("abc", secret))];
    const served = await serve(design(nodes));
    expect((await said(served, "missing_fonts")).missing).toEqual([]);
    await expect(said(served, "replace_fonts", { replacements: [{ from: "Ghost Sans", family: "Inter" }] })).rejects.toThrow(/is not a missing font/);
  });
});
