// V5-F14: the "Export" part of the inspector writes rows and presets through commands.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson, parseId, type Operation } from "@layouthero/core";
import { InspectorPanel } from "../../canvas/InspectorPanel.tsx";
import { applyCanvasCommand } from "../../canvas/connectCanvas.ts";
import { startPicture } from "../exportRunner.ts";

vi.mock("../exportRunner.ts", () => ({ startPicture: vi.fn(() => ({ promise: new Promise(() => {}), cancel: () => {} })) }));

const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json");

function setup(selected: (ids: string[]) => string[] = (ids) => ids.slice(1, 2), before: (ids: string[]) => Operation[] = () => []) {
  const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixture, "utf8")) });
  const page = store.getDocument().manifest.pages[0]!;
  const ids = page.nodes.map((node) => node.id.value);
  for (const operation of before(ids)) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId={page.id.value}
        selection={selected(ids)}
        exportFiles={() => []}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
        onSelectionChange={() => {}}
      />
    );
  }
  const view = render(<Harness />);
  const rows = (index = 1) => store.getDocument().manifest.pages[0]!.nodes[index]!.export_settings;
  const section = () => within(view.getByTestId("export-section"));
  return { store, ids, rows, section };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const set = (element: Element, value: string) => fireEvent.change(element, { target: { value } });

describe("Export in the inspector", () => {
  it("adds rows, offers a suffix for another scale, and each change is one step of undo", () => {
    const { store, rows, section } = setup();
    press("Dodaj wiersz eksportu");
    expect(rows()).toEqual([{}]);
    press("Dodaj wiersz eksportu");
    expect(rows()).toEqual([{}, { size: { by: "scale", value: 2 }, suffix: "@2x" }]);
    const first = within(section().getAllByRole("listitem")[0]!);
    const size = first.getByRole("spinbutton", { name: "Skala" });
    set(size, "3");
    fireEvent.blur(size);
    expect(rows()![0]).toEqual({ size: { by: "scale", value: 3 } });
    press("Dodaj @3x");
    expect(rows()![0]).toEqual({ size: { by: "scale", value: 3 }, suffix: "@3x" });
    set(first.getByRole("combobox", { name: "Format pliku" }), "jpg");
    expect(rows()![0]).toEqual({ format: "jpg", size: { by: "scale", value: 3 }, suffix: "@3x" });
    store.undo();
    expect(rows()![0]).toEqual({ size: { by: "scale", value: 3 }, suffix: "@3x" });
  });

  it("keeps in an SVG or a PDF row the settings of its own that the export window has", () => {
    const { rows, section } = setup();
    press("Dodaj wiersz eksportu");
    const first = () => within(section().getAllByRole("listitem")[0]!);
    const format = () => first().getByRole("combobox", { name: "Format pliku" });
    set(format(), "svg");
    set(first().getByRole("combobox", { name: "Tekst w SVG" }), "text");
    fireEvent.click(first().getByRole("checkbox", { name: "Nazwy warstw jako identyfikatory" }));
    set(first().getByRole("combobox", { name: "Skala tych obrazów" }), "3");
    expect(rows()).toEqual([{ format: "svg", svg: { layer_ids: true, picture_scale: 3, text: "text" } }]);
    // The settings of one format do not travel to another.
    set(format(), "pdf");
    expect(rows()).toEqual([{ format: "pdf" }]);
    expect(first().queryByRole("spinbutton", { name: "Jakość" })).toBeNull();
    expect(first().queryByRole("combobox", { name: "Tekst w SVG" })).toBeNull();
    fireEvent.click(first().getByRole("checkbox", { name: "To, czego PDF nie narysuje, wstaw jako obrazy" }));
    expect(rows()).toEqual([{ format: "pdf", pdf: { pictures: false } }]);
    expect(first().queryByRole("combobox", { name: "Skala tych obrazów" })).toBeNull();
    set(format(), "png");
    expect(rows()).toEqual([{}]);
  });

  it("leaves a private layer out of the file of one row until the person includes it, and says so", async () => {
    const sent = () => vi.mocked(startPicture).mock.calls.at(-1)![0].document.manifest.pages[0]!.nodes.map((node) => node.id.value);
    // The frame of the fixture with a private layer in it.
    const { ids, section } = setup(
      (all) => all.slice(0, 1),
      (all) => [{ kind: "UpdateNode", id: parseId(all[1]!), patch: { semantic_role: "private" } }],
    );
    press("Dodaj wiersz eksportu");
    expect(section().getByTestId("private-layers").dataset.included).toBe("false");
    press("Eksportuj wiersz 1");
    await vi.waitFor(() => expect(startPicture).toHaveBeenCalledTimes(1));
    expect(sent()).not.toContain(ids[1]);
  });

  it("removes a row and keeps the focus in the list; the last row takes the field away", () => {
    const { rows } = setup();
    press("Dodaj wiersz eksportu");
    press("Dodaj wiersz eksportu");
    press("Usuń wiersz 2");
    expect(rows()).toEqual([{}]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Usuń wiersz 1" }));
    press("Usuń wiersz 1");
    expect(rows()).toBeUndefined();
    // The list is gone with its buttons: the button that adds takes the focus, not the page.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dodaj wiersz eksportu" }));
  });

  it("keeps the focus at the presets when one is deleted", () => {
    setup();
    press("Dodaj wiersz eksportu");
    for (const name of ["One", "Two"]) {
      press("Zapisz jako zestaw");
      set(screen.getByRole("textbox", { name: "Nazwa zestawu" }), name);
      press("Zapisz");
    }
    press("Usuń zestaw One");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Usuń zestaw Two" }));
    press("Usuń zestaw Two");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dodaj wiersz eksportu" }));
  });

  it("saves the rows as a preset and asks before a preset replaces rows", () => {
    const { store, rows, section } = setup();
    press("Dodaj wiersz eksportu");
    press("Zapisz jako zestaw");
    set(screen.getByRole("textbox", { name: "Nazwa zestawu" }), "Web");
    press("Zapisz");
    expect(store.getDocument().export_presets).toMatchObject([{ name: "Web", rows: [{}] }]);
    press("Dodaj wiersz eksportu");
    const apply = section().getByRole("combobox", { name: "Zastosuj zestaw" }) as HTMLSelectElement;
    set(apply, store.getDocument().export_presets![0]!.id.value);
    expect(screen.getByRole("dialog").textContent).toContain("Zastąpi to 2 wiersze.");
    expect(rows()).toHaveLength(2);
    press("Zastąp");
    expect(rows()).toEqual([{}]);
    // Deleting the preset changes no layer.
    fireEvent.click(section().getByText("Zestawy w tym projekcie"));
    press("Usuń zestaw Web");
    expect(store.getDocument().export_presets).toBeUndefined();
    expect(rows()).toEqual([{}]);
  });

  it("adds a row to each of several layers as one step", () => {
    const { store, rows } = setup((ids) => [ids[1]!, ids[3]!]);
    press("Dodaj wiersz do każdej warstwy");
    expect([rows(1), rows(3)]).toEqual([[{}], [{}]]);
    expect(screen.getByText("Warstwy z wierszami eksportu: 2 z 2.")).toBeTruthy();
    store.undo();
    expect([rows(1), rows(3)]).toEqual([undefined, undefined]);
  });

  it("changes nothing where one of the layers is locked", () => {
    const { rows } = setup((ids) => ids.slice(1, 3));
    expect((screen.getByRole("button", { name: "Dodaj wiersz do każdej warstwy" }) as HTMLButtonElement).disabled).toBe(true);
    expect([rows(1), rows(2)]).toEqual([undefined, undefined]);
  });

  it("shows the rows of a component on its instance until they are taken over", () => {
    const source = fromJson(fs.readFileSync(fixture, "utf8")).manifest.pages[0]!;
    const layer = source.nodes[1]!;
    const { store, section } = setup(
      () => ["use"],
      () => [
        {
          kind: "CreateComponent",
          component: {
            id: parseId("chip"),
            name: "Chip",
            root_node_id: parseId("chip-root"),
            nodes: [{ ...layer, id: parseId("chip-root"), parent_id: null, children: [], export_settings: [{ suffix: "-chip" }] }],
            overrides_whitelist: ["name"],
          },
        },
        { kind: "CreateInstance", id: parseId("use"), component_id: parseId("chip"), page_id: source.id },
      ],
    );
    const use = () => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    expect(screen.getByTestId("export-rows-inherited")).toBeTruthy();
    expect((section().getByRole("combobox", { name: "Format pliku" }) as HTMLSelectElement).disabled).toBe(true);
    press("Zmień dla tej warstwy");
    expect(use().export_settings).toEqual([{ suffix: "-chip" }]);
    press("Użyj wierszy komponentu");
    expect(use().export_settings).toBeUndefined();
    expect(screen.getByTestId("export-rows-inherited")).toBeTruthy();
  });
});
