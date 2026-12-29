// V5-F05 (0.3.2): the table of a collection's tokens with one column for each mode.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node, type Token } from "@layouthero/core";
import { ModeTable } from "./ModeTable.tsx";
import type { TokenCommandResult } from "./tokenCommand.ts";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const token = (id: string, kind: string, value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, collection: parseId("brand"), ...extra }) as Token;

const frame: Node = {
  id: parseId("board"), kind: "frame", name: "Board", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
};

function base(modes = true): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc"),
      project_id: parseId("project"),
      title: "Table",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      revision: 0,
      active_branch: null,
      pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("board")], nodes: [{ ...frame, ...(modes ? { modes: { brand: "south" } } : {}) }] }],
      ...(modes ? { required_features: ["tokens.modes.2"] } : {}),
    },
    tokens: [
      token("ink", "color", rgb(10, 20, 30), modes ? { mode_values: { south: { value: rgb(200, 100, 50) } } } : {}),
      token("size", "number", 16),
    ],
    token_collections: [
      { id: parseId("brand"), name: "Brand", ...(modes ? { modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] } : {}) },
    ],
    components: [],
  } as unknown as Document;
}

function open(store: DocumentStore, onShowLayers: ((ids: string[]) => void) | null = null) {
  const said: string[] = [];
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const run = (result: TokenCommandResult, message: string) => {
      if (!result.ok) {
        said.push(result.message);
        return false;
      }
      const applied = store.applyBatch(result.batch);
      said.push(applied.ok ? message : applied.error.message);
      if (applied.ok) setDocument(store.getDocument());
      return applied.ok;
    };
    return <ModeTable document={document} collectionId="brand" pageId="page-1" run={run} onClose={() => {}} onShowLayers={onShowLayers} />;
  }
  const view = render(<Harness />);
  const cell = (name: string, mode: string) => view.baseElement.querySelector<HTMLElement>(`[data-token="${name}"][data-mode="${mode}"]`)!;
  return { view, said, cell };
}

const ink = (store: DocumentStore) => store.getDocument().tokens.find((item) => item.id.value === "ink")!;

describe("ModeTable", () => {
  it("shows a column for each mode, the default marked, and where an inherited value comes from", () => {
    const store = new DocumentStore({ document: base() });
    const { view, cell } = open(store);
    const heads = [...view.baseElement.querySelectorAll("th[data-mode]")].map((head) => head.textContent);
    expect(heads[0]).toContain("North");
    expect(heads[0]).toContain("domyślny");
    expect(heads[1]).toContain("South");
    expect(cell("ink", "north").textContent).toContain("#0A141E");
    expect(cell("ink", "south").textContent).toContain("#C86432");
    expect(cell("size", "south").textContent).toContain("16");
    expect(cell("size", "south").textContent).toContain("z trybu North");
    expect(cell("ink", "south").textContent).not.toContain("z trybu");
  });

  it.each([["with modes", true], ["without modes", false]])("shows the mode that was just added and gives the focus back, %s", (_, modes) => {
    const store = new DocumentStore({ document: base(modes) });
    const { view } = open(store);
    fireEvent.click(within(view.baseElement).getByRole("button", { name: "Dodaj tryb" }));
    const field = within(view.baseElement).getByRole("textbox", { name: "Nazwa nowego trybu" });
    fireEvent.change(field, { target: { value: "Winter" } });
    fireEvent.submit(field.closest("form")!);
    const picked = [...view.baseElement.querySelectorAll("th[data-mode][data-picked]")].map((head) => head.textContent);
    expect(picked).toHaveLength(1);
    expect(picked[0]).toContain("Winter");
    expect(view.baseElement.querySelector<HTMLSelectElement>(".lh-mode-pick select")!.selectedOptions[0]!.textContent).toBe("Winter");
    expect(view.baseElement.ownerDocument.activeElement!.textContent).toBe("Dodaj tryb");
  });

  it("moves focus into an opened cell and back to it on Escape", () => {
    const store = new DocumentStore({ document: base() });
    const { cell } = open(store);
    const button = within(cell("size", "south")).getByRole("button");
    button.focus();
    fireEvent.click(button);
    const input = cell("size", "south").querySelector<HTMLInputElement>("[data-cell-value]")!;
    expect(input.ownerDocument.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.ownerDocument.activeElement).toBe(within(cell("size", "south")).getByRole("button"));
  });

  it("writes a value of a mode from its cell and takes it back to the default's", () => {
    const store = new DocumentStore({ document: base() });
    const { cell } = open(store);
    fireEvent.click(within(cell("size", "south")).getByRole("button"));
    const input = cell("size", "south").querySelector<HTMLInputElement>("[data-cell-value]")!;
    fireEvent.change(input, { target: { value: "24" } });
    fireEvent.submit(input.closest("form")!);
    const size = () => store.getDocument().tokens.find((item) => item.id.value === "size")!;
    expect(size().mode_values).toEqual({ south: { value: 24 } });
    expect(size().value).toBe(16);
    fireEvent.click(within(cell("size", "south")).getByRole("button"));
    fireEvent.click(within(cell("size", "south")).getByRole("button", { name: "Jak w trybie North" }));
    expect(size().mode_values).toBeUndefined();
  });

  it("lets a mode point to another token", () => {
    const document = base();
    document.tokens.push(token("accent", "color", rgb(0, 200, 0)));
    const store = new DocumentStore({ document });
    const { cell } = open(store);
    fireEvent.click(within(cell("ink", "south")).getByRole("button"));
    fireEvent.change(cell("ink", "south").querySelector("[data-cell-ref]")!, { target: { value: "accent" } });
    fireEvent.submit(cell("ink", "south").querySelector("form")!);
    expect(ink(store).mode_values).toEqual({ south: { alias: "accent" } });
    expect(cell("ink", "south").textContent).toContain("#00C800");
  });

  it("writes the dark value of a mode when the dark theme is chosen", () => {
    const store = new DocumentStore({ document: base() });
    const { view, cell } = open(store);
    fireEvent.change(view.baseElement.querySelector("[data-table-theme]")!, { target: { value: "dark" } });
    fireEvent.click(within(cell("ink", "south")).getByRole("button"));
    const input = cell("ink", "south").querySelector<HTMLInputElement>("[data-cell-value]")!;
    fireEvent.change(input, { target: { value: "#FFFFFF" } });
    fireEvent.submit(input.closest("form")!);
    expect(ink(store).mode_values).toEqual({ south: { value: rgb(200, 100, 50), modes: { dark: rgb(255, 255, 255) } } });
  });

  it("adds the first two modes to a collection that has none", () => {
    const store = new DocumentStore({ document: base(false) });
    const { view } = open(store);
    fireEvent.click(view.getByRole("button", { name: "Dodaj tryb" }));
    const input = view.getByRole("textbox", { name: "Nazwa nowego trybu" });
    fireEvent.change(input, { target: { value: "Night" } });
    fireEvent.submit(input.closest("form")!);
    expect(store.getDocument().token_collections![0]!.modes!.map((mode) => mode.name)).toEqual(["Domyślny", "Night"]);
  });

  it("renames, moves and makes a mode the default from the column's menu", () => {
    const store = new DocumentStore({ document: base() });
    const { view, cell } = open(store);
    const menu = (name: string, item: string) => {
      fireEvent.click(view.getByRole("button", { name: `Tryb ${name}` }));
      fireEvent.click(view.getByRole("menuitem", { name: item }));
    };
    menu("South", "Ustaw jako domyślny");
    const collection = () => store.getDocument().token_collections![0]!;
    expect(collection().default_mode).toBe("south");
    // What each mode shows stays.
    expect(cell("ink", "north").textContent).toContain("#0A141E");
    expect(cell("ink", "south").textContent).toContain("#C86432");
    menu("South", "Przesuń w lewo");
    expect(collection().modes!.map((mode) => mode.id)).toEqual(["south", "north"]);
    menu("North", "Zmień nazwę");
    const input = view.getByRole("textbox", { name: "Zmień nazwę" });
    fireEvent.change(input, { target: { value: "Far north" } });
    fireEvent.submit(input.closest("form")!);
    expect(collection().modes!.map((mode) => mode.name)).toEqual(["South", "Far north"]);
  });

  it("gives the focus back to where a name was asked for, when it is saved and when it is not", () => {
    const store = new DocumentStore({ document: base() });
    const { view } = open(store);
    const rename = (name: string) => {
      fireEvent.click(view.getByRole("button", { name: `Tryb ${name}` }));
      fireEvent.click(view.getByRole("menuitem", { name: "Zmień nazwę" }));
      return view.getByRole("textbox", { name: "Zmień nazwę" });
    };
    fireEvent.keyDown(rename("South"), { key: "Escape" });
    expect(window.document.activeElement).toBe(view.getByRole("button", { name: "Tryb South" }));
    const input = rename("South");
    fireEvent.change(input, { target: { value: "Winter" } });
    fireEvent.submit(input.closest("form")!);
    expect(window.document.activeElement).toBe(view.getByRole("button", { name: "Tryb Winter" }));
    fireEvent.click(view.getByRole("button", { name: "Dodaj tryb" }));
    fireEvent.keyDown(view.getByRole("textbox", { name: "Nazwa nowego trybu" }), { key: "Escape" });
    expect(window.document.activeElement).toBe(view.getByRole("button", { name: "Dodaj tryb" }));
  });

  it("asks before it deletes a mode that a layer names, and shows the layers", () => {
    const store = new DocumentStore({ document: base() });
    const shown: string[][] = [];
    const { view } = open(store, (ids) => shown.push(ids));
    fireEvent.click(view.getByRole("button", { name: "Tryb South" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń tryb" }));
    const ask = view.getByRole("alert");
    expect(ask.textContent).toContain("Board");
    fireEvent.click(within(ask).getByRole("button", { name: "Pokaż warstwy" }));
    expect(shown).toEqual([["board"]]);
    fireEvent.click(view.getByRole("button", { name: "Tryb South" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń tryb" }));
    fireEvent.click(within(view.getByRole("alert")).getByRole("button", { name: "Usuń tryb" }));
    expect(store.getDocument().token_collections![0]!.modes!.map((mode) => mode.id)).toEqual(["north"]);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.modes).toBeUndefined();
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.modes).toEqual({ brand: "south" });
  });

  it("keeps the focus where the keyboard goes on, when a mode is deleted and when it is not", () => {
    const store = new DocumentStore({ document: base() });
    const { view } = open(store);
    const column = () => view.getByRole("button", { name: "Tryb South" });
    const ask = () => {
      fireEvent.click(column());
      fireEvent.click(view.getByRole("menuitem", { name: "Usuń tryb" }));
      return within(view.getByRole("alert"));
    };

    // The question is above the table: the focus goes into it, on the answer that deletes nothing.
    let question = ask();
    const cancel = question.getByRole("button", { name: "Anuluj" });
    expect(window.document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(window.document.activeElement).toBe(column());

    question = ask();
    fireEvent.click(question.getByRole("button", { name: "Usuń tryb" }));
    expect(window.document.activeElement).toBe(view.getByRole("button", { name: "Dodaj tryb" }));
  });
});
