// layout.grid-span.1 inspector: the column span field. Every edit is one validated SetGridSpan.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { GridSpanInspector } from "./GridSpanInspector.tsx";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

function makeDoc(): Document {
  const grid = node("grid", null, ["cell"], {
    layout: { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
  });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "S", nodes: [grid, node("cell", "grid", [])], ordered_root_ids: [parseId("grid")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

describe("GridSpanInspector", () => {
  it("sets the span, warns about clamping and removes the field at 1", async () => {
    const user = userEvent.setup();
    const store = new DocumentStore({ document: makeDoc() });
    const cell = () => store.getDocument().manifest.pages[0]!.nodes[1]!;
    const view = () => (
      <GridSpanInspector
        document={store.getDocument()}
        node={cell()}
        disabled={false}
        apply={(built) => built.ok && store.applyBatch(built.batch).ok}
      />
    );
    const utils = render(view());
    const type = async (value: string) => {
      await user.clear(screen.getByTestId("grid-span"));
      await user.type(screen.getByTestId("grid-span"), `${value}{Enter}`);
      utils.rerender(view());
    };
    await type("3");
    expect(cell().grid_span).toEqual({ columns: 3 });
    expect(store.getDocument().manifest.revision).toBe(2);
    expect(screen.getByTestId("grid-span-hint").textContent).toContain("2");
    await type("1");
    expect(cell().grid_span).toBeUndefined();
    expect(store.getDocument().manifest.revision).toBe(3);
  });

  it("is absent for a layer outside a grid without a span", () => {
    const doc = makeDoc();
    render(<GridSpanInspector document={doc} node={doc.manifest.pages[0]!.nodes[0]!} disabled={false} apply={() => true} />);
    expect(screen.queryByTestId("grid-span-section")).toBeNull();
  });
});
