// 0.3.6: a copy takes along the picture, the token and the style an instance's values hold, and a
// paste where ids collide points the values at the copies.
import { describe, expect, it } from "vitest";
import type { FillLayer } from "./surface";
import { DocumentStore, PINNED_FONT_ID, planClipboardPaste, serializeClipboard, type Document, type Node } from "./index";

const fill = (id: string, color: Record<string, unknown>): FillLayer => ({ id, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", ...color } as FillLayer["paint"] });

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: { value: id } as Node["id"], kind, name: id, parent_id: parent ? { value: parent } : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "Hi", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
    ...extra,
  };
}

const document: Document = {
  manifest: {
    format_version: 1, document_id: { value: "doc" }, project_id: { value: "proj" }, title: "T",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: { value: "page" }, name: "Page", ordered_root_ids: [{ value: "inst" }], nodes: [
      node("inst", "instance", null, {
        component_ref: { value: "card" },
        overrides: {
          "box.surface.fills": [fill("own", { color_token: "brand" })],
          "pic.asset_ref": "pic-1",
          "box.style": "look",
        },
      }),
    ] }],
  },
  tokens: [{ id: { value: "brand" }, name: "Brand", kind: { kind: "color" }, value: "#aa0000", alias: null }],
  components: [{
    id: { value: "card" }, name: "Card", root_node_id: { value: "card-root" },
    nodes: [
      node("card-root", "frame", null, { children: [{ value: "box" }, { value: "pic" }] }),
      node("box", "rect", "card-root"),
      node("pic", "image", "card-root", { asset_ref: "pic-0" }),
    ],
    overrides_whitelist: ["box.paint", "pic.paint"],
  }],
  styles: [{ id: { value: "look" }, name: "Look", kind: "appearance", fills: [fill("sf", { color: { r: 9, g: 9, b: 9, a: 255 } })] }],
};

describe("clipboard: look values of an instance", () => {
  it("takes along the picture, the token and the style, and a paste points the values at the copies", () => {
    const manifest = {
      "pic-0": { sha256: "pic-0", mime_type: "image/png", byte_size: 1, dimensions: { width: 1, height: 1 } },
      "pic-1": { sha256: "pic-1", mime_type: "image/png", byte_size: 1, dimensions: { width: 1, height: 1 } },
    };
    const payload = serializeClipboard(document, "page", ["inst"], { assets: manifest });
    expect(Object.keys(payload.assets).sort()).toContain("pic-1");
    expect(payload.tokens?.map((token) => token.id.value)).toContain("brand");
    expect(payload.styles?.map((style) => style.id.value)).toContain("look");

    const target: Document = {
      manifest: {
        format_version: 1, document_id: { value: "target" }, project_id: { value: "target-proj" }, title: "Target",
        created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        pages: [{ id: { value: "page" }, name: "Page", ordered_root_ids: [], nodes: [] }],
      },
      tokens: [], components: [],
    };
    let counter = 0;
    const planned = planClipboardPaste({
      document: target,
      pageId: "page",
      payload,
      idFactory: () => ({ value: `copy-${counter++}` }),
      targetAssetHashes: ["pic-0", "pic-1"],
    });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations }).ok).toBe(true);
    const pasted = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === planned.id_map.inst)!;
    const fillsKey = Object.keys(pasted.overrides).find((key) => key.endsWith(".surface.fills"))!;
    const fills = pasted.overrides[fillsKey] as { paint: { color_token: string } }[];
    const tokenId = fills[0]!.paint.color_token;
    expect(store.getDocument().tokens.find((token) => token.id.value === tokenId)?.value).toBe("#aa0000");
    const styleKey = Object.keys(pasted.overrides).find((key) => key.endsWith(".style"))!;
    const styleId = pasted.overrides[styleKey];
    expect(store.getDocument().styles?.some((style) => style.id.value === styleId)).toBe(true);
    const assetKey = Object.keys(pasted.overrides).find((key) => key.endsWith(".asset_ref"))!;
    expect(pasted.overrides[assetKey]).toBe("pic-1");
  });
});
