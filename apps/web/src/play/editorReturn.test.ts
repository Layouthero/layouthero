import { afterEach, describe, expect, it } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import { clearEditorReturn, existingSelection, readEditorReturn, saveEditorReturn } from "./editorReturn.ts";

const view = { pageId: "page-1", requestedNodeId: null, camera: { x: 4, y: -2, zoom: 1.5 }, selection: ["a", "gone"] };

afterEach(() => window.sessionStorage.clear());

describe("editor view kept while the preview is open", () => {
  it("round-trips per project until cleared", () => {
    saveEditorReturn("p1", view);
    expect(readEditorReturn("p1")).toEqual(view);
    expect(readEditorReturn("p2")).toBeNull();
    clearEditorReturn("p1");
    expect(readEditorReturn("p1")).toBeNull();
  });

  it("rejects unreadable records and an unusable camera", () => {
    window.sessionStorage.setItem("layouthero:play-return:p1", "{");
    expect(readEditorReturn("p1")).toBeNull();
    saveEditorReturn("p1", { ...view, camera: { x: 0, y: 0, zoom: 0 } });
    expect(readEditorReturn("p1")).not.toHaveProperty("camera");
  });

  it("drops selected ids that no longer exist on the page", () => {
    const document = {
      manifest: { pages: [{ id: parseId("page-1"), nodes: [{ id: parseId("a") }] }] },
    } as unknown as Document;
    expect(existingSelection(document, "page-1", view.selection)).toEqual(["a"]);
    expect(existingSelection(document, "page-2", view.selection)).toEqual([]);
  });
});
