import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Menu } from "./Menu.tsx";
import { StorageCompatibilityBanner, STORAGE_NOTICE_AUTO_COLLAPSE_MS, showStorageNotice } from "./StorageCompatibilityBanner.tsx";
import { CommandPalette } from "../editor/CommandPalette.tsx";
import { buildEditorCommands, type EditorCommandActions, type EditorCommandContext } from "../editor/commands.ts";
import { pl } from "../i18n/index.ts";
import { STORAGE_DURABILITY_WARNING } from "../storage/compatibility.ts";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const raf = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))); });

describe("Forma stage 3 ConfirmDialog", () => {
  function Harness({ onConfirm = () => {} }: { onConfirm?: () => void }) {
    const [open, setOpen] = React.useState(false);
    return (
      <>
        <button data-testid="trigger" onClick={() => setOpen(true)}>Usuń</button>
        <ConfirmDialog
          open={open}
          onClose={() => setOpen(false)}
          title="Usuń projekt"
          tone="danger"
          actions={
            <>
              <button data-testid="cancel" data-autofocus onClick={() => setOpen(false)}>Anuluj</button>
              <button data-testid="confirm" onClick={onConfirm}>Potwierdź</button>
            </>
          }
        >
          <p>Na pewno?</p>
        </ConfirmDialog>
      </>
    );
  }

  it("is a centred modal named by its title, focuses the safest action, traps Tab and returns focus on Esc", async () => {
    render(<Harness />);
    const trigger = screen.getByTestId("trigger");
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Usuń projekt" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-labelledby");
    expect(dialog.closest(".lh-modal-overlay")).not.toBeNull();
    expect(document.querySelector(".lh-drawer, .lh-drawer-backdrop")).toBeNull();
    await raf();
    expect(screen.getByTestId("cancel")).toHaveFocus();
    // jsdom does not move focus on Tab; the trap only acts at the edges, which is what is asserted.
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByTestId("confirm")).toHaveFocus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByTestId("cancel")).toHaveFocus();
    trigger.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});

describe("Forma stage 3 Menu", () => {
  function setup() {
    const picked: string[] = [];
    render(
      <>
        <Menu
          label="Więcej akcji"
          triggerTestId="menu-trigger"
          items={[
            { id: "a", label: "Duplikuj", onSelect: () => picked.push("a"), testId: "item-a" },
            { id: "b", label: "Zmień nazwę", onSelect: () => picked.push("b") },
            { id: "d", label: "Usuń projekt", onSelect: () => picked.push("d"), danger: true, separatorBefore: true, shortcut: "Del" },
          ]}
        />
      </>,
    );
    return picked;
  }

  it("opens on click, exposes menu semantics, a separator, danger styling and the shortcut hint", async () => {
    setup();
    const trigger = screen.getByTestId("menu-trigger");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu", { name: "Więcej akcji" });
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(3);
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    const danger = within(menu).getByRole("menuitem", { name: /Usuń projekt/ });
    expect(danger).toHaveClass("lh-menu-item--danger");
    expect(danger).toHaveTextContent("Del");
    expect(screen.getByTestId("item-a")).toHaveFocus();
  });

  it("moves with arrows, Home/End and typeahead; Esc closes and returns focus to the trigger", () => {
    setup();
    const trigger = screen.getByTestId("menu-trigger");
    fireEvent.click(trigger);
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "End" });
    expect(items[2]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(items[2]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Home" });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "z" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("keeps the keyboard when the item that has it becomes unavailable, as Save does after the save", () => {
    const menuOf = (off: readonly string[]) => (
      <Menu label="Akcje" triggerTestId="menu-trigger" items={["Zapisz", "Historia", "Zasoby"].map((label) => ({ id: label, label, onSelect: () => undefined, disabled: off.includes(label) }))} />
    );
    const { rerender } = render(menuOf([]));
    const item = (name: string) => screen.getByRole("menuitem", { name });
    fireEvent.click(screen.getByTestId("menu-trigger"));
    expect(item("Zapisz")).toHaveFocus();
    rerender(menuOf(["Zapisz"]));
    expect(item("Historia")).toHaveFocus();
    fireEvent.keyDown(item("Historia"), { key: "End" });
    rerender(menuOf(["Zapisz", "Zasoby"]));
    expect(item("Historia")).toHaveFocus();
    // Chromium can drop the focus of a switched-off button before React has finished with the menu.
    item("Historia").blur();
    expect(document.body).toHaveFocus();
    rerender(menuOf(["Zapisz", "Historia"]));
    expect(item("Zasoby")).toHaveFocus();
  });

  it("opens on ArrowUp at the last item and runs the selected action once, then restores focus", () => {
    const picked = setup();
    const trigger = screen.getByTestId("menu-trigger");
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    expect(screen.getByRole("menuitem", { name: /Usuń projekt/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("menuitem", { name: /Usuń projekt/ }));
    expect(picked).toEqual(["d"]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});

describe("Forma stage 3 command palette", () => {
  const ctx: EditorCommandContext = {
    canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false,
    selectionCount: 0, canvasReady: true, tool: "select",
  };
  const noop = () => {};
  const actions: EditorCommandActions = {
    setTool: noop, undo: noop, redo: noop, save: noop, openHistory: noop, openPalette: noop, deleteSelection: noop,
    zoomIn: noop, zoomOut: noop, fitPage: noop, fitSelection: noop, focusLayers: noop, focusInspector: noop,
  };

  it("groups commands, shows the shortcut on the right and the unavailable reason inline", () => {
    const commands = buildEditorCommands(ctx, actions);
    render(<CommandPalette open commands={commands} onClose={() => {}} />);
    const list = screen.getByRole("listbox");
    const groups = within(list).getAllByRole("group");
    const names = groups.map((group) => group.getAttribute("aria-labelledby")).map((id) => document.getElementById(id ?? "")?.textContent);
    // The tools have buttons and letters of their own, so they come last.
    expect(names).toEqual([pl["command.group.edit"], pl["command.group.project"], pl["command.group.view"], pl["command.group.panels"], pl["command.group.tools"]]);
    const undo = within(list).getAllByRole("option").find((option) => option.textContent?.startsWith("Cofnij"))!;
    expect(undo).toHaveAttribute("aria-disabled", "true");
    expect(within(undo).getByText(pl["command.unavailable.undoEmpty"])).toBeInTheDocument();
    expect(undo.getAttribute("aria-describedby")).toBe(within(undo).getByText(pl["command.unavailable.undoEmpty"]).id);
    const select = within(list).getAllByRole("option").find((option) => option.textContent?.startsWith("Wybierz"))!;
    expect(select.querySelector("kbd")).toHaveTextContent("V");
  });

  it("in each group puts what can be done now before what cannot", () => {
    render(<CommandPalette open commands={buildEditorCommands({ ...ctx, selectionCount: 1 }, { ...actions, copy: noop })} onClose={() => {}} />);
    for (const group of within(screen.getByRole("listbox")).getAllByRole("group")) {
      const off = within(group).getAllByRole("option").map((option) => option.getAttribute("aria-disabled") === "true");
      expect(off).toEqual([...off].sort((x, y) => Number(x) - Number(y)));
    }
    const edit = screen.getByRole("group", { name: pl["command.group.edit"] });
    expect(within(edit).getAllByRole("option")[0]).not.toHaveAttribute("aria-disabled");
  });

  it("begins at the first command that can be run, below one that cannot", () => {
    const zoomIn = vi.fn();
    const commands = buildEditorCommands(ctx, { ...actions, zoomIn }).filter(({ id }) => id === "undo" || id === "zoom-in");
    render(<CommandPalette open commands={commands} onClose={() => {}} />);
    const search = screen.getByRole("searchbox");
    const [off, on] = screen.getAllByRole("option");
    expect(off).toHaveAttribute("aria-disabled", "true");
    expect(search).toHaveAttribute("aria-activedescendant", on!.id);
    // The one that cannot be run can still be reached, to read why.
    fireEvent.keyDown(search, { key: "ArrowUp" });
    expect(search).toHaveAttribute("aria-activedescendant", off!.id);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(zoomIn).toHaveBeenCalledTimes(1);
  });

  it("arrow keys follow the grouped order, Enter runs the active command and Esc closes", () => {
    const setTool = vi.fn();
    const onClose = vi.fn();
    const commands = buildEditorCommands(ctx, { ...actions, setTool });
    render(<CommandPalette open commands={commands} onClose={onClose} />);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "wstaw" } });
    const first = screen.getAllByRole("option")[0]!;
    expect(search).toHaveAttribute("aria-activedescendant", first.id);
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1]!.id);
    fireEvent.keyDown(search, { key: "Enter" });
    expect(setTool).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("Forma stage 3 storage notice", () => {
  async function durabilityStore(): Promise<StorageCapabilityStore> {
    const store = new StorageCapabilityStore({
      probe: async () => ({
        checkedAt: "2026-12-20T00:00:00.000Z",
        indexedDb: "available",
        persisted: false,
        durable: false,
        temporaryModeAvailable: true,
        warning: STORAGE_DURABILITY_WARNING,
      }),
      isTemporaryMode: () => false,
      setTemporaryMode: () => {},
    });
    await store.start();
    return store;
  }

  it("expands once, collapses after 8 s and stays until the user re-opens it", async () => {
    const store = await durabilityStore();
    vi.useFakeTimers();
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("storage-warning")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(STORAGE_NOTICE_AUTO_COLLAPSE_MS - 1); });
    expect(screen.getByTestId("storage-warning")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(2); });
    expect(screen.queryByTestId("storage-warning")).toBeNull();
    expect(STORAGE_NOTICE_AUTO_COLLAPSE_MS).toBe(8000);
  });

  it("does not collapse while hovered and the indicator re-opens a collapsed notice without a timer", async () => {
    const store = await durabilityStore();
    vi.useFakeTimers();
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={store} />
      </MemoryRouter>,
    );
    const notice = screen.getByTestId("storage-warning");
    fireEvent.mouseEnter(notice);
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByTestId("storage-warning")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: pl["storage.notice.dismiss"] }));
    expect(screen.queryByTestId("storage-warning")).toBeNull();
    act(() => showStorageNotice(store)); // what the status bar indicator calls
    expect(screen.getByTestId("storage-warning")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(screen.getByTestId("storage-warning")).toBeInTheDocument();
  });
});
