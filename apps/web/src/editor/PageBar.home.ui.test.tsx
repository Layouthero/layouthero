// @vitest-environment jsdom
// The first page is the home page of the website; and a page that links point to is not deleted without saying so.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { DeletePagesDialog } from "./PageDialogs.tsx";
import { PageBar } from "./PageBar.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function node(id: string, kind: Node["kind"], parent: string | null, extra: Record<string, unknown> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
    ...extra,
  } as unknown as Node;
}
const pageOf = (id: string, name: string, nodes: Node[]): Page =>
  ({ id: parseId(id), name, nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id) }) as unknown as Page;
const documentOf = (pages: Page[]) =>
  ({
    manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z", pages, active_branch: null, revision: 1 },
    tokens: [], components: [],
  }) as unknown as Document;

/** Home links to the second page and to a layer on it; the third page links to the second once more. */
const site = (extra: Node[] = []) =>
  documentOf([
    pageOf("p1", "Home", [node("home", "frame", null), node("a", "rect", "home", { link: { to: "page:p2" } }), node("b", "rect", "home", { link: { to: "node:target" } })]),
    pageOf("p2", "Second", [node("second", "frame", null), node("target", "rect", "second")]),
    pageOf("p3", "Third", [node("third", "frame", null), ...extra]),
  ]);

const bar = (document: Document, activePageId: string, more: Partial<React.ComponentProps<typeof PageBar>> = {}) => {
  const onApply = vi.fn(() => ({ ok: true, value: null }) as never);
  const onNotify = vi.fn();
  render(<PageBar document={document} activePageId={activePageId} canEdit onSelectPage={vi.fn()} onApply={onApply} onNotify={onNotify} {...more} />);
  return { onApply, onNotify };
};
const menu = () => fireEvent.click(screen.getByRole("button", { name: /Page actions|Akcje strony/ }));

describe("the home page in the list of pages", () => {
  it("marks the first page, in words for a screen reader", () => {
    bar(site(), "p2");
    const rows = within(screen.getByRole("group", { name: "Switch pages" })).getAllByRole("button").filter((row) => !row.getAttribute("aria-haspopup"));
    const described = (row: HTMLElement) => window.document.getElementById(row.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
    expect(rows.map((row) => [row.textContent, described(row)])).toEqual([["Home", "Home"], ["Second", ""], ["Third", ""]]);
    expect(rows[0]!.querySelector("[data-home-mark]")).not.toBeNull();
    expect(rows[1]!.querySelector("[data-home-mark]")).toBeNull();
    cleanup();
    setLocale("pl");
    bar(site(), "p2");
    const home = screen.getByTitle("Home");
    expect(window.document.getElementById(home.getAttribute("aria-describedby")!)!.textContent).toBe("Strona główna");
  });

  it("makes another page the home page in one step, and offers that only away from home", () => {
    const { onApply, onNotify } = bar(site(), "p2");
    menu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Set as home page" }));
    expect(onApply).toHaveBeenCalledOnce();
    expect((onApply.mock.calls[0] as unknown as [{ operations: unknown[] }])[0].operations).toEqual([expect.objectContaining({ kind: "ReorderPage", index: 0 })]);
    expect(onNotify).toHaveBeenCalledWith("Second is now the home page.");
    cleanup();
    bar(site(), "p1");
    menu();
    expect(screen.queryByRole("menuitem", { name: "Set as home page" })).toBeNull();
  });
});

describe("deleting a page that links lead to", () => {
  it("asks before the delete, and deletes at once a page nothing leads to", () => {
    const onDeletePages = vi.fn();
    const first = bar(site(), "p2", { onDeletePages });
    menu();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Delete page(?!s)/ }));
    expect(onDeletePages).toHaveBeenCalledWith(["p2"]);
    expect(first.onApply).not.toHaveBeenCalled();
    cleanup();
    const second = bar(site(), "p3", { onDeletePages });
    menu();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Delete page(?!s)/ }));
    expect(second.onApply).toHaveBeenCalledOnce();
  });

  const dialog = (document: Document, chosen: string[]) => {
    render(<DeletePagesDialog open={chosen} document={document} activePageId="p1" onApply={vi.fn()} onClose={() => {}} onDone={vi.fn()} />);
    return screen.queryByTestId("pages-delete-incoming")?.textContent ?? null;
  };
  const more = (count: number) => Array.from({ length: count }, (_, index) => node(`c${index}`, "rect", "third", { link: { to: "page:p2" } }));

  it("says in the window how many links lead to the chosen pages, without those that go with them", () => {
    expect(dialog(site(), ["p2"])).toBe("2 links lead to the chosen pages. After the delete they lead nowhere.");
    cleanup();
    expect(dialog(site(more(1)), ["p2", "p1"])).toBe("1 link leads to the chosen pages. After the delete it leads nowhere.");
    cleanup();
    expect(dialog(site(), ["p1", "p2"])).toBeNull();
    cleanup();
    expect(dialog(site(), ["p3"])).toBeNull();
  });

  it("says it in Polish with the right forms", () => {
    setLocale("pl");
    expect(dialog(site(more(1)), ["p2", "p1"])).toBe("1 link prowadzi do wybranych stron. Po usunięciu nie zaprowadzi nigdzie.");
    cleanup();
    expect(dialog(site(), ["p2"])).toBe("2 linki prowadzą do wybranych stron. Po usunięciu nie zaprowadzą nigdzie.");
    cleanup();
    expect(dialog(site(more(3)), ["p2"])).toBe("5 linków prowadzi do wybranych stron. Po usunięciu nie zaprowadzą nigdzie.");
  });
});
