// V5-F05 (0.3.2): the saved styles in the library.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { StyleList } from "./StyleList.tsx";
import type { TokenCommandResult } from "./tokenCommand.ts";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const node = (id: string, extra: Partial<Node>): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(10, 20, 30) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function base(): DocumentStore {
  const nodes = [node("card", { style: "panel" }), node("other", {})];
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
        required_features: ["styles.saved.1"],
      },
      tokens: [],
      components: [],
      styles: [{ id: parseId("panel"), name: "Panel", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] }],
    } as unknown as Document,
  });
}

function open(store: DocumentStore, selected: string | null = null) {
  const shown: string[][] = [];
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const run = (result: TokenCommandResult) => {
      if (!result.ok) return false;
      const applied = store.applyBatch(result.batch);
      if (applied.ok) setDocument(store.getDocument());
      return applied.ok;
    };
    const chosen = document.manifest.pages[0]!.nodes.find((item) => item.id.value === selected) ?? null;
    return <StyleList document={document} pageId="page-1" selectedNode={chosen} run={run} onShowLayers={(ids) => shown.push(ids)} />;
  }
  const view = render(<Harness />);
  const menu = (item: string) => {
    fireEvent.click(view.getByRole("button", { name: "Styl Panel" }));
    fireEvent.click(view.getByRole("menuitem", { name: item }));
  };
  return { view, shown, menu };
}

describe("StyleList", () => {
  it("renames a style", () => {
    const store = base();
    const { view, menu } = open(store);
    menu("Zmień nazwę");
    const input = view.getByRole("textbox", { name: "Nazwa stylu" });
    fireEvent.change(input, { target: { value: "Sheet" } });
    fireEvent.submit(input.closest("form")!);
    expect(store.getDocument().styles![0]!.name).toBe("Sheet");
  });

  it("takes the look of the chosen layer into a style", () => {
    const store = base();
    const { menu } = open(store, "other");
    menu("Weź wygląd z wybranej warstwy");
    expect(store.getDocument().styles![0]!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(10, 20, 30) });
  });

  it("takes the look of the chosen layer into a style and drops its old further blurs", () => {
    const blur = (radius: number) => ({ kind: "layer" as const, radius, visible: true });
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("other")], nodes: [node("other", { surface: { blur: blur(2) } })] }],
          required_features: ["styles.saved.1"],
        },
        tokens: [],
        components: [],
        styles: [{ id: parseId("soft"), name: "Soft", kind: "effects", blur: blur(3), more_blur: [blur(9)] }],
      } as unknown as Document,
    });
    const { view } = open(store, "other");
    fireEvent.click(view.getByRole("button", { name: "Styl Soft" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Weź wygląd z wybranej warstwy" }));
    const style = store.getDocument().styles![0]!;
    expect(style.blur).toEqual(blur(2));
    expect(style.more_blur).toBeUndefined();
  });

  it("names the layers before it deletes a style that is used, and they keep the look", () => {
    const store = base();
    const { view, shown, menu } = open(store);
    menu("Usuń");
    let dialog = view.getByRole("dialog");
    expect(dialog.textContent).toContain("card");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pokaż warstwy" }));
    expect(shown).toEqual([["card"]]);
    menu("Usuń");
    dialog = view.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Usuń" }));
    expect(store.getDocument().styles).toBeUndefined();
    const card = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(card.style).toBeUndefined();
    expect(card.surface!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(200, 0, 0) });
  });
});
