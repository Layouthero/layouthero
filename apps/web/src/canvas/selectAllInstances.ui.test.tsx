import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeNode, textCard } from "./dsUi.fixture.tsx";
import { SelectAllInstances } from "./SelectAllInstances.tsx";

const inst = (id: string): Node => makeNode(id, "instance", null, { component_ref: parseId("badge"), paint: { kind: "none" } });

const document = (): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    pages: [
      { id: parseId("p1"), name: "Main", nodes: [inst("a"), inst("b")], ordered_root_ids: [parseId("a"), parseId("b")] },
      { id: parseId("p2"), name: "Other", nodes: [inst("c")], ordered_root_ids: [parseId("c")] },
    ],
    active_branch: null, revision: 1, artwork_theme: "light",
  },
  tokens: [], components: [textCard("badge", "Badge", "New")],
});

describe("select all instances", () => {
  it("shows no select button when the page has no instance, but keeps the inside sentence", () => {
    const host = { ...textCard("host", "Host", "H"), nodes: [...textCard("host", "Host", "H").nodes, inst("nested")] };
    const doc = document();
    doc.manifest.pages[0]!.nodes = [];
    doc.components.push(host);
    render(<SelectAllInstances document={doc} componentId="badge" pageId="p1" onSelect={vi.fn()} />);
    expect(screen.queryByTestId("select-all-here")).toBeNull();
    expect(screen.getByText(/wewnątrz/)).toBeTruthy();
  });
  it("selects this page, lists the other page, and says what is inside", () => {
    const onSelect = vi.fn();
    render(<SelectAllInstances document={document()} componentId="badge" pageId="p1" onSelect={onSelect} />);
    expect(screen.getByTestId("select-all-here")).toHaveTextContent("2");
    fireEvent.click(screen.getByTestId("select-all-here"));
    expect(onSelect).toHaveBeenCalledWith("p1", ["a", "b"]);
    fireEvent.click(screen.getByTestId("select-all-page-p2"));
    expect(onSelect).toHaveBeenCalledWith("p2", ["c"]);
  });
});
