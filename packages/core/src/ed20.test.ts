// ED20 — named export areas (commands, validation, wire round-trip, file names).
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  createExportAreaCommand,
  deleteExportAreaCommand,
  fromJson,
  parseId,
  planExportAreaTargets,
  sanitizeExportAreaFileBase,
  toJson,
  uniqueExportAreaFileName,
  updateExportAreaCommand,
  validate,
  validateStrict,
  type Document,
  type Node,
} from "./index";

function makeNode(id: string, name: string): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(): Document {
  const node = makeNode("rect-1", "Rect 1");
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ed20"),
      project_id: parseId("proj-ed20"),
      title: "ED20",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [node],
          ordered_root_ids: [node.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

describe("ED20 export areas in document commands", () => {
  it("creates, updates and deletes a named export area through validated commands with undo/redo and round-trip", () => {
    let store = new DocumentStore({ document: makeDoc() });
    const created = createExportAreaCommand({
      document: store.getDocument(),
      pageId: "page-1",
      name: "Hero",
      rect: { x: 20, y: 10, width: 120, height: 80 },
      id: parseId("area-hero"),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const applied = store.applyBatch(created.batch);
    expect(applied.ok).toBe(true);
    expect(applied.ok && applied.value.revision).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toEqual([
      { id: { value: "area-hero" }, name: "Hero", rect: { x: 20, y: 10, width: 120, height: 80 } },
    ]);
    // Export area is not a content-tree node.
    expect(store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["rect-1"]);

    const updated = updateExportAreaCommand({
      document: store.getDocument(),
      pageId: "page-1",
      areaId: "area-hero",
      name: "Hero mobile",
      rect: { x: 24, y: 12, width: 60, height: 40 },
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(store.applyBatch(updated.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas![0]).toEqual({
      id: { value: "area-hero" },
      name: "Hero mobile",
      rect: { x: 24, y: 12, width: 60, height: 40 },
    });

    // Wire round-trip keeps export_areas, and strict validation passes.
    const roundtripped = fromJson(toJson(store.getDocument()));
    expect(roundtripped.manifest.pages[0]!.export_areas).toEqual(
      store.getDocument().manifest.pages[0]!.export_areas,
    );
    expect(validateStrict(roundtripped).ok).toBe(true);

    // Redo/undo: undo update, undo create, redo create.
    const undoneUpdate = store.undo({ expected_revision: 3 });
    expect(undoneUpdate.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas![0]!.name).toBe("Hero");
    const undoneCreate = store.undo({ expected_revision: 4 });
    expect(undoneCreate.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();
    const redoneCreate = store.redo({ expected_revision: 5 });
    expect(redoneCreate.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toHaveLength(1);
    const redoneUpdate = store.redo({ expected_revision: 6 });
    expect(redoneUpdate.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas![0]!.name).toBe("Hero mobile");

    const deleted = deleteExportAreaCommand({
      document: store.getDocument(),
      pageId: "page-1",
      areaId: "area-hero",
    });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(store.applyBatch(deleted.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();
    expect(store.undo({ expected_revision: 8 }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toHaveLength(1);
  });

  it("rejects invalid names/rects before applying and rejects duplicate IDs in validation", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const doc = store.getDocument();
    const emptyName = createExportAreaCommand({
      document: doc,
      pageId: "page-1",
      name: "   ",
      rect: { x: 0, y: 0, width: 10, height: 10 },
    });
    expect(emptyName.ok).toBe(false);
    const zeroWidth = createExportAreaCommand({
      document: doc,
      pageId: "page-1",
      name: "Bad",
      rect: { x: 0, y: 0, width: 0, height: 10 },
    });
    expect(zeroWidth.ok).toBe(false);
    const nanRect = createExportAreaCommand({
      document: doc,
      pageId: "page-1",
      name: "Bad",
      rect: { x: Number.NaN, y: 0, width: 10, height: 10 },
    });
    expect(nanRect.ok).toBe(false);
    // Direct operation with invalid rect is rejected by DocumentStore without mutation.
    const bad = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "CreateExportArea",
          page_id: parseId("page-1"),
          id: parseId("area-bad"),
          name: "Bad",
          rect: { x: 0, y: 0, width: -5, height: 10 },
        },
      ],
    });
    expect(bad.ok).toBe(false);
    expect(store.getRevision()).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();

    // Duplicate ID with an existing node is rejected by validation and by the command.
    const docWithAreas: Document = structuredClone(doc);
    docWithAreas.manifest.pages[0]!.export_areas = [
      { id: parseId("area-dup"), name: "A", rect: { x: 0, y: 0, width: 10, height: 10 } },
      { id: parseId("area-dup"), name: "B", rect: { x: 0, y: 0, width: 10, height: 10 } },
    ];
    const invalid = validate(docWithAreas);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("DUPLICATE_ID");
    const colliding = createExportAreaCommand({
      document: doc,
      pageId: "page-1",
      name: "Collide",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      id: parseId("rect-1"),
    });
    expect(colliding.ok).toBe(false);
  });

  it("plans 120x80 at 2x as 240x160 and resolves duplicate export area names without overwriting", () => {
    const doc = makeDoc();
    doc.manifest.pages[0]!.export_areas = [
      { id: parseId("area-1"), name: "Hero", rect: { x: 20, y: 10, width: 120, height: 80 } },
      { id: parseId("area-2"), name: "Hero", rect: { x: 0, y: 0, width: 50, height: 30 } },
      { id: parseId("area-3"), name: "Żółta sekcja!", rect: { x: 0, y: 0, width: 10, height: 10 } },
    ];
    const plan = planExportAreaTargets({ document: doc, pageId: "page-1", scale: 2 });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.targets.map((t) => [t.fileName, t.width, t.height])).toEqual([
      ["Hero.png", 240, 160],
      ["Hero-2.png", 100, 60],
      ["Żółta_sekcja.png", 20, 20],
    ]);
    // Selecting one area exports just that area.
    const single = planExportAreaTargets({
      document: doc,
      pageId: "page-1",
      scale: 1,
      areaIds: ["area-2"],
    });
    expect(single.ok && single.targets.map((t) => [t.fileName, t.width, t.height])).toEqual([
      ["Hero.png", 50, 30],
    ]);
    // Unknown area is rejected.
    const missing = planExportAreaTargets({
      document: doc,
      pageId: "page-1",
      scale: 2,
      areaIds: ["missing"],
    });
    expect(missing.ok).toBe(false);
    // Case-insensitive duplicate file resolution and safe stems.
    expect(uniqueExportAreaFileName("Hero", new Set(["hero.png"]))).toBe("Hero-2.png");
    expect(sanitizeExportAreaFileBase("  Ładna / nazwa  ")).toBe("Ładna_nazwa");
    // The same name written with combining characters is the same file.
    expect(sanitizeExportAreaFileBase("Zażółć gęślą".normalize("NFD"))).toBe("Zażółć_gęślą");
    expect(uniqueExportAreaFileName("ŁÓDŹ", new Set(["łódź.png"]))).toBe("ŁÓDŹ-2.png");
    expect(sanitizeExportAreaFileBase("!!!")).toBe("obszar");
  });

  it("removes export areas when their page is deleted", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const created = createExportAreaCommand({
      document: store.getDocument(),
      pageId: "page-1",
      name: "Hero",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      id: parseId("area-hero"),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(store.applyBatch(created.batch).ok).toBe(true);
    const page2 = store.applyBatch({
      expected_revision: 2,
      operations: [{ kind: "CreatePage", id: parseId("page-2"), name: "Page 2" }],
    });
    expect(page2.ok).toBe(true);
    const del = store.applyBatch({
      expected_revision: 3,
      operations: [{ kind: "DeletePage", id: parseId("page-1") }],
    });
    expect(del.ok).toBe(true);
    expect(store.getDocument().manifest.pages.map((p) => p.id.value)).toEqual(["page-2"]);
    expect(store.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();
  });
});
