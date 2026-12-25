// V5-E02: the sentences about letters a project font lacks and about a file that is not there.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Node } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { ProjectFontNotice } from "./ProjectFontNotice.tsx";
import { setLocale } from "../i18n/index.ts";

const node = { id: { value: "t" }, text: { characters: "Żółć !" } } as unknown as Node;
const item = (code: string, ranges: { start: number; end: number }[] = [], nodeId = "t") =>
  ({ code, nodeId, message: "", ranges }) as unknown as RendererDiagnostic;

describe("the notice about the project font of a layer", () => {
  it("names missing Polish letters apart from the other missing ones", () => {
    render(<ProjectFontNotice node={node} diagnostics={[item("FONT_LETTERS_MISSING", [{ start: 0, end: 4 }, { start: 5, end: 6 }])]} />);
    expect(screen.getByRole("status")).toHaveTextContent("nie ma polskich liter Ż ó ł ć.");
    expect(screen.getByRole("status")).toHaveTextContent("brakuje znaków !.");
  });

  it("names all missing letters in one sentence in English", () => {
    setLocale("en");
    try {
      render(<ProjectFontNotice node={node} diagnostics={[item("FONT_LETTERS_MISSING", [{ start: 0, end: 4 }, { start: 5, end: 6 }])]} />);
      expect(screen.getByRole("status").textContent).toBe("The font of this layer lacks Ż ó ł ć !. They are drawn with another font.");
    } finally {
      setLocale("pl");
    }
  });

  it("says that the file is not there", () => {
    render(<ProjectFontNotice node={node} diagnostics={[item("FONT_FILE_MISSING")]} />);
    expect(screen.getByRole("status")).toHaveTextContent("Brakuje pliku czcionki tej warstwy");
  });

  it("says that a part asks for an italic its typeface does not have", () => {
    const found = { ...item("FONT_ITALIC_MISSING"), message: 'node t: "Inter" has no italic; the text is drawn upright' } as RendererDiagnostic;
    render(<ProjectFontNotice node={node} diagnostics={[found]} />);
    expect(screen.getByRole("status").textContent).toBe("Krój Inter nie ma kursywy, więc ta część tekstu jest narysowana prosto.");
  });

  it("is silent about other layers and other findings", () => {
    render(<ProjectFontNotice node={node} diagnostics={[item("FONT_FILE_MISSING", [], "u"), item("MISSING_GLYPH")]} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
