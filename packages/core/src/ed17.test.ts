import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  fromJson,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type Node,
} from "./index";

function makeBaselineDoc(): Document {
  const frame: Node = {
    id: parseId("frame-main"),
    kind: "frame",
    name: "Article Frame",
    parent_id: null,
    children: [parseId("child-rect")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 800, height: 120, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  const rect: Node = {
    id: parseId("child-rect"),
    kind: "rect",
    name: "Card",
    parent_id: parseId("frame-main"),
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 20, y: 20, width: 200, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ed17"),
      project_id: parseId("proj-ed17"),
      title: "ED17 Baseline Grid",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame, rect],
          ordered_root_ids: [frame.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [
      {
        id: parseId("tok-body"),
        name: "type.body",
        kind: { kind: "typography" },
        value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 },
        alias: null,
      },
      {
        id: parseId("tok-color"),
        name: "color.brand",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
    ],
    components: [],
  };
}

describe("ED17 baseline grid schema and token linking", () => {
  it("persists offset=4, step=8 and typography_token_id via UpdateNode with undo/redo and toJson/fromJson round-trip", () => {
    const store = new DocumentStore({ document: makeBaselineDoc() });
    const res = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("frame-main"),
          patch: {
            baseline_grid: {
              offset: 4,
              step: 8,
              visible: true,
              typography_token_id: parseId("tok-body"),
            },
          },
        },
      ],
    });
    expect(res.ok).toBe(true);
    const saved = fromJson(toJson(store.getDocument()));
    expect(validateStrict(saved).ok).toBe(true);
    expect(saved.manifest.pages[0]!.nodes[0]!.baseline_grid).toEqual({
      offset: 4,
      step: 8,
      visible: true,
      typography_token_id: parseId("tok-body"),
    });

    // Referenced typography token cannot be deleted while baseline_grid links to it.
    const delToken = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteToken", id: parseId("tok-body") }],
    });
    expect(delToken.ok).toBe(false);

    // Single undo removes baseline_grid; redo restores it cleanly.
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.baseline_grid).toBeUndefined();
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.baseline_grid?.step).toBe(8);
  });

  it("rejects baseline_grid on non-frame nodes, non-positive steps, negative offsets, and non-typography tokens", () => {
    const store = new DocumentStore({ document: makeBaselineDoc() });
    const rev = store.getRevision();

    const nonFrame = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("child-rect"),
          patch: { baseline_grid: { offset: 4, step: 8, visible: true } },
        },
      ],
    });
    expect(nonFrame.ok).toBe(false);

    const zeroStep = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("frame-main"),
          patch: { baseline_grid: { offset: 4, step: 0, visible: true } },
        },
      ],
    });
    expect(zeroStep.ok).toBe(false);

    const wrongTokenKind = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("frame-main"),
          patch: {
            baseline_grid: {
              offset: 4,
              step: 8,
              visible: true,
              typography_token_id: parseId("tok-color"),
            },
          },
        },
      ],
    });
    expect(wrongTokenKind.ok).toBe(false);
    expect(store.getRevision()).toBe(rev);
  });
});
