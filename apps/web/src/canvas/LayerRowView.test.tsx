// A layer with its own order number shows it in the layer list, with a name for screen readers.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LayerRowView, type RowHandlers } from "./LayerRowView.tsx";
import type { Row } from "./LayerTree.tsx";

const handlers: RowHandlers = {
  pointerDown: vi.fn(), contextMenu: vi.fn(), doubleClick: vi.fn(), click: vi.fn(),
  setExpanded: vi.fn(), toggleFlag: vi.fn(), renameChange: vi.fn(), renameFinish: vi.fn(),
};

const row: Row = {
  id: "a", name: "Card", kind: "rect", picture: "rect", sourceOf: null, slot: null,
  level: 1, expandable: false, locked: false, hidden: false, hiddenBy: null, modes: null,
  selectable: true, editable: true, reason: null, siblingPos: 1, siblingCount: 3, stackOrder: 3,
};

describe("LayerRowView stack order badge", () => {
  it("shows the order number and names it", () => {
    render(
      <LayerRowView
        row={row}
        domId="row-a"
        active={false}
        selected={false}
        expanded={false}
        dropZone={undefined}
        dropInvalid={false}
        dragging={false}
        renaming={false}
        renameDraft=""
        sectionName={undefined}
        showActions={false}
        renameInputRef={{ current: null }}
        handlers={handlers}
        t={(key) => key}
      />,
    );
    expect(screen.getByTestId("layer-stack-order-a")).toHaveTextContent("3");
    expect(screen.getByRole("treeitem")).toHaveAccessibleName(expect.stringContaining("layers.stackOrder"));
  });

  it("shows nothing without an order number", () => {
    render(
      <LayerRowView
        {...{ row: { ...row, stackOrder: null } }}
        domId="row-a"
        active={false}
        selected={false}
        expanded={false}
        dropZone={undefined}
        dropInvalid={false}
        dragging={false}
        renaming={false}
        renameDraft=""
        sectionName={undefined}
        showActions={false}
        renameInputRef={{ current: null }}
        handlers={handlers}
        t={(key) => key}
      />,
    );
    expect(screen.queryByTestId("layer-stack-order-a")).toBeNull();
  });
});
