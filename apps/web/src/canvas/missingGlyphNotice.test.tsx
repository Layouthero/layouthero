// P2-B-14: characters without a font are named over the canvas, from the engine's report.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PINNED_FONT_ID, type Node } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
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
