// ED35 / D61 — ArrowLeft/ArrowRight move the caret visually through mixed LTR/RTL text in the inline
// text editor, using bidi levels from the real Rust text engine (lh_adapter.wasm `lh_bidi`).
import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { moveVisualCaret, visualCaretStops, visualCursorIndex, type BidiResolver } from "@layouthero/core";
import { instantiateRustWasmHost } from "@layouthero/renderer";
import { InlineTextEditor } from "../canvas/InlineTextEditor.tsx";
import { bidiResolverFromHost } from "../canvas/textBidi.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const LATIN_THEN_HEBREW = "abc \u05E9\u05DC\u05D5\u05DD"; // "abc שלום", left-to-right paragraph
const HEBREW_THEN_LATIN = "\u05E9\u05DC\u05D5\u05DD abc"; // "שלום abc", right-to-left paragraph

/** Hand-made levels for logic tests that must not depend on the engine. */
const fakeLevels: BidiResolver = (paragraph) => ({
  base_level: 0,
  levels: [...paragraph].map((char) => (char >= "\u05D0" && char <= "\u05EA" ? 1 : 0)),
});

describe("visual caret stops (pure)", () => {
  it("lists two logical offsets at a direction boundary and walks the Hebrew run right to left", () => {
    const stops = visualCaretStops(LATIN_THEN_HEBREW, { base_level: 0, levels: [0, 0, 0, 0, 1, 1, 1, 1] });
    expect(stops).toEqual([[0], [1], [2], [3], [4, 8], [7], [6], [5], [4]]);
  });

  it("leaves a paragraph at its visual edge and crosses into the next one", () => {
    const text = "ab\ncd\n\u05D0\u05D1";
    expect(moveVisualCaret(text, 2, "right", fakeLevels)).toEqual({ index: 3, stop: null });
    expect(moveVisualCaret(text, 3, "left", fakeLevels)).toEqual({ index: 2, stop: null });
    expect(moveVisualCaret(text, 0, "left", fakeLevels)).toEqual({ index: 0, stop: 0 });
    // Offset 6 starts the Hebrew line, which is drawn right to left: its left arrow goes inwards.
    expect(moveVisualCaret(text, 6, "left", fakeLevels)).toEqual({ index: 7, stop: 1 });
  });

  it("falls back to the logical step when no bidi data is available", () => {
    expect(moveVisualCaret("abc", 1, "right", () => null).index).toBe(2);
    expect(visualCursorIndex("abc", 1, "right", "ltr")).toBe(2);
  });
});

withWasm("ED35 visual caret movement through the real engine", () => {
  let resolver: BidiResolver;
  beforeAll(async () => {
    const host = await instantiateRustWasmHost(new Uint8Array(fs.readFileSync(wasmPath)));
    resolver = bidiResolverFromHost(host);
  });

  it("reports engine bidi levels per UTF-16 unit", () => {
    expect(resolver(LATIN_THEN_HEBREW)).toEqual({ base_level: 0, levels: [0, 0, 0, 0, 1, 1, 1, 1] });
    expect(resolver(HEBREW_THEN_LATIN)).toEqual({ base_level: 1, levels: [1, 1, 1, 1, 1, 2, 2, 2] });
  });

  function renderEditor(text: string) {
    render(
      <InlineTextEditor
        nodeId="text-1"
        nodeName="Tekst 1"
        pageId="page-1"
        initialText={text}
        fontSize={16}
        rect={{ x: 10, y: 10, width: 200, height: 60 }}
        camera={{ x: 0, y: 0, zoom: 1 }}
        onCommit={() => undefined}
        onLeave={() => undefined}
        onPause={() => undefined}
        onCancel={() => undefined}
        bidi={resolver}
      />,
    );
    return screen.getByLabelText("Edytuj tekst: Tekst 1") as HTMLTextAreaElement;
  }

  function press(textarea: HTMLTextAreaElement, key: "ArrowLeft" | "ArrowRight", times: number): number[] {
    const seen: number[] = [];
    for (let i = 0; i < times; i += 1) {
      fireEvent.keyDown(textarea, { key });
      seen.push(textarea.selectionStart);
    }
    return seen;
  }

  it("ArrowRight in a left-to-right paragraph runs through the Hebrew word backwards", () => {
    const textarea = renderEditor(LATIN_THEN_HEBREW);
    textarea.setSelectionRange(0, 0);
    // 4 is the end of the Latin part, 7..5 walk the Hebrew letters from their left edge, and the last
    // 4 is the right edge of the Hebrew word (the same logical offset, a different place on screen).
    expect(press(textarea, "ArrowRight", 9)).toEqual([1, 2, 3, 4, 7, 6, 5, 4, 4]);
  });

  it("ArrowLeft continues from the visual place the caret is at, not from the logical offset", () => {
    const textarea = renderEditor(LATIN_THEN_HEBREW);
    textarea.setSelectionRange(0, 0);
    press(textarea, "ArrowRight", 8); // right edge of the Hebrew word, offset 4
    expect(press(textarea, "ArrowLeft", 5)).toEqual([5, 6, 7, 4, 3]);
  });

  it("moves visually in a right-to-left paragraph with a Latin word", () => {
    const textarea = renderEditor(HEBREW_THEN_LATIN);
    textarea.setSelectionRange(8, 8);
    expect(press(textarea, "ArrowLeft", 4)).toEqual([7, 6, 5, 5]);
    textarea.setSelectionRange(8, 8);
    expect(press(textarea, "ArrowRight", 6)).toEqual([4, 3, 2, 1, 0, 0]);
  });

  it("leaves pure Latin text to the browser", () => {
    const latin = renderEditor("abc");
    latin.setSelectionRange(1, 1);
    const plain = fireEvent.keyDown(latin, { key: "ArrowRight" });
    expect(plain).toBe(true); // not default-prevented: native movement applies
  });
});
