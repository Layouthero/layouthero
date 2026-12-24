import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DocumentStore, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "../canvas/InspectorPanel.tsx";
import { LayerTree } from "../canvas/LayerTree.tsx";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { formatDateShort, parseLocaleNumber } from "./format.ts";
import { pluralLayers, resetLocaleCacheForTests, setLocale } from "./index.ts";

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

function geometryTarget(document: Document): { pageId: string; node: Node } {
  const page = document.manifest.pages[0]!;
  const node = page.nodes.find((item) => item.kind === "rect" || item.kind === "frame");
  if (!node) throw new Error("starter kit has no geometry node");
  return { pageId: page.id.value, node };
}

function renderInspector(locale: "pl" | "en") {
  cleanup();
  setLocale(locale);
  const initial = instantiateStarterKit("kit-saas", "GO03");
  const store = new DocumentStore({ document: initial });
  const { pageId, node } = geometryTarget(store.getDocument());
  const nodeId = node.id.value;

  function Harness() {
    const [document, setDocument] = React.useState(store.getDocument());
    return (
      <InspectorPanel
        document={document}
        pageId={pageId}
        selection={[nodeId]}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDocument(store.getDocument());
          return result;
        }}
        onSelectionChange={() => {}}
      />
    );
  }

  render(<Harness />);
  return { store, nodeId };
}

function widthOf(store: DocumentStore, nodeId: string): number {
  const node = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === nodeId);
  if (!node) throw new Error("missing node");
  return node.geometry.width;
}

describe("GO03 regional formats", () => {
  it("stores the same canonical width for 12,5 in pl and 12.5 in en", () => {
    const polish = renderInspector("pl");
    const width = screen.getByLabelText("Szerokość");
    fireEvent.change(width, { target: { value: "12,5" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(widthOf(polish.store, polish.nodeId)).toBe(12.5);
    expect(screen.getByLabelText("Szerokość")).toHaveValue("12,5");

    const english = renderInspector("en");
    { const el = screen.getByLabelText("Width"); fireEvent.change(el, { target: { value: "12.5" } }); fireEvent.keyDown(el, { key: "Enter" }); }
    expect(widthOf(english.store, english.nodeId)).toBe(12.5);
    expect(screen.getByLabelText("Width")).toHaveValue("12.5");
    expect(widthOf(polish.store, polish.nodeId)).toBe(widthOf(english.store, english.nodeId));
  }, 20_000);

  it("keeps the previous value when the number is ambiguous", () => {
    const { store, nodeId } = renderInspector("pl");
    const before = widthOf(store, nodeId);
    { const el = screen.getByLabelText("Szerokość"); fireEvent.change(el, { target: { value: "12.5" } }); fireEvent.keyDown(el, { key: "Enter" }); }
    expect(widthOf(store, nodeId)).toBe(before);
    expect(screen.getByRole("alert")).toHaveTextContent(/Niejednoznaczny zapis/);
    expect(screen.getByLabelText("Szerokość")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Szerokość")).toHaveValue("12.5");

    const english = renderInspector("en");
    const englishBefore = widthOf(english.store, english.nodeId);
    { const el = screen.getByLabelText("Width"); fireEvent.change(el, { target: { value: "12,5" } }); fireEvent.keyDown(el, { key: "Enter" }); }
    expect(widthOf(english.store, english.nodeId)).toBe(englishBefore);
    expect(screen.getByRole("alert")).toHaveTextContent(/Ambiguous number/);
  });

  it("uses plural categories 1, 2 and 5 and formats dates without rewriting the ISO instant", () => {
    expect(pluralLayers(1, "pl")).toBe("1 warstwa");
    expect(pluralLayers(2, "pl")).toBe("2 warstwy");
    expect(pluralLayers(5, "pl")).toBe("5 warstw");
    expect(pluralLayers(1, "en")).toBe("1 layer");
    expect(pluralLayers(2, "en")).toBe("2 layers");
    expect(pluralLayers(5, "en")).toBe("5 layers");

    const source = instantiateStarterKit("kit-saas", "Plural");
    const sample = source.manifest.pages[0]!.nodes.find((item) => item.children.length === 0)!;
    for (const count of [1, 2, 5] as const) {
      const document = structuredClone(source);
      const page = document.manifest.pages[0]!;
      const nodes = Array.from({ length: count }, (_, index) => {
        const copy = structuredClone(sample);
        copy.id = { value: `layer-${index}` };
        copy.name = `Warstwa ${index}`;
        copy.parent_id = null;
        copy.children = [];
        return copy;
      });
      page.nodes = nodes;
      page.ordered_root_ids = nodes.map((item) => ({ value: item.id.value }));
      const view = render(
        <LayerTree document={document} pageId={page.id.value} selection={[]} onSelectionChange={() => {}} />,
      );
      expect(screen.getByText(pluralLayers(count, "pl"))).toBeInTheDocument();
      expect(screen.getByText("Warstwa 0")).toBeInTheDocument();
      view.unmount();
    }

    const iso = "2026-03-05T15:04:00.000Z";
    const polishDate = formatDateShort(iso, "pl");
    const englishDate = formatDateShort(iso, "en");
    expect(polishDate).toBe("05.03.2026");
    expect(englishDate).toBe("03/05/2026");
    expect(polishDate).not.toBe(englishDate);
    expect(iso).toBe("2026-03-05T15:04:00.000Z");
    expect(parseLocaleNumber("12,5", "pl")).toEqual({ ok: true, value: 12.5 });
    expect(parseLocaleNumber("12.5", "en")).toEqual({ ok: true, value: 12.5 });
    expect(parseLocaleNumber("12.5", "pl").ok).toBe(false);
    if (!parseLocaleNumber("12.5", "pl").ok) {
      expect(parseLocaleNumber("12.5", "pl")).toEqual({ ok: false, reason: "ambiguous" });
    }
  });
});
