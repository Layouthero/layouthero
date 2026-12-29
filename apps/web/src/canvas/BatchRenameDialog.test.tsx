// V5-F11 (A175): every new name is shown before anything changes; a regular expression that does not end is stopped.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentStore, type Document, type Node, type Page } from "@layouthero/core";
import { pageActionDocument } from "./pageActions.fixture.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { BatchRenameDialog } from "./BatchRenameDialog.tsx";
import { PATTERN_TIME_MS, WORKER_LOAD_MS, runInWorker, type RegexRunner } from "./renameRegex.ts";
import { regexAnswers } from "./renameRegexAnswers.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Two pages of cards; the second card of the first page is locked. */
function cards(perPage = 3): Document {
  const document = pageActionDocument();
  const template = document.manifest.pages[0]!.nodes[0]!;
  const page = (id: string): Page => {
    const nodes: Node[] = Array.from({ length: perPage }, (_, index) => ({
      ...structuredClone(template), id: { value: `${id}-${index}` }, name: `Card ${index}`, parent_id: null, children: [], locked: false,
    }));
    return { id: { value: id }, name: `Strona ${id}`, nodes, ordered_root_ids: nodes.map((node) => node.id) };
  };
  document.manifest.pages = [page("a"), page("b")];
  document.manifest.pages[0]!.nodes[1]!.locked = true;
  return document;
}

/** The expression run in place, as the worker would. */
const inPlace: RegexRunner = (rule, names, done) => {
  done(regexAnswers(rule, names));
  return () => {};
};

function open(document = cards(), runRegex: RegexRunner = inPlace) {
  const store = new DocumentStore({ document });
  const said = vi.fn();
  render(<BatchRenameDialog open document={store.getDocument()} pageId="a" selection={[]} onCommand={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} onStatus={said} runRegex={runRegex} />);
  const names = () => store.getDocument().manifest.pages.map((page) => page.nodes.map((node) => node.name));
  return { store, said, names };
}

const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const rows = () => screen.queryAllByRole("listitem").map((item) => item.textContent);
const apply = () => screen.getByRole("button", { name: "Zastosuj zmianę nazw" }) as HTMLButtonElement;

describe("BatchRenameDialog", () => {
  it("shows every new name of all pages with what stays, and renames them in one step", () => {
    const { store, names, said } = open();
    choose("Sposób zmiany nazw", "replace");
    expect(screen.getByRole("status").textContent).toBe("Wpisz, czego szukać.");
    choose("Znajdź w nazwach", "card");
    choose("Zamień na", "Tile");
    choose("Zakres", "file");
    expect(rows()).toHaveLength(6);
    expect(rows()[0]).toBe("Strona aCard 0 → Tile 0");
    expect(rows()[1]).toContain("Card 1 → ");
    expect(rows()[1]).not.toContain("Tile 1");
    fireEvent.click(apply());
    expect(names()).toEqual([["Tile 0", "Card 1", "Tile 2"], ["Tile 0", "Tile 1", "Tile 2"]]);
    expect(said).toHaveBeenCalledOnce();
    store.undo();
    expect(names()[1]).toEqual(["Card 0", "Card 1", "Card 2"]);
  });

  it("changes the case and runs a regular expression with its groups", () => {
    const { names } = open();
    choose("Sposób zmiany nazw", "case");
    choose("Wielkość liter", "upper");
    expect(rows()[0]).toBe("Card 0 → CARD 0");
    choose("Sposób zmiany nazw", "replace");
    choose("Znajdź w nazwach", "card (\\d)");
    choose("Zamień na", "$1. card");
    fireEvent.click(screen.getByLabelText("Wyrażenie regularne"));
    expect(rows()[0]).toBe("Card 0 → 0. card");
    fireEvent.click(apply());
    expect(names()[0]).toEqual(["0. card", "Card 1", "2. card"]);
  });

  it("says why a name stays when the pattern matches nothing there or the new one is too long", () => {
    const document = cards();
    document.manifest.pages[0]!.nodes[2]!.name = "aaa";
    open(document);
    choose("Sposób zmiany nazw", "replace");
    fireEvent.click(screen.getByLabelText("Wyrażenie regularne"));
    choose("Znajdź w nazwach", "x*");
    choose("Zamień na", "-");
    expect(rows()[0]).toBe("Card 0 → wzorzec nic tu nie dopasowuje");
    choose("Znajdź w nazwach", "a");
    choose("Zamień na", "x".repeat(200));
    expect(rows()).toContain("aaa → nazwa byłaby zbyt długa");
  });

  it("says an expression was stopped when the browser gave up on it, not that no name would change", () => {
    open(cards(), (_rule, _names, done) => {
      done("slow");
      return () => {};
    });
    choose("Sposób zmiany nazw", "replace");
    fireEvent.click(screen.getByLabelText("Wyrażenie regularne"));
    choose("Znajdź w nazwach", "(a+)+b");
    expect(screen.getByRole("status").textContent).toBe("To wyrażenie regularne działa zbyt długo i zostało przerwane. Nic się nie zmieniło.");
    expect(apply().disabled).toBe(true);
  });

  it("says an expression is not one yet, and stops one that runs too long", () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    open(cards(), () => stop);
    choose("Sposób zmiany nazw", "replace");
    fireEvent.click(screen.getByLabelText("Wyrażenie regularne"));
    choose("Znajdź w nazwach", "(");
    expect(screen.getByRole("status").textContent).toBe("To jeszcze nie jest wyrażenie regularne.");
    choose("Znajdź w nazwach", "(a+)+$");
    expect(screen.getByRole("status").textContent).toBe("Wyznaczanie nowych nazw…");
    expect(apply().disabled).toBe(true);
    act(() => void vi.advanceTimersByTime(PATTERN_TIME_MS));
    expect(stop).toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("zostało przerwane");
    expect(apply().disabled).toBe(true);
  });

  it("keeps the scope and the page it was opened on when the selection changes meanwhile", () => {
    const store = new DocumentStore({ document: cards() });
    const dialog = (selection: string[], pageId = "a") => (
      <BatchRenameDialog open document={store.getDocument()} pageId={pageId} selection={selection} onCommand={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} runRegex={inPlace} />
    );
    const view = render(dialog(["a-0", "a-2"]));
    const scope = () => (screen.getByLabelText("Zakres") as HTMLSelectElement).value;
    expect(scope()).toBe("selection");
    choose("Zakres", "file");
    view.rerender(dialog(["a-0"]));
    expect(scope()).toBe("file");
    choose("Zakres", "selection");
    // The chosen layers are deleted by someone else: the window does not go over to the whole page.
    view.rerender(dialog([]));
    expect(scope()).toBe("selection");
    expect(screen.getByRole("status").textContent).toBe("Brak warstw do zmiany nazwy.");
    expect(apply().disabled).toBe(true);
    choose("Zakres", "page");
    view.rerender(dialog([], "b"));
    expect(rows()[0]).toBe("Card 0 → Card-01");
    expect(rows()[1]).toContain("zablokow");
  });

  it("does not take the time the worker needs to load for the time of the expression", () => {
    vi.useFakeTimers();
    let told: Parameters<RegexRunner>[3] | null = null;
    open(cards(), (_rule, _names, _done, events) => {
      told = events;
      events.loading();
      return () => {};
    });
    choose("Sposób zmiany nazw", "replace");
    fireEvent.click(screen.getByLabelText("Wyrażenie regularne"));
    choose("Znajdź w nazwach", "Card");
    act(() => void vi.advanceTimersByTime(PATTERN_TIME_MS * 2));
    expect(screen.getByRole("status").textContent).toBe("Wyznaczanie nowych nazw…");
    act(() => told!.started());
    act(() => void vi.advanceTimersByTime(PATTERN_TIME_MS));
    expect(screen.getByRole("status").textContent).toContain("zostało przerwane");
  });

  it.each([["cannot be read", 0], ["never comes", WORKER_LOAD_MS]])("says that the expression could not be run when the worker %s", (_, wait) => {
    vi.useFakeTimers();
    const stop = vi.fn();
    open(cards(), (_rule, _names, _done, events) => {
      events.loading();
      if (wait === 0) events.failed();
      return stop;
    });
    choose("Sposób zmiany nazw", "replace");
    fireEvent.click(screen.getByLabelText("Wyrażenie regularne"));
    choose("Znajdź w nazwach", "Card");
    act(() => void vi.advanceTimersByTime(wait));
    expect(screen.getByRole("status").textContent).toContain("Nie udało się uruchomić");
    expect(apply().disabled).toBe(true);
  });

  it("asks the worker only once it is there, and reports one that cannot be read", () => {
    const made: Array<{ onmessage: ((event: { data: unknown }) => void) | null; onerror: ((event: unknown) => void) | null; posted: unknown[]; terminate: () => void }> = [];
    vi.stubGlobal("Worker", class {
      onmessage = null;
      onerror = null;
      posted: unknown[] = [];
      terminate = vi.fn();
      constructor() { made.push(this); }
      postMessage(message: unknown) { this.posted.push(message); }
    });
    const events = { loading: vi.fn(), started: vi.fn(), failed: vi.fn() };
    const done = vi.fn();
    const rule = { kind: "replace" as const, find: "a", replace: "b", regex: true };
    const stop = runInWorker(rule, ["a"], done, events);
    const worker = made[0]!;
    expect([events.loading.mock.calls.length, worker.posted.length]).toEqual([1, 0]);
    worker.onmessage!({ data: "ready" });
    expect([events.started.mock.calls.length, worker.posted]).toEqual([1, [{ rule, names: ["a"] }]]);
    worker.onmessage!({ data: { names: ["b"], nothing: [false] } });
    expect(done).toHaveBeenCalledWith({ names: ["b"], nothing: [false] });
    worker.onerror!({ preventDefault: () => {} });
    expect(events.failed).toHaveBeenCalledTimes(1);
    stop();
    expect(worker.terminate).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("draws a long list in parts and gives the rest on request", () => {
    open(cards(450));
    choose("Zakres", "file");
    expect(screen.getAllByRole("listitem")).toHaveLength(201);
    fireEvent.click(screen.getByRole("button", { name: "Pokaż więcej (zostało: 700)" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(401);
  });

  it("goes on from the first new row, and keeps the keyboard after the last part", () => {
    open(cards(350));
    choose("Zakres", "file");
    const more = () => screen.queryByRole("button", { name: /Pokaż więcej/ });
    for (const first of [200, 400, 600]) {
      more()!.focus();
      fireEvent.click(more()!);
      expect(document.activeElement).toBe(screen.getAllByRole("listitem")[first]);
    }
    expect(more()).toBeNull();
  });

  it("keeps the placeholder in the message about a pattern without a number", () => {
    open();
    fireEvent.change(screen.getByDisplayValue("Card-{n}"), { target: { value: "Card" } });
    expect(screen.getByRole("status").textContent).toBe("Wzór musi zawierać {n}.");
  });
});
