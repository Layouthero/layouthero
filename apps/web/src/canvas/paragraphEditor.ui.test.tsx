// text.paragraph.2 written on the canvas: paragraphs as blocks, forced breaks, justify, the vertical place and trim.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PINNED_FONT_ID, runsOf, type StyledRange, type TextBody } from "@layouthero/core";
import { InlineTextEditor, type InlineTextEditorProps } from "./InlineTextEditor.tsx";
import { drawnText } from "./textParagraphCommand.ts";
import { makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const body = (over: Partial<TextBody>): TextBody => ({ characters: "", font_size: 20, font_id: PINNED_FONT_ID, ...over });

function open(text: Partial<TextBody>, over: Partial<InlineTextEditorProps> = {}) {
  const node = makeNode("a", "text", null, { text: body(text) });
  const document = makeDsDoc({ components: [], nodes: [node] });
  const onCommit = vi.fn<(characters: string, runs?: StyledRange[]) => void>();
  render(
    <InlineTextEditor
      nodeId="a" nodeName="a" pageId="page-1" initialText={node.text!.characters}
      {...drawnText(document, node)}
      runs={runsOf(node.text)}
      rect={{ x: 0, y: 0, width: 200, height: 100 }} camera={{ x: 0, y: 0, zoom: 2 }}
      onCommit={onCommit} onLeave={() => {}} onPause={() => {}} onCancel={() => {}} bidi={null}
      {...over}
    />,
  );
  const field = screen.getByRole("textbox") as HTMLElement;
  const input = (inputType: string, data?: string) =>
    fireEvent(field, new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType, ...(data !== undefined ? { data } : {}) }));
  const written = () => {
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    return onCommit.mock.calls.at(-1)!;
  };
  const paragraphs = () => [...field.querySelectorAll<HTMLElement>("[data-paragraph]")];
  return { field, input, written, paragraphs };
}

describe("a text whose paragraphs are blocks", () => {
  it("is written with the letter spacing of the layer and never with that of the app around it", () => {
    expect(open({ characters: "plain" }).field.style.letterSpacing).toBe("normal");
    document.body.replaceChildren();
    expect(open({ characters: "spaced", paragraph_spacing: 4 }).field.style.letterSpacing).toBe("normal");
    document.body.replaceChildren();
    expect(open({ characters: "wide", letter_spacing: 3 }).field.style.letterSpacing).toBe("6px");
  });

  it("takes the focus when it opens, also a text that is written with its styles from the start", () => {
    for (const text of [{ characters: "plain" }, { characters: "styled", runs: [{ start: 0, end: 2, underline: true }] }, { characters: "spaced", paragraph_spacing: 4 }]) {
      const { field } = open(text);
      expect(document.activeElement, text.characters).toBe(field);
      document.body.replaceChildren();
    }
  });

  it("shows one block for each paragraph with the space between them, scaled", () => {
    const { paragraphs, field } = open({ characters: "one\n\nthree\u2028four\n", paragraph_spacing: 6, paragraph_indent: 10 });
    expect(paragraphs().map((item) => item.textContent)).toEqual(["one", "", "threefour", ""]);
    expect(paragraphs().map((item) => item.style.marginTop)).toEqual(["", "12px", "12px", "12px"]);
    expect(paragraphs()[2]!.querySelectorAll("br[data-break]")).toHaveLength(1);
    expect(field.style.textIndent).toBe("20px");
  });

  it("writes the same characters back, also with empty paragraphs and a last line feed", () => {
    for (const characters of ["", "a\n", "\n\n", "a\u2028", "a\u2028b\nc"]) {
      const { written } = open({ characters, paragraph_spacing: 4 });
      expect(written()).toEqual([characters]);
      document.body.replaceChildren();
    }
  });

  it("starts a paragraph with Enter and breaks a line inside one with Shift+Enter", () => {
    const { input, written, paragraphs } = open({ characters: "ab", paragraph_spacing: 4 });
    input("insertParagraph");
    input("insertText", "c");
    input("insertLineBreak");
    input("insertText", "d");
    expect(paragraphs()).toHaveLength(2);
    expect(written()).toEqual(["ab\nc\u2028d"]);
  });

  // WebKit names the edit of Shift+Enter a new paragraph, so the key decides.
  it("breaks the line on the keys Shift+Enter, whatever the browser would call the edit", () => {
    const { field, written, paragraphs } = open({ characters: "ab", paragraph_spacing: 4 });
    expect(fireEvent.keyDown(field, { key: "Enter", shiftKey: true })).toBe(false);
    expect(paragraphs()).toHaveLength(1);
    expect(written()).toEqual(["ab\u2028"]);
  });

  it("removes a break and a line feed with Backspace", () => {
    const { input, written } = open({ characters: "a\u2028b\nc", paragraph_spacing: 4 });
    for (let i = 0; i < 4; i += 1) input("deleteContentBackward");
    expect(written()).toEqual(["a"]);
  });

  it("copies a forced break as a line feed for others and keeps it for itself", () => {
    const { field, written } = open({ characters: "a\u2028b\nc", paragraph_spacing: 4 });
    const data = new Map<string, string>();
    const clipboardData = { setData: (kind: string, value: string) => void data.set(kind, value), getData: (kind: string) => data.get(kind) ?? "" };
    const select = () => {
      const range = document.createRange();
      range.selectNodeContents(field);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
      fireEvent.keyUp(field, { key: "a" });
    };
    field.focus();
    select();
    fireEvent.copy(field, { clipboardData });
    expect(data.get("text/plain")).toBe("a\nb\nc");
    select();
    fireEvent.paste(field, { clipboardData });
    expect(written()).toEqual(["a\u2028b\nc"]);
  });

  it("keeps the styles of parts in their paragraphs", () => {
    const runs = [{ start: 2, end: 6, font_weight: 700 }];
    const { paragraphs, written } = open({ characters: "abc\ndef", paragraph_spacing: 4, runs });
    expect(paragraphs().map((item) => item.querySelector("span")?.textContent)).toEqual(["c", "de"]);
    expect(written()).toEqual(["abc\ndef", runs]);
  });
});

describe("the other paragraph fields on the canvas", () => {
  it("keeps a plain field, with Shift+Enter a line feed, for justify and the vertical place", () => {
    const { field } = open({ characters: "a", justify: true, align: "center", vertical_align: "bottom" });
    expect(field.tagName).toBe("TEXTAREA");
    expect(field.style.textAlign).toBe("justify");
    expect(field.style.textAlignLast).toBe("center");
    expect(field.closest<HTMLElement>("[data-inline-editor]")!.style.justifyContent).toBe("safe flex-end");
  });

  it("moves a trimmed field up by what the trim leaves out", () => {
    const { field } = open({ characters: "H", line_height: 24, trim: "cap" });
    // Inter at 20 px with lines of 24: 4.72 px are left out above and below, twice that at zoom 2.
    expect(Number.parseFloat(field.style.marginTop)).toBeCloseTo(-9.45, 1);
    expect(field.style.marginBottom).toBe(field.style.marginTop);
  });
});
