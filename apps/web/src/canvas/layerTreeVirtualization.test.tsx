// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { fromJson, type Document } from "@layouthero/core";
import { LayerTree } from "./LayerTree.tsx";

afterEach(cleanup);

function createLargeDocument(childCount: number): Document {
  const childIds = Array.from({ length: childCount }, (_, i) => `layer-${i + 1}`);
  const nodes = [
    {
      id: "root",
      kind: "frame",
      name: "Root Frame",
      parent_id: null,
      children: childIds,
      visible: true,
      locked: false,
      geometry: { x: 0, y: 0, width: 1200, height: 900, rotation: 0 },
      layout: "none",
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [10000, 10000],
      paint: { solid: { r: 255, g: 255, b: 255, a: 255 } },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    },
    ...childIds.map((id, i) => ({
      id,
      kind: "rect",
      name: `Layer ${i + 1}`,
      parent_id: "root",
      children: [],
      visible: true,
      locked: false,
      geometry: { x: 0, y: i * 10, width: 40, height: 8, rotation: 0 },
      layout: "none",
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [10000, 10000],
      paint: { solid: { r: 20, g: 30, b: 40, a: 255 } },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
    })),
  ];

  return fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-pf14-scale",
        project_id: "proj-pf14-scale",
        title: "PF14 Scale",
        created_at: "2026-12-19T00:00:00Z",
        updated_at: "2026-12-19T00:00:00Z",
        pages: [{ id: "page-1", name: "Scale Page", nodes, ordered_root_ids: ["root"] }],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    }),
  );
}

function createNestedCollapseDocument(): Document {
  return fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-pf14-nested",
        project_id: "proj-pf14-nested",
        title: "PF14 Nested",
        created_at: "2026-12-19T00:00:00Z",
        updated_at: "2026-12-19T00:00:00Z",
        active_branch: null,
        revision: 1,
        pages: [
          {
            id: "page-nested",
            name: "Nested Page",
            ordered_root_ids: ["root", "group-a"],
            nodes: [
              {
                id: "root",
                kind: "frame",
                name: "Top Header",
                parent_id: null,
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [1000, 1000],
                paint: { solid: { r: 240, g: 240, b: 240, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
              {
                id: "group-a",
                kind: "group",
                name: "Group Alpha",
                parent_id: null,
                children: ["child-a1", "child-a2"],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 50, width: 200, height: 100, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [1000, 1000],
                paint: { solid: { r: 220, g: 220, b: 220, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
              {
                id: "child-a1",
                kind: "rect",
                name: "Child A1",
                parent_id: "group-a",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 10, y: 60, width: 40, height: 20, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [1000, 1000],
                paint: { solid: { r: 10, g: 20, b: 30, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
              {
                id: "child-a2",
                kind: "rect",
                name: "Child A2",
                parent_id: "group-a",
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 10, y: 90, width: 40, height: 20, rotation: 0 },
                layout: "none",
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [1000, 1000],
                paint: { solid: { r: 10, g: 20, b: 30, a: 255 } },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
            ],
          },
        ],
      },
      tokens: [],
      components: [],
    }),
  );
}

describe("PF14 LayerTree virtualization & focus integrity", () => {
  test("End jumps to layer 5000 of 5000 with bounded DOM rows and ARIA labels", () => {
    const document = createLargeDocument(4999);
    const onSelectionChange = vi.fn();

    render(
      <LayerTree
        document={document}
        pageId="page-1"
        selection={[]}
        onSelectionChange={onSelectionChange}
      />,
    );

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    const initialItems = screen.getAllByRole("treeitem");
    expect(initialItems.length).toBeLessThanOrEqual(40);
    expect(initialItems.length).toBeGreaterThan(5);

    tree.focus();
    fireEvent.keyDown(tree, { key: "End" });

    const renderedItemsAfterEnd = screen.getAllByRole("treeitem");
    expect(renderedItemsAfterEnd.length).toBeLessThanOrEqual(40);

    // The layer at the back is the last row.
    const lastLayer = screen.getByRole("treeitem", { name: /Layer 1,/ });
    expect(lastLayer.getAttribute("aria-posinset")).toBe("4999");
    expect(lastLayer.getAttribute("aria-setsize")).toBe("4999");
    expect(tree.getAttribute("aria-activedescendant")).toBe(lastLayer.id);

    fireEvent.keyDown(tree, { key: "Enter" });
    expect(onSelectionChange).toHaveBeenCalledWith(["layer-1"]);
  }, 30_000);

  test("negative test: collapsing parent while child is active moves focus onto that collapsed parent", () => {
    const doc = createNestedCollapseDocument();
    render(
      <LayerTree
        document={doc}
        pageId="page-nested"
        selection={["child-a2"]}
        onSelectionChange={vi.fn()}
      />,
    );

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();

    fireEvent.keyDown(tree, { key: "Home" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    const childA2 = screen.getByRole("treeitem", { name: /Child A2/ });
    expect(tree.getAttribute("aria-activedescendant")).toBe(childA2.id);

    const collapseBtn = screen.getByTestId("layer-toggle-group-a");
    fireEvent.click(collapseBtn);

    const groupAlpha = screen.getByRole("treeitem", { name: /Group Alpha/ });
    expect(groupAlpha.getAttribute("aria-expanded")).toBe("false");
    expect(tree.getAttribute("aria-activedescendant")).toBe(groupAlpha.id);
    expect(window.document.activeElement).toBe(tree);
  });
});
