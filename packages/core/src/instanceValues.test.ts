// 0.3.6: places that look inside an instance's values: a picture, a token and a style in one set of
// values, flat and nested. The Rust mirrors hold the same cases where a mirror exists.
import { describe, expect, it } from "vitest";
import type { FillLayer } from "./surface";
import {
  DocumentStore,
  PINNED_FONT_ID,
  decodeArchiveBytes,
  instanceValueUses,
  lookValueUses,
  packArchive,
  parseId,
  resolveInstance,
  sha256HexSync,
  tokenUsage,
  type Document,
  type Node,
} from "./index";
import { dropTokenReferences } from "./hiddenByTokens";

const fill = (id: string, color: Record<string, unknown>): FillLayer => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", ...color } as FillLayer["paint"] });

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
    ...extra,
  };
}

const TOKEN = { id: parseId("brand"), name: "Brand", kind: { kind: "color" as const }, value: "#aa0000", alias: null };

function makeDocument(overrides: Record<string, unknown>): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId("inst")], nodes: [node("inst", "instance", null, { component_ref: parseId("card"), overrides })] }],
    },
    tokens: [TOKEN],
    components: [{
      id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
      nodes: [
        node("card-root", "frame", null, { children: [parseId("box"), parseId("pic")] }),
        node("box", "rect", "card-root"),
        node("pic", "image", "card-root", { asset_ref: "pic-0" }),
      ],
      overrides_whitelist: ["box.paint", "pic.paint"],
    }],
    styles: [{ id: parseId("look"), name: "Look", kind: "appearance" as const, fills: [fill("sf", { color: { r: 9, g: 9, b: 9, a: 255 } })] }],
  };
}

const OWN_LOOK: Record<string, unknown> = {
  "box.surface.fills": [fill("own", { color_token: "brand" })],
  "pic.asset_ref": "pic-1",
  "box.style": "look",
};

describe("instanceValueUses", () => {
  it("reads a picture, a token and a style in one set of values, nested included", () => {
    expect(instanceValueUses({ ...OWN_LOOK, "inner/box.surface.fills": [fill("n", { color_token: "brand" })] })).toEqual({
      tokens: ["brand"], assets: ["pic-1"], styles: ["look"],
    });
    expect(instanceValueUses({ "box.paint": { kind: "solid", color_token: "brand" } }).tokens).toEqual(["brand"]);
  });

  it("lookValueUses stays on the look keys, so old files keep their dependencies", () => {
    expect(lookValueUses({ "token_bindings.fill": { token_id: "brand" }, ...OWN_LOOK })).toEqual({
      tokens: ["brand"], assets: ["pic-1"], styles: ["look"],
    });
    expect(lookValueUses({ "token_bindings.fill": { token_id: "brand" } })).toEqual({ tokens: [], assets: [], styles: [] });
  });
});

describe("places that look inside values", () => {
  it("token usage names the instance, and deleting the token is refused", () => {
    const store = new DocumentStore({ document: makeDocument(OWN_LOOK) });
    expect(tokenUsage(store.getDocument(), parseId("brand")).node_bindings.map((ref) => [ref.node_id.value, ref.override_key])).toContainEqual(["inst", "box.surface.fills"]);
    const refused = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteToken", id: parseId("brand") }] });
    expect(refused.ok ? "applied" : [refused.error.code, (refused.error.details as { layers: string[] }).layers]).toEqual(["TOKEN_IN_USE", ["inst"]]);
  });

  it("dropping a token's references takes a look value with it", () => {
    const inst = node("inst", "instance", null, { overrides: OWN_LOOK });
    expect(dropTokenReferences(inst, (id) => id === "brand")).toBe(1);
    // The fill stays, with its color; only the token reference goes.
    expect(inst.overrides).toEqual({
      "box.surface.fills": [{ id: "own", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid" } }],
      "pic.asset_ref": "pic-1",
      "box.style": "look",
    });
  });

  it("detaching a style named by a value keeps the look as covered values", () => {
    const doc = makeDocument({ "box.style": "look" });
    // The component's layer has its own fill, which the style covers: it must not come back.
    doc.components[0]!.nodes[1]!.surface = { fills: [fill("own", { color: { r: 1, g: 2, b: 3, a: 255 } })] };
    const store = new DocumentStore({ document: doc });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteStyle", id: parseId("look"), detach: true }] });
    expect(result.ok ? "" : result.error.message).toBe("");
    const overrides = store.getDocument().manifest.pages[0]!.nodes[0]!.overrides;
    expect(overrides).not.toHaveProperty("box.style");
    expect(overrides["box.surface.fills"]).toEqual([{ id: "sf", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 9, g: 9, b: 9, a: 255 } } }]);
  });

  it("detaching writes an empty list for a field the style does not have but the layer does", () => {
    const doc = makeDocument({ "box.style": "look", "box.surface.strokes": [] });
    const store = new DocumentStore({ document: doc });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteStyle", id: parseId("look"), detach: true }] });
    expect(result.ok ? "" : result.error.message).toBe("");
    const overrides = store.getDocument().manifest.pages[0]!.nodes[0]!.overrides;
    expect(overrides["box.surface.strokes"]).toEqual([]);
  });

  it("deleting a style named by a value is refused; detaching takes the value", () => {
    const store = new DocumentStore({ document: makeDocument(OWN_LOOK) });
    const refused = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteStyle", id: parseId("look") }] });
    expect(refused.ok ? "applied" : refused.error.code).toBe("STYLE_IN_USE");
    const detached = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteStyle", id: parseId("look"), detach: true }] });
    expect(detached.ok ? "" : detached.error.message).toBe("");
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.overrides).not.toHaveProperty("box.style");
  });

  it("archive dependencies list the picture and the token of a look value", async () => {
    const bytes = { "pic-0": new Uint8Array([1]), "pic-1": new Uint8Array([2]) };
    const hashes = Object.fromEntries(Object.entries(bytes).map(([name, data]) => [name, sha256HexSync(data)]));
    const picture = (hash: string) => ({ sha256: hash, mime_type: "image/png", byte_size: 1, dimensions: { width: 1, height: 1 } });
    const doc = makeDocument(OWN_LOOK);
    const inst = doc.manifest.pages[0]!.nodes[0]!;
    inst.overrides["pic.asset_ref"] = hashes["pic-1"];
    doc.components[0]!.nodes[2]!.asset_ref = hashes["pic-0"];
    const packed = await packArchive({
      document: doc,
      assets: Object.fromEntries(Object.entries(hashes).map(([name, hash]) => [hash, (bytes as Record<string, Uint8Array>)[name]!])),
      manifest: { assets: Object.fromEntries(Object.values(hashes).map((hash) => [hash, picture(hash)])) },
    });
    expect(packed.errors).toEqual([]);
    const decoded = decodeArchiveBytes(packed.bytes!);
    const manifest = JSON.parse(new TextDecoder().decode(decoded.entries.find((entry) => entry.name === "manifest.json")!.data)) as { dependencies: { assets: string[]; tokens: string[] } };
    expect(manifest.dependencies.assets).toContain(hashes["pic-1"]);
    expect(manifest.dependencies.tokens).toContain("brand");
    const opened = await import("./index").then(({ unpackArchiveBytes }) => unpackArchiveBytes(packed.bytes!));
    expect(opened.ok ? "" : opened.errors.join("; ")).toBe("");
    expect(opened.archive?.document).toEqual(doc);
  });
});

describe("corners in a style named by a value", () => {
  // A copy holds one `radius` for a layer. A `surface.corners` value of its own is read by nothing.
  const rounded = (smooth: number) => ({ radii: [8, 8, 8, 8] as [number, number, number, number], smooth, proportion_lock: true });
  const detach = (doc: Document) => {
    const store = new DocumentStore({ document: doc });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteStyle", id: parseId("look"), detach: true }] });
    expect(result.ok ? "" : result.error.message).toBe("");
    const after = store.getDocument();
    const instance = after.manifest.pages[0]!.nodes[0]!;
    const resolved = resolveInstance(after, instance);
    expect(resolved.diagnostics).toEqual([]);
    return { overrides: instance.overrides, box: resolved.resolved_nodes.find((item) => item.template_node_id.value === "box")! };
  };

  it("detaching writes the style's corners as the one radius a copy holds", () => {
    const doc = makeDocument({ "box.style": "look" });
    doc.styles![0]!.corners = rounded(0);
    const { overrides } = detach(doc);
    expect(overrides["box.radius"]).toBe(8);
    expect(Object.keys(overrides)).not.toContain("box.surface.corners");
  });

  it("detaching writes no corners that a copy cannot hold", () => {
    const doc = makeDocument({ "box.style": "look" });
    doc.styles![0]!.corners = rounded(0.5);
    expect(Object.keys(detach(doc).overrides).filter((key) => /radius|corners/.test(key))).toEqual([]);
  });

  it.each([0, 0.5])("detaching keeps the layer's own corners (smoothing %s) under a style that has none", (smooth) => {
    const doc = makeDocument({ "box.style": "look" });
    doc.components[0]!.nodes[1]!.surface = { corners: rounded(smooth) };
    const { overrides, box } = detach(doc);
    expect(Object.keys(overrides).filter((key) => /radius|corners/.test(key))).toEqual([]);
    expect(box.node.surface?.corners).toEqual(rounded(smooth));
  });
});
