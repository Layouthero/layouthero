import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { setLocale } from "../i18n/index.ts";
import { CanvasNotes, canvasNotes } from "./CanvasNotes.tsx";
import { makeDsDoc } from "./dsUi.fixture.tsx";

const page = makeDsDoc().manifest.pages[0]!;
const [first, second] = page.nodes;
const report = (code: string, nodeId: string | null = first!.id.value): RendererDiagnostic => ({ code, nodeId, message: `node ${nodeId} raw words` }) as RendererDiagnostic;

afterEach(() => setLocale("pl"));

describe("notes about the drawing", () => {
  it("a hidden layer is no note, and one kind of report is one note with its layers", () => {
    expect(canvasNotes(page, [report("NOT_PAINTED_HIDDEN")])).toEqual([]);
    const notes = canvasNotes(page, [report("FONT_FALLBACK"), report("FONT_FALLBACK", second!.id.value), report("FONT_FALLBACK", `${first!.id.value}/inside`), report("NEW_CODE", null)]);
    expect(notes.map((note) => [note.sentence, note.layers.map((layer) => layer.name)])).toEqual([
      ["viewport.note.fontFallback", [first!.name, second!.name]],
      ["viewport.note.other", []],
    ]);
  });

  it("says that a font of the build has not loaded", () => {
    expect(canvasNotes(page, [report("CJK_FONT_MISSING"), report("EMOJI_FONT_MISSING")]).map((note) => note.sentence)).toEqual(["viewport.note.cjkFont", "viewport.note.emojiFont"]);
  });

  it("says it in words, shows the layer, and keeps the exact report", () => {
    const onShow = vi.fn();
    render(<CanvasNotes page={page} diagnostics={[report("NOT_PAINTED_HIDDEN"), report("BLUR_PREVIEW_REDUCED")]} onShow={onShow} />);
    const notes = within(screen.getByTestId("canvas-notes"));
    expect(notes.getByText("Ostrzeżenia płótna (1)")).toBeInTheDocument();
    expect(notes.getByRole("list", { hidden: true }).textContent).toBe(`Duże rozmycie jest tu uproszczone. W eksporcie będzie pełne.${first!.name}`);
    fireEvent.click(notes.getByRole("button", { name: `Pokaż warstwę ${first!.name}`, hidden: true }));
    expect(onShow).toHaveBeenCalledWith(first!.id.value);
    expect(notes.getByText(/BLUR_PREVIEW_REDUCED/).textContent).toBe(`BLUR_PREVIEW_REDUCED (${first!.id.value}): node ${first!.id.value} raw words`);
  });

  it("nothing to say, nothing on the canvas", () => {
    render(<CanvasNotes page={page} diagnostics={[report("NOT_PAINTED_HIDDEN")]} onShow={() => {}} />);
    expect(screen.queryByTestId("canvas-notes")).toBeNull();
  });
});
