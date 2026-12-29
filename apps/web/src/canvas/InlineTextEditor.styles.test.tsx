// @vitest-environment jsdom
// The styles of a selected part of a text, set while it is written on the canvas (`text.runs.1`).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StyledRange } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import * as emojiFont from "./emojiFont.ts";
import { InlineTextEditor, type InlineTextEditorProps } from "./InlineTextEditor.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function open(over: Partial<InlineTextEditorProps> = {}) {
  const calls = { onCommit: vi.fn(), onLeave: vi.fn(), onPause: vi.fn(), onCancel: vi.fn() };
  render(
    <InlineTextEditor
      nodeId="t" nodeName="Title" pageId="p" initialText="Hello brave world" fontSize={20}
      rect={{ x: 0, y: 100, width: 300, height: 40 }} camera={{ x: 0, y: 0, zoom: 1 }}
      faces={{ text: { font_id: "inter-regular-4.0" }, typography: null }}
      {...calls}
      {...over}
    />,
  );
  return calls;
}

const textarea = () => screen.getByRole("textbox", { name: /Title/ }) as HTMLTextAreaElement;
const select = (start: number, end: number) => {
  const field = textarea();
  field.setSelectionRange(start, end);
  fireEvent.select(field);
};
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const surface = () => document.querySelector<HTMLDivElement>(".lh-canvas-inline-rich")!;
const commit = () => fireEvent.keyDown(document.querySelector(".lh-canvas-inline-textarea")!, { key: "Enter", ctrlKey: true });

/** Selects characters `[start, end)` of the field with styles. */
function selectRich(start: number, end: number) {
  const point = (offset: number): [Node, number] => {
    const walker = document.createTreeWalker(surface(), NodeFilter.SHOW_TEXT);
    let left = offset;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (left <= node.length) return [node, left];
      left -= node.length;
    }
    throw new Error("past the end");
  };
  act(() => {
    surface().focus();
    document.getSelection()!.setBaseAndExtent(...point(start), ...point(end));
    document.dispatchEvent(new Event("selectionchange"));
  });
}
const input = (inputType: string, data?: string) =>
  act(() => {
    surface().dispatchEvent(new InputEvent("beforeinput", { inputType, data: data ?? null, bubbles: true, cancelable: true }));
  });

describe("color emoji in the editor", () => {
  it("opens in the field with styles and keeps the variation selector inside each sign", () => {
    // The font of the page says, in a cmap format 14 table, that every base of it takes U+FE0F as its default
    // variation, so the cluster stays in the font in every browser. The selector is part of the sign's own
    // element, with the emoji font alone, so no text face takes it.
    open({ initialText: "Love ❤️ ⚠️ ©", emoji: true });
    const field = surface();
    expect(field).not.toBeNull();
    expect(field.textContent).toBe("Love ❤️ ⚠️ ©");
    expect([...field.querySelectorAll("span")].filter((span) => span.textContent === "\uFE0F")).toHaveLength(0);
    const signs = [...field.querySelectorAll("span")].filter((span) => span.style.fontFamily.includes("LayoutHero Emoji"));
    expect(signs).toHaveLength(2);
    expect(signs.map((span) => span.textContent)).toEqual(["❤️", "⚠️"]);
  });

  it("shows the first emoji of a document with the font of the canvas while it is typed", async () => {
    const asked = vi.spyOn(emojiFont, "ensureEmojiFont").mockResolvedValue(true);
    open({ initialText: "Hi ", fontFamily: '"LayoutHero Inter", Inter, sans-serif', firstEmoji: () => true });
    expect(document.querySelector(".lh-canvas-inline-rich")).toBeNull();
    textarea().focus();
    fireEvent.change(textarea(), { target: { value: "Hi 1️⃣" } });
    textarea().setSelectionRange(6, 6);
    await waitFor(() => expect(surface()).not.toBeNull());
    // What is typed next stands after the sign.
    input("insertText", "!");
    expect(surface().textContent).toBe("Hi 1️⃣!");
    input("deleteContentBackward");
    expect(surface().textContent).toBe("Hi 1️⃣");
    expect([...surface().querySelectorAll("span")].filter((span) => span.style.fontFamily.includes("LayoutHero Emoji")).map((span) => span.textContent)).toEqual(["1️⃣"]);
    asked.mockRestore();
  });

  it("leaves the emoji to the computer where the document keeps those it has, or the font cannot be read", async () => {
    const asked = vi.spyOn(emojiFont, "ensureEmojiFont").mockResolvedValue(false);
    open({ initialText: "Hi ", firstEmoji: () => false });
    fireEvent.change(textarea(), { target: { value: "Hi 😀" } });
    expect(asked).not.toHaveBeenCalled();
    cleanup();
    open({ initialText: "Hi ", firstEmoji: () => true });
    fireEvent.change(textarea(), { target: { value: "Hi 😀" } });
    await act(async () => {});
    expect(asked).toHaveBeenCalledOnce();
    expect(document.querySelector(".lh-canvas-inline-rich")).toBeNull();
    asked.mockRestore();
  });
});

describe("styles of a part of a text in the editor", () => {
  it("a press that brings the focus back from the style bar leaves the letters under it as they are until the release", () => {
    open({ runs: [{ start: 0, end: 5, underline: {} }] as StyledRange[] });
    selectRich(6, 11);
    const size = document.querySelector<HTMLInputElement>(".lh-text-bar-size")!;
    act(() => size.focus());
    expect(surface().querySelector("[data-marked]")).not.toBeNull();
    fireEvent.change(size, { target: { value: "30" } });
    const last = surface().lastChild!;
    // The browser gives the focus after the press, and the size is set by that; the caret comes last.
    fireEvent.mouseDown(surface());
    act(() => surface().focus());
    expect(surface().lastChild).toBe(last);
    expect(surface().querySelector("[data-marked]")).toBeNull();
    document.getSelection()!.setBaseAndExtent(last, last.textContent!.length, last, last.textContent!.length);
    fireEvent.mouseUp(surface());
    expect([...surface().querySelectorAll("span")].map((span) => [span.textContent, span.style.fontSize])).toEqual([["Hello", ""], ["brave", "30px"]]);
    input("insertText", "!");
    expect(surface().textContent).toBe("Hello brave world!");
  });

  it("shows the style bar only when letters are selected", () => {
    open();
    expect(screen.queryByRole("toolbar")).toBeNull();
    select(6, 11);
    expect(screen.getByRole("toolbar", { name: "Style of the selected text" })).toBeTruthy();
    select(3, 3);
    expect(screen.queryByRole("toolbar")).toBeNull();
  });

  it("makes the selected letters bold, shows it in the field and writes the range", () => {
    const { onCommit, onLeave } = open();
    textarea().focus();
    select(6, 11);
    press("Bold");
    const span = surface().querySelector("span")!;
    expect(span.textContent).toBe("brave");
    expect(span.style.fontWeight).toBe("700");
    expect(surface().textContent).toBe("Hello brave world");
    expect(document.activeElement).toBe(surface());
    expect(onLeave).not.toHaveBeenCalled();
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave world", [{ start: 6, end: 11, font_weight: 700 }]);
  });

  it("a text without styles is written as before, with the characters only", () => {
    const { onCommit } = open();
    fireEvent.change(textarea(), { target: { value: "Plain" } });
    commit();
    expect(onCommit.mock.calls).toEqual([["Plain"]]);
  });

  it("says that the typeface has no italic and slants nothing", () => {
    const { onCommit } = open();
    select(0, 5);
    press("Italic");
    expect(screen.getByRole("status").textContent).toBe("Inter has no italic. Add its italic file to the project.");
    expect(surface()).toBeNull();
    commit();
    expect(onCommit.mock.calls).toEqual([["Hello brave world"]]);
  });

  it("goes on in the text after a link, though the field changes with the first style", () => {
    open();
    select(12, 17);
    press("Link");
    const field = screen.getByLabelText("Address");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "https://example.org/world" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(document.activeElement).toBe(surface());
  });

  it("sets a link, and refuses an unsafe address", () => {
    const { onCommit } = open();
    select(12, 17);
    press("Link");
    const address = screen.getByLabelText("Address");
    fireEvent.change(address, { target: { value: "javascript:alert(1)" } });
    fireEvent.keyDown(address, { key: "Enter" });
    expect(screen.getByRole("status").textContent).toContain("Start the address with https://");
    expect(surface()).toBeNull();
    fireEvent.change(address, { target: { value: "https://example.org/world" } });
    fireEvent.keyDown(address, { key: "Enter" });
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave world", [{ start: 12, end: 17, link: "https://example.org/world" }]);
  });

  it("keeps the selected letters marked while a field of the style bar has the focus", () => {
    open();
    const mark = () => document.querySelector(".lh-canvas-inline-marks mark");
    act(() => textarea().focus());
    select(12, 17);
    expect(mark()).toBeNull();
    press("Link");
    act(() => screen.getByLabelText("Address").focus());
    expect(mark()?.textContent).toBe("world");
    act(() => textarea().focus());
    expect(mark()).toBeNull();
  });

  const styled: StyledRange[] = [
    { start: 0, end: 5, font_weight: 700 },
    { start: 6, end: 11, underline: true },
    { start: 12, end: 17, strikethrough: true },
  ];

  it("removing a part from the middle leaves the styles of its neighbours", () => {
    const { onCommit } = open({ runs: styled });
    selectRich(6, 12);
    input("deleteContentBackward");
    expect(surface().textContent).toBe("Hello world");
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello world", [styled[0], { start: 6, end: 11, strikethrough: true }]);
  });

  it("typed letters take the style of the letter before them, and undo takes them back in one step", () => {
    const { onCommit } = open({ runs: styled });
    selectRich(5, 5);
    input("insertText", "!");
    input("insertText", "!");
    expect(surface().textContent).toBe("Hello!! brave world");
    fireEvent.keyDown(surface(), { key: "z", ctrlKey: true });
    expect(surface().textContent).toBe("Hello brave world");
    fireEvent.keyDown(surface(), { key: "z", ctrlKey: true, shiftKey: true });
    commit();
    expect(onCommit.mock.calls[0]![1]![0]).toEqual({ start: 0, end: 7, font_weight: 700 });
  });

  it("removes one character, and an emoji as a whole, at the caret", () => {
    open({ initialText: "ab👍🏽cd", runs: [{ start: 0, end: 1, underline: true }] });
    selectRich(6, 6);
    input("deleteContentBackward");
    expect(surface().textContent).toBe("abcd");
  });

  it("undo takes away the style that was just set", () => {
    const { onCommit } = open();
    textarea().focus();
    select(0, 5);
    press("Underline");
    fireEvent.keyDown(surface(), { key: "z", ctrlKey: true });
    expect(surface().querySelector("[style*='underline']")).toBeNull();
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave world", []);
  });

  it("reads what an input method wrote and moves the ranges with it", () => {
    const { onCommit } = open({ initialText: "ni hao", runs: [{ start: 3, end: 6, underline: true }] });
    selectRich(0, 2);
    fireEvent.compositionStart(surface());
    act(() => {
      (surface().firstChild as Text).data = "你 ";
    });
    fireEvent.compositionEnd(surface());
    commit();
    expect(onCommit).toHaveBeenCalledWith("你 hao", [{ start: 2, end: 5, underline: true }]);
  });

  /** A clipboard with these kinds, as a paste or a copy event sees it. */
  const clipboard = (kinds: Record<string, string>) => ({ getData: (kind: string) => kinds[kind] ?? "", setData: (kind: string, value: string) => void (kinds[kind] = value), kinds });
  const paste = (element: Element, kinds: Record<string, string>) => fireEvent.paste(element, { clipboardData: clipboard(kinds) });

  it("pastes the bold, the lines and the safe links of a page, and nothing else of it", () => {
    const { onCommit } = open({ initialText: "Say " });
    act(() => textarea().focus());
    select(4, 4);
    paste(textarea(), {
      "text/plain": "bold and more",
      "text/html": '<p style="color:red"><b>bold</b> <u>and</u> <a href="https://example.org/">more</a><a href="javascript:alert(1)"></a></p><img src=x onerror=alert(1)>',
    });
    expect(surface().textContent).toBe("Say bold and more");
    commit();
    expect(onCommit).toHaveBeenCalledWith("Say bold and more", [
      { start: 4, end: 8, font_weight: 700 },
      { start: 9, end: 12, underline: true },
      { start: 13, end: 17, link: "https://example.org/" },
    ]);
  });

  it("does not bring a typeface or an italic that this project has no face for", () => {
    const { onCommit } = open({ initialText: "Say " });
    act(() => textarea().focus());
    select(4, 4);
    paste(textarea(), {
      "text/plain": "it",
      "application/x-layouthero-text": JSON.stringify([{ start: 0, end: 2, font_family: "Elsewhere", italic: true, font_weight: 700 }]),
    });
    commit();
    expect(onCommit).toHaveBeenCalledWith("Say it", [{ start: 4, end: 6, font_weight: 700 }]);
  });

  it("keeps a paste to itself: the canvas must not take it as new layers", () => {
    const outside = vi.fn();
    window.addEventListener("paste", outside);
    try {
      open();
      act(() => textarea().focus());
      select(0, 0);
      paste(textarea(), { "text/plain": "a", "text/html": "<b>a</b>" });
      paste(surface(), { "text/plain": "b" });
      // A picture: nothing to write, and still nothing for the canvas.
      paste(surface(), {});
      expect(outside).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("paste", outside);
    }
  });

  it("pastes without formatting when Shift is held, in the style of the place", () => {
    const { onCommit } = open({ runs: [styled[0]!] });
    selectRich(5, 5);
    fireEvent.keyDown(surface(), { key: "V", ctrlKey: true, shiftKey: true });
    paste(surface(), { "text/plain": "!", "text/html": "<u>!</u>" });
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello! brave world", [{ start: 0, end: 6, font_weight: 700 }]);
  });

  it("pastes the tabs between the cells of a spreadsheet as spaces, in a plain field and in a styled one", () => {
    const plain = open({ initialText: "Say " });
    act(() => textarea().focus());
    select(4, 4);
    paste(textarea(), { "text/plain": "a\tb" });
    expect(textarea().value).toBe("Say a b");
    commit();
    expect(plain.onCommit.mock.calls[0]![0]).toBe("Say a b");
    cleanup();
    const { onCommit } = open({ runs: [styled[0]!] });
    selectRich(17, 17);
    paste(surface(), { "text/plain": "\tc" });
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave world c", [styled[0]!]);
  });

  it("copies the styles of the selected letters and pastes them back", () => {
    const { onCommit } = open({ runs: [{ start: 6, end: 11, case: "upper", position: "super" }] });
    selectRich(6, 11);
    const data = clipboard({});
    fireEvent.copy(surface(), { clipboardData: data });
    expect(data.kinds["text/plain"]).toBe("brave");
    selectRich(17, 17);
    paste(surface(), data.kinds);
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave worldbrave", [
      { start: 6, end: 11, case: "upper", position: "super" },
      { start: 17, end: 22, case: "upper", position: "super" },
    ]);
  });

  it("turns bold off back to the weight of the text, not to Regular", () => {
    const light = { text: { font_id: "inter-regular-4.0" }, typography: { font_family: "Inter", font_weight: 300 } };
    const { onCommit } = open({ faces: light });
    act(() => textarea().focus());
    select(0, 5);
    press("Bold");
    expect(surface().querySelector("span")!.style.fontWeight).toBe("700");
    press("Bold");
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave world", []);
  });

  it("gives the next typed letters the style chosen at the caret, until the caret moves", () => {
    const { onCommit } = open();
    act(() => textarea().focus());
    select(5, 5);
    fireEvent.keyDown(textarea(), { key: "b", ctrlKey: true });
    input("insertText", "!");
    input("insertText", "?");
    selectRich(0, 0);
    fireEvent.keyDown(surface(), { key: "u", ctrlKey: true });
    selectRich(3, 3);
    input("insertText", "x");
    commit();
    expect(onCommit).toHaveBeenCalledWith("Helxlo!? brave world", [{ start: 6, end: 8, font_weight: 700 }]);
  });

  it("sets letter case, superscript and the look of an underline from the bar", () => {
    const { onCommit } = open();
    act(() => textarea().focus());
    select(0, 5);
    fireEvent.change(screen.getByLabelText("Letter case"), { target: { value: "upper" } });
    expect(surface().querySelector("span")!.style.textTransform).toBe("uppercase");
    press("Superscript");
    press("Underline");
    press("Underline options");
    fireEvent.change(screen.getByLabelText("Thickness"), { target: { value: "3" } });
    fireEvent.keyDown(screen.getByLabelText("Thickness"), { key: "Enter" });
    fireEvent.change(screen.getByLabelText("Offset"), { target: { value: "-2" } });
    fireEvent.keyDown(screen.getByLabelText("Offset"), { key: "Enter" });
    fireEvent.change(screen.getByLabelText("Underline color"), { target: { value: "#c80000" } });
    commit();
    expect(onCommit).toHaveBeenCalledWith("Hello brave world", [
      { start: 0, end: 5, case: "upper", position: "super", underline: true, underline_thickness: 3, underline_offset: -2, underline_color: { r: 200, g: 0, b: 0, a: 255 } },
    ]);
  });

  it("writes the text with its styles when the user presses elsewhere", () => {
    const { onLeave } = open({ runs: styled });
    fireEvent.pointerDown(document.body);
    expect(onLeave).toHaveBeenCalledWith("Hello brave world", styled);
  });
});

describe("V5-E03: a line with emoji is as high as the canvas draws it", () => {
  const red = [{ start: 0, end: 4, color: { r: 200, g: 0, b: 0, a: 255 } }] as StyledRange[];
  const field = (over: Partial<InlineTextEditorProps>) => {
    open({ initialText: "Love ❤️ you", runs: red, lineHeight: 24, emoji: true, ...over });
    const height = surface().style.lineHeight;
    cleanup();
    return height;
  };

  it("states the height where every part has the face and size of the text", () => {
    expect(field({})).toBe("24px");
  });

  it("leaves each part its own height without emoji, or where a part has another size", () => {
    expect(field({ initialText: "Love you" })).toBe("normal");
    expect(field({ emoji: false })).toBe("normal");
    expect(field({ runs: [{ start: 0, end: 4, font_size: 40 }] as StyledRange[] })).toBe("normal");
  });
});
