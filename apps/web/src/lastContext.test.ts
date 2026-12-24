import { beforeEach, describe, expect, it } from "vitest";
import { DocumentStore } from "@layouthero/core";
import { createBlankDocument } from "./storage/index.ts";
import { applyCanvasCommand } from "./canvas/connectCanvas.ts";
import { createRectCommand } from "./canvas/frameCommand.ts";
import {
  LAST_CONTEXT_STORAGE_KEY,
  readLastContext,
  resolveGenericTarget,
  restorableSelection,
  saveLastContext,
} from "./lastContext.ts";

function documentWithRects() {
  const blank = createBlankDocument({ title: "Kontekst" });
  if (!blank.ok) throw new Error(blank.error.message);
  const store = new DocumentStore({ document: blank.value });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  for (const name of ["A", "B", "C"]) {
    const rect = createRectCommand({
      document: store.getDocument(),
      pageId,
      name,
      geometry: { x: 0, y: 0, width: 10, height: 10 },
    });
    if (!rect.ok) throw new Error(rect.message);
    const applied = applyCanvasCommand(store, rect.batch);
    if (!applied.ok) throw new Error(applied.error.message);
  }
  const document = structuredClone(store.getDocument());
  const nodes = document.manifest.pages[0]!.nodes;
  nodes[1]!.locked = true;
  nodes[2]!.visible = false;
  return { document, pageId, ids: nodes.map((node) => node.id.value) };
}

beforeEach(() => window.localStorage.clear());

describe("last context record", () => {
  it("keeps only selection IDs that exist and are selectable", () => {
    const { document, pageId, ids } = documentWithRects();
    const record = { stage: "design" as const, pageId, selection: [ids[0]!, ids[1]!, ids[2]!, "gone"], updatedAt: 1 };
    expect(restorableSelection(document, pageId, record)).toEqual([ids[0]]);
  });

  it("ignores a selection that belongs to another page", () => {
    const { document, pageId, ids } = documentWithRects();
    const record = { stage: "design" as const, pageId: "other", selection: [ids[0]!], updatedAt: 1 };
    expect(restorableSelection(document, pageId, record)).toEqual([]);
  });

  it("a stage-only save keeps camera and selection; a save for another page drops them", () => {
    saveLastContext("p1", { stage: "design", pageId: "pg1", camera: { x: 1, y: 2, zoom: 3 }, selection: ["n1"] });
    saveLastContext("p1", { stage: "review" });
    expect(readLastContext("p1")).toMatchObject({ stage: "review", pageId: "pg1", camera: { x: 1, y: 2, zoom: 3 }, selection: ["n1"] });
    saveLastContext("p1", { stage: "design", pageId: "pg2" });
    const record = readLastContext("p1")!;
    expect(record.pageId).toBe("pg2");
    expect(record.camera).toBeUndefined();
    expect(record.selection).toBeUndefined();
  });

  it("records are keyed by project", () => {
    saveLastContext("a", { stage: "design", pageId: "pa", selection: ["x"] });
    saveLastContext("b", { stage: "plan" });
    expect(readLastContext("a")?.selection).toEqual(["x"]);
    expect(readLastContext("b")?.pageId).toBeUndefined();
  });

  it("ignores corrupt or hostile stored values", () => {
    for (const raw of ["not json", "[]", '{"p":{"stage":"nope"}}', '{"p":{"stage":"design","pageId":"x","camera":{"x":"a","y":0,"zoom":1}}}']) {
      window.localStorage.setItem(LAST_CONTEXT_STORAGE_KEY, raw);
      const record = readLastContext("p");
      expect(record === null || record.camera === undefined).toBe(true);
      expect(record?.stage ?? "design").not.toBe("nope");
    }
  });

  it("resolves generic targets: default Design first page, valid page, deleted page, no pages", () => {
    const { document, pageId } = documentWithRects();
    expect(resolveGenericTarget("p", document, null)).toEqual({ path: `/p/p/design/${pageId}`, recovered: false });
    expect(resolveGenericTarget("p", document, { stage: "design", pageId, updatedAt: 1 }).recovered).toBe(false);
    expect(resolveGenericTarget("p", document, { stage: "design", pageId: "deleted", updatedAt: 1 })).toEqual({
      path: `/p/p/design/${pageId}`,
      recovered: true,
    });
    expect(resolveGenericTarget("p", document, { stage: "deliver", updatedAt: 1 }).path).toBe("/p/p/deliver");
    const empty = structuredClone(document);
    empty.manifest.pages = [];
    expect(resolveGenericTarget("p", empty, null).path).toBe("/p/p/plan");
  });
});
