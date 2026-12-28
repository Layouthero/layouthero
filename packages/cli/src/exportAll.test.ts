// V5-F14: `layouthero export-all` and the MCP tool `export_all` write the files of the export rows, with the real engine.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION } from "@layouthero/core";
import { readZip } from "@layouthero/export";
import { buildMcpServeServer, main } from "./index";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-export-all-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
function layer(name: string, parent: string | null, [x, y, width, height]: number[], rgb: number[], extra: Record<string, unknown> = {}) {
  return {
    id: id(name), kind: "rect", name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null as string | null,
    geometry: { x, y, width, height, rotation: 0 },
    ...extra,
  };
}

interface Stored {
  nodes: ReturnType<typeof layer>[];
  areas: Record<string, unknown>[];
  components: Record<string, unknown>[];
}

/** A screen with a layer in two sizes, a private and a hidden layer, and an area that cuts a shadow. */
function design(change?: (stored: Stored) => void): string {
  const shadow = { id: "s", visible: true, kind: "outer", offset_x: 20, offset_y: 0, blur: 0, spread: 0, color: { r: 0, g: 0, b: 0, a: 255 } };
  const stored: Stored = {
    nodes: [
      layer("screen", null, [0, 0, 300, 200], [255, 255, 255], { kind: "frame", paint: { kind: "none" }, export_settings: undefined }),
      layer("icons/Close", "screen", [10, 10, 20, 20], [200, 20, 30], { export_settings: [{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }] }),
      layer("shadowed", "screen", [60, 10, 40, 40], [0, 160, 0], { surface: { shadows: [shadow] } }),
      // Right of the area, inside the room its shadow adds.
      layer("neighbour", "screen", [112, 10, 20, 20], [0, 0, 255], { export_settings: [{ format: "jpg" }] }),
      layer("Secret", "screen", [10, 100, 20, 20], [1, 2, 3], { semantic_role: "private", export_settings: [{}] }),
      layer("Draft", "screen", [40, 100, 20, 20], [4, 5, 6], { visible: false, export_settings: [{}] }),
    ],
    areas: [{ id: id("card"), name: "Card", rect: { x: 50, y: 0, width: 60, height: 60 }, export_settings: [{}] }],
    components: [],
  };
  stored.nodes[0]!.children = stored.nodes.slice(1).map((node) => node.id);
  change?.(stored);
  const file = path.join(dir, "design.json");
  fs.writeFileSync(file, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: ["export.settings.1"],
      created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: [id("screen")], export_areas: stored.areas, nodes: stored.nodes }],
    },
    tokens: [],
    components: stored.components,
  }));
  return file;
}

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const code = await main(["export-all", ...args]);
  return { code, out: lines.join("\n") };
}
const pixelOf = (bytes: Uint8Array, x: number, y: number) => {
  const { width, rgba } = decodePng(Buffer.from(bytes));
  return Array.from(rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
};

describe("layouthero export-all", () => {
  it("writes every row into a new ZIP, folders from slashes, and says which file is missing", async () => {
    const out = path.join(dir, "out.zip");
    const result = await run(design(), "--out", out);
    expect(result).toMatchObject({ code: 2 });
    expect(result.out).toContain("missing: Draft.png (Draft): The layer is hidden.");
    const files = readZip(new Uint8Array(fs.readFileSync(out)));
    // The private layer stays out, as from a picture of the command line.
    expect(files.map((file) => file.path)).toEqual(["icons/Close.png", "icons/Close@2x.png", "neighbour.jpg", "Card.png"]);
    expect(decodePng(Buffer.from(files[1]!.bytes))).toMatchObject({ width: 40, height: 40 });
    expect(result.out).toContain("Secret");
    expect(result.out).toContain("--include-private");
  });

  it("writes the private layers too when asked to", async () => {
    const out = path.join(dir, "out.zip");
    await run(design(), "--out", out, "--include-private");
    expect(readZip(new Uint8Array(fs.readFileSync(out))).map((file) => file.path)).toContain("Secret.png");
  });

  it("shows in the room a shadow adds to an area nothing that the area does not reach", async () => {
    const out = path.join(dir, "out");
    await run(design(), "--out", out, "--only", "Card");
    const bytes = new Uint8Array(fs.readFileSync(path.join(out, "Card.png")));
    // The shadow of the layer in the area grows the picture to the right, to where the neighbour lies.
    expect(decodePng(Buffer.from(bytes)).width).toBeGreaterThan(60);
    const width = decodePng(Buffer.from(bytes)).width;
    for (let x = 60; x < width; x += 1) expect(pixelOf(bytes, x, 20)).not.toEqual([0, 0, 255, 255]);
  });

  it("writes into a folder and never over a file that is there", async () => {
    const out = path.join(dir, "out");
    fs.mkdirSync(path.join(out, "icons"), { recursive: true });
    fs.writeFileSync(path.join(out, "icons/Close@2x.png"), "mine");
    const refused = await run(design(), "--out", out);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("already exists");
    expect(fs.readdirSync(out, { recursive: true }).sort()).toEqual(["icons", "icons/Close@2x.png"]);
    expect(fs.readFileSync(path.join(out, "icons/Close@2x.png"), "utf8")).toBe("mine");
    const fresh = path.join(dir, "fresh");
    expect((await run(design(), "--out", fresh, "--only", "icons/Close")).code).toBe(0);
    expect(fs.readdirSync(path.join(fresh, "icons")).sort()).toEqual(["Close.png", "Close@2x.png"]);
  });

  it("does not write through a link out of the folder", async () => {
    const out = path.join(dir, "out");
    const elsewhere = path.join(dir, "elsewhere");
    fs.mkdirSync(out);
    fs.mkdirSync(elsewhere);
    fs.symlinkSync(elsewhere, path.join(out, "icons"));
    const result = await run(design(), "--out", out, "--only", "icons/Close");
    expect(result.code).toBe(1);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  it("refuses a design with no rows", async () => {
    const source = design((stored) => {
      for (const node of stored.nodes) delete (node as { export_settings?: unknown }).export_settings;
      stored.areas = [];
    });
    const result = await run(source, "--out", path.join(dir, "out.zip"));
    expect(result.code).toBe(1);
    expect(result.out).toContain("has export rows");
  });
});

describe("MCP export_all", () => {
  const call = async (args: Record<string, unknown>, source = design()) => {
    const { server, close } = await buildMcpServeServer(source);
    try {
      await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
      return JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_all", arguments: args } })))!);
    } finally {
      close();
    }
  };

  it("answers with a ZIP that holds no hidden or private layer and does not name one", async () => {
    const answer = await call({});
    const text = JSON.stringify(answer);
    expect(text).not.toContain("Secret");
    expect(text).not.toContain("Draft");
    const resource = answer.result.content.find((item: { type: string }) => item.type === "resource").resource;
    expect(resource.mimeType).toBe("application/zip");
    const files = readZip(new Uint8Array(Buffer.from(resource.blob, "base64")));
    expect(files.map((file) => file.path)).toEqual(["icons/Close.png", "icons/Close@2x.png", "neighbour.jpg", "Card.png"]);
  });

  const tool = async (name: string, args: Record<string, unknown>, source: string) => {
    const { server, close } = await buildMcpServeServer(source);
    try {
      await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
      const answer = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
      const content = answer.result.content as { data?: string; resource?: { blob: string } }[];
      return Buffer.from(content.map((item) => item.data ?? item.resource?.blob).find((item) => item !== undefined)!, "base64");
    } finally {
      close();
    }
  };

  it("draws a private layer inside an exported one as export_picture does: a grey box", async () => {
    const source = design((stored) => {
      const card = layer("Panel", "screen", [150, 100, 60, 60], [255, 255, 255], { kind: "frame", export_settings: [{}] });
      const note = layer("Kowalski note", "Panel", [10, 10, 20, 20], [250, 0, 250], { semantic_role: "private", export_settings: [{}] });
      card.children = [note.id];
      stored.nodes.push(card, note);
      stored.nodes[0]!.children.push(card.id);
    });
    const files = readZip(new Uint8Array(await tool("export_all", { only: ["Panel"] }, source)));
    expect(files.map((file) => file.path)).toEqual(["Panel.png"]);
    const alone = await tool("export_picture", { layers: ["Panel"] }, source);
    expect(Buffer.from(files[0]!.bytes).equals(alone)).toBe(true);
    expect(pixelOf(files[0]!.bytes, 15, 15)).not.toEqual([250, 0, 250, 255]);
    expect(pixelOf(files[0]!.bytes, 15, 15)).not.toEqual([255, 255, 255, 255]);
  });

  it("lists the files without giving them", async () => {
    const answer = await call({ list_only: true, only: ["icons/Close"] });
    expect(answer.result.content).toHaveLength(1);
    const listed = JSON.parse(answer.result.content[0].text);
    expect(JSON.stringify(listed)).toContain("icons/Close@2x.png");
    expect(JSON.stringify(listed)).not.toContain("neighbour");
  });

  it("draws no private layer of a component, whatever an instance overrides, and names no private instance", async () => {
    const source = design((stored) => {
      const root = layer("badge-root", null, [0, 0, 40, 40], [255, 255, 255], { kind: "frame", export_settings: [{}] });
      const note = layer("badge-note", "badge-root", [5, 5, 10, 10], [250, 0, 250], { semantic_role: "private" });
      root.children = [note.id];
      stored.components.push({ id: id("badge"), name: "badge", root_node_id: root.id, overrides_whitelist: ["badge-note.opacity"], nodes: [root, note] });
      const use = (name: string, x: number, extra: Record<string, unknown>) =>
        layer(name, "screen", [x, 140, 40, 40], [0, 0, 0], { kind: "instance", paint: { kind: "none" }, component_ref: id("badge"), ...extra });
      const added = [use("open", 10, { overrides: { "badge-note.opacity": 1 } }), use("Kowalski", 60, { semantic_role: "private" })];
      stored.nodes.push(...added);
      stored.nodes[0]!.children.push(...added.map((node) => node.id));
    });
    const answer = await call({}, source);
    expect(JSON.stringify(answer)).not.toContain("Kowalski");
    const resource = answer.result.content.find((item: { type: string }) => item.type === "resource").resource;
    const files = readZip(new Uint8Array(Buffer.from(resource.blob, "base64")));
    const picture = files.find((file) => file.path === "open.png")!;
    // A grey box where the private layer is, never its own color.
    expect(pixelOf(picture.bytes, 10, 10)).not.toEqual([250, 0, 250, 255]);
  });
});
