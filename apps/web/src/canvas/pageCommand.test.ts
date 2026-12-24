import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document } from "@layouthero/core";
import { createBlankDocument } from "../storage/serialization.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import {
  MAX_PAGE_NAME_LENGTH,
  createPageCommand,
  createSectionCommand,
  deletePageCommand,
  deleteSectionCommand,
  nextPageName,
  nextSectionName,
  renamePageCommand,
  renameSectionCommand,
  reorderPageCommand,
  setSectionFramesCommand,
  validatePageName,
} from "./pageCommand.ts";
import { createFrameCommand } from "./frameCommand.ts";

function blankDocument(): Document {
  const created = createBlankDocument({ title: "Pages" });
  if (!created.ok) throw new Error(created.error.message);
  return created.value;
}

describe("page commands", () => {
  it("generates names and validates page names", () => {
    const doc = blankDocument();
    expect(nextPageName(doc)).toBe("Strona 2");
    expect(validatePageName("  Landing  ")).toEqual({ ok: true, name: "Landing" });
    expect(validatePageName("   ").ok).toBe(false);
    expect(validatePageName("x".repeat(MAX_PAGE_NAME_LENGTH + 1)).ok).toBe(false);
  });

  it("creates a page with a stable id on the current revision and applies it", () => {
    const doc = blankDocument();
    const store = new DocumentStore({ document: doc });
    const built = createPageCommand({ document: store.getDocument() });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.batch.expected_revision).toBe(store.getRevision());
    expect(built.batch.operations).toEqual([
      { kind: "CreatePage", id: { value: built.pageId }, name: "Strona 2" },
    ]);

    const applied = applyCanvasCommand(store, built.batch);
    expect(applied.ok).toBe(true);
    const next = store.getDocument();
    expect(next.manifest.pages).toHaveLength(2);
    expect(next.manifest.pages[1]).toMatchObject({
      id: { value: built.pageId },
      name: "Strona 2",
      nodes: [],
      ordered_root_ids: [],
    });
  });

  it("renames an existing page and rejects a missing page or invalid name", () => {
    const doc = blankDocument();
    const pageId = doc.manifest.pages[0]!.id.value;
    const built = renamePageCommand({ document: doc, pageId, name: "  Home  " });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.batch.operations).toEqual([
      { kind: "RenamePage", id: parseId(pageId), name: "Home" },
    ]);
    expect(renamePageCommand({ document: doc, pageId: "page-missing", name: "Home" }).ok).toBe(
      false,
    );
    expect(renamePageCommand({ document: doc, pageId, name: "  " }).ok).toBe(false);
  });

  it("keeps rename targeting the page id across a round-trip through the store", () => {
    const doc = blankDocument();
    const store = new DocumentStore({ document: doc });
    const pageId = doc.manifest.pages[0]!.id.value;
    const renamed = renamePageCommand({
      document: store.getDocument(),
      pageId,
      name: "Start",
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(applyCanvasCommand(store, renamed.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.name).toBe("Start");
    expect(store.getDocument().manifest.pages[0]!.id.value).toBe(pageId);
  });

  it("reorders pages and creates a safe empty page when deleting the last page", () => {
    const store = new DocumentStore({ document: blankDocument() });
    const firstId = store.getDocument().manifest.pages[0]!.id.value;
    const p2 = createPageCommand({ document: store.getDocument(), name: "Second" });
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(applyCanvasCommand(store, p2.batch).ok).toBe(true);

    const reordered = reorderPageCommand({
      document: store.getDocument(),
      pageId: firstId,
      newIndex: 1,
    });
    expect(reordered.ok).toBe(true);
    if (!reordered.ok) return;
    expect(applyCanvasCommand(store, reordered.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages.map((p) => p.id.value)).toEqual([p2.pageId, firstId]);

    const delSecond = deletePageCommand({ document: store.getDocument(), pageId: p2.pageId });
    expect(delSecond.ok).toBe(true);
    if (!delSecond.ok) return;
    expect(delSecond.replacedWithSafeEmptyPage).toBe(false);
    expect(delSecond.nextActivePageId).toBe(firstId);
    expect(applyCanvasCommand(store, delSecond.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages).toHaveLength(1);

    const delLast = deletePageCommand({ document: store.getDocument(), pageId: firstId });
    expect(delLast.ok).toBe(true);
    if (!delLast.ok) return;
    expect(delLast.replacedWithSafeEmptyPage).toBe(true);
    expect(delLast.nextActivePageId).not.toBe(firstId);
    expect(applyCanvasCommand(store, delLast.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages).toHaveLength(1);
    expect(store.getDocument().manifest.pages[0]!.id.value).toBe(delLast.nextActivePageId);
    expect(store.getDocument().manifest.pages[0]!.nodes).toEqual([]);
  });

  it("creates, renames, assigns frames to, and deletes sections", () => {
    const store = new DocumentStore({ document: blankDocument() });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const frame = createFrameCommand({
      document: store.getDocument(),
      pageId,
      name: "Hero Frame",
      geometry: { x: 0, y: 0, width: 320, height: 240 },
    });
    expect(frame.ok).toBe(true);
    if (!frame.ok) return;
    expect(applyCanvasCommand(store, frame.batch).ok).toBe(true);

    expect(nextSectionName(store.getDocument(), pageId)).toBe("Sekcja 1");
    const created = createSectionCommand({
      document: store.getDocument(),
      pageId,
      frameIds: [frame.nodeId],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(applyCanvasCommand(store, created.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.sections).toHaveLength(1);

    const renamed = renameSectionCommand({
      document: store.getDocument(),
      pageId,
      sectionId: created.sectionId,
      name: "Landing",
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(applyCanvasCommand(store, renamed.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.sections![0]!.name).toBe("Landing");

    const cleared = setSectionFramesCommand({
      document: store.getDocument(),
      pageId,
      sectionId: created.sectionId,
      frameIds: [],
    });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) return;
    expect(applyCanvasCommand(store, cleared.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.sections![0]!.frame_ids).toEqual([]);

    const deleted = deleteSectionCommand({
      document: store.getDocument(),
      pageId,
      sectionId: created.sectionId,
    });
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(applyCanvasCommand(store, deleted.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.sections).toBeUndefined();
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(1);
  });
});
