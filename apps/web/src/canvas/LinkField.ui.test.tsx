// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { LinkField } from "./LinkField.tsx";

afterEach(cleanup);

function node(id: string, kind: Node["kind"], parent: string | null): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
  } as unknown as Node;
}
const pageOf = (id: string, name: string, nodes: Node[]): Page =>
  ({ id: parseId(id), name, nodes, ordered_root_ids: nodes.map((n) => n.id) }) as unknown as Page;
const project = {
  manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    pages: [pageOf("p1", "Home", [node("home", "frame", null), node("Hero", "rect", "home")]), pageOf("p2", "Pricing", [node("price", "frame", null)])],
    active_branch: null, revision: 1 },
  tokens: [], components: [],
} as unknown as Document;

const view = (props: Partial<React.ComponentProps<typeof LinkField>> = {}) =>
  render(<LinkField document={project} value={undefined} onCommit={vi.fn()} {...props} />);

describe("LinkField address", () => {
  it("normalises a bare address and commits on Enter", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ onCommit });
    const field = screen.getByLabelText("Address");
    fireEvent.change(field, { target: { value: "example.com" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith({ to: "https://example.com" });
  });

  it("commits on leaving the field and refuses what parseLinkTarget refuses", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ onCommit });
    const field = screen.getByLabelText("Address");
    fireEvent.change(field, { target: { value: "not a link" } });
    fireEvent.blur(field);
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByText(/cannot have spaces/)).toBeTruthy();
  });

  it("shows the new-tab switch only for addresses", () => {
    setLocale("en");
    view({ value: { to: "page:p2" } });
    expect(screen.queryByLabelText("Open in a new tab")).toBeNull();
    view({ value: { to: "https://example.com" } });
    expect(screen.getByRole("switch", { name: "Open in a new tab" })).toBeTruthy();
  });

  it("removes a link in one commit", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ value: { to: "https://example.com" }, onCommit });
    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(onCommit).toHaveBeenCalledWith(null);
  });

  it("says before the press why a link inside a linked layer must not be made", () => {
    setLocale("en");
    const linkedDoc = {
      manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
        pages: [{ id: parseId("p1"), name: "Home", nodes: [
          { ...node("outer", "frame", null), link: { to: "https://example.com" }, children: [parseId("inner")] },
          node("inner", "rect", "outer"),
        ], ordered_root_ids: [parseId("outer")] }],
        active_branch: null, revision: 1 },
      tokens: [], components: [],
    } as unknown as Document;
    render(<LinkField document={linkedDoc} value={undefined} nodeId="inner" onCommit={vi.fn()} />);
    expect(screen.getByText(/The layer “outer” already has a link/)).toBeTruthy();
  });

  it("shows the in-component refusal in Place mode", () => {
    setLocale("en");
    render(<LinkField document={project} value={undefined} inComponent onCommit={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Place on a page" }));
    expect(screen.getByText("A layer in a component cannot link to a layer.")).toBeTruthy();
  });

  it("is disabled when the layer is locked", () => {
    setLocale("en");
    view({ value: { to: "https://example.com" }, disabled: true });
    expect((screen.getByLabelText("Address") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Remove link" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("LinkField page and place", () => {
  it("chooses a page from the list", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ onCommit });
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    fireEvent.click(screen.getByRole("option", { name: /Pricing/ }));
    expect(onCommit).toHaveBeenCalledWith({ to: "page:p2" });
  });

  it("marks the kind of the link and the page it leads to", () => {
    setLocale("en");
    view({ value: { to: "node:Hero" } });
    expect(screen.getByRole("button", { name: "Place on a page" }).getAttribute("aria-pressed")).toBe("true");
    cleanup();
    view({ value: { to: "page:p2" } });
    fireEvent.click(screen.getByTestId("link-choice"));
    expect(screen.getByRole("option", { name: "Pricing" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("option", { name: "Home" }).getAttribute("aria-selected")).toBe("false");
  });

  it("shows a current link by name, not by id", () => {
    setLocale("en");
    view({ value: { to: "page:p2" } });
    expect(screen.getByTestId("link-choice").textContent).toBe("Pricing");
    cleanup();
    view({ value: { to: "node:Hero" } });
    expect(screen.getByTestId("link-choice").textContent).toBe("Hero, on Home");
  });

  it("picks a page option on click, not on mousedown", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ onCommit });
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    const option = screen.getByRole("option", { name: /Pricing/ });
    fireEvent.mouseDown(option);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.click(option);
    expect(onCommit).toHaveBeenCalledWith({ to: "page:p2" });
  });

  it("search is a combobox: arrows move the mark in the field, Enter picks it, Escape returns to the button", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ onCommit });
    fireEvent.click(screen.getByRole("button", { name: "Place on a page" }));
    const search = screen.getByLabelText("Search by name");
    expect(search.getAttribute("role")).toBe("combobox");
    expect(search.getAttribute("aria-expanded")).toBe("true");
    expect(search.getAttribute("aria-controls")).toBe("lh-link-place-list");
    expect(search.getAttribute("aria-activedescendant")).toBe("lh-link-place-option-0");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(window.document.activeElement).toBe(search);
    expect(search.getAttribute("aria-activedescendant")).toBe("lh-link-place-option-1");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(window.document.activeElement).toBe(screen.getByRole("button", { name: "Place on a page" }));
    fireEvent.click(screen.getByRole("button", { name: "Place on a page" }));
    const again = screen.getByLabelText("Search by name");
    fireEvent.keyDown(again, { key: "ArrowDown" });
    fireEvent.keyDown(again, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith({ to: "node:Hero" });
  });

  it("opens the place list inside a narrow window", () => {
    setLocale("en");
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 700, configurable: true });
    try {
      view();
      const button = screen.getByRole("button", { name: "Place on a page" });
      const row = window.document.querySelector(".lh-link-row") as HTMLElement;
      row.getBoundingClientRect = () => ({ top: 660, bottom: 704, left: 300, right: 390, width: 90, height: 44, x: 300, y: 660, toJSON: () => ({}) }) as DOMRect;
      fireEvent.click(button);
      const picker = window.document.querySelector("[data-link-picker]") as HTMLElement;
      expect(parseFloat(picker.style.left)).toBeLessThanOrEqual(390 - 280 - 8);
      expect(picker.style.bottom).toBe(`${700 - 660 + 4}px`);
    } finally {
      Object.defineProperty(window, "innerWidth", { value: innerWidth, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: innerHeight, configurable: true });
    }
  });

  it("chooses a place by typing and Enter, showing its page", () => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ onCommit });
    fireEvent.click(screen.getByRole("button", { name: "Place on a page" }));
    const search = screen.getByLabelText("Search by name");
    fireEvent.change(search, { target: { value: "hero" } });
    const option = screen.getByRole("option", { name: /Hero/ });
    expect(option.textContent).toContain("Home");
    fireEvent.keyDown(option, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith({ to: "node:Hero" });
  });

  it("Escape in the place list returns to the search field", () => {
    setLocale("en");
    view();
    fireEvent.click(screen.getByRole("button", { name: "Place on a page" }));
    const search = screen.getByLabelText("Search by name");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("listbox", { name: "Choose a place on a page" }), { key: "Escape" });
    expect(window.document.activeElement).toBe(search);
  });
});

describe("LinkField Address after another kind of link", () => {
  const address = () => screen.getByLabelText("Address") as HTMLInputElement;

  it.each([
    ["a page", "page:p2"],
    ["a place", "node:Hero"],
    ["a page that is gone", "page:gone"],
  ])("never shows the internal target of %s, and stores nothing by being left", (_what, to) => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ value: { to }, onCommit });
    fireEvent.click(screen.getByRole("button", { name: "Address" }));
    expect(address().value).toBe("");
    expect(address().placeholder).toBe("example.com");
    fireEvent.keyDown(address(), { key: "Enter" });
    fireEvent.blur(address());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it.each([
    ["written the same", "https://example.org/a"],
    ["written without https://", "example.org/a"],
  ])("is no longer marked invalid when the saved address is back, %s", (_how, back) => {
    setLocale("en");
    const onCommit = vi.fn();
    view({ value: { to: "https://example.org/a" }, onCommit });
    fireEvent.change(address(), { target: { value: "example test" } });
    fireEvent.keyDown(address(), { key: "Enter" });
    expect(address().getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(address(), { target: { value: back } });
    fireEvent.keyDown(address(), { key: "Enter" });
    expect(address().getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("An address cannot have spaces.")).toBeNull();
    expect(address().value).toBe("https://example.org/a");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("is no longer marked invalid when the link changes from outside, as by Undo", () => {
    setLocale("en");
    const shown = view({ value: { to: "https://example.org/a" } });
    fireEvent.change(address(), { target: { value: "example test" } });
    fireEvent.keyDown(address(), { key: "Enter" });
    shown.rerender(<LinkField document={project} value={{ to: "https://example.org/b" }} onCommit={vi.fn()} />);
    expect(address().value).toBe("https://example.org/b");
    expect(address().getAttribute("aria-invalid")).toBeNull();
  });
});

describe("LinkField broken", () => {
  it("shows a broken link as broken, with Remove and a new choice beside it", () => {
    setLocale("en");
    const onCommit = vi.fn();
    render(<LinkField document={project} value={{ to: "page:gone" }} onCommit={onCommit} />);
    expect(screen.getByText(/The page or layer is no longer in the project/)).toBeTruthy();
    const remove = screen.getByRole("button", { name: "Remove link" }) as HTMLButtonElement;
    expect(remove.disabled).toBe(false);
    const page = screen.getByRole("button", { name: "Page" }) as HTMLButtonElement;
    expect(page.disabled).toBe(false);
    fireEvent.click(remove);
    expect(onCommit).toHaveBeenCalledWith(null);
  });
});

describe("LinkField page list by typing", () => {
  const names = ["Home", "Pricing", "About", "Press", "Zespół", "Products"];
  const many = {
    ...project,
    manifest: { ...project.manifest, pages: names.map((name, index) => pageOf(`p${index}`, name, [node(`frame-${index}`, "frame", null)])) },
  } as Document;
  const openList = () => {
    setLocale("en");
    const onCommit = vi.fn();
    render(<LinkField document={many} value={undefined} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    const list = screen.getByRole("listbox", { name: "Choose a page" });
    const marked = () => window.document.getElementById(list.getAttribute("aria-activedescendant")!)!.textContent;
    const type = (letters: string) => { for (const key of letters) fireEvent.keyDown(list, { key }); };
    return { list, marked, type, onCommit };
  };

  it("moves to the next page with that beginning, a repeated letter cycles, a pause starts the word again", () => {
    vi.useFakeTimers();
    try {
      const { list, marked, type, onCommit } = openList();
      expect(marked()).toBe("Home");
      type("p");
      expect(marked()).toBe("Pricing");
      type("p");
      expect(marked()).toBe("Press");
      type("p");
      expect(marked()).toBe("Products");
      type("p");
      expect(marked()).toBe("Pricing");
      vi.advanceTimersByTime(600);
      type("pre");
      expect(marked()).toBe("Press");
      vi.advanceTimersByTime(600);
      type("ZESPÓ");
      expect(marked()).toBe("Zespół");
      vi.advanceTimersByTime(600);
      // A short pause keeps the word.
      type("a");
      vi.advanceTimersByTime(300);
      type("b");
      expect(marked()).toBe("About");
      fireEvent.keyDown(list, { key: "Enter" });
      expect(onCommit).toHaveBeenCalledWith({ to: "page:p2" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the typed letters from the shortcuts of the editor", () => {
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => heard.push(event.key);
    window.addEventListener("keydown", listen);
    try {
      const { list, type } = openList();
      type("rv");
      fireEvent.keyDown(list, { key: "s", metaKey: true });
      expect(heard).toEqual(["s"]);
    } finally {
      window.removeEventListener("keydown", listen);
    }
  });
});
