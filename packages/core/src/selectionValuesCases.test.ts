// V5-F11 0.4.10 part A: the cases fixture, every place and every kind of layer.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, replaceValue, selectionValues, validate } from "./index";

const parsed = parseDocumentJson(readFileSync(new URL("./__fixtures__/selection-values-cases.json", import.meta.url), "utf8"));
if (!parsed.ok) throw new Error(parsed.error.message);
const doc = parsed.value;

const colorRow = (rows: ReturnType<typeof selectionValues>["rows"], color: { r: number; g: number; b: number; a: number }) =>
  rows.find((row) => row.kind === "color" && JSON.stringify(row.value) === JSON.stringify(color));

describe("selection-values-cases.json", () => {
  it("is a document this version accepts", () => {
    const held = validate(doc);
    expect(held.ok ? "accepted" : held.error.message).toBe("accepted");
  });

  it("walks a chosen parent and a chosen child once, and sees every place", () => {
    const { rows } = selectionValues(doc, parseId("page-1"), [parseId("frame"), parseId("child")]);
    const red = colorRow(rows, { r: 200, g: 0, b: 0, a: 255 })!;
    expect(red.uses).toHaveLength(7);
    expect(red.uses.map((use) => use.layer)).toEqual(["child", "box", "box", "box", "box", "words", "words"]);
    expect(red.uses).toContainEqual(expect.objectContaining({ layer: "box", property: "fill", item: "g1", stop: "s2" }));
    expect(red.uses).toContainEqual(expect.objectContaining({ layer: "box", property: "shadow", item: "sh" }));
    expect(red.uses).toContainEqual(expect.objectContaining({ layer: "words", property: "text", range: { start: 2, end: 5 }, field: "color" }));
    expect(colorRow(rows, { r: 0, g: 0, b: 200, a: 255 })!.uses).toEqual([
      expect.objectContaining({ layer: "box", property: "fill", item: "g1", stop: "s1" }),
    ]);
    expect(colorRow(rows, { r: 1, g: 2, b: 3, a: 255 })!.uses).toContainEqual(
      expect.objectContaining({ layer: "words", property: "text", range: { start: 2, end: 5 }, field: "underline_color" }),
    );
  });

  it("names the variable and the style, and counts locked, hidden and instance layers apart", () => {
    const { rows } = selectionValues(doc, parseId("page-1"), [parseId("frame")]);
    expect(colorRow(rows, { r: 12, g: 34, b: 56, a: 255 })!.source).toEqual({ kind: "token", id: "brand", name: "Brand" });
    expect(colorRow(rows, { r: 9, g: 8, b: 7, a: 255 })!.source).toEqual({ kind: "style", id: "card", name: "Card" });
    const grey = colorRow(rows, { r: 5, g: 5, b: 5, a: 255 })!;
    expect(grey.uses).toEqual([]);
    expect(grey.excluded).toEqual({ locked: ["locked"], hidden: ["hidden"], inInstances: ["inst", "inside"] });
  });

  it("sees fonts, sizes, corners, gaps and padding, and only the page asked for", () => {
    const { rows } = selectionValues(doc, parseId("page-1"), [parseId("frame")]);
    expect(rows.filter((row) => row.kind === "font").map((row) => row.value)).toEqual(expect.arrayContaining([
      { family: "Inter", weight: 700, italic: false },
      { family: "Amiri", weight: 400, italic: true },
    ]));
    expect(rows.filter((row) => row.kind === "text_size").map((row) => row.value).sort()).toEqual([16, 24]);
    expect(rows.filter((row) => row.kind === "corner").map((row) => row.value)).toContain(6);
    expect(rows.filter((row) => row.kind === "gap").map((row) => row.value)).toContain(8);
    expect(rows.filter((row) => row.kind === "padding").map((row) => row.value)).toContain(4);
    expect(selectionValues(doc, parseId("page-1"), [parseId("other")]).rows).toEqual([]);
    expect(selectionValues(doc, parseId("page-2"), [parseId("other")]).rows.map((row) => row.value))
      .toContainEqual({ r: 9, g: 9, b: 9, a: 255 });
  });

  it("replaces a token-backed radius and gap without changing their tokens", () => {
    const store = new DocumentStore({ document: structuredClone(doc) });
    const read = () => selectionValues(store.getDocument(), parseId("page-1"), [parseId("frame")]).rows;
    for (const [kind, token, value] of [["corner", "round", 2], ["gap", "space", 20]] as const) {
      const row = read().find((candidate) => candidate.kind === kind && candidate.source?.id === token);
      expect(row?.uses).toHaveLength(1);
      const result = replaceValue(store.getDocument(), row!.uses, { kind: "value", value });
      expect(result.ok && store.applyBatch(result.batch).ok).toBe(true);
      expect(read().find((candidate) => candidate.kind === kind && candidate.value === value)?.source).toBeNull();
      expect(read().some((candidate) => candidate.kind === kind && candidate.source?.id === token)).toBe(false);
    }
    expect(store.getDocument().tokens).toEqual(doc.tokens);
  });

  it("keeps uneven corners as one row and refuses a token that would flatten them", () => {
    const { rows } = selectionValues(doc, parseId("page-1"), [parseId("frame")]);
    const row = rows.find((candidate) => candidate.kind === "corner" && Array.isArray(candidate.value));
    expect(row?.value).toEqual([4, 8, 4, 8]);
    expect(replaceValue(doc, row!.uses, { kind: "token", token_id: "round" })).toMatchObject({ ok: false, reason: "token_kind", layer: { id: "child" } });
    const changed = replaceValue(doc, row!.uses, { kind: "value", value: [10, 8, 10, 8] });
    const store = new DocumentStore({ document: structuredClone(doc) });
    expect(changed.ok && store.applyBatch(changed.batch).ok).toBe(true);
    expect(selectionValues(store.getDocument(), parseId("page-1"), [parseId("child")]).rows).toContainEqual(
      expect.objectContaining({ kind: "corner", value: [10, 8, 10, 8] }),
    );
  });

});
