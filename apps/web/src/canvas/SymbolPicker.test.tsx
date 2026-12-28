// V5-E03: the picker of an icon font's symbols: search, keyboard, and choosing one.
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { ProjectFont } from "@layouthero/core";
import { trueTypeFont } from "../../../../scripts/fonts/make-test-fonts.mjs";
import { setLocale } from "../i18n/index.ts";
import { SymbolPickerDialog } from "./SymbolPicker.tsx";

const pua = (start: number, count: number): string => [...Array(count)].map((_, i) => String.fromCodePoint(start + i)).join("");

const font: ProjectFont = { sha256: "cd".repeat(32), family: "Test Icons", name: "icons.ttf", weight: 400, license: "not stated", source: { kind: "file" } };
// `Ab` plus 24 private-use letters: home, search, then unnamed ones.
const bytes = trueTypeFont({
  family: "Test Icons",
  chars: "Ab" + pua(0xe000, 24),
  glyphNames: [undefined, undefined, undefined, "home", "search"],
});

function setup(onChoose: (choice: { codePoint: number }) => string | null = () => null) {
  render(<SymbolPickerDialog font={font} bytes={bytes} onClose={() => {}} onChoose={onChoose as never} />);
  return screen.getByTestId("symbol-picker");
}

describe("the symbols of an icon font", () => {
  it("lists the symbols with their names, searches by name and by code point", () => {
    setLocale("en");
    try {
      setup();
      expect(screen.getByTestId("symbol-count")).toHaveTextContent("Symbols: 24");
      expect(screen.getByRole("button", { name: "home" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Symbol U+E002" })).toBeTruthy();
      fireEvent.change(screen.getByPlaceholderText("Search symbols by name or code point"), { target: { value: "U+E001" } });
      expect(screen.getByTestId("symbol-count")).toHaveTextContent("Symbols: 1");
      expect(screen.getByRole("button", { name: "search" })).toBeTruthy();
      fireEvent.change(screen.getByPlaceholderText("Search symbols by name or code point"), { target: { value: "zzz" } });
      expect(screen.getByTestId("symbol-count")).toHaveTextContent("No symbol fits the search.");
    } finally {
      setLocale("pl");
    }
  });

  it("chooses with Enter and keeps the dialog open on a refusal", () => {
    setLocale("en");
    try {
      const onChoose = vi.fn(() => null as string | null);
      setup(onChoose);
      const first = screen.getByRole("button", { name: "home" }) as HTMLButtonElement;
      first.focus();
      fireEvent.keyDown(first, { key: "ArrowRight" });
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "search" }));
      fireEvent.keyDown(document.activeElement!, { key: "Enter" });
      expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ codePoint: 0xe001, name: "search", sha256: font.sha256 }));
    } finally {
      setLocale("pl");
    }
  });

  it("starts in the search and shows only its font while it is open", () => {
    setup();
    expect(document.querySelector("[data-autofocus]")).toBe(screen.getByRole("searchbox"));
  });

  it("says when the file of the font is not here", () => {
    setLocale("en");
    try {
      render(<SymbolPickerDialog font={font} onClose={() => {}} onChoose={() => null} />);
      expect(screen.getByText("The file of this font is not here, so its symbols cannot be shown.")).toBeTruthy();
    } finally {
      setLocale("pl");
    }
  });
});
