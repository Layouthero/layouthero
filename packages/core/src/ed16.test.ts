import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeColumnGridMetrics,
  fromJson,
  migrateWithBackup,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type Node,
} from "./index";

function makeFrameDoc(width = 1200): Document {
  const frame: Node = {
    id: parseId("frame-main"),
    kind: "frame",
    name: "Hero Frame",
    parent_id: null,
    children: [parseId("child-rect")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width, height: 800, rotation: 0 },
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
    geometry: { x: 60, y: 40, width: 300, height: 120, rotation: 0 },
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
      document_id: parseId("doc-ed16"),
      project_id: parseId("proj-ed16"),
      title: "ED16 Grids",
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
    tokens: [],
    components: [],
  };
}

describe("ED16 frame layout grids", () => {
  it("computes 79 px column width for 1200 px frame with margin 60, 12 columns and 12 px gutter and flags negative width", () => {
    const okMetrics = computeColumnGridMetrics(1200, { count: 12, margin: 60, gutter: 12 });
    expect(okMetrics).toEqual({ ok: true, columnWidth: 79, innerWidth: 1080 });

    const tooNarrow = computeColumnGridMetrics(200, { count: 12, margin: 60, gutter: 12 });
    expect(tooNarrow.ok).toBe(false);
    expect(tooNarrow.columnWidth).toBeLessThan(0);
  });

  it("persists frame layout_grids via UpdateNode with undo/redo and toJson/fromJson round-trip, and rejects grids on non-frame nodes", () => {
    const store = new DocumentStore({ document: makeFrameDoc(1200) });
    const applyRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("frame-main"),
          patch: {
            layout_grids: [
              {
                id: parseId("grid-1"),
                kind: "columns",
                count: 12,
                margin: 60,
                gutter: 12,
                visible: true,
              },
            ],
          },
        },
      ],
    });
    expect(applyRes.ok).toBe(true);
    const saved = fromJson(toJson(store.getDocument()));
    expect(validateStrict(saved).ok).toBe(true);
    expect(saved.manifest.pages[0]!.nodes[0]!.layout_grids).toEqual([
      { id: parseId("grid-1"), kind: "columns", count: 12, margin: 60, gutter: 12, visible: true },
    ]);

    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout_grids).toBeUndefined();
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout_grids).toHaveLength(1);

    // Reject attaching layout_grids onto non-frame nodes cleanly.
    const revBefore = store.getRevision();
    const badRes = store.applyBatch({
      expected_revision: revBefore,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("child-rect"),
          patch: {
            layout_grids: [
              {
                id: parseId("grid-bad"),
                kind: "columns",
                count: 4,
                margin: 16,
                gutter: 8,
                visible: true,
              },
            ],
          },
        },
      ],
    });
    expect(badRes.ok).toBe(false);
    expect(store.getRevision()).toBe(revBefore);

    // Legacy v0 migration still validates cleanly alongside optional layout_grids schema.
    const v0 = {
      manifest: {
        format_version: 0,
        document_id: { value: "doc-v0" },
        project_id: { value: "proj-v0" },
        title: "V0",
        created_at: "2026-12-19T00:00:00Z",
        updated_at: "2026-12-19T00:00:00Z",
        pages: [
          {
            id: { value: "page-1" },
            name: "Page 1",
            nodes: [],
            ordered_root_ids: [],
          },
        ],
        revision: 1,
      },
    };
    const migrated = migrateWithBackup(JSON.stringify(v0));
    expect(migrated.ok).toBe(true);
  });
});
