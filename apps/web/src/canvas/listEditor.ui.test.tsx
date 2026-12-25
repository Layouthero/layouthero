// text.lists.1 written on the canvas: markers, the keys of a list, the signs that start one and the clipboard.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PINNED_FONT_ID, listItemsOf, type TextBody, type TextListItem } from "@layouthero/core";
import { InlineTextEditor, type InlineTextEditorProps } from "./InlineTextEditor.tsx";
import { writeSelection } from "./RichTextSurface.tsx";
import { LISTS_KIND, readStyled } from "./textClipboard.ts";
import { drawnText } from "./textParagraphCommand.ts";
import { makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const bullet = (paragraph: number, level?: number): TextListItem => ({ paragraph, kind: "bullet", ...(level ? { level } : {}) });
const body = (over: Partial<TextBody>): TextBody => ({ characters: "", font_size: 20, font_id: PINNED_FONT_ID, ...over });

function open(text: Partial<TextBody>, over: Partial<InlineTextEditorProps> = {}) {
  const node = makeNode("a", "text", null, { text: body(text) });
  const document_ = makeDsDoc({ components: [], nodes: [node] });
  const onCommit = vi.fn<InlineTextEditorProps["onCommit"]>();
  const view = render(
    <InlineTextEditor
      nodeId="a" nodeName="a" pageId="page-1" initialText={node.text!.characters}
      {...drawnText(document_, node)}
      listItems={listItemsOf(node.text)}
      rect={{ x: 0, y: 0, width: 200, height: 100 }} camera={{ x: 0, y: 0, zoom: 2 }}
      onCommit={onCommit} onLeave={() => {}} onPause={() => {}} onCancel={() => {}} bidi={null}
      {...over}
    />,
  );
  const field = () => screen.getByRole("textbox") as HTMLElement;
  const input = (inputType: string, data?: string) =>
    fireEvent(field(), new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType, ...(data !== undefined ? { data } : {}) }));
  const type = (letters: string) => {
    for (const letter of letters) input("insertText", letter);
  };
  const caret = (characters: string, start: number, end = start) => {
    writeSelection(field(), characters, { start, end });
    fireEvent.keyUp(field(), { key: "Home" });
  };
  const key = (name: string, extra: object = {}) => fireEvent.keyDown(field(), { key: name, ...extra });
  const written = () => {
    key("Enter", { ctrlKey: true });
    return onCommit.mock.calls.at(-1)!;
  };
  const paragraphs = () => [...field().querySelectorAll<HTMLElement>("[data-paragraph]")];
  const markers = () => paragraphs().map((item) => item.dataset.marker ?? "");
  return { field, input, type, caret, key, written, paragraphs, markers, view };
}

describe("a list on the canvas", () => {
  it("shows a marker, an indent and the space between items, none of them letters of the text", () => {
    const { paragraphs, markers, field } = open({ characters: "a\nb\nc", list_items: [bullet(0), { paragraph: 1, kind: "number", level: 1 }], list_spacing: 3, paragraph_spacing: 7 });
    expect(markers()).toEqual(["•", "1.", ""]);
    expect(paragraphs().map((item) => item.style.getPropertyValue("--lh-item-indent"))).toEqual(["60px", "124px", ""]);
    expect(paragraphs().map((item) => item.style.marginTop)).toEqual(["", "6px", "14px"]);
    expect(field().textContent).toBe("abc");
  });

  it("writes back what it was given when nothing changed", () => {
    const { written } = open({ characters: "a\n", list_items: [bullet(0), bullet(1)] });
    expect(written()).toEqual(["a\n", undefined, [bullet(0), bullet(1)]]);
  });

  it("makes another item with Enter and leaves an empty one with a second Enter", () => {
    const { input, type, written, markers } = open({ characters: "a", list_items: [bullet(0)] });
    input("insertParagraph");
    expect(markers()).toEqual(["•", "•"]);
    input("insertParagraph");
    expect(markers()).toEqual(["•", ""]);
    type("b");
    expect(written()).toEqual(["a\nb", undefined, [bullet(0)]]);
  });

  it("moves an item with Tab and Shift+Tab, and leaves the field where there is nothing to move", () => {
    const { key, markers, caret } = open({ characters: "a\nb", list_items: [bullet(0), bullet(1)] });
    expect(key("Tab")).toBe(false);
    expect(markers()).toEqual(["•", "◦"]);
    expect(key("Tab", { shiftKey: true })).toBe(false);
    expect(markers()).toEqual(["•", "•"]);
    expect(key("Tab", { shiftKey: true })).toBe(true);
    caret("a\nb", 0);
    expect(key("Tab")).toBe(false);
    expect(markers()).toEqual(["•", "•"]);
  });

  it("takes Backspace at the start of an item for a level up, then for plain text", () => {
    const { key, caret, markers, written } = open({ characters: "a\nb", list_items: [bullet(0), bullet(1, 1)] });
    caret("a\nb", 2);
    expect(key("Backspace")).toBe(false);
    expect(markers()).toEqual(["•", "•"]);
    expect(key("Backspace")).toBe(false);
    expect(markers()).toEqual(["•", ""]);
    expect(written()).toEqual(["a\nb", undefined, [bullet(0)]]);
  });

  it("takes the Backspace of a touch keyboard the same way", () => {
    const { input, caret, markers } = open({ characters: "a", list_items: [bullet(0)] });
    caret("a", 0);
    input("deleteContentBackward");
    expect(markers()).toEqual([""]);
  });

  it("starts a list from a dash typed in the plain field, and one undo gives the letters back", () => {
    const { field, written, view } = open({ characters: "" });
    expect(field().tagName).toBe("TEXTAREA");
    fireEvent.change(field(), { target: { value: "-", selectionStart: 1 } });
    fireEvent.change(field(), { target: { value: "- ", selectionStart: 2 } });
    expect(field().tagName).toBe("DIV");
    expect(view.container.querySelector("[data-paragraph]")!.getAttribute("data-marker")).toBe("•");
    expect(document.activeElement).toBe(field());
    fireEvent.keyDown(field(), { key: "z", ctrlKey: true });
    expect(field().textContent).toBe("- ");
    expect(view.container.querySelector("[data-marker]")).toBeNull();
    expect(written()).toEqual(["- ", undefined, []]);
  });

  it("starts a numbered list at the number typed, also in the field with blocks", () => {
    const { type, written, markers } = open({ characters: "", paragraph_spacing: 4 });
    type("3. x");
    expect(markers()).toEqual(["3."]);
    expect(written()).toEqual(["x", undefined, [{ paragraph: 0, kind: "number", start: 3 }]]);
  });
});

/** A clipboard that keeps what is put on it. */
function clipboard(given: Record<string, string> = {}) {
  const kept = new Map(Object.entries(given));
  return { kept, getData: (kind: string) => kept.get(kind) ?? "", setData: (kind: string, value: string) => void kept.set(kind, value) };
}

describe("lists and the clipboard", () => {
  it("copies the items of whole paragraphs and pastes them into another text", () => {
    const from = open({ characters: "a\nbb", list_items: [bullet(0), bullet(1, 1)] });
    from.caret("a\nbb", 0, 4);
    const data = clipboard();
    fireEvent.copy(from.field(), { clipboardData: data });
    expect(data.kept.get("text/plain")).toBe("a\nbb");
    expect(JSON.parse(data.kept.get(LISTS_KIND)!)).toEqual([bullet(0), bullet(1, 1)]);
    from.view.unmount();
    const to = open({ characters: "" });
    fireEvent.paste(to.field(), { clipboardData: data });
    expect(to.markers()).toEqual(["•", "◦"]);
    expect(to.written()).toEqual(["a\nbb", undefined, [bullet(0), bullet(1, 1)]]);
  });

  it("copies no item for a part of one", () => {
    const { caret, field } = open({ characters: "abc", list_items: [bullet(0)] });
    caret("abc", 1, 3);
    const data = clipboard();
    fireEvent.copy(field(), { clipboardData: data });
    expect(data.kept.has(LISTS_KIND)).toBe(false);
  });

  it("takes the lists of a page with their depth and start, and its markers off the letters", () => {
    const html = '<ol start="4"><li>Ala<ul><li><b>Ola</b></li></ul></li><li>Ela</li></ol><p>1. not an item</p>';
    const read = readStyled(clipboard({ "text/plain": "4. Ala\n\t• Ola\n5. Ela\n1. not an item", "text/html": html }) as unknown as DataTransfer, false)!;
    expect(read.text).toBe("Ala\nOla\nEla\n1. not an item");
    expect(read.items).toEqual([{ paragraph: 0, kind: "number", start: 4 }, bullet(1, 1), { paragraph: 2, kind: "number", start: 4 }]);
    expect(read.runs).toEqual([{ start: 4, end: 7, font_weight: 700 }]);
    // With Shift, the letters alone.
    expect(readStyled(clipboard({ "text/plain": "4. Ala", "text/html": html }) as unknown as DataTransfer, true)).toEqual({ text: "4. Ala", runs: [] });
  });
});

describe("the list buttons of the bar over the text", () => {
  const faces = { text: { font_id: PINNED_FONT_ID }, typography: null };
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  const select = (characters: string, start: number, end: number, field: () => HTMLElement) => {
    writeSelection(field(), characters, { start, end });
    fireEvent.keyUp(field(), { key: "Home" });
  };

  it("makes the selected lines a list of bullets or numbers and takes it off again", () => {
    const { field, markers, written } = open({ characters: "a\nb\nc", list_items: [bullet(2)] }, { faces });
    select("a\nb\nc", 0, 3, field);
    expect(button("Punktowana")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button("Numerowana"));
    expect(button("Numerowana")).toHaveAttribute("aria-pressed", "true");
    expect(markers()).toEqual(["1.", "2.", "•"]);
    fireEvent.click(button("Numerowana"));
    expect(markers()).toEqual(["", "", "•"]);
    fireEvent.click(button("Punktowana"));
    expect(written()[2]).toEqual([bullet(0), bullet(1), bullet(2)]);
  });

  it("moves the selected items a level, as Tab does, where there is no Tab key", () => {
    const { field, markers } = open({ characters: "a\nb", list_items: [bullet(0), bullet(1)] }, { faces });
    select("a\nb", 2, 3, field);
    expect(button("Zmniejsz poziom listy").disabled).toBe(true);
    fireEvent.click(button("Zwiększ poziom listy"));
    expect(markers()).toEqual(["•", "◦"]);
    fireEvent.click(button("Zmniejsz poziom listy"));
    expect(markers()).toEqual(["•", "•"]);
  });

  it("starts a list in a plain text, whose field then shows it", () => {
    render(
      <InlineTextEditor
        nodeId="p" nodeName="p" pageId="page-1" initialText="plain" {...drawnText(makeDsDoc({ components: [], nodes: [] }), makeNode("p", "text", null, { text: body({ characters: "plain" }) }))}
        faces={faces} rect={{ x: 0, y: 0, width: 200, height: 100 }} camera={{ x: 0, y: 0, zoom: 2 }}
        onCommit={() => {}} onLeave={() => {}} onPause={() => {}} onCancel={() => {}} bidi={null}
      />,
    );
    const area = screen.getByRole<HTMLTextAreaElement>("textbox");
    area.setSelectionRange(0, 5);
    fireEvent.select(area);
    fireEvent.click(button("Punktowana"));
    expect(screen.getByRole("textbox").querySelector("[data-marker]")).toHaveAttribute("data-marker", "•");
  });
});
