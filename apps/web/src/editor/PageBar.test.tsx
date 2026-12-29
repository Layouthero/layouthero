import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageActionDocument } from "../canvas/pageActions.fixture.ts";
import { PageBar } from "./PageBar.tsx";

afterEach(cleanup);

function show() {
  const calls = { select: vi.fn(), duplicate: vi.fn(), remove: vi.fn() };
  const document_ = pageActionDocument();
  const bar = (activePageId: string) => <PageBar document={document_} activePageId={activePageId} canEdit onSelectPage={calls.select} onApply={vi.fn()} onDuplicate={calls.duplicate} onDeletePages={calls.remove} />;
  const view = render(bar("p-a"));
  const row = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
  const chosen = () => screen.queryByRole("status")?.textContent ?? null;
  const menu = () => fireEvent.click(screen.getByRole("button", { name: "Akcje strony" }));
  const item = (name: string) => screen.getByRole("menuitem", { name: new RegExp(`^${name}`) });
  return { ...calls, row, chosen, menu, item, open: (id: string) => view.rerender(bar(id)) };
}

describe("PageBar: the commands of the open page", () => {
  it("are one menu on its row, each with its key", () => {
    const { row, menu } = show();
    expect(screen.getAllByRole("button", { name: "Akcje strony" })).toHaveLength(1);
    expect(row("Home").parentElement!.contains(screen.getByRole("button", { name: "Akcje strony" }))).toBe(true);
    expect(screen.queryByRole("button", { name: "Powiel stronę" })).toBeNull();
    menu();
    expect(screen.getAllByRole("menuitem").map((item) => [...item.querySelectorAll("span:not([aria-hidden]), kbd")].map((part) => part.textContent).join(" | "))).toEqual([
      "Zmień nazwę | F2",
      "Przesuń stronę wyżej | Alt+↑",
      "Przesuń stronę niżej | Alt+↓",
      "Powiel stronę | Ctrl+D",
      "Usuń strony…",
      "Usuń stronę | Delete",
    ]);
  });

  it("duplicates the open page", () => {
    const { duplicate, menu, item } = show();
    menu();
    fireEvent.click(item("Powiel stronę"));
    expect(duplicate).toHaveBeenCalledWith("p-a");
  });

  it("answers its keys on a page row, and they stop there", () => {
    const { row, duplicate, remove } = show();
    const reached = vi.fn();
    window.addEventListener("keydown", reached);
    fireEvent.keyDown(row("Other"), { key: "d", ctrlKey: true });
    expect(duplicate).toHaveBeenCalledWith("p-b");
    // Another page than the open one is not deleted without the window that names what is on it.
    fireEvent.keyDown(row("Other"), { key: "Delete" });
    expect(remove).toHaveBeenCalledWith(["p-b"]);
    fireEvent.keyDown(row("Home"), { key: "F2" });
    expect(screen.getByLabelText("Nazwa strony")).toBeTruthy();
    expect(reached).not.toHaveBeenCalled();
    window.removeEventListener("keydown", reached);
  });

  it("keeps a row the same element when its page becomes the open one, so the focus stays", () => {
    const { row, open } = show();
    const before = row("Other");
    before.focus();
    open("p-b");
    expect(row("Other")).toBe(before);
    expect(document.activeElement).toBe(before);
  });
});

describe("PageBar: several chosen pages", () => {
  it("chooses with Ctrl and a click, without leaving the open page, and hands them to the window", () => {
    const { row, chosen, select, remove } = show();
    fireEvent.click(row("Empty"), { ctrlKey: true });
    expect(select).not.toHaveBeenCalled();
    expect(chosen()).toBe("Wybrane strony: 2");
    expect(row("Home").textContent).toContain("wybrana");
    expect(row("Empty").textContent).toContain("wybrana");
    expect(row("Other").textContent).not.toContain("wybrana");
    fireEvent.click(screen.getByRole("button", { name: "Usuń strony…" }));
    expect(remove).toHaveBeenCalledWith(["p-a", "p-c"]);
  });

  it("marks with Space and extends with Shift and an arrow", () => {
    const { row, chosen, remove } = show();
    fireEvent.keyDown(row("Other"), { key: " " });
    expect(chosen()).toBe("Wybrane strony: 1");
    fireEvent.keyDown(row("Other"), { key: "ArrowDown", shiftKey: true });
    expect(document.activeElement).toBe(row("Empty"));
    expect(chosen()).toBe("Wybrane strony: 2");
    // The menu's delete takes the chosen pages, and so does the key.
    fireEvent.click(screen.getByRole("button", { name: "Akcje strony" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /^Usuń stronę/ }));
    expect(remove).toHaveBeenCalledWith(["p-b", "p-c"]);
    fireEvent.keyDown(row("Home"), { key: "Delete" });
    expect(remove).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(row("Empty"), { key: "Escape" });
    expect(chosen()).toBe(null);
  });

  it("takes a range with Shift and a click, and a plain click opens a page and clears the marks", () => {
    const { row, chosen, select } = show();
    fireEvent.click(row("Empty"), { shiftKey: true });
    expect(chosen()).toBe("Wybrane strony: 3");
    fireEvent.click(row("Other"));
    expect(select).toHaveBeenCalledWith("p-b");
    expect(chosen()).toBe(null);
  });
});
