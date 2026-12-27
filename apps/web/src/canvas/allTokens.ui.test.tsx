// V5-F05 (0.3.1): "All tokens" of the library: one list of every kind with collections and groups, changes
// of many at once in one undo step, and what every token has beside its value.
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parseId, type Document, type Token } from "@layouthero/core";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { StoreHarness, createApi, makeDsDoc } from "./dsUi.fixture.tsx";

const token = (id: string, name: string, kind: Token["kind"]["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind: { kind }, value, alias: null, ...extra }) as Token;

let host: HTMLElement | null = null;
afterEach(() => {
  cleanup();
  host?.remove();
  host = null;
});

function mount(tokens: Token[], change: (doc: Document) => void = () => {}) {
  const doc: Document = { ...makeDsDoc({ components: [], nodes: [] }), tokens };
  doc.token_collections = [{ id: parseId("brand"), name: "Brand" }];
  change(doc);
  const api = createApi(doc);
  host = window.document.createElement("div");
  window.document.body.append(host);
  render(
    <StoreHarness api={api}>
      {(p) => <LibraryPanel document={p.document} pageId="page-1" selection={[]} onCommand={p.onCommand} onPreview={p.onPreview} onStatus={p.onInfo} editorHost={host} />}
    </StoreHarness>,
  );
  fireEvent.change(screen.getByTestId("library-section"), { target: { value: "values" } });
  const tokensNow = () => api.store.getDocument().tokens;
  return { api, tokensNow, byId: (id: string) => tokensNow().find((entry) => entry.id.value === id) };
}

const TOKENS = [
  token("ink", "text/ink", "color", { r: 1, g: 2, b: 3, a: 255 }, { collection: parseId("brand") }),
  token("wide", "card/width", "number", 240),
  token("title", "card/title", "text", "Hello", { description: "Shown on the first screen" }),
];

const rows = () => [...window.document.querySelectorAll(".lh-library-token-item .lh-library-name")].map((name) => name.textContent);

describe("All tokens", () => {
  it("holds every kind under its collection and group, and searches values and descriptions", () => {
    mount(TOKENS);
    expect([...window.document.querySelectorAll(".lh-token-section")].map((section) => section.getAttribute("data-collection"))).toEqual(["Brand", "Bez kolekcji"]);
    expect(rows()).toEqual(["ink", "width", "title"]);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "240" } });
    expect(rows()).toEqual(["width"]);
    fireEvent.change(search, { target: { value: "first screen" } });
    expect(rows()).toEqual(["title"]);
    fireEvent.change(search, { target: { value: "nothing like it" } });
    expect(rows()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("Żaden token nie pasuje.");
  });

  it("filters by collection, and chooses only what the filter shows", () => {
    mount(TOKENS);
    fireEvent.click(screen.getByRole("button", { name: "Filtr" }));
    const choice = screen.getByRole("combobox", { name: "Kolekcja" });
    fireEvent.change(choice, { target: { value: "in:brand" } });
    expect(rows()).toEqual(["ink"]);
    fireEvent.change(choice, { target: { value: "none" } });
    expect(rows()).toEqual(["width", "title"]);
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    expect(screen.getByRole("button", { name: "Wybierz wszystkie (2)" })).toBeInTheDocument();
    // Closing the filter shows everything again.
    fireEvent.click(screen.getByRole("button", { name: "Filtr" }));
    expect(rows()).toEqual(["ink", "width", "title"]);
  });

  it("moves and duplicates the chosen tokens, each change one undo step", () => {
    const { api, tokensNow } = mount(TOKENS);
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Wybierz card/width" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Wybierz card/title" }));
    expect(screen.getByRole("group", { name: "Zmień wybrane tokeny" })).toHaveTextContent("Wybrane: 2");
    fireEvent.change(screen.getByRole("combobox", { name: "Przenieś do kolekcji" }), { target: { value: "brand" } });
    expect(tokensNow().map((entry) => entry.collection?.value)).toEqual(["brand", "brand", "brand"]);
    api.store.undo();
    expect(tokensNow().map((entry) => entry.collection?.value)).toEqual(["brand", undefined, undefined]);
  });

  it("gives the name the room of the value while tokens are chosen, and keeps the value in the title", () => {
    mount(TOKENS);
    const shown = () => [...window.document.querySelectorAll(".lh-library-token-item .lh-library-meta")].length;
    expect(shown()).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    expect(shown()).toBe(0);
    const row = window.document.querySelectorAll<HTMLElement>(".lh-library-token-item .lh-library-row")[1]!;
    expect(row.title).toContain("240");
    expect(row).toHaveTextContent("240");
    fireEvent.click(screen.getByRole("button", { name: "Gotowe" }));
    expect(shown()).toBe(3);
  });

  it("draws about a hundred rows at once, shared by the open collections, and more on request", () => {
    const many = Array.from({ length: 150 }, (_, index) => token(`a${index}`, `brand/${index}`, "number", index, { collection: parseId("brand") }));
    const loose = Array.from({ length: 80 }, (_, index) => token(`b${index}`, `loose/${index}`, "number", index));
    mount([...many, ...loose]);
    expect(rows()).toHaveLength(100);
    expect([...window.document.querySelectorAll(".lh-token-section-head .lh-library-meta")].map((count) => count.textContent)).toEqual(["150", "80"]);
    fireEvent.click(screen.getByRole("button", { name: "Pokaż więcej (zostało: 100)" }));
    expect(rows()).toHaveLength(200);
    // Choosing all that is shown takes what was searched for, drawn or not.
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    fireEvent.click(screen.getByRole("button", { name: "Wybierz wszystkie (230)" }));
    expect(screen.getByRole("group", { name: "Zmień wybrane tokeny" })).toHaveTextContent("Wybrane: 230");
    // A new search starts from the top again.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "brand/" } });
    expect(rows()).toHaveLength(100);
    expect(screen.getByRole("button", { name: "Pokaż więcej (zostało: 50)" })).toBeInTheDocument();
  });

  it("copies the chosen tokens beside them in one undo step", () => {
    const { api, tokensNow } = mount(TOKENS);
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Wybierz card/width" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Wybierz card/title" }));
    fireEvent.click(screen.getByRole("button", { name: "Duplikuj" }));
    expect(tokensNow().map((entry) => entry.name)).toEqual(["text/ink", "card/width", "card/width kopia", "card/title", "card/title kopia"]);
    api.store.undo();
    expect(tokensNow()).toHaveLength(3);
  });

  it("asks before deleting tokens that are in use and names their layers", () => {
    const { tokensNow } = mount(TOKENS, (doc) => {
      doc.manifest.pages[0]!.nodes.push({
        id: parseId("card"), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
        token_bindings: { width: parseId("wide") },
      });
      doc.manifest.pages[0]!.ordered_root_ids.push(parseId("card"));
      doc.manifest.required_features = ["tokens.types.1", "tokens.bindings.2", "tokens.library.1"];
    });
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    fireEvent.click(screen.getByRole("button", { name: /^Wybierz wszystkie \(/ }));
    fireEvent.click(screen.getByRole("button", { name: "Usuń" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Card");
    expect(tokensNow()).toHaveLength(3);
    fireEvent.click(within(dialog).getByRole("button", { name: "Usuń" }));
    expect(tokensNow()).toEqual([]);
  });

  it("opens the form of the kind, with the description and the places beside it", () => {
    const { byId } = mount(TOKENS);
    fireEvent.click(screen.getByRole("button", { name: /^ink/ }));
    const form = within(host!);
    expect(form.getByDisplayValue("text/ink")).toBeInTheDocument();
    const description = form.getByRole("textbox", { name: "Opis" });
    fireEvent.change(description, { target: { value: "Text on light" } });
    fireEvent.blur(description);
    expect(byId("ink")!.description).toBe("Text on light");
    fireEvent.click(form.getByRole("checkbox", { name: "Kolor cienia" }));
    expect(byId("ink")!.scopes).toEqual(["fill", "stroke", "gradient"]);
    // A token of another kind brings its own form to the same place.
    fireEvent.click(screen.getByRole("button", { name: /^width/ }));
    expect(within(host!).getByDisplayValue("card/width")).toBeInTheDocument();
    expect(within(host!).queryByDisplayValue("text/ink")).not.toBeInTheDocument();
  });

  it("makes a shadow token and shows its value in the row", () => {
    const { tokensNow } = mount([]);
    fireEvent.click(screen.getByRole("button", { name: "Nowy token" }));
    const form = within(host!);
    fireEvent.change(form.getByRole("combobox", { name: "Kategoria" }), { target: { value: "shadow" } });
    fireEvent.change(form.getByRole("textbox", { name: "Nazwa tokenu" }), { target: { value: "card/lift" } });
    fireEvent.change(form.getByRole("textbox", { name: "Cień 1: rozmycie" }), { target: { value: "20" } });
    fireEvent.submit(form.getByRole("textbox", { name: "Nazwa tokenu" }).closest("form")!);
    expect(tokensNow().map((entry) => [entry.name, entry.kind.kind, entry.value])).toEqual([
      ["card/lift", "shadow", [{ kind: "outer", offset_x: 0, offset_y: 4, blur: 20, spread: 0, color: { r: 0, g: 0, b: 0, a: 64 } }]],
    ]);
    expect(screen.getByRole("button", { name: /^lift/ })).toHaveTextContent("0 4 20 0");
  });

  it("marks a token that is used outside its scope", () => {
    mount([token("line", "line", "color", { r: 9, g: 9, b: 9, a: 255 }, { scopes: ["stroke"] })], (doc) => {
      doc.manifest.pages[0]!.nodes.push({
        id: parseId("card"), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
        token_bindings: { fill: parseId("line") },
      });
      doc.manifest.pages[0]!.ordered_root_ids.push(parseId("card"));
      doc.manifest.required_features = ["tokens.types.1", "tokens.library.1"];
    });
    const row = screen.getByRole("button", { name: /^line/ });
    expect(row).toHaveTextContent("poza zakresem: 1");
    expect(row.querySelector(".lh-token-warn")).not.toBeNull();
    fireEvent.click(row);
    expect(within(host!).getByText(/Używany poza zakresem przez: Main \/ Card/)).toBeInTheDocument();
  });
});
