// P1-B-13: the commands read the .lhproj file the app downloads, and `mcp serve` saves it as one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMAT_VERSION, encodeArchiveBytes, packArchive, packArchiveSync, parseId, sha256HexSync, unpackArchiveBytes, type AssetManifest } from "@layouthero/core";
import { ApprovalChannel, runApprovals } from "./approvals";
import { DocumentFile } from "./documentFile";
import { buildMcpServeServer, main } from "./index";
import { encodePng } from "./png";

const PICTURE = encodePng({ width: 8, height: 6, rgba: new Uint8Array(8 * 6 * 4).fill(200) });
const HASH = sha256HexSync(PICTURE);
const node = (id: string, extra: object = {}) => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const makeDoc = () => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
    title: "Shop", created_at: "2026-12-22T00:00:00Z", updated_at: "2026-12-22T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Home", nodes: [node("photo", { kind: "image", asset_ref: HASH })], ordered_root_ids: [parseId("photo")] }],
    active_branch: null, revision: 4,
  },
  tokens: [], components: [],
});
const manifest: AssetManifest = { assets: { [HASH]: { sha256: HASH, mime_type: "image/png", byte_size: PICTURE.byteLength, dimensions: { width: 8, height: 6 } } } };
const brief = { schema: "layouthero-brief-unknown-to-the-cli", goal: "keep me" };

let dir: string;
let file: string;
let out: string[];
let errors: string[];
beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-design-")));
  file = path.join(dir, "Shop.lhproj");
  const packed = await packArchive({ document: makeDoc(), assets: { [HASH]: PICTURE }, manifest, brief });
  fs.writeFileSync(file, packed.bytes!);
  out = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void errors.push(String(line)));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const inspect = async (target: string) => {
  out.length = errors.length = 0;
  const code = await main(["inspect", target]);
  return { code, shown: out.length ? JSON.parse(out.join("\n")) : null, error: errors.join("\n") };
};

describe("designs as files", () => {
  it("inspect reads an archive and a JSON document alike", async () => {
    const json = path.join(dir, "doc.json");
    fs.writeFileSync(json, JSON.stringify(makeDoc()));
    const renamed = path.join(dir, "copy.zip");
    fs.copyFileSync(file, renamed);
    for (const target of [file, json, renamed]) {
      const { code, shown, error } = await inspect(target);
      expect(error, target).toBe("");
      expect(code).toBe(0);
      expect(shown).toMatchObject({ title: "Shop", revision: 4, pageCount: 1, tokenCount: 0, componentCount: 0 });
    }
  });

  it("inspect counts the sets of variants of a file that has them", async () => {
    const json = path.join(dir, "sets.json");
    const layer = node("button", { kind: "frame" });
    fs.writeFileSync(json, JSON.stringify({
      ...makeDoc(),
      components: [{ id: parseId("dark"), name: "Button/Dark", root_node_id: parseId("button"), nodes: [layer], overrides_whitelist: [] }],
      component_sets: [{ id: parseId("buttons"), name: "Button", axes: [{ name: "Tone", values: ["Dark"] }], members: [{ component_id: parseId("dark"), values: ["Dark"] }] }],
    }));
    const { shown, error } = await inspect(json);
    expect(error).toBe("");
    expect(shown).toMatchObject({ componentCount: 1, componentSetCount: 1 });
    expect((await inspect(file)).shown).not.toHaveProperty("componentSetCount");
  });

  it("inspect says which property of a set follows the width", async () => {
    const json = path.join(dir, "width.json");
    const layer = node("button", { kind: "frame" });
    fs.writeFileSync(json, JSON.stringify({
      ...makeDoc(),
      components: [{ id: parseId("dark"), name: "Button/Phone", root_node_id: parseId("button"), nodes: [layer], overrides_whitelist: [] }],
      component_sets: [{ id: parseId("buttons"), name: "Button", width_axis: "Size", axes: [{ name: "Size", values: ["Phone"] }], members: [{ component_id: parseId("dark"), values: ["Phone"] }] }],
    }));
    const { shown, error } = await inspect(json);
    expect(error).toBe("");
    expect(shown).toMatchObject({ componentSetWidth: [{ set: "Button", axis: "Size" }] });
    expect((await inspect(file)).shown).not.toHaveProperty("componentSetWidth");
  });

  it("inspect shows the states of a set that has them", async () => {
    const json = path.join(dir, "states.json");
    const layer = node("button", { kind: "frame" });
    fs.writeFileSync(json, JSON.stringify({
      ...makeDoc(),
      components: [{ id: parseId("dark"), name: "Button/Dark", root_node_id: parseId("button"), nodes: [layer], overrides_whitelist: [] }],
      component_sets: [{
        id: parseId("buttons"), name: "Button",
        axes: [{ name: "State", values: ["Dark", "Hover"], states: { hover: "Hover" } }],
        members: [{ component_id: parseId("dark"), values: ["Dark"] }],
      }],
    }));
    const { shown, error } = await inspect(json);
    expect(error).toBe("");
    expect(shown).toMatchObject({
      componentSetStates: [{ set: "Button", axis: "State", states: { hover: "Hover" } }],
    });
    expect((await inspect(file)).shown).not.toHaveProperty("componentSetStates");
  });

  it("a damaged, missing or newer file is refused with the reason, and stays as it is", async () => {
    const good = fs.readFileSync(file);
    const changedByte = Buffer.from(good);
    changedByte[good.length - 3]! ^= 0xff;
    const newer = makeDoc();
    Object.assign(newer.manifest, { format_version: 99 });
    const entry = (name: string, value: unknown) => ({ name, data: new TextEncoder().encode(JSON.stringify(value)) });
    const cases: Array<[string, Uint8Array | string, RegExp]> = [
      ["cut.lhproj", good.subarray(0, good.length - 40), /invalid .lhproj archive: .*[Tt]runcated/],
      ["changed.lhproj", changedByte, /invalid .lhproj archive: .*SHA-256/],
      ["text.lhproj", "not a project", /invalid .lhproj archive/],
      ["empty.lhproj", "", /invalid .lhproj archive: Archive is empty/],
      ["newer.lhproj", encodeArchiveBytes([entry("manifest.json", { archive_version: 99, assets: {} }), entry("document.json", makeDoc())]), /newer/i],
      ["newer.json", JSON.stringify(newer), /newer/i],
      ["broken.json", "{", /not a .lhproj archive and not a JSON document/],
    ];
    for (const [name, bytes, reason] of cases) {
      const target = path.join(dir, name);
      fs.writeFileSync(target, bytes);
      const seen = await inspect(target);
      expect(seen.code, name).toBe(1);
      expect(seen.error, name).toMatch(reason);
      errors.length = 0;
      expect(await main(["mcp", "serve", "--file", target]), name).toBe(1);
      expect(errors.join("\n"), name).toMatch(reason);
      expect(Buffer.from(bytes as string).equals(fs.readFileSync(target)), name).toBe(true);
    }
    const missing = path.join(dir, "missing.lhproj");
    expect(await inspect(missing)).toMatchObject({ code: 1, error: expect.stringContaining(`file not found: ${missing}`) });
    errors.length = 0;
    expect(await main(["mcp", "serve", "--file", missing])).toBe(1);
    expect(errors.join("\n")).toContain("file not found");
    expect(fs.existsSync(missing)).toBe(false);
  });

  it("the delivery bundle takes an archive", async () => {
    const target = path.join(dir, "bundle");
    expect(await main(["bundle", file, "--out", target]), errors.join("\n")).toBe(2); // no screenshots: partial
    expect(JSON.parse(fs.readFileSync(path.join(target, "manifest.json"), "utf-8")).revision).toBe(4);
    const inside = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(path.join(target, "archive.lhproj"))));
    expect(Object.keys(inside.archive!.assets)).toEqual([HASH]);
    expect(inside.archive!.brief).toEqual(brief);
  });

  it("an approved change is saved into the archive; images and the brief stay", async () => {
    const root = path.join(dir, "private");
    const served = await buildMcpServeServer(file, new ApprovalChannel(file, root));
    const call = async (name: string, args: object) => {
      const reply = JSON.parse((await served.server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })))!);
      return reply.error ? { error: reply.error.message as string } : JSON.parse(reply.result.content[0].text);
    };
    const apply = async (operation: object) => {
      const { proposal_id } = await call("propose", { operations: [operation] });
      await runApprovals({ action: "approve", proposalId: proposal_id, file }, { interactive: true, print: () => {}, ask: async (question) => /"(approve [0-9a-f]{6})"/.exec(question)![1]! }, root);
      return call("apply", { proposal_id, actor_id: "agent" });
    };
    try {
      expect(await apply({ kind: "UpdateNode", id: parseId("photo"), patch: { name: "Hero" } })).toMatchObject({ status: "applied", revision: 5 });
      const read = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(file)));
      expect(read.errors).toEqual([]);
      const document = read.archive!.document as ReturnType<typeof makeDoc>;
      expect([document.manifest.revision, document.manifest.pages[0]!.nodes[0]!.name]).toEqual([5, "Hero"]);
      expect(Buffer.from(read.archive!.assets[HASH]!).equals(Buffer.from(PICTURE))).toBe(true);
      expect(read.archive!.manifest.assets).toEqual(manifest.assets);
      expect(read.archive!.brief).toEqual(brief);

      // A picture the archive does not hold would make a file nobody can open.
      const before = fs.readFileSync(file);
      const lost = "0".repeat(64);
      // It is refused when it is proposed, so nobody is asked to approve it, and again by the file that saves.
      const refused = await call("propose", { operations: [{ kind: "CreateNode", page_id: parseId("page-1"), parent_id: null, index: 0, node: node("other", { kind: "image", asset_ref: lost }) }] });
      expect(refused.error).toMatch(/does not hold this picture/);
      const saver = new DocumentFile(file);
      const held = (await saver.load()) as unknown as ReturnType<typeof makeDoc>;
      held.manifest.pages[0]!.nodes.push(node("other", { kind: "image", asset_ref: lost }));
      held.manifest.pages[0]!.ordered_root_ids.push(parseId("other"));
      expect(() => saver.save(held as never)).toThrow(/ASSET_MISSING/);
      expect(fs.readFileSync(file).equals(before)).toBe(true);
      expect(served.store.getRevision()).toBe(5);
      expect(fs.readdirSync(dir).sort()).toEqual(["Shop.lhproj", "private"]);
    } finally {
      served.close();
    }
  });

  it("the one-step archive is the same as the app's", async () => {
    const options = { document: makeDoc(), assets: { [HASH]: PICTURE }, manifest, brief };
    expect(Buffer.from(packArchiveSync(options, sha256HexSync).bytes!).equals(Buffer.from((await packArchive(options)).bytes!))).toBe(true);
  });
});

describe("inspect and own size", () => {
  it("names the instances and component layers that size a side themselves", async () => {
    const { code, shown } = await inspect(path.resolve(import.meta.dirname, "../../core/src/__fixtures__/v41-own-size/own-size.lhproj"));
    expect(code).toBe(0);
    expect(shown.ownSizes).toEqual([{ instance: "own", ownSize: [true, false] }]);
    const layers = (shown.components as { layers: { id: string; ownSize?: boolean[] }[] }[]).flatMap((component) => component.layers);
    expect(layers.find((layer) => layer.id === "card-chip")?.ownSize).toEqual([true, false]);
    expect(layers.find((layer) => layer.id === "chip-root")).not.toHaveProperty("ownSize");
  });
});
