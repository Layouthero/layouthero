// @vitest-environment jsdom
// V5-E03 (0.3.10): Japanese and Korean in the text field over the canvas: the engine's letters, and no
// half of an input method's composition anywhere outside the field.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../i18n/index.ts";
import * as fonts from "./emojiFont.ts";
import { engineFontFamily } from "./engineFaces.ts";
import { InlineTextEditor, type InlineTextEditorProps } from "./InlineTextEditor.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function open(over: Partial<InlineTextEditorProps> = {}) {
  const calls = { onCommit: vi.fn(), onLeave: vi.fn(), onPause: vi.fn(), onCancel: vi.fn(), onType: vi.fn() };
  const view = render(
    <InlineTextEditor
      nodeId="t" nodeName="Title" pageId="p" initialText="abc" fontSize={20} fontFamily={engineFontFamily("inter-regular-4.0")}
      rect={{ x: 0, y: 100, width: 300, height: 40 }} camera={{ x: 0, y: 0, zoom: 1 }}
      cjk={{ document: "ja" }}
      {...calls}
      {...over}
    />,
  );
  return { ...calls, ...view };
}

const field = () => screen.getByRole("textbox", { name: /Title/ }) as HTMLTextAreaElement;
const editor = () => document.querySelector<HTMLElement>(".lh-canvas-inline-editor")!;
const type = (value: string) => fireEvent.change(field(), { target: { value } });

describe("the letters of the field", () => {
  it("are those of the layer's language, with the file the engine draws with", () => {
    open();
    expect(editor().lang).toBe("");
    expect(field().style.fontFamily).not.toContain("CJK");
    type("abc 漢");
    expect(editor().lang).toBe("ja");
    expect(field().style.fontFamily).toMatch(/LayoutHero Inter[^,]*".*"LayoutHero CJK ja", Inter, sans-serif$/);
    type("abc 한");
    expect(editor().lang).toBe("ko");
    expect(field().style.fontFamily).toContain('"LayoutHero CJK ko"');
  });

  it("follow the language set on the layer, and break as the engine does", () => {
    open({ initialText: "漢字", cjk: { document: "ja", layer: "ko" } });
    expect(editor().lang).toBe("ko");
    expect(field().style.wordBreak).toBe("normal");
  });

  it("stay the computer's in a document without the switch", () => {
    open({ initialText: "漢字", cjk: undefined });
    expect(editor().lang).toBe("");
  });

  it("are the engine's while the first ones of a document are typed, and its file is read", async () => {
    const asked = vi.spyOn(fonts, "ensureCjkFont").mockResolvedValue(true);
    open({ cjk: undefined, firstCjk: () => true });
    expect(asked).not.toHaveBeenCalled();
    type("abc かな");
    await waitFor(() => expect(editor().lang).toBe("ja"));
    expect(field().style.fontFamily).toContain('"LayoutHero CJK ja"');
    expect(asked.mock.calls.map(([font]) => `${font.language} ${font.weight}`)).toEqual(["ja 400"]);
    type("abc 한글");
    expect(editor().lang).toBe("ko");
    type("abc 汉语说话");
    expect(editor().lang).toBe("zh-Hans");
    asked.mockRestore();
  });

  it("stay the computer's where the document keeps those it has", () => {
    open({ cjk: undefined, firstCjk: () => false });
    type("abc かな");
    expect(editor().lang).toBe("");
  });
});

describe("a composition of an input method", () => {
  it("is not measured or shown beside the field until it ends", () => {
    const { onType } = open();
    onType.mockClear();
    fireEvent.compositionStart(field());
    type("abcn");
    type("abcに");
    expect(onType).not.toHaveBeenCalled();
    type("abc日本");
    fireEvent.compositionEnd(field());
    expect(onType).toHaveBeenLastCalledWith("abc日本", expect.anything());
  });

  it("is not saved half written when the page goes away", () => {
    const { onPause } = open();
    type("abcd");
    fireEvent.compositionStart(field());
    type("abcdに");
    window.dispatchEvent(new Event("pagehide"));
    expect(onPause).toHaveBeenLastCalledWith("abcd");
  });

  it("is not saved half written when the editor is taken away", () => {
    const { onLeave, unmount } = open();
    fireEvent.compositionStart(field());
    type("abcに");
    unmount();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it("is ended by Enter without ending the text", () => {
    const { onCommit } = open();
    fireEvent.compositionStart(field());
    type("abc日本");
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true, isComposing: true });
    fireEvent.compositionEnd(field());
    // Safari ends the composition first and only then sends the key, with this code.
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true, keyCode: 229 });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.keyDown(field(), { key: "Enter", ctrlKey: true });
    expect(onCommit).toHaveBeenCalledWith("abc日本");
  });
});

// 0.3.11: a pinyin input method keeps Latin letters in the field until a word is chosen.
describe("a composition of pinyin", () => {
  const zh = { initialText: "abc ", cjk: { document: "zh-Hans" as const } };

  it("neither turns the font on nor is measured while its Latin letters stand in the field", () => {
    const { onType } = open(zh);
    onType.mockClear();
    fireEvent.compositionStart(field());
    for (const typed of ["abc z", "abc zhong", "abc zhong'wen"]) type(typed);
    expect(onType).not.toHaveBeenCalled();
    expect(editor().lang).toBe("");
    expect(field().style.fontFamily).not.toContain("CJK");
    type("abc 中文");
    fireEvent.compositionEnd(field());
    expect(onType).toHaveBeenLastCalledWith("abc 中文", expect.anything());
    expect(editor().lang).toBe("zh-Hans");
    expect(field().style.fontFamily).toContain('"LayoutHero CJK zh-Hans"');
  });

  it("is not saved half written when the page goes away, the focus leaves or the editor is taken away", () => {
    const { onPause, onLeave, unmount } = open(zh);
    fireEvent.compositionStart(field());
    type("abc zhong'wen");
    window.dispatchEvent(new Event("pagehide"));
    expect(onPause).toHaveBeenLastCalledWith("abc ");
    field().focus();
    field().blur();
    expect(onLeave).not.toHaveBeenCalled();
    unmount();
    expect(onLeave.mock.calls.flat()).not.toContain("abc zhong'wen");
  });

  it("keeps the focus waiting for the chosen word, which is then saved", () => {
    const { onLeave } = open(zh);
    field().focus();
    fireEvent.compositionStart(field());
    type("abc zhong'wen");
    field().blur();
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.compositionEnd(field(), { target: { value: "abc 中文" } });
    expect(onLeave.mock.calls).toEqual([["abc 中文"]]);
  });
});
