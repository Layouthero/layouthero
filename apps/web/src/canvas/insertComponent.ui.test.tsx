import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type Component, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { InsertComponentDialog } from "./InsertComponentDialog.tsx";
import { CommandPalette } from "../editor/CommandPalette.tsx";
import { buildEditorCommands, type EditorCommand, type EditorCommandActions } from "../editor/commands.ts";
import { makeDsDoc, textCard } from "./dsUi.fixture.tsx";

const library = (): Component[] => [
  { ...textCard("a", "Old button", "x"), deprecation: { message: "old", date: "2026-01-01" } },
  { ...textCard("b", "Przycisk", "x"), keywords: ["cta", "button"] },
  { ...textCard("c", "Price box", "x"), description: "Shows the price of a product", group: "Shop" },
];
const doc = (components: Component[] = library()): Document => makeDsDoc({ components, nodes: [] });

const renderer = () => {
  const drawn: string[] = [];
  const engine = {
    projectShapes: (document: Document, width: number, height: number) => {
      drawn.push(document.manifest.pages[0]!.nodes[0]!.component_ref!.value);
      return { png: new Uint8Array([1]), rgba: new Uint8Array(4), width, height, nodes: [] };
    },
    dispose: () => undefined,
  } as unknown as RustRenderer;
  return { drawn, load: async () => engine };
};

function mount(input: { document?: Document; fault?: string } = {}) {
  const onInsert = vi.fn((_component: Component): string | null => input.fault ?? null);
  const onClose = vi.fn();
  const engine = renderer();
  render(<InsertComponentDialog open document={input.document ?? doc()} onClose={onClose} onInsert={onInsert} loadRenderer={engine.load} />);
  return { onInsert, onClose, drawn: engine.drawn };
}

const names = () => screen.queryAllByRole("option").map((option) => option.getAttribute("aria-label"));
const search = () => screen.getByRole("searchbox", { name: "Szukaj komponentów" });
const type = (value: string) => fireEvent.change(search(), { target: { value } });
const press = (key: string, shiftKey = false) => fireEvent.keyDown(search(), { key, shiftKey });
const chosen = () => screen.getAllByRole("option").find((option) => option.getAttribute("aria-selected") === "true")!.getAttribute("aria-label");

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Insert component", () => {
  it("lists every component, the deprecated one last and named so", () => {
    mount();
    expect(screen.getByRole("dialog", { name: "Wstaw komponent" })).toBeVisible();
    expect(names()).toEqual(["Przycisk", "Price box", "Old button (Wycofany)"]);
    expect(screen.getByRole("option", { name: "Price box" })).toHaveAccessibleDescription("Shows the price of a product");
  });

  it("searches names, own words and descriptions", () => {
    mount();
    type("button");
    expect(names()).toEqual(["Przycisk", "Old button (Wycofany)"]);
    type("PRODUCT");
    expect(names()).toEqual(["Price box"]);
    type("nothing");
    expect(names()).toEqual([]);
    expect(screen.getByText("Żaden komponent nie pasuje do „nothing”.")).toBeVisible();
  });

  it("moves with the arrows and inserts the chosen one with Enter", () => {
    const { onInsert, onClose } = mount();
    expect(chosen()).toBe("Przycisk");
    press("ArrowDown");
    expect(chosen()).toBe("Price box");
    press("ArrowUp");
    press("ArrowUp");
    expect(chosen()).toBe("Old button (Wycofany)");
    press("ArrowDown");
    press("Enter");
    expect(onInsert.mock.calls.map(([component]) => component.name)).toEqual(["Przycisk"]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes to the first and the last result with Home and End, and says how many there are", () => {
    mount();
    const count = () => document.getElementById(search().getAttribute("aria-describedby")!)!.textContent;
    expect(count()).toBe("3 komponenty");
    press("ArrowDown");
    press("End");
    expect(chosen()).toBe("Old button (Wycofany)");
    press("Home");
    expect(chosen()).toBe("Przycisk");
    type("button");
    expect(count()).toBe("2 komponenty");
  });

  it("stays open after Shift+Enter and says what was inserted", () => {
    const { onInsert, onClose } = mount();
    press("Enter", true);
    press("ArrowDown");
    press("Enter", true);
    expect(onInsert).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Price box");
  });

  it("inserts by a click and closes", () => {
    const { onInsert, onClose } = mount();
    fireEvent.click(screen.getByRole("option", { name: "Price box" }));
    expect(onInsert.mock.calls[0]![0].name).toBe("Price box");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open and shows why when the component cannot be inserted", () => {
    const { onClose } = mount({ fault: "No room here" });
    press("Enter");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("No room here");
  });

  it("says how to get a component when there is none", () => {
    mount({ document: doc([]) });
    expect(screen.getByText("Nie ma jeszcze komponentów. Zaznacz warstwę i utwórz z niej komponent.")).toBeVisible();
    press("Enter");
  });

  it("draws the pictures of the rows in view", async () => {
    let report: (ids: string[]) => void = () => undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private elements: Element[] = [];
        constructor(callback: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void) {
          report = (ids) => callback(this.elements.map((target) => ({ target, isIntersecting: ids.includes(target.getAttribute("data-component")!) })));
        }
        observe(element: Element) {
          this.elements.push(element);
        }
        unobserve(element: Element) {
          this.elements = this.elements.filter((item) => item !== element);
        }
        disconnect() {
          this.elements = [];
        }
      },
    );
    const { drawn } = mount();
    await React.act(async () => report(["c"]));
    await waitFor(() => expect(drawn).toEqual(["c"]));
    await React.act(async () => report(["c", "b"]));
    await waitFor(() => expect(drawn).toEqual(["c", "b"]));
  });
});

describe("Replace with a component from the list", () => {
  const mountReplace = (input: { replaceNodeIds?: readonly string[]; document?: Document; toInsert?: boolean } = {}) => {
    const onInsert = vi.fn(() => null);
    const onReplace = vi.fn((_component: Component, _confirm: boolean): string | null => null);
    const onClose = vi.fn();
    const engine = renderer();
    render(
      <InsertComponentDialog
        open
        document={input.document ?? doc()}
        onClose={onClose}
        onInsert={onInsert}
        onReplace={onReplace}
        replaceNodeIds={input.replaceNodeIds ?? ["layer-1"]}
        replaceTitle={!input.toInsert}
        loadRenderer={engine.load}
      />,
    );
    return { onInsert, onReplace, onClose };
  };
  const altEnter = () => fireEvent.keyDown(search(), { key: "Enter", altKey: true });

  it("replaces the selection with Alt+Enter instead of inserting", () => {
    const { onReplace, onClose } = mountReplace();
    expect(screen.getByRole("dialog", { name: "Zamień na komponent" })).toBeVisible();
    altEnter();
    expect(onReplace).toHaveBeenCalledTimes(1);
    expect(onReplace.mock.calls[0]![0].name).toBe("Przycisk");
    expect(onReplace.mock.calls[0]![1]).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opened to replace, a plain Enter, Shift+Enter and a click replace, and nothing is inserted", () => {
    for (const choose of [
      () => fireEvent.keyDown(search(), { key: "Enter" }),
      () => fireEvent.keyDown(search(), { key: "Enter", shiftKey: true }),
      () => fireEvent.click(screen.getByRole("option", { name: /^Przycisk/ })),
    ]) {
      const { onInsert, onReplace, onClose } = mountReplace();
      choose();
      expect(onInsert).not.toHaveBeenCalled();
      expect(onReplace).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });

  it("names only the keys that do what the dialog was opened for", () => {
    mountReplace();
    expect(screen.getByText("Enter zamienia zaznaczenie")).toBeInTheDocument();
    cleanup();
    const { onInsert, onReplace } = mountReplace({ toInsert: true });
    expect(screen.getByText(/^Enter wstawia .* Alt\+Enter zamienia zaznaczenie$/)).toBeInTheDocument();
    fireEvent.keyDown(search(), { key: "Enter" });
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onReplace).not.toHaveBeenCalled();
  });

  it("asks first when a chosen layer is in a component's definition", () => {
    const document = makeDsDoc({ components: [textCard("host", "Host", "H")], nodes: [] });
    const { onReplace } = mountReplace({ replaceNodeIds: ["host-text"], document });
    altEnter();
    expect(onReplace).not.toHaveBeenCalled();
    expect(screen.getByTestId("replace-confirm")).toBeVisible();
    fireEvent.click(screen.getByTestId("replace-confirm-go"));
    expect(onReplace).toHaveBeenCalledTimes(1);
    expect(onReplace.mock.calls[0]![1]).toBe(true);
  });

  it("does not replace when nothing is chosen", () => {
    const { onReplace } = mountReplace({ replaceNodeIds: [] });
    altEnter();
    expect(onReplace).not.toHaveBeenCalled();
  });
});

describe("the command that opens the list", () => {
  const editor = { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 0, canvasReady: true, tool: "select" } as const;
  const actions = (extra: Partial<EditorCommandActions>) => ({ setTool: () => undefined, ...extra }) as EditorCommandActions;
  const insert = (list: EditorCommand[]) => list.find((command) => command.id === "insert-component");

  it("is Shift+I, and only where a list can be opened", () => {
    expect(insert(buildEditorCommands(editor, actions({})))).toBeUndefined();
    const command = insert(buildEditorCommands(editor, actions({ insertComponent: () => undefined })))!;
    expect(command).toMatchObject({ shortcut: "Shift+I", available: true, shortcutConflict: false, label: "Wstaw komponent" });
    expect(insert(buildEditorCommands({ ...editor, canEdit: false }, actions({ insertComponent: () => undefined })))!.available).toBe(false);
  });
});

describe("components in the list of commands", () => {
  const entry = (name: string, run: () => void): EditorCommand => ({
    id: `component:${name}`, label: name, keywords: "", shortcut: null, defaultShortcut: null, available: true,
    unavailableReason: null, shortcutConflict: false, repeatable: false, rebindable: false, run,
  });

  it("are found by what is typed, in their own group, and inserted by Enter", () => {
    const run = vi.fn();
    const find = vi.fn((query: string) => (query === "przy" ? [entry("Przycisk", run)] : []));
    const onClose = vi.fn();
    render(<CommandPalette open commands={[]} findComponents={find} onClose={onClose} />);
    expect(screen.queryByRole("group", { name: "Komponenty" })).toBeNull();
    const field = screen.getByRole("searchbox");
    fireEvent.change(field, { target: { value: "przy" } });
    expect(screen.getByRole("group", { name: "Komponenty" })).toHaveTextContent("Przycisk");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
