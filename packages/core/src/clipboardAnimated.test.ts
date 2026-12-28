import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, planClipboardPaste, serializeClipboard, type AssetEntry, type Document, type Node, type Page } from "./index";

const A = "a".repeat(64);
const B = "b".repeat(64);

const node = (id: string, assetRef: string | null): Node => ({
  id: parseId(id),
  kind: "image",
  name: id,
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [1000, 1000],
  paint: { kind: "none" },
  asset_ref: assetRef,
  component_ref: null,
  overrides: {},
  semantic_role: null,
});

const page: Page = { id: parseId("page-1"), name: "Page 1", nodes: [node("pic", A)], ordered_root_ids: [parseId("pic")] };

const document: Document = {
  manifest: {
    format_version: FORMAT_VERSION,
    document_id: parseId("doc-1"),
    project_id: parseId("proj-1"),
    title: "T",
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
    pages: [page],
    active_branch: null,
    revision: 1,
  },
  tokens: [],
  components: [],
  animated_pictures: [A, B],
};

const entry: AssetEntry = { sha256: A, mime_type: "image/gif", byte_size: 10, dimensions: { width: 4, height: 3 } };

describe("animated pictures in a clipboard copy", () => {
  it("carries only the entries of the pictures it carries, and pasting names them", () => {
    const payload = serializeClipboard(document, "page-1", ["pic"], { assets: { [A]: entry } });
    expect(payload.animated_pictures).toEqual([A]);

    const target: Document = { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes: [], ordered_root_ids: [] }] }, animated_pictures: undefined };
    const plan = planClipboardPaste({ document: target, pageId: "page-1", payload, idFactory: (() => { let n = 0; return () => parseId(`new-${++n}`); })() });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.operations).toContainEqual({ kind: "SetAnimatedPictures", add: [A] });
      expect(plan.used_asset_hashes).toContain(A);
    }
  });
});
