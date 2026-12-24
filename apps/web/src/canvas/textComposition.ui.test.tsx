// ED35 UI: paragraph direction and ligature controls on the real DocumentStore.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, PINNED_FONT_ID, type Node } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { setFallbackFontsForTests } from "./textFonts.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

function Harness({ store, diagnostics }: { store: DocumentStore; diagnostics?: RendererDiagnostic[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="page-1"
      selection={["t1"]}
      rendererDiagnostics={diagnostics}
      onSelectionChange={() => {}}
      onPreview={(batch) => previewCanvasCommand(store, batch)}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

const textNode = (characters: string, extra: Partial<Node> = {}) =>
  makeSurfaceNode("t1", {
    kind: "text",
    text: { characters, font_size: 16, font_id: PINNED_FONT_ID },
    ...extra,
  });

function setup(node: Node, diagnostics?: RendererDiagnostic[]) {
  const store = new DocumentStore({ document: makeSurfaceDocument([node]) });
  render(<Harness store={store} diagnostics={diagnostics} />);
  return store;
}

const surfaceOf = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes[0]!.surface;

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
  setFallbackFontsForTests(null);
});

describe("ED35 text composition UI", () => {
  it("sets direction and ligatures, shows the RTL fallback font, one undo per action", () => {
    const store = setup(textNode("مرحبا 12 abc"));
    expect(screen.getByTestId("text-rtl-font")).toHaveTextContent("amiri-regular-1.001");
    const revision = store.getRevision();
    fireEvent.change(screen.getByLabelText("Kierunek akapitu"), { target: { value: "rtl" } });
    expect(surfaceOf(store)?.text_composition).toEqual({ direction: "rtl", ligatures: true, fallback_font_id: null });
    fireEvent.click(screen.getByLabelText("Ligatury"));
    expect(surfaceOf(store)?.text_composition?.ligatures).toBe(false);
    expect(store.getRevision()).toBe(revision + 2);
    // the logical string is never edited
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.text?.characters).toBe("مرحبا 12 abc");
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)?.text_composition?.ligatures).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)).toBeUndefined();
  });

  it("picks the fallback font from the engine's list, one undo step per change, null for Domyślny", async () => {
    setFallbackFontsForTests([
      { id: "noto-sans-hebrew-3.001", name: "Noto Sans Hebrew Regular" },
      { id: "amiri-regular-1.001", name: "Amiri Regular" },
    ]);
    const store = setup(textNode("a \u25CC b"));
    const select = screen.getByLabelText("Font zastępczy") as HTMLSelectElement;
    await waitFor(() => expect(screen.getByRole("option", { name: "Amiri Regular" })).toBeInTheDocument());
    expect(screen.getByRole("option", { name: "Domyślny" })).toBeInTheDocument();
    expect(select.value).toBe("");
    const revision = store.getRevision();
    fireEvent.change(select, { target: { value: "amiri-regular-1.001" } });
    expect(surfaceOf(store)?.text_composition).toEqual({
      direction: "auto",
      ligatures: true,
      fallback_font_id: "amiri-regular-1.001",
    });
    expect(store.getRevision()).toBe(revision + 1);
    fireEvent.change(select, { target: { value: "" } });
    expect(surfaceOf(store)?.text_composition?.fallback_font_id).toBeNull();
    expect(store.getRevision()).toBe(revision + 2);
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)?.text_composition?.fallback_font_id).toBe("amiri-regular-1.001");
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)).toBeUndefined();
  });

  it("shows no RTL font note and no missing-glyph warning for covered Latin text", () => {
    setup(textNode("Hello"), []);
    expect(screen.queryByTestId("text-rtl-font")).not.toBeInTheDocument();
    expect(screen.queryByTestId("text-missing-glyphs")).not.toBeInTheDocument();
    expect(screen.queryByText(/Ostrzeżenie o brakujących glifach nie jest dostępne/)).toBeNull();
  });

  it("shows the renderer's missing-glyph ranges for this layer only and leaves the text unchanged", () => {
    const diagnostics: RendererDiagnostic[] = [
      {
        code: "MISSING_GLYPH",
        nodeId: "t1",
        message: "node t1 has 1 missing glyph(s)",
        ranges: [{ start: 3, end: 4, codepoint: "U+2603" }],
      },
      { code: "MISSING_GLYPH", nodeId: "other", message: "other", ranges: [{ start: 0, end: 1, codepoint: "U+0001" }] },
    ];
    const store = setup(textNode("Hi \u2603"), diagnostics);
    const warning = screen.getByTestId("text-missing-glyphs");
    expect(warning).toHaveTextContent("U+2603 (4)");
    expect(warning).not.toHaveTextContent("U+0001");
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.text?.characters).toBe("Hi \u2603");
  });

  it("leaves the document unchanged for a locked layer", () => {
    const store = setup(textNode("Hello", { locked: true }));
    const before = JSON.stringify(store.getDocument());
    const select = screen.getByLabelText("Kierunek akapitu");
    expect(select).toBeDisabled();
    fireEvent.change(select, { target: { value: "rtl" } });
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});
