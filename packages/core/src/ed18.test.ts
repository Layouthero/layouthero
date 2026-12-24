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

function makeFrame(id: string, name: string): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 320, height: 240, rotation: 0 },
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
}

function makeDoc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ed18"),
      project_id: parseId("proj-ed18"),
      title: "ED18 Document",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [makeFrame("frame-1", "Frame 1"), makeFrame("frame-2", "Frame 2")],
          ordered_root_ids: [parseId("frame-1"), parseId("frame-2")],
        },
        {
          id: parseId("page-2"),
          name: "Page 2",
          nodes: [],
          ordered_root_ids: [],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

describe("ED18 pages and sections commands & validation", () => {
  it("reorders pages atomically, preserves page IDs across JSON round-trip, and undoes/redoes", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const activeId = "page-1";
    const res = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "ReorderPage", id: parseId(activeId), index: 1 }],
    });
    expect(res.ok).toBe(true);
    expect(store.getDocument().manifest.pages.map((p) => p.id.value)).toEqual(["page-2", "page-1"]);

    const roundTripped = fromJson(toJson(store.getDocument()));
    expect(validateStrict(roundTripped).ok).toBe(true);
    const resolvedActive = roundTripped.manifest.pages.find((p) => p.id.value === activeId);
    expect(resolvedActive?.id.value).toBe("page-1");
    expect(resolvedActive?.name).toBe("Page 1");

    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(store.getDocument().manifest.pages.map((p) => p.id.value)).toEqual(["page-1", "page-2"]);
    expect(store.redo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(store.getDocument().manifest.pages.map((p) => p.id.value)).toEqual(["page-2", "page-1"]);
  });

  it("refuses deleting the last page without a safe empty replacement page, and replaces safely when provided", () => {
    const doc = makeDoc();
    doc.manifest.pages = [doc.manifest.pages[0]!];
    const store = new DocumentStore({ document: doc });

    const rejected = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "DeletePage", id: parseId("page-1") }],
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.code).toBe("VALIDATION");
    expect(store.getDocument().manifest.pages).toHaveLength(1);
    expect(store.getDocument().manifest.pages[0]!.id.value).toBe("page-1");

    const replaced = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "DeletePage",
          id: parseId("page-1"),
          replacement_page: { id: parseId("page-safe"), name: "Page 1" },
        },
      ],
    });
    expect(replaced.ok).toBe(true);
    expect(store.getDocument().manifest.pages).toHaveLength(1);
    expect(store.getDocument().manifest.pages[0]).toEqual({
      id: parseId("page-safe"),
      name: "Page 1",
      nodes: [],
      ordered_root_ids: [],
    });

    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.id.value).toBe("page-1");
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(2);
  });

  it("creates, renames, updates frames, deletes sections, and cleans frame refs on node delete", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const created = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "CreateSection",
          page_id: parseId("page-1"),
          id: parseId("sec-1"),
          name: "Hero",
          frame_ids: [parseId("frame-1")],
        },
      ],
    });
    expect(created.ok).toBe(true);

    const renamed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "RenameSection",
          page_id: parseId("page-1"),
          id: parseId("sec-1"),
          name: "Landing Hero",
        },
      ],
    });
    expect(renamed.ok).toBe(true);

    const assigned = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SetSectionFrames",
          page_id: parseId("page-1"),
          id: parseId("sec-1"),
          frame_ids: [parseId("frame-1"), parseId("frame-2")],
        },
      ],
    });
    expect(assigned.ok).toBe(true);

    const roundTripped = fromJson(toJson(store.getDocument()));
    expect(validateStrict(roundTripped).ok).toBe(true);
    expect(roundTripped.manifest.pages[0]!.sections).toEqual([
      {
        id: parseId("sec-1"),
        name: "Landing Hero",
        frame_ids: [parseId("frame-1"), parseId("frame-2")],
      },
    ]);

    // Deleting a grouped frame cleans up section.frame_ids so validateStrict holds.
    const deletedFrame = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("frame-1") }],
    });
    expect(deletedFrame.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.sections![0]!.frame_ids).toEqual([
      parseId("frame-2"),
    ]);

    // Deleting the section keeps frame-2 intact.
    const deletedSection = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteSection", page_id: parseId("page-1"), id: parseId("sec-1") }],
    });
    expect(deletedSection.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.sections).toBeUndefined();
    expect(store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["frame-2"]);
  });
});
