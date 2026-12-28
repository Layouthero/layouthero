// P2-B-14: characters without a font are named over the canvas, from the engine's report.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { CJK_FONTS, PINNED_FONT_ID, type Node } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { ensureCjkFont, ensureEmojiFont } from "./emojiFont.ts";
import { MissingGlyphNotice, missingGlyphsOf } from "./MissingGlyphNotice.tsx";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const text = (id: string, characters: string): Node =>
  makeSurfaceNode(id, { kind: "text", name: `Tekst ${id}`, text: { characters, font_size: 16, font_id: PINNED_FONT_ID } });
const pageOf = (...nodes: Node[]) => makeSurfaceDocument(nodes).manifest.pages[0]!;
const missing = (nodeId: string | null, ...ranges: Array<[number, number, string]>): RendererDiagnostic => ({
  code: "MISSING_GLYPH", nodeId, message: "engine words", ranges: ranges.map(([start, end, codepoint]) => ({ start, end, codepoint })),
});

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("P2-B-14 notice about characters without a font", () => {
  it("counts characters, not UTF-16 units, and names each once in the order of the page", () => {
    const page = pageOf(text("a", "🚀 a 🚀 漢"), text("b", "漢字"), text("c", "abc"));
    const found = missingGlyphsOf(page, [missing("b", [0, 2, "U+6F22"]), missing("a", [0, 1, "U+1F680"], [4, 5, "U+1F680"], [6, 7, "U+6F22"])]);
    expect(found).toEqual({ nodeIds: ["a", "b"], layer: "Tekst a", characters: ["🚀", "漢", "字"] });
  });

  it("is quiet without such characters, for other reports and for a layer of another page", () => {
    const page = pageOf(text("a", "Zażółć"));
    expect(missingGlyphsOf(page, [])).toBeNull();
    expect(missingGlyphsOf(page, [{ code: "FONT_FALLBACK", nodeId: "a", message: "Amiri" }])).toBeNull();
    expect(missingGlyphsOf(page, [missing("elsewhere", [0, 1, "U+6F22"])])).toBeNull();
  });

  it("shows the layer, closes, and comes back for another character", () => {
    const onShow = vi.fn();
    const { rerender } = render(<MissingGlyphNotice page={pageOf(text("a", "漢"))} diagnostics={[missing("a", [0, 1, "U+6F22"])]} onShow={onShow} />);
    expect(screen.getByRole("status")).toHaveTextContent("漢");
    expect(screen.getByRole("status")).toHaveTextContent("Warstwa: Tekst a.");
    fireEvent.click(screen.getByRole("button", { name: "Pokaż warstwę" }));
    expect(onShow).toHaveBeenCalledWith("a");
    fireEvent.click(screen.getByRole("button", { name: "Ukryj informację o brakujących znakach" }));
    expect(screen.queryByRole("status")).toBeNull();
    // The same characters after another edit stay closed.
    rerender(<MissingGlyphNotice page={pageOf(text("a", "漢!"))} diagnostics={[missing("a", [0, 1, "U+6F22"])]} onShow={onShow} />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<MissingGlyphNotice page={pageOf(text("a", "字"))} diagnostics={[missing("a", [0, 1, "U+5B57"])]} onShow={onShow} />);
    expect(screen.getByRole("status")).toHaveTextContent("字");
  });

  it("goes through the layers one by one and writes out eight characters at most", () => {
    const onShow = vi.fn();
    const long = "一二三四五六七八九十";
    render(<MissingGlyphNotice page={pageOf(text("a", long), text("b", "漢"))} diagnostics={[missing("a", [0, 10, "U+4E00"]), missing("b", [0, 1, "U+6F22"])]} onShow={onShow} />);
    expect(screen.getByRole("status")).toHaveTextContent("一 二 三 四 五 六 七 八 …");
    expect(screen.getByRole("status")).toHaveTextContent("Liczba warstw: 2.");
    const next = screen.getByRole("button", { name: "Pokaż kolejną warstwę" });
    fireEvent.click(next);
    fireEvent.click(next);
    fireEvent.click(next);
    expect(onShow.mock.calls.map(([id]) => id)).toEqual(["a", "b", "a"]);
  });
});

describe("V5-E03: the offer to draw emoji", () => {
  const boxes = [missing("a", [0, 1, "U+1F600"])];

  it("says how many other layers change and draws with one press", () => {
    const document = makeSurfaceDocument([text("a", "😀"), text("b", "❤\u{FE0F}"), text("c", "abc")]);
    const draw = vi.fn();
    render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={boxes} onShow={() => {}} document={document} onDrawEmoji={draw} />);
    expect(screen.getByRole("status")).toHaveTextContent("Zmieni też gdzie indziej: 1 warstwa.");
    fireEvent.click(screen.getByRole("button", { name: "Rysuj emoji" }));
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("is not there for other characters, with the switch on, or where nothing can be written", () => {
    const draw = vi.fn();
    const offered = (nodes: Node[], diagnostics: RendererDiagnostic[], extra: { emoji?: true; readOnly?: true } = {}) => {
      const document = { ...makeSurfaceDocument(nodes), ...(extra.emoji ? { script_fonts: { emoji: true as const } } : {}) };
      const view = render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={diagnostics} onShow={() => {}} document={document} onDrawEmoji={extra.readOnly ? undefined : draw} />);
      const found = screen.queryByRole("button", { name: "Rysuj emoji" });
      view.unmount();
      return found !== null;
    };
    expect(offered([text("a", "漢")], [missing("a", [0, 1, "U+6F22"])])).toBe(false);
    expect(offered([text("a", "😀")], boxes, { emoji: true })).toBe(false);
    expect(offered([text("a", "😀")], boxes, { readOnly: true })).toBe(false);
    expect(offered([text("a", "😀")], boxes)).toBe(true);
  });

  // The engine reports the same while the 3.7 MB are still on their way.
  it("says that the font is loading until it has failed, then offers to try again", async () => {
    let fail!: (reason: Error) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_, reject) => (fail = reject))));
    const reading = ensureEmojiFont();
    render(<MissingGlyphNotice page={pageOf(text("a", "😀"))} diagnostics={[{ code: "EMOJI_FONT_MISSING", nodeId: "a", message: "engine words" }, ...boxes]} onShow={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Wczytywanie emoji");
    expect(screen.queryByRole("button")).toBeNull();
    await vi.waitFor(() => expect(fail).toBeDefined());
    await act(async () => {
      fail(new TypeError("offline"));
      await reading;
    });
    expect(screen.getByRole("status")).toHaveTextContent("Emoji się nie wczytały");
    expect(screen.getByRole("button", { name: "Spróbuj ponownie" })).toBeEnabled();
    vi.unstubAllGlobals();
  });
});

describe("V5-E03 (0.3.10): the offer to draw Japanese or Korean", () => {
  const boxes = [missing("a", [0, 1, "U+6F22"])];
  const offered = (characters: string, extra: Record<string, unknown> = {}, textExtra: Record<string, unknown> = {}) => {
    const node = text("a", characters);
    node.text = { ...node.text!, ...textExtra };
    const document = { ...makeSurfaceDocument([node]), ...extra };
    const view = render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={boxes} onShow={() => {}} document={document} onDrawCjk={() => {}} />);
    const found = screen.queryAllByRole("button", { name: /^Rysuj / }).map((button) => button.textContent);
    view.unmount();
    return found;
  };

  it("names the language of the letters, and asks which for Han alone", () => {
    expect(offered("かな")).toEqual(["Rysuj japoński"]);
    expect(offered("한글")).toEqual(["Rysuj koreański"]);
    expect(offered("這是")).toEqual(["Rysuj chiński (tradycyjny)", "Rysuj chiński (uproszczony)"]);
    expect(offered("漢字", {}, { language: "ko" })).toEqual(["Rysuj koreański"]);
  });

  it("shows two languages and keeps the others in a menu", () => {
    const document = makeSurfaceDocument([text("a", "这是")]);
    const draw = vi.fn();
    render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={boxes} onShow={() => {}} document={document} onDrawCjk={draw} />);
    expect(screen.getAllByRole("button", { name: /^Rysuj / }).map((button) => button.textContent)).toEqual(["Rysuj chiński (uproszczony)", "Rysuj chiński (tradycyjny)"]);
    fireEvent.click(screen.getByRole("button", { name: "Inne języki" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Japoński", "Koreański"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Koreański" }));
    expect(draw).toHaveBeenCalledWith("ko");
    fireEvent.click(screen.getByRole("button", { name: "Rysuj chiński (uproszczony)" }));
    expect(draw).toHaveBeenLastCalledWith("zh-Hans");
  });

  it("asks which where the layers differ", () => {
    const document = makeSurfaceDocument([text("a", "かな"), text("b", "한글")]);
    render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={boxes} onShow={() => {}} document={document} onDrawCjk={() => {}} />);
    expect(screen.getAllByRole("button", { name: /^Rysuj/ })).toHaveLength(2);
  });

  it("is not there with the switch on or for other boxes, and draws with one press", () => {
    expect(offered("漢字", { script_fonts: { cjk: "ja" } })).toEqual([]);
    expect(offered("abc")).toEqual([]);
    const document = makeSurfaceDocument([text("a", "한글"), text("b", "漢")]);
    const draw = vi.fn();
    render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={boxes} onShow={() => {}} document={document} onDrawCjk={draw} />);
    expect(screen.getByRole("status")).toHaveTextContent("Zmieni też gdzie indziej: 1 warstwa.");
    fireEvent.click(screen.getByRole("button", { name: "Rysuj koreański" }));
    expect(draw).toHaveBeenCalledWith("ko");
  });

  it("says that the file is loading until it has failed, then offers to try again", async () => {
    let fail!: (reason: Error) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((_, reject) => (fail = reject))));
    const [ja] = CJK_FONTS;
    const reading = ensureCjkFont(ja!);
    const node = text("a", "かな");
    const document = { ...makeSurfaceDocument([node]), script_fonts: { cjk: "ja" as const } };
    render(<MissingGlyphNotice page={document.manifest.pages[0]!} diagnostics={[{ code: "CJK_FONT_MISSING", nodeId: "a", message: "engine words" }, ...boxes]} onShow={() => {}} document={document} />);
    expect(screen.getByRole("status")).toHaveTextContent("Wczytywanie czcionki (japoński)…");
    expect(screen.queryByRole("button")).toBeNull();
    await vi.waitFor(() => expect(fail).toBeDefined());
    await act(async () => {
      fail(new TypeError("offline"));
      await reading;
    });
    expect(screen.getByRole("status")).toHaveTextContent("Czcionka się nie wczytała (japoński)");
    expect(screen.getByRole("button", { name: "Spróbuj ponownie" })).toBeEnabled();
    vi.unstubAllGlobals();
  });
});
