import { describe, expect, it } from "vitest";
import { DocumentStore, type Document, type Node, type Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { changeText, summarizeChange } from "./changeSummary.ts";
import { historyTitle, openHistory } from "./history.ts";

const start = () =>
  documentOf("History", [
    [
      layer("frame", "Card", [0, 0, 400, 300], { rgb: [255, 255, 255] }),
      layer("text", "Headline", [20, 20, 200, 40], { inside: "Card", rgb: [0, 0, 0], ...words("Hello") }),
      layer("rect", "Line", [20, 80, 200, 2], { inside: "Card", rgb: [0, 0, 0] }),
    ],
  ]);
const id = (value: string) => ({ value });
const edit = (name: string, patch: Partial<Node>): Operation => ({ kind: "UpdateNode", id: id(name), patch }) as Operation;

/** Applies the operations to the document and says what the history says. */
const said = (...operations: Operation[]): string | null => {
  const change = changeOf(...operations);
  return change && changeText(change);
};
function changeOf(...operations: Operation[]): ReturnType<typeof summarizeChange> {
  const store = new DocumentStore({ document: start() });
  const before = store.getDocument();
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return summarizeChange(before, store.getDocument(), applied.value.changed_ids);
}

describe("P2-B-08: what a change did", () => {
  const at = (x: number, y: number, width: number, height: number) => ({ geometry: { x, y, width, height, rotation: 0 } });

  it("names the kind of change and the layer", () => {
    setLocale("en");
    expect(said(edit("Headline", at(30, 20, 200, 40)))).toBe("Moved: Headline");
    expect(said(edit("Line", at(20, 80, 300, 2)))).toBe("Resized: Line");
    expect(said(edit("Line", { paint: { kind: "solid", r: 9, g: 9, b: 9, a: 255 } } as Partial<Node>))).toBe("Changed look: Line");
    expect(said(edit("Headline", words("Bye") as Partial<Node>))).toBe("Edited text: Headline");
    expect(said(edit("Line", { name: "Divider" }))).toBe("Renamed: Divider");
    expect(said(edit("Line", { visible: false }))).toBe("Hidden: Line");
    expect(said({ kind: "DeleteNode", id: id("Line") } as Operation)).toBe("Deleted: Line");
    setLocale("pl");
    expect(said(edit("Headline", at(30, 20, 200, 40)))).toBe("Przesunięto: Headline");
  });

  it("says how many more layers changed, and does not count children of a deleted frame", () => {
    setLocale("en");
    expect(said(edit("Headline", at(30, 20, 200, 40)), edit("Line", at(30, 80, 200, 2)))).toBe("Moved: Headline and 1 more");
    expect(said(edit("Headline", at(30, 20, 200, 40)), edit("Line", { visible: false }))).toBe("Changed: Headline and 1 more");
    expect(said({ kind: "DeleteNode", id: id("Card") } as Operation)).toBe("Deleted: Card");
  });

  it("tells moves of one layer apart: how far, and from what size to what size", () => {
    const detail = (...operations: Operation[]) => changeOf(...operations)?.detail;
    expect(detail(edit("Headline", at(30, 20, 200, 40)))).toBe("→ 10 px");
    expect(detail(edit("Headline", at(15.5, 24, 200, 40)))).toBe("← 4.5 px ↓ 4 px");
    expect(detail(edit("Line", at(20, 80, 300, 2)))).toBe("200 × 2 → 300 × 2");
    // Two layers that went different ways, and a change that is no way at all.
    expect(detail(edit("Headline", at(30, 20, 200, 40)), edit("Line", at(30, 80, 200, 2)))).toBe("→ 10 px");
    expect(detail(edit("Headline", at(30, 20, 200, 40)), edit("Line", at(20, 90, 200, 2)))).toBeUndefined();
    expect(detail(edit("Line", { name: "Divider" }))).toBeUndefined();
  });

  it("tells the same about steps stored before the project was opened again, and about an undone one", () => {
    setLocale("en");
    const store = new DocumentStore({ document: start() });
    const apply = (operation: Operation) => expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] }).ok).toBe(true);
    apply(edit("Headline", at(30, 20, 200, 40)));
    apply(edit("Line", { name: "Divider" }));
    const titles = () => openHistory(store.getDocument() as Document, structuredClone(store.exportHistory())).map((entry) => [entry.revision, historyTitle(entry), typeof entry.at]);
    expect(titles()).toEqual([
      [1, "Earlier state", "string"],
      [2, "Moved: Headline", "string"],
      [3, "Renamed: Divider", "string"],
    ]);
    expect(store.undo({ expected_revision: 3 }).ok).toBe(true);
    expect(titles()).toEqual([
      [1, "Earlier state", "string"],
      [3, "Renamed: Divider", "string"],
      [4, "Moved: Headline", "string"],
    ]);
  });
});
