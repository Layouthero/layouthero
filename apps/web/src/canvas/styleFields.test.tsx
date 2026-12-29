// V5-F05 (0.3.2): choosing, taking off and saving styles from the inspector.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { shownDocument } from "./boundValues.ts";
import { StyleFields } from "./StyleFields.tsx";
import { withHandDetach } from "./handDetach.ts";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const node = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(10, 20, 30) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function base(styled = false): DocumentStore {
  const nodes = [node("card", styled ? { style: "panel" } : {}), node("other")];
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
        ...(styled ? { required_features: ["styles.saved.1"] } : {}),
      },
      tokens: [],
      components: [],
      ...(styled
        ? { styles: [{ id: parseId("panel"), name: "Panel", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] }] }
        : {}),
    } as unknown as Document,
  });
}

function open(store: DocumentStore, ids: string[]) {
  const said: string[] = [];
  function Harness() {
    const [stored, setStored] = React.useState(() => store.getDocument());
    const shown = shownDocument(stored);
    const apply = (operations: Operation[], message: string) => {
      const made = withHandDetach(stored, { expected_revision: stored.manifest.revision, operations });
      const applied = store.applyBatch(made.batch);
      said.push(applied.ok ? message : applied.error.message);
      if (applied.ok) setStored(store.getDocument());
      return applied.ok;
    };
    const nodes = shown.manifest.pages[0]!.nodes.filter((item) => ids.includes(item.id.value));
    return <StyleFields document={shown} stored={stored} nodes={nodes} disabled={false} idPrefix="t" apply={apply} />;
  }
  return { view: render(<Harness />), said };
}

const layer = (store: DocumentStore, id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;

describe("StyleFields", () => {
  it("saves the look of a layer under a name and gives it that style in one step", () => {
    const store = base();
    const { view, said } = open(store, ["card"]);
    fireEvent.click(view.getByRole("button", { name: "Zapisz wygląd jako styl" }));
    const input = view.getByRole("textbox", { name: "Nazwa stylu" });
    fireEvent.change(input, { target: { value: "Night" } });
    fireEvent.submit(input.closest("form")!);
    const style = store.getDocument().styles![0]!;
    expect(style).toMatchObject({ name: "Night", kind: "appearance", fills: [{ paint: { kind: "solid", color: rgb(10, 20, 30) } }] });
    expect(layer(store, "card").style).toBe(style.id.value);
    expect(said).toEqual(["Zapisano styl Night."]);
    store.undo();
    expect(store.getDocument().styles).toBeUndefined();
    expect(layer(store, "card").style).toBeUndefined();
  });

  it("saves a style with every blur of a layer, and reads them back", () => {
    const blur = (radius: number) => ({ kind: "layer" as const, radius, visible: true });
    const nodes = [node("card", { surface: { blur: blur(3), more_blur: [blur(5), blur(8)] } }), node("other")];
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
        },
        tokens: [],
        components: [],
      } as unknown as Document,
    });
    const { view } = open(store, ["card"]);
    fireEvent.click(view.container.querySelector('[data-save-style="effects"]')!);
    const input = view.getByRole("textbox", { name: "Nazwa stylu" });
    fireEvent.change(input, { target: { value: "Blurry" } });
    fireEvent.submit(input.closest("form")!);
    const style = store.getDocument().styles![0]!;
    expect(style).toMatchObject({ name: "Blurry", kind: "effects", blur: blur(3), more_blur: [blur(5), blur(8)] });
    expect(layer(store, "card").effect_style).toBe(style.id.value);
  });

  it("saves corners when the checkbox is ticked, and not when it is not", () => {
    const corners = { radii: [14, 14, 14, 14] as [number, number, number, number], smooth: 0, proportion_lock: true };
    const nodes = [node("card", { surface: { corners } }), node("other")];
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
        },
        tokens: [],
        components: [],
      } as unknown as Document,
    });
    const { view } = open(store, ["card"]);
    fireEvent.click(view.getByRole("button", { name: "Zapisz wygląd jako styl" }));
    const box = view.getByRole("checkbox", { name: "Uwzględnij zaokrąglenia" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    const input = view.getByRole("textbox", { name: "Nazwa stylu" });
    fireEvent.change(input, { target: { value: "Sharp" } });
    fireEvent.submit(input.closest("form")!);
    expect(store.getDocument().styles![0]!.corners).toBeUndefined();
  });

  it("shows no corners checkbox for a sharp layer or an ellipse", () => {
    const corners = { radii: [14, 14, 14, 14] as [number, number, number, number], smooth: 0, proportion_lock: true };
    const nodes = [node("oval", { kind: "ellipse", surface: { corners } }), node("other")];
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
        },
        tokens: [],
        components: [],
      } as unknown as Document,
    });
    const { view } = open(store, ["oval"]);
    fireEvent.click(view.getByRole("button", { name: "Zapisz wygląd jako styl" }));
    expect(view.queryByRole("checkbox", { name: "Uwzględnij zaokrąglenia" })).toBeNull();
  });

  it("gives several layers a style and says how many own looks it covers", () => {
    const store = base(true);
    const { view, said } = open(store, ["card", "other"]);
    const select = view.container.querySelector<HTMLSelectElement>('[data-style-kind="appearance"]')!;
    expect(select.selectedOptions[0]!.textContent).toBe("Różne");
    fireEvent.change(select, { target: { value: "panel" } });
    expect(layer(store, "other").style).toBe("panel");
    expect(layer(store, "other").paint).toEqual({ kind: "solid", ...rgb(10, 20, 30) });
    expect(said[0]).toContain("Panel");
    expect(said[0]).toContain("1");
  });

  it("takes a style off and keeps what was seen", () => {
    const store = base(true);
    const { view } = open(store, ["card"]);
    fireEvent.change(view.container.querySelector('[data-style-kind="appearance"]')!, { target: { value: "" } });
    expect(layer(store, "card").style).toBeUndefined();
    expect(layer(store, "card").surface!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(200, 0, 0) });
    expect(layer(store, "card").paint).toEqual({ kind: "none" });
  });
});
