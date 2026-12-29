import { viewSwitch } from "../test/designBar.ts";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentStore } from "@layouthero/core";
import { Design } from "./Design.tsx";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { createBlankDocument } from "../storage/index.ts";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import type { EditorSession } from "../editor/useEditorSession.ts";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences";
import { resetLayoutCacheForTests } from "../layoutPreferences";

/**
 * Forma stage 5: the Design workspace chrome. jsdom does not load index.css, so these tests pin the
 * structure (which element lives where, accessible names, roles); the computed layout, hover reveal and
 * touch sizes are proven in a real browser by product/forma5.browser.test.ts.
 */

async function missingWasm(): Promise<never> {
  throw new Error("no wasm in jsdom");
}

function makeEditor(store: DocumentStore): EditorSession {
  return {
    storage: null,
    revision: store.getRevision(),
    canUndo: true,
    canRedo: true,
    undoTarget: null,
    historyUnavailable: false,
    history: [],
    namedPoints: [],
    conflict: null,
    notice: null,
    apply: (batch) => applyCanvasCommand(store, batch),
    undo: () => {},
    redo: () => {},
    save: () => {},
    notify: () => {},
    nameCheckpoint: () => null,
    copyNamedPoint: async () => ({ ok: false, message: "not used" }),
    restore: () => {},
  };
}

function mount(document: ReturnType<DocumentStore["getDocument"]>) {
  const store = new DocumentStore({ document });
  const editor = makeEditor(store);
  const commands = vi.fn((batch: Parameters<typeof applyCanvasCommand>[1]) => applyCanvasCommand(store, batch));
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <Design
        document={doc}
        pageId={doc.manifest.pages[0]!.id.value}
        loadRenderer={missingWasm}
        editor={editor}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const result = commands(batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
      />
    );
  }
  return { store, commands, Harness };
}

describe("Forma stage 5 Design workspace chrome", () => {
  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    resetLayoutCacheForTests();
  });
  afterEach(() => {
    cleanup();
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    resetLayoutCacheForTests();
  });

  it("the command palette finds and opens the windows of the project menu", async () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    const find = async (query: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
      const search = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
      fireEvent.change(search, { target: { value: query } });
      return search;
    };
    await find("dodaj");
    const found = screen.getAllByRole("option").map((option) => option.getAttribute("aria-label"));
    expect(found).toEqual(expect.arrayContaining(["Ramka", "Prostokąt", "Tekst", "Importuj…", "Zasoby…"]));
    fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
    fireEvent.keyDown(await find("znajdź"), { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: /Znajdź/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Polecenia" })).toBeNull();
  });

  it("keeps every former toolbar action reachable as a named button, grouped by purpose", () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);

    // Tool pill: drawing tools plus undo / redo / history / palette in one group.
    const pill = screen.getByRole("group", { name: "Narzędzia i historia" });
    for (const name of [/^Wybierz/, /^Ramka/, /^Prostokąt/, /^Elipsa/, /^Tekst/, /^Rączka/, "Cofnij", "Ponów", "Historia", "Polecenia"]) {
      expect(within(pill).getByRole("button", { name }), String(name)).toBeInTheDocument();
    }
    // Every tool works: none is there only to be seen.
    expect([...pill.querySelectorAll<HTMLButtonElement>(".lh-tool")].filter((button) => button.disabled).map((button) => button.textContent)).toEqual([]);

    // Canvas top bar: viewport presets and the zoom cluster.
    const presets = screen.getByRole("group", { name: "Szerokość podglądu" });
    for (const width of ["Ramki", "320", "390", "768"]) {
      expect(within(presets).getByRole("button", { name: width })).toBeInTheDocument();
    }
    const zoom = screen.getByRole("group", { name: "Powiększenie i dopasowanie" });
    for (const name of ["Pomniejsz", "Powiększ", "Dopasuj stronę", "Dopasuj zaznaczenie"]) {
      expect(within(zoom).getByRole("button", { name }), name).toBeInTheDocument();
    }

    // Canvas footer: view and selection options keep their state in the accessible name.
    const options = screen.getByRole("group", { name: "Opcje widoku i zaznaczania" });
    for (const name of [
      "Duplikuj",
      "Ramką tylko całe warstwy",
      "Przyciąganie",
      "Przyciąganie do pikseli",
      /^Kontury/,
      "Podgląd pikselowy: Wyłączony",
      "Podgląd pikselowy: 1×",
      "Podgląd pikselowy: 2×",
    ]) {
      expect(within(options).getByRole("button", { name }), String(name)).toBeInTheDocument();
    }

    // Project bar: the main actions, the drawer triggers below 1000px and two menus.
    const bar = screen.getByRole("group", { name: "Akcje projektu" });
    for (const name of ["Eksportuj", "Asystent AI", "Warstwy", "Biblioteka", "Inspektor", "Projekt", "Widok"]) {
      expect(within(bar).getByRole("button", { name }), name).toBeInTheDocument();
    }
    fireEvent.click(within(bar).getByRole("button", { name: "Projekt" }));
    expect(within(screen.getByRole("menu", { name: "Projekt" })).getAllByRole("menuitem").map((item) => item.querySelector("span")?.textContent)).toEqual([
      "Historia…",
      "Importuj…",
      "Zasoby…",
      "Znajdź i zamień…",
      "Zamień kolor…",
      "Sprawdź zgodność z tokenami…",
    ]);
    for (const name of ["Ciemna grafika", "Ukryj panel warstw", "Ukryj panel inspektora", "Tryb skupienia", "Przywróć domyślny układ paneli"]) {
      expect(viewSwitch(name), name).toBeInTheDocument();
    }
    expect(within(screen.getByRole("group", { name: "Widok" })).getByText("Podpowiedzi płótna")).toBeInTheDocument();
  });

  it("tools in the pill still switch the active tool", () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    const pill = screen.getByRole("group", { name: "Narzędzia i historia" });
    const rect = within(pill).getByRole("button", { name: /^Prostokąt/ });
    expect(rect).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(rect);
    expect(rect).toHaveAttribute("aria-pressed", "true");
    expect(within(pill).getByRole("button", { name: /^Wybierz/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the empty-page card as a non-modal region and creates the chosen frame", () => {
    const blank = createBlankDocument({ title: "Pusty" });
    if (!blank.ok) throw new Error("blank document");
    const { Harness, store } = mount(blank.value);
    render(<Harness />);

    const card = screen.getByRole("region", { name: "Pusta strona" });
    // Never a dialog: the canvas below must stay drawable and drawers remain the only dialogs.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const presets = within(card).getByRole("radiogroup", { name: "Rozmiar pierwszej ramki" });
    expect(within(presets).getAllByRole("radio")).toHaveLength(3);
    expect(within(presets).getByRole("radio", { name: /Ramka/ })).toHaveAttribute("aria-checked", "true");

    fireEvent.click(within(presets).getByRole("radio", { name: /Telefon/ }));
    expect(within(presets).getByRole("radio", { name: /Telefon/ })).toHaveAttribute("aria-checked", "true");
    const revision = store.getRevision();
    fireEvent.click(within(card).getByRole("button", { name: "Utwórz ramkę" }));

    expect(store.getRevision()).toBeGreaterThan(revision);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.kind).toBe("frame");
    expect(nodes[0]!.geometry).toMatchObject({ x: 0, y: 0, width: 390, height: 844 });
    expect(screen.queryByRole("region", { name: "Pusta strona" })).not.toBeInTheDocument();
  });

  it("dismisses the empty-page card without touching the document", () => {
    const blank = createBlankDocument({ title: "Pusty" });
    if (!blank.ok) throw new Error("blank document");
    const { Harness, store } = mount(blank.value);
    render(<Harness />);
    const revision = store.getRevision();
    const card = screen.getByRole("region", { name: "Pusta strona" });
    fireEvent.click(within(card).getAllByRole("button", { name: "Zamknij" })[0]!);
    expect(screen.queryByRole("region", { name: "Pusta strona" })).not.toBeInTheDocument();
    expect(store.getRevision()).toBe(revision);
  });

  it("does not show the empty-page card on a page with layers", () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    expect(screen.queryByRole("region", { name: "Pusta strona" })).not.toBeInTheDocument();
  });

  it("layer rows keep lock and visibility as named buttons inside the row, with a single-line name and full-name title", () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    const rows = within(tree).getAllByRole("treeitem");
    expect(rows.length).toBeGreaterThan(3);
    const row = rows[1]!;
    const name = row.querySelector<HTMLElement>(".lh-layer-name")!;
    expect(name.getAttribute("title")).toBe(name.textContent);
    const lock = within(row).getByRole("button", { name: /^Zablokuj/ });
    const hide = within(row).getByRole("button", { name: /^Ukryj/ });
    // Only the active row's actions are in the tab sequence (roving); the tree itself is the tab stop.
    expect([lock.tabIndex, hide.tabIndex].every((value) => value === 0 || value === -1)).toBe(true);
    expect(row.querySelector("svg")).not.toBeNull();
    expect(row.textContent).not.toMatch(/[🔒🔓◉○▾▸]/u);
  });

  it("toggles lock from the row button and reflects it in the row state", () => {
    const { Harness, store } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    const row = within(tree).getAllByRole("treeitem")[1]!;
    const id = row.getAttribute("data-node-id")!;
    fireEvent.click(within(row).getByRole("button", { name: /^Zablokuj/ }));
    const node = store.getDocument().manifest.pages[0]!.nodes.find((entry) => entry.id.value === id)!;
    expect(node.locked).toBe(true);
    const after = within(screen.getByRole("tree", { name: "Warstwy" })).getAllByRole("treeitem")
      .find((entry) => entry.getAttribute("data-node-id") === id)!;
    expect(within(after).getByRole("button", { name: /^Odblokuj/ })).toHaveClass("lh-layer-action--on");
  });

  it("lists pages in the left panel only when a page host is supplied, above the layer tabs", () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    // Design without a route has no page list (the route owns it).
    expect(screen.queryByRole("region", { name: "Strony projektu" })).not.toBeInTheDocument();
    const left = document.querySelector<HTMLElement>('aside[data-panel="layers"]')!;
    expect(within(left).getByRole("tablist", { name: "Panel lewy" })).toBeInTheDocument();
  });

  it("the inspector has three tabs, each with a real tool behind it, and closed sections for what a layer does not use", async () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    const inspector = within(document.querySelector<HTMLElement>('aside[data-panel="inspector"]')!);
    // Nothing selected: an explanatory empty state, not a form.
    expect(inspector.getByText("Brak zaznaczenia")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("tree", { name: "Warstwy" })).getAllByRole("treeitem")[1]!);
    const headings = inspector.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(headings).toEqual(expect.arrayContaining(["Współrzędne i rozmiar", "Narożniki", "Wypełnienie", "Cienie", "Rozmycie, limity, siatki"]));
    const section = (id: string) => document.querySelector<HTMLDetailsElement>(`aside[data-panel="inspector"] details[data-section="${id}"]`)!;
    expect(section("position").open).toBe(true);
    expect(section("shadows").open).toBe(false);

    const tabs = inspector.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Właściwości", "Prototyp", "Kod"]);
    fireEvent.click(tabs[1]!);
    expect(inspector.getByTestId("prototype-section")).toBeInTheDocument();
    tabs[1]!.focus();
    fireEvent.keyDown(tabs[1]!, { key: "ArrowRight" });
    expect(tabs[2]).toHaveFocus();
    expect((await inspector.findByTestId("inspect-css-code")).textContent).toMatch(/^\.\S+ \{\n[\s\S]*\}$/);
    fireEvent.keyDown(tabs[2]!, { key: "Home" });
    expect(inspector.getByLabelText("X")).toBeInTheDocument();
  });

  it("the selection chip shows the rounded size of a single selected layer and hides for several", async () => {
    const { Harness } = mount(instantiateStarterKit("kit-saas", "S5"));
    render(<Harness />);
    expect(screen.queryByTestId("selection-chip")).not.toBeInTheDocument();
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    fireEvent.click(within(tree).getAllByRole("treeitem")[1]!);
    const chip = await screen.findByTestId("selection-chip");
    expect(chip.textContent).toMatch(/^\d+ × \d+$/);
    // Decorative: the same numbers are announced through the canvas selection summary.
    expect(chip).toHaveAttribute("aria-hidden", "true");
  });
});
