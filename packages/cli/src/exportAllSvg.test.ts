// V5-F14: SVG rows in `export-all` and MCP `export_all`, with the real engine: the text and pictures of private,
// confidential and hidden layers, and of what does not reach into an area, are nowhere in the file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION } from "@layouthero/core";
import { readZip } from "@layouthero/export";
import { buildMcpServeServer, main } from "./index";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-export-svg-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
const node = (kind: string, name: string, parent: string | null, [x, y, width, height]: number[], extra: Record<string, unknown> = {}) => ({
  id: id(name), kind, name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x, y, width, height, rotation: 0 },
  ...extra,
});
const words = (name: string, parent: string, box: number[], characters: string, extra: Record<string, unknown> = {}) =>
  node("text", name, parent, box, { text: { characters, font_id: "inter-regular-4.0", font_size: 14, line_height: 1.2 }, ...extra });

/** A card with a text of each kind, and an area with rows that leaves one text outside. */
function design(without: readonly string[] = []): string {
  const all = [
    node("frame", "Card", null, [0, 0, 400, 200], { export_settings: [{ format: "svg" }] }),
    words("shown", "Card", [10, 10, 120, 20], "SHOWN"),
    words("private", "Card", [10, 40, 120, 20], "QQPRIVATE", { semantic_role: "private" }),
    words("confidential", "Card", [10, 70, 120, 20], "QQCONFIDENTIAL", { semantic_role: "confidential" }),
    words("hidden", "Card", [10, 100, 120, 20], "QQHIDDEN", { visible: false }),
    words("far", "Card", [250, 150, 120, 20], "QQFAR"),
  ];
  const nodes = all.filter((item) => !without.includes(item.id.value));
  nodes[0]!.children = nodes.slice(1).map((item) => item.id);
  const file = path.join(dir, `design-${without.length}.json`);
  fs.writeFileSync(file, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: ["export.settings.1"],
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: [id("Card")], export_areas: [{ id: id("corner"), name: "Corner", rect: { x: 0, y: 0, width: 160, height: 130 }, export_settings: [{ format: "svg" }] }], nodes }],
    },
    tokens: [],
    components: [],
  }));
  return file;
}

async function exported(without: readonly string[] = []): Promise<Map<string, string>> {
  const out = path.join(dir, `out-${without.length}.zip`);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  await main(["export-all", design(without), "--out", out]);
  return new Map(readZip(new Uint8Array(fs.readFileSync(out))).map((file) => [file.path, new TextDecoder().decode(file.bytes)]));
}

async function byAgent(without: readonly string[] = []): Promise<Map<string, string>> {
  const { server, close } = await buildMcpServeServer(design(without));
  try {
    await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
    const reply = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_all", arguments: {} } })))!);
    const content = reply.result.content as { type: string; data?: string; resource?: { blob: string } }[];
    const data = content.map((item) => item.data ?? item.resource?.blob).find((item) => item !== undefined)!;
    return new Map(readZip(new Uint8Array(Buffer.from(data, "base64"))).map((file) => [file.path, new TextDecoder().decode(file.bytes)]));
  } finally {
    close();
  }
}

const HIDDEN = ["hidden"];
const WITHHELD = ["private", "confidential", "hidden"];

describe("SVG rows of Export all", () => {
  it("writes for a person the same files as a design without the hidden layer", async () => {
    const files = await exported();
    expect([...files.keys()].sort()).toEqual(["Card.svg", "Corner.svg"]);
    expect(files).toEqual(await exported(HIDDEN));
  });

  it("puts nothing of a layer outside an area into its SVG", async () => {
    expect((await exported()).get("Corner.svg")).toBe((await exported(["far"])).get("Corner.svg"));
  });

  it("gives an agent no word of a private, confidential or hidden layer, only the grey boxes of export_picture", async () => {
    const files = await byAgent();
    expect([...files.keys()].sort()).toEqual(["Card.svg", "Corner.svg"]);
    for (const text of files.values()) for (const word of ["QQPRIVATE", "QQCONFIDENTIAL", "QQHIDDEN", ">private<", "id=\"private\""]) expect(text).not.toContain(word);
    // Without the hidden layer nothing changes; the private ones are boxes where they stood.
    expect(files).toEqual(await byAgent(HIDDEN));
    expect(files.get("Card.svg")).not.toBe((await byAgent(WITHHELD)).get("Card.svg"));
    // The check is of the file and not only of the pixels: a person's file does differ.
    expect((await exported()).get("Card.svg")).not.toBe(files.get("Card.svg"));
  });
});
