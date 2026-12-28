// V5-F14: `export-assets` and MCP `export_assets`, with the real engine: the files of the rows as Export all writes
// them, the icons, the stored pictures without their place, and nothing of a hidden, private or confidential layer.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION, fromJson, packArchive } from "@layouthero/core";
import { crc32, readZip } from "@layouthero/export";
import { buildMcpServeServer, main } from "./index";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
const printed: string[] = [];
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-export-assets-"));
  printed.length = 0;
  vi.spyOn(console, "log").mockImplementation((line) => void printed.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void printed.push(String(line)));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const chunk = (kind: string, body: Uint8Array): Buffer => {
  const typed = Buffer.concat([Buffer.from(kind, "latin1"), body]);
  const out = Buffer.alloc(typed.length + 8);
  out.writeUInt32BE(body.length, 0);
  typed.copy(out, 4);
  out.writeUInt32BE(crc32(typed), typed.length + 4);
  return out;
};
/** A PNG of one colour; `words` stand beside the pixels, where a camera or a program writes. */
function png(colour: number, words = ""): Buffer {
  const header = Buffer.from([0, 0, 0, 4, 0, 0, 0, 3, 8, 2, 0, 0, 0]);
  const rows = Buffer.concat([0, 1, 2].map(() => Buffer.from([0, ...Array(12).fill(colour)])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), ...(words ? [chunk("tEXt", Buffer.from(`Comment\0${words}`))] : []), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

const PHOTO = png(100, "QQPLACE");
const SECRET = png(200);

const id = (value: string) => ({ value });
const node = (kind: string, name: string, parent: string | null, [x, y, width, height]: number[], extra: Record<string, unknown> = {}) => ({
  id: id(name), kind, name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x, y, width, height, rotation: 0 },
  ...extra,
});

const WITHHELD = ["hidden", "secret"];

/** A card with rows, an icon, a photo, and a hidden and a private picture layer. */
async function design(without: readonly string[] = []): Promise<string> {
  const all = [
    node("rect", "card", null, [0, 0, 40, 20], { export_settings: [{}, { format: "svg" }] }),
    node("frame", "close", null, [50, 0, 24, 24], { paint: { kind: "none" } }),
    node("rect", "bar", "close", [2, 10, 20, 4]),
    node("image", "photo", null, [0, 40, 40, 30], { asset_ref: sha(PHOTO), paint: { kind: "none" } }),
    node("image", "secret", null, [50, 40, 40, 30], { asset_ref: sha(SECRET), semantic_role: "private", paint: { kind: "none" } }),
    node("image", "hidden", null, [100, 40, 40, 30], { asset_ref: sha(SECRET), visible: false, paint: { kind: "none" }, export_settings: [{}] }),
  ];
  const nodes = all.filter((item) => !without.includes(item.id.value));
  nodes.find((item) => item.id.value === "close")!.children = [id("bar")];
  const used = [PHOTO, SECRET].filter((bytes) => nodes.some((item) => item.asset_ref === sha(bytes)));
  const json = JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop", required_features: ["export.settings.1"],
      created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: id("home"), name: "Home", ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id), nodes }],
    },
    tokens: [],
    components: [],
  });
  const packed = await packArchive({
    document: fromJson(json),
    assets: Object.fromEntries(used.map((bytes) => [sha(bytes), new Uint8Array(bytes)])),
    manifest: { assets: Object.fromEntries(used.map((bytes) => [sha(bytes), { sha256: sha(bytes), mime_type: "image/png", byte_size: bytes.length, dimensions: { width: 4, height: 3 } }])) },
  } as never);
  if (!packed.ok) throw new Error(packed.errors.join("; "));
  const file = path.join(dir, `design-${without.length}.lhproj`);
  fs.writeFileSync(file, packed.bytes!);
  return file;
}

async function zipped(command: string, args: string[] = [], without: readonly string[] = []): Promise<Map<string, Buffer>> {
  const out = path.join(dir, `${command}-${without.length}-${args.length}.zip`);
  await main([command, await design(without), "--out", out, ...args]);
  expect(fs.existsSync(out), printed.join("\n")).toBe(true);
  return new Map(readZip(new Uint8Array(fs.readFileSync(out))).map((file) => [file.path, Buffer.from(file.bytes)]));
}

async function agent(args: Record<string, unknown>): Promise<{ content: { type: string; text?: string; data?: string; resource?: { blob: string } }[] }> {
  const { server, close } = await buildMcpServeServer(await design());
  try {
    await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
    const reply = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "export_assets", arguments: args } })))!);
    return reply.result;
  } finally {
    close();
  }
}

const PATHS = ["card.png", "card.svg", "icons/close.svg", "manifest.json", "pictures/photo.png"];

describe("export-assets", () => {
  it("writes the files of the rows as Export all does, the icons, the pictures and their list", async () => {
    const files = await zipped("export-assets");
    expect([...files.keys()].sort()).toEqual(PATHS);
    const rows = await zipped("export-all");
    for (const name of ["card.png", "card.svg"]) expect(files.get(name)).toEqual(rows.get(name));
    expect(files.get("icons/close.svg")!.toString()).toContain("<svg");
    const manifest = JSON.parse(files.get("manifest.json")!.toString());
    expect(manifest.version).toBe(1);
    expect(manifest.missing).toEqual([]);
    expect(manifest.files.map((file: { path: string }) => file.path).sort()).toEqual(PATHS.filter((name) => name !== "manifest.json"));
    expect(manifest.files.find((file: { path: string }) => file.path === "pictures/photo.png")).toEqual({ path: "pictures/photo.png", kind: "picture", name: "photo", page: "Home", width: 4, height: 3, bytes: files.get("pictures/photo.png")!.length });
  });

  it("takes the words beside the pixels off a picture, whatever is asked", async () => {
    const files = await zipped("export-assets");
    expect(files.get("pictures/photo.png")).toEqual(png(100));
    expect([...files.values()].some((bytes) => bytes.includes("QQPLACE"))).toBe(false);
    // The switch of an earlier build changes nothing.
    expect((await zipped("export-assets", ["--keep-photo-data"])).get("pictures/photo.png")).toEqual(png(100));
  });

  it("gives the same files as a design that never had the hidden and private layers", async () => {
    expect(await zipped("export-assets")).toEqual(await zipped("export-assets", [], WITHHELD));
  });

  it("says which private layers it left out, and writes them when asked to", async () => {
    await zipped("export-assets");
    expect(printed.join("\n")).toContain("left out, marked private or confidential: secret. Add --include-private to write them.");
    printed.length = 0;
    const files = await zipped("export-assets", ["--include-private"]);
    expect(files.get("pictures/secret.png")).toEqual(SECRET);
    expect(files.has("pictures/hidden.png")).toBe(false);
    expect(printed.join("\n")).not.toContain("left out");
  });

  it("takes only what is named, and names what it does not know", async () => {
    expect([...(await zipped("export-assets", ["--only", "close"])).keys()].sort()).toEqual(["icons/close.svg", "manifest.json"]);
    await main(["export-assets", await design(), "--out", path.join(dir, "none.zip"), "--only", "secret"]);
    expect(printed.join("\n")).toContain("no asset is named secret");
  });

  it("writes into a folder and never over a file that is there", async () => {
    const out = path.join(dir, "folder");
    await main(["export-assets", await design(), "--out", out]);
    expect(fs.readFileSync(path.join(out, "pictures/photo.png"))).toEqual(png(100));
    fs.writeFileSync(path.join(out, "manifest.json"), "mine");
    fs.rmSync(path.join(out, "card.png"));
    await main(["export-assets", await design(), "--out", out]);
    expect(printed.join("\n")).toContain("already exists");
    expect(fs.existsSync(path.join(out, "card.png"))).toBe(false);
    expect(fs.readFileSync(path.join(out, "manifest.json"), "utf8")).toBe("mine");
  });
});

describe("export_assets for an agent", () => {
  it("answers with the files of the command line", async () => {
    const data = (await agent({})).content.map((item) => item.data ?? item.resource?.blob).find((item) => item !== undefined)!;
    const files = new Map(readZip(new Uint8Array(Buffer.from(data, "base64"))).map((file) => [file.path, Buffer.from(file.bytes)]));
    expect(files).toEqual(await zipped("export-assets"));
  });

  it("lists without writing a ZIP, and nothing of what is withheld", async () => {
    const result = await agent({ list_only: true });
    const text = result.content.map((item) => item.text ?? "").join("");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("hidden");
    const listed = JSON.parse(result.content[0]!.text!);
    expect(listed.assets.map((item: { key: string }) => item.key)).toEqual(["layer:card", "icon:close", `picture:${sha(PHOTO)}`]);
    expect(listed.files.map((file: { path: string }) => file.path)).toEqual(PATHS.filter((name) => name !== "manifest.json"));
  });
});
