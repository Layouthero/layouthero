// layout.grid-tracks.1: a copy made with Duplicate keeps the sizes of the tracks.
import { describe, expect, it } from "vitest";
import { DocumentStore, type Layout } from "@layouthero/core";
import { duplicateSelectionCommand } from "./duplicate.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const layout: Layout = {
  kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
  column_tracks: [{ kind: "px", value: 40 }, { kind: "hug" }],
  // The second row holds nothing: it was added on purpose and has to stay in the copy.
  row_tracks: [{ kind: "hug" }, { kind: "hug" }],
};

describe("duplicate: grid track sizes", () => {
  it("gives the copy the tracks of the original", () => {
    const document = boxDocument([boxNode("root", null, ["grid"]), boxNode("grid", "root", ["a"], { layout }), boxNode("a", "grid", [])]);
    const store = new DocumentStore({ document });
    const made = duplicateSelectionCommand({ document: store.getDocument(), pageId: "pg", selection: ["grid"], memory: null });
    if (!made.ok) throw new Error(made.message);
    expect(store.applyBatch(made.batch)).toMatchObject({ ok: true });
    const layouts = store.getDocument().manifest.pages[0]!.nodes.filter((node) => node.layout.kind === "grid").map((node) => node.layout);
    expect(layouts).toStrictEqual([layout, layout]);
  });
});
