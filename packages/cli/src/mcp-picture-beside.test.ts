// 0.4.5: in a picture made for an agent, a private or confidential layer takes its place by its stored size:
// nothing in it is measured, so what stands beside it does not move with what the picture does not show.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { ApprovalChannel } from "./approvals";
import { buildMcpServeServer } from "./index";
import { decodePng } from "./png";
import { pictureTool } from "./picture";

vi.setConfig({ testTimeout: 60_000 });

const id = parseId;
type Over = Record<string, unknown>;
const solid = (r: number, g: number, b: number) => ({ kind: "solid", r, g, b, a: 255 });
const layer = (name: string, parent: string | null, [x, y, width, height]: number[], over: Over = {}) => ({
  id: id(name), kind: "rect", name: `${name} layer`, parent_id: parent ? id(parent) : null, children: [] as unknown[], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: solid(30, 90, 200), asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const words = (characters: string, over: Over = {}) => ({ kind: "text", paint: solid(0, 0, 0), text: { characters, font_size: 14, font_id: "inter-regular-4.0" }, ...over });
const frame = (children: string[], over: Over = {}) => ({ kind: "frame", paint: solid(255, 255, 255), children: children.map(id), ...over });

/** What only withheld layers hold. */
interface Secrets { words: string; colour: [number, number, number]; size: number }
const FIRST: Secrets = { words: "Salary 100", colour: [200, 0, 0], size: 14 };
const SECOND: Secrets = { words: "Merger of everything on Monday morning", colour: [0, 120, 0], size: 30 };

/**
 * A board with a public title, a row in auto layout with a private text in it, a group with a confidential child, a
 * blur over a private layer, and an instance whose component holds a private note.
 */
function design({ words: secret, colour, size }: Secrets = FIRST, more: ReturnType<typeof layer>[] = [], roots: string[] = []) {
  const hidden = { role: { semantic_role: "private" }, paint: solid(...colour) };
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: id("home"), name: "Home", ordered_root_ids: [id("board"), ...roots.map(id)],
        export_areas: [{ id: id("top"), name: "Top", rect: { x: 0, y: 0, width: 320, height: 200 } }],
        nodes: [
          layer("board", null, [0, 0, 320, 400], frame(["title", "row", "group", "covered", "glass", "badge"])),
          layer("title", "board", [10, 10, 200, 20], words("Public title")),
          layer("row", "board", [10, 40, 300, 60], frame(["cell", "after"], { layout: { kind: "row", gap: 8, align: "start", padding: { top: 4, right: 4, bottom: 4, left: 4 } } })),
          layer("cell", "row", [0, 0, 90, 40], words(secret, { ...hidden.role, paint: hidden.paint, text: { characters: secret, font_size: size, font_id: "inter-regular-4.0" } })),
          layer("after", "row", [0, 0, 40, 40]),
          layer("group", "board", [10, 120, 120, 60], frame(["inside"], { paint: { kind: "none" } })),
          layer("inside", "group", [0, 0, 120, 30], words(secret, { semantic_role: "confidential" })),
          layer("covered", "board", [150, 120, 80, 60], { ...hidden.role, paint: hidden.paint }),
          layer("glass", "board", [140, 140, 120, 60], { paint: { kind: "solid", r: 255, g: 255, b: 255, a: 40 }, surface: { blur: { kind: "background", radius: 8 } } }),
          layer("badge", "board", [10, 220, 80, 40], { kind: "instance", paint: { kind: "none" }, component_ref: id("cmp") }),
          ...more,
        ],
      }],
    },
    tokens: [],
    components: [{
      id: id("cmp"), name: "Badge", root_node_id: id("face"), overrides_whitelist: [],
      nodes: [
        layer("face", null, [0, 0, 80, 40], frame(["note"], { paint: solid(220, 220, 255) })),
        layer("note", "face", [4, 4, 70, 20], words(secret, { semantic_role: "private" })),
      ],
    }],
  };
}

let tmp: string;
let count = 0;
beforeAll(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-proposalpicture-")); });
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function serve(document: unknown = design()) {
  const file = path.join(tmp, `doc-${++count}.json`);
  fs.writeFileSync(file, JSON.stringify(document));
  const root = path.join(tmp, `approvals-${count}`);
  const built = await buildMcpServeServer(file, new ApprovalChannel(file, root));
  return { ...built, server: built.server, file, root };
}
type Served = Awaited<ReturnType<typeof serve>>;

async function call(served: Served, name: string, args: Over = {}): Promise<any> {
  const answer = JSON.parse((await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
  if (answer.error) throw new Error(answer.error.message);
  return answer.result;
}
async function picture(served: Served, args: Over) {
  const result = await call(served, "export_picture", args);
  const [image, info] = result.content;
  return { data: image.data as string, info: JSON.parse(info.text), meta: result._meta, content: result.content, ...decodePng(Buffer.from(image.data, "base64")) };
}

describe("a withheld layer that takes its size from its content", () => {
  /** Each way hidden words can set a size that the layers beside them stand on. */
  const WAYS: Record<string, (secrets: Secrets) => unknown> = {
    "a private text that hugs, in a row": (secrets) => {
      const document = design(secrets);
      document.manifest.pages[0]!.nodes.find((node) => node.id.value === "cell")!.size_mode = ["hug", "hug"];
      return document;
    },
    "a private text that fills a row that hugs": (secrets) => {
      const document = design(secrets);
      const nodes = document.manifest.pages[0]!.nodes;
      nodes.find((node) => node.id.value === "row")!.size_mode = ["hug", "hug"];
      nodes.find((node) => node.id.value === "cell")!.size_mode = ["fill", "fill"];
      return document;
    },
    "a private instance that hugs its own words, in a row": (secrets) => {
      const document = design(FIRST);
      const nodes = document.manifest.pages[0]!.nodes;
      const row = nodes.find((node) => node.id.value === "row")!;
      row.children = [id("cell"), id("sealed"), id("after")];
      nodes.push(layer("sealed", "row", [0, 0, 60, 30], { kind: "instance", paint: { kind: "none" }, component_ref: id("tag"), semantic_role: "private", size_mode: ["hug", "hug"] }) as never);
      document.components.push({
        id: id("tag"), name: "Tag", root_node_id: id("tag-root"), overrides_whitelist: [],
        nodes: [
          layer("tag-root", null, [0, 0, 60, 30], frame(["tag-text"], { size_mode: ["hug", "hug"], layout: { kind: "row", gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } } })),
          layer("tag-text", "tag-root", [0, 0, 60, 30], words(secrets.words, { size_mode: ["hug", "hug"] })),
        ],
      } as never);
      return document;
    },
    "a private note that hugs, inside a visible instance that hugs": (secrets) => {
      const document = design(secrets);
      document.manifest.pages[0]!.nodes.find((node) => node.id.value === "badge")!.size_mode = ["hug", "hug"];
      const [face, note] = document.components[0]!.nodes;
      Object.assign(face!, { size_mode: ["hug", "hug"], layout: { kind: "row", gap: 0, align: "start", padding: { top: 4, right: 4, bottom: 4, left: 4 } } });
      note!.size_mode = ["hug", "hug"];
      return document;
    },
  };

  it.each(Object.keys(WAYS).flatMap((way) => ([["the board", { layers: ["board"] }], ["the row", { layers: ["row"] }], ["the badge", { layers: ["badge"] }], ["an export area", { area: "Top" }]] as const).map(([name, source]) => ({ way, name, source }))))(
    "keeps its stored size: $way, in $name",
    async ({ way, source }) => {
      const seen = await Promise.all([FIRST, SECOND].map(async (secrets) => picture(await serve(WAYS[way]!(secrets)), source)));
      expect(seen[1]!.data).toBe(seen[0]!.data);
    },
  );
});

/** A withheld layer in a row, beside public words; `secrets` set what only it holds. */
function inRow(secrets: Secrets, make: (parts: { nodes: any[]; document: any; row: any; cell: any }) => void) {
  const document = design(FIRST) as any;
  const nodes = document.manifest.pages[0]!.nodes as any[];
  const row = nodes.find((node) => node.id.value === "row")!;
  const cell = nodes.find((node) => node.id.value === "cell")!;
  Object.assign(cell, words(secrets.words, { semantic_role: "private", paint: solid(...secrets.colour), text: { characters: secrets.words, font_size: secrets.size, font_id: "inter-regular-4.0" } }));
  Object.assign(nodes.find((node) => node.id.value === "after")!, words("Public"));
  make({ nodes, document, row, cell });
  return document;
}
const card = (over: Over = {}) => ({ id: id("card"), name: "Card", root_node_id: id("card-root"), overrides_whitelist: [], nodes: [layer("card-root", null, [0, 0, 60, 30], frame([]))], ...over });
/** A private instance between the private text and the public one; what it holds follows the secrets. */
const sealed = ({ nodes, row }: { nodes: any[]; row: any }, over: Over) => {
  row.children = [id("cell"), id("sealed"), id("after")];
  nodes.push(layer("sealed", "row", [0, 0, 60, 30], { kind: "instance", paint: { kind: "none" }, component_ref: id("card"), semantic_role: "private", ...over }));
};
const BESIDE: Record<string, (secrets: Secrets) => unknown> = {
  "a private instance with slot content": (secrets) => inRow(secrets, (parts) => {
    sealed(parts, { children: [id("put")] });
    parts.nodes.push(layer("put", "sealed", [0, 0, 50, 20], words(secrets.words)));
    parts.document.components.push(card({ slots: [{ name: "content", node_id: id("card-root"), allowed_kinds: ["text"] }] }));
  }),
  "a private instance with a size of its own": (secrets) => inRow(secrets, (parts) => {
    sealed(parts, { own_size: [true, true] });
    parts.document.components.push(card());
  }),
  "a private text whose size a variable sets": (secrets) => inRow(secrets, ({ document, cell }) => {
    document.tokens = [{ id: id("big"), name: "Big", kind: { kind: "number" }, value: secrets.size, alias: null }];
    cell.token_bindings = { font_size: id("big") };
  }),
  "a private text that hugs from some width on": (secrets) => inRow(secrets, ({ document, cell }) => {
    document.manifest.breakpoints = [{ id: id("all"), name: "All", min_width: 0, max_width: null }];
    cell.width_overrides = [{ range_ids: [id("all")], set: { size_mode: ["hug", "hug"] } }];
  }),
  "a private text that hugs, whose size a variable sets": (secrets) => inRow(secrets, ({ document, cell }) => {
    cell.size_mode = ["hug", "hug"];
    cell.text.font_size = 14;
    document.tokens = [{ id: id("big"), name: "Big", kind: { kind: "number" }, value: secrets.size, alias: null }];
    cell.token_bindings = { font_size: id("big") };
  }),
  "a private text of a component, written over in an instance": (secrets) => inRow(secrets, ({ nodes, document, row }) => {
    row.children = [id("cell"), id("own"), id("after")];
    const characters = secrets === FIRST ? "Salary" : "\u85aa\u6c34";
    nodes.push(layer("own", "row", [0, 0, 60, 30], { kind: "instance", paint: { kind: "none" }, component_ref: id("card"), overrides: { "line.text": { characters, font_size: 14, font_id: "inter-regular-4.0" } } }));
    document.components.push(card({ overrides_whitelist: ["line.text"], nodes: [
      layer("card-root", null, [0, 0, 60, 30], frame(["line"])),
      layer("line", "card-root", [0, 0, 60, 20], words("Label", { semantic_role: "private" })),
    ] }));
  }),
  "a private component inside a component, which a property can swap": (secrets) => inRow(secrets, ({ nodes, document, row }) => {
    row.children = [id("cell"), id("own"), id("after")];
    nodes.push(layer("own", "row", [0, 0, 60, 30], { kind: "instance", paint: { kind: "none" }, component_ref: id("card") }));
    document.components.push(card({ nested_properties: ["inner"], properties: [{ id: "p-icon", name: "Icon", type: "instance", default: "dot", targets: ["inner.component"] }], nodes: [
      layer("card-root", null, [0, 0, 60, 30], frame(["inner"])),
      layer("inner", "card-root", [0, 0, 40, 20], { kind: "instance", paint: { kind: "none" }, component_ref: id("dot"), semantic_role: "private" }),
    ] }), { id: id("dot"), name: "Dot", root_node_id: id("dot-root"), overrides_whitelist: [], nodes: [
      layer("dot-root", null, [0, 0, 40, 20], frame(["dot-text"])),
      layer("dot-text", "dot-root", [0, 0, 40, 20], words(secrets.words, { text: { characters: secrets.words, font_size: secrets.size, font_id: "inter-regular-4.0" } })),
    ] });
  }),
};

describe("what stands beside a withheld layer", () => {
  it.each(Object.keys(BESIDE))("does not move with what it holds: %s", async (way) => {
    const seen = await Promise.all([FIRST, SECOND].map(async (secrets) => picture(await serve(BESIDE[way]!(secrets)), { layers: ["board"] })));
    expect(seen[1]!.data).toBe(seen[0]!.data);
    expect(seen[0]!.info.greyed).toBeGreaterThan(0);
  });
});


it("returns a real picture for an agent when every chosen layer is visible", async () => {
  const document = design();
  const page = document.manifest.pages[0]!;
  page.nodes = [layer("plain", null, [0, 0, 40, 30])];
  page.ordered_root_ids = [id("plain")];
  document.components = [];
  const drawn = await picture(await serve(document), { layers: ["plain"] });
  expect(drawn.info).toMatchObject({ format: "png", width: 40, height: 30 });
  expect(drawn.info.greyed).toBeUndefined();
});

it("keeps a public baseline still when a private text width override changes", async () => {
  const make = (secrets: Secrets) => inRow(secrets, ({ document, cell, nodes }) => {
    document.manifest.breakpoints = [{ id: id("all"), name: "All", min_width: 0, max_width: null }];
    cell.width_overrides = [{ range_ids: [id("all")], set: { text: { font_size: secrets.size } } }];
    cell.align_self = "baseline";
    nodes.find((node) => node.id.value === "after")!.align_self = "baseline";
  });
  const first = await picture(await serve(make(FIRST)), { layers: ["board"] });
  const second = await picture(await serve(make(SECOND)), { layers: ["board"] });
  expect(first.info.greyed).toBeGreaterThan(0);
  expect(second.data === first.data).toBe(true);
});

it("does not relay a renderer refusal naming a private layer", async () => {
  const renderer = {
    withhold: (ids: string[]) => {
      if (ids.length > 0) throw new Error("Cannot lay out private cell layer: Salary 100");
    },
    dispose: vi.fn(),
  };
  const tool = pictureTool({
    document: () => design() as unknown as Document,
    assets: () => ({}), engine: async () => renderer as never, encoders: async () => { throw new Error("unexpected encoder"); },
  });
  await expect(tool.handler({ layers: ["board"] }, {} as never)).rejects.toThrow(/^The engine could not draw this picture with private layers withheld\.$/);
  expect(renderer.dispose).toHaveBeenCalledOnce();
});
