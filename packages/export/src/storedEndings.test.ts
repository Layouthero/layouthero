// A stored picture is handed over as it is, so the ending of its file is the one of its bytes.
import { expect, it } from "vitest";
import { handOver, planHandOver, assetExtensions } from "./index";
import { parseId, type Document } from "@layouthero/core";

const HASH = "d".repeat(64);
const text = (value: string) => new TextEncoder().encode(value);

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

/** One black pixel. */
const PNG = Uint8Array.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63606060f80f0001040100bd2b9a2c0000000049454e44ae426082".match(/../g)!,
  (pair) => parseInt(pair, 16),
);

async function handedOver(assets: Record<string, Uint8Array>) {
  const planned = planHandOver(documentOf(), { extensionOf: assetExtensions(assets) });
  const written = new Map<string, Uint8Array>();
  const result = await handOver(
    { document: planned.document, files: planned.files, assets, renderer: undefined as never, imageProblem: () => null },
    { write: (path, file) => void written.set(path, file) },
  );
  if (!result.ok) throw new Error(result.message);
  return { result, written };
}

it("a stored SVG image is handed over as .svg, with the size it says and without what its program wrote", async () => {
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="4" height="4"/></svg>';
  const { result, written } = await handedOver({ [HASH]: text(`<?xml version="1.0"?>\n<!-- by Jan -->${drawing}`) });
  expect(result.missing).toEqual([]);
  expect(result.files[0]).toMatchObject({ path: "pictures/Pic.svg", width: 40, height: 20 });
  expect(new TextDecoder().decode(written.get("pictures/Pic.svg"))).toBe(`<?xml version="1.0"?>\n${drawing}`);
});

it("a stored PNG keeps its ending", async () => {
  const { result } = await handedOver({ [HASH]: PNG });
  expect(result.files.map((file) => file.path)).toEqual(["pictures/Pic.png"]);
});

it("a stored file nobody can read is named as missing", async () => {
  const { result } = await handedOver({ [HASH]: text("nothing the app knows") });
  expect(result.files).toEqual([]);
  expect(result.missing).toHaveLength(1);
});
