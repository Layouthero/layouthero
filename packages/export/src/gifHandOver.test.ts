// "Assets" hands a moving picture over as itself, a .gif, and says that it moves.
import { describe, expect, it } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import { handOver, handOverManifest, planHandOver, assetExtensions } from "./index";

const frame = (index: number): number[] => {
  const codes: Array<[number, number]> = [[4, 3], [index, 3], [index, 3], [5, 4]];
  const bits: number[] = [];
  for (const [code, width] of codes) for (let at = 0; at < width; at += 1) bits.push((code >> at) & 1);
  const bytes: number[] = [];
  for (let at = 0; at < bits.length; at += 8) {
    let byte = 0;
    for (let bit = 0; bit < 8 && at + bit < bits.length; bit += 1) byte |= bits[at + bit]! << bit;
    bytes.push(byte);
  }
  return [2, bytes.length, ...bytes, 0];
};
const GIF = new Uint8Array([
  ... "GIF89a".split("").map((char) => char.charCodeAt(0)), 2, 0, 1, 0, 0xf1, 0, 0,
  255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255,
  ...[0, 1].flatMap((index) => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, ...frame(index)]),
  0x3b,
]);
const HASH = "c".repeat(64);

function documentOf(): Document {
  const node = {
    id: parseId("pic"), kind: "image", name: "Pic", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 2, height: 1, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000], paint: { kind: "none" }, asset_ref: HASH,
    component_ref: null, overrides: {}, semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-20T00:00:00Z", updated_at: "2026-12-20T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Page", nodes: [node], ordered_root_ids: [node.id] }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

describe("a moving picture handed over", () => {
  it("goes as a .gif, with its frames, and the manifest says it moves", async () => {
    const document = documentOf();
    const assets = { [HASH]: GIF };
    const planned = planHandOver(document, { extensionOf: assetExtensions(assets) });
    expect(planned.files).toHaveLength(1);
    expect(planned.files[0]!.path).toBe("pictures/Pic.gif");
    const written = new Map<string, Uint8Array>();
    const result = await handOver(
      { document: planned.document, files: planned.files, assets, renderer: undefined as never, imageProblem: () => null },
      { write: (path, bytes) => void written.set(path, bytes) },
    );
    if (!result.ok) throw new Error(result.message);
    expect(written.get("pictures/Pic.gif")).toEqual(GIF);
    expect(result.files[0]).toMatchObject({ path: "pictures/Pic.gif", animated: true });
    const manifest = JSON.parse(new TextDecoder().decode(handOverManifest(result.files, result.missing)));
    expect(manifest.files[0]).toMatchObject({ path: "pictures/Pic.gif", animated: true });
  });
});
