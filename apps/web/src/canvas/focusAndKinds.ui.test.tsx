// V5-F11: the list of layers narrowed by kind, and in "Show only selection".
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, act } from "@testing-library/react";
import { parseId, type Document, type Node, type NodeKind, type Page } from "@layouthero/core";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { LayerTree } from "./LayerTree.tsx";
import { enterFocus, type Focus } from "./focus.ts";
import { useFocusView } from "./useFocusView.ts";
import { setLocale } from "../i18n/index.ts";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function node(id: string, kind: NodeKind, parent: string | null = null): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...(kind === "text" ? { text: { characters: "a", font_size: 16, font_id: "inter-regular-4.0" } } : {}),
  };
}
function pageOf(...nodes: Node[]): Page {
  const full = nodes.map((item) => ({ ...item, children: nodes.filter((other) => other.parent_id?.value === item.id.value).map((other) => other.id) }));
  return { id: parseId("page-1"), name: "Page", nodes: full, ordered_root_ids: full.filter((item) => !item.parent_id).map((item) => item.id) };
}
const page = pageOf(node("card", "frame"), node("title", "text", "card"), node("dot", "ellipse", "card"), node("other", "frame"), node("note", "text", "other"));
const document_: Document = {
  manifest: { format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "t", created_at: "0", updated_at: "0", pages: [page], active_branch: null, revision: 1 },
  tokens: [], components: [],
};
const names = () => screen.queryAllByRole("treeitem").map((item) => item.getAttribute("data-node-id")).sort();
const tree = (focus: Focus | null = null, onShowAll = vi.fn()) =>
  render(<LayerTree document={document_} pageId="page-1" selection={[]} onSelectionChange={() => {}} focus={focus} changedOutside={2} onShowAll={onShowAll} />);

describe("the list of layers narrowed by kind", () => {
  it("adds kinds up, keeps the parents and says how many; Clear brings all back", () => {
    tree();
    fireEvent.click(screen.getByRole("checkbox", { name: "Shapes" }));
    expect(names()).toEqual(["card", "dot"]);
    expect(screen.getByText("Shapes · 1 of 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Texts" }));
    expect(names()).toEqual(["card", "dot", "note", "other", "title"]);
    expect(screen.getByText("Texts, Shapes · 3 of 5")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no" } });
    expect(names()).toEqual(["note", "other"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(names()).toEqual(["card", "dot", "note", "other", "title"]);
  });
});

describe("the list of layers in Show only selection", () => {
  it("has the shown layers only and a way out", () => {
    const onShowAll = vi.fn();
    tree(enterFocus(page, ["title"]), onShowAll);
    expect(names()).toEqual(["card", "title"]);
    expect(screen.getByText("Showing only: title")).toBeTruthy();
    expect(screen.getByText("Changed outside of what is shown: 2.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });
});

describe("the canvas in Show only selection", () => {
  it("goes into a frame by Enter to the shown layers only", () => {
    const onSelectionChange = vi.fn();
    render(<CanvasViewport document={document_} pageId="page-1" tool="select" onToolChange={() => {}} selection={["card"]}
      onSelectionChange={onSelectionChange} onCommand={() => { throw new Error("no command expected"); }} focus={enterFocus(page, ["title"])} />);
    fireEvent.keyDown(screen.getByRole("application"), { key: "Enter" });
    expect(onSelectionChange).toHaveBeenCalledWith(["title"]);
  });
});

describe("the view Show only selection", () => {
  it("ends when a layer it does not show is chosen", () => {
    const view = renderHook(({ chosen }) => useFocusView(page, chosen), { initialProps: { chosen: ["title"] } });
    act(() => void view.result.current.toggle(["title"]));
    view.rerender({ chosen: ["card", "title"] });
    expect(view.result.current.focus).not.toBeNull();
    // A button of the list, a comment or a teammate's move can choose what the view keeps out of sight.
    view.rerender({ chosen: ["title", "note"] });
    expect(view.result.current.focus).toBeNull();
    expect(view.result.current.hidden).toBeNull();
    view.rerender({ chosen: ["title"] });
    expect(view.result.current.focus).toBeNull();
  });

  it("counts what changes where nobody looks, and ends with the page or with its layers", () => {
    const view = renderHook(({ shown }) => useFocusView(shown, []), { initialProps: { shown: page } });
    act(() => void view.result.current.toggle(["title"]));
    expect([...view.result.current.hidden!].sort()).toEqual(["dot", "note", "other"]);
    expect(view.result.current.changedOutside).toBe(0);

    // A change of a shown layer is in sight; one of a hidden layer is counted, once however often it changes.
    const changed = (name: string, id: string) => pageOf(...page.nodes.map((item) => (item.id.value === id ? { ...item, name } : item)));
    view.rerender({ shown: changed("new", "title") });
    expect(view.result.current.changedOutside).toBe(0);
    view.rerender({ shown: changed("new", "note") });
    view.rerender({ shown: changed("newer", "note") });
    expect(view.result.current.changedOutside).toBe(1);

    view.rerender({ shown: pageOf(node("card", "frame")) });
    expect(view.result.current.focus).toBeNull();
    view.rerender({ shown: page });
    expect(view.result.current.focus).toBeNull();
  });
});
