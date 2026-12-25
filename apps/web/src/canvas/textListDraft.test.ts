import { describe, expect, it } from "vitest";
import { autoList, backspaceInList, enterInList, listDraft, paragraphAt, replaceRange, tabInList, type TextDraft } from "./textDraft.ts";

const caret = (at: number) => ({ start: at, end: at });
const bullet = (paragraph: number, level?: number) => ({ paragraph, kind: "bullet" as const, ...(level ? { level } : {}) });
const draft = (characters: string, ...items: NonNullable<TextDraft["items"]>): TextDraft => ({ characters, runs: [], ...(items.length ? { items } : {}) });

describe("lists in the draft of the editor", () => {
  it("finds the paragraph of a caret, counting characters and not code units", () => {
    expect(paragraphAt("😀a\nbb\n", 4)).toEqual({ paragraph: 1, start: 3, end: 5 });
    expect(paragraphAt("a\n", 2)).toEqual({ paragraph: 1, start: 2, end: 2 });
    expect(paragraphAt("", 0)).toEqual({ paragraph: 0, start: 0, end: 0 });
  });

  it("gives Enter another item, and leaves an empty item level by level", () => {
    const more = replaceRange(draft("a", bullet(0)), 1, 1, "\n");
    expect(more.items).toEqual([bullet(0), bullet(1)]);
    const deep = draft("a\n", bullet(0), bullet(1, 1));
    const up = enterInList(deep, caret(2))!;
    expect(up.items).toEqual([bullet(0), bullet(1)]);
    const out = enterInList(up, caret(2))!;
    expect(out).toEqual(draft("a\n", bullet(0)));
    expect(enterInList(out, caret(2))).toBeNull();
    expect(enterInList(deep, caret(1))).toBeNull();
  });

  it("takes Backspace at the start of an item for a level up, then for plain text", () => {
    const list = draft("a\nb", bullet(0), bullet(1, 1));
    expect(backspaceInList(list, caret(2))!.items).toEqual([bullet(0), bullet(1)]);
    expect(backspaceInList(draft("a\nb", bullet(0), bullet(1)), caret(2))!.items).toEqual([bullet(0)]);
    expect(backspaceInList(draft("a", bullet(0)), caret(0))).toEqual(draft("a"));
    expect(backspaceInList(list, caret(3))).toBeNull();
    expect(backspaceInList(draft("a\nb"), caret(2))).toBeNull();
  });

  it("moves items a level with Tab and leaves the field where there is no level to move", () => {
    const list = draft("a\nb\nc", bullet(0), bullet(1), bullet(2));
    expect(tabInList(list, { start: 2, end: 4 }, false)!.items).toEqual([bullet(0), bullet(1, 1), bullet(2, 1)]);
    expect(tabInList(list, caret(0), false)!.items).toEqual(list.items);
    expect(tabInList(list, caret(2), true)).toBeNull();
    expect(tabInList(draft("a"), caret(0), false)).toBeNull();
  });

  it("starts a list from a dash, a star or a number typed at the start of a plain line", () => {
    expect(autoList(draft("- "), caret(2))).toEqual({ draft: draft("", bullet(0)), selection: caret(0) });
    expect(autoList(draft("x\n* rest"), caret(4))).toEqual({ draft: draft("x\nrest", bullet(1)), selection: caret(2) });
    expect(autoList(draft("3. "), caret(3))!.draft.items).toEqual([{ paragraph: 0, kind: "number", start: 3 }]);
    for (const [text, at] of [["a - ", 4], ["-- ", 3], ["1000000. ", 9], ["-a", 2]] as const) expect(autoList(draft(text), caret(at)), text).toBeNull();
    expect(autoList(draft("- ", bullet(0)), caret(2))).toBeNull();
  });

  it("makes and unmakes lists over whole paragraphs", () => {
    const list = listDraft(draft("a\nb"), 0, 1, { kind: "number" });
    expect(list.items).toEqual([{ paragraph: 0, kind: "number" }, { paragraph: 1, kind: "number" }]);
    expect(listDraft(list, 0, 1, null)).toEqual(draft("a\nb"));
  });
});
