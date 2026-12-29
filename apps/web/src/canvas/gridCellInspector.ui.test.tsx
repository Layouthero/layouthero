// layout.grid-place.1 inspector: a row span, a column and a row with Auto, and an alignment in
// the cell. Every edit is one validated SetGridCell, and taking everything back leaves no field.
import { beforeEach, describe, expect, it } from "vitest";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { GridCellInspector } from "./GridCellInspector.tsx";
import { retargetBatch } from "./widthRetarget.ts";
import { setGridCellBatch } from "@layouthero/core";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as unknown as Node;
}

const gridLayout = (columns = 3): LayoutGrid => ({
  kind: "grid", columns, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
});

function makeDoc(columns = 3): Document {
  const children = ["a", "b", "c", "e"].map((id) => node(id, "grid", []));
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "S",
        nodes: [node("grid", null, children.map((child) => child.id.value), { layout: gridLayout(columns) }), ...children],
        ordered_root_ids: [parseId("grid")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

beforeEach(() => setLocale("en"));

function setup(doc: Document) {
  const store = new DocumentStore({ document: doc });
  const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
  const view = (id: string) => (
    <GridCellInspector
      document={store.getDocument()}
      node={nodes().find((item) => item.id.value === id)!}
      disabled={false}
      apply={(built) => built.ok && store.applyBatch(built.batch).ok}
    />
  );
  return { store, nodes, view };
}

async function typeInto(user: ReturnType<typeof userEvent.setup>, testId: string, value: string, rerender: (ui: React.ReactNode) => void, ui: () => React.ReactNode) {
  await user.clear(screen.getByTestId(testId));
  await user.type(screen.getByTestId(testId), `${value}{Enter}`);
  rerender(ui());
}

describe("GridCellInspector", () => {
  it("places by column with the row it stands in, takes rows, aligns, and goes back to automatic", async () => {
    const user = userEvent.setup();
    const { store, nodes, view } = setup(makeDoc());
    const utils = render(view("a"));
    const cellOf = () => nodes().find((item) => item.id.value === "a")!.grid_cell;
    await typeInto(user, "grid-cell-column", "3", utils.rerender, () => view("a"));
    expect(cellOf()).toEqual({ column: 3, row: 1 });
    await typeInto(user, "grid-cell-row", "2", utils.rerender, () => view("a"));
    expect(cellOf()).toEqual({ column: 3, row: 2 });
    await typeInto(user, "grid-cell-rows", "2", utils.rerender, () => view("a"));
    expect(cellOf()).toEqual({ column: 3, row: 2, rows: 2 });
    await user.selectOptions(screen.getByTestId("grid-cell-across"), "center");
    utils.rerender(view("a"));
    await user.selectOptions(screen.getByTestId("grid-cell-down"), "end");
    utils.rerender(view("a"));
    expect(cellOf()).toEqual({ column: 3, row: 2, rows: 2, justify: "center", align: "end" });
    expect(store.getDocument().manifest.revision).toBe(6);
    expect(screen.getByTestId("grid-cell-back-to-auto")).toHaveClass("lh-inspector-button--block");
    await user.click(screen.getByTestId("grid-cell-back-to-auto"));
    utils.rerender(view("a"));
    // Only the column and the row go: the row span and the alignment stay, and the focus goes to the column.
    expect(cellOf()).toEqual({ rows: 2, justify: "center", align: "end" });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(document.activeElement).toBe(screen.getByTestId("grid-cell-column"));
  });

  it("places by row with the column it stands in", async () => {
    const user = userEvent.setup();
    const { nodes, view } = setup(makeDoc());
    const utils = render(view("b"));
    await typeInto(user, "grid-cell-row", "2", utils.rerender, () => view("b"));
    expect(nodes().find((item) => item.id.value === "b")!.grid_cell).toEqual({ column: 2, row: 2 });
  });

  it("has one Back to automatic, at full width, and no Auto button per field", async () => {
    const user = userEvent.setup();
    const { store, nodes, view } = setup(makeDoc());
    store.applyBatch({ expected_revision: 1, operations: [{ kind: "SetGridCell", id: parseId("a"), grid_cell: { column: 3, row: 2, rows: 2, align: "end" } }] });
    const utils = render(view("a"));
    expect(screen.queryByTestId("grid-cell-column-auto")).toBeNull();
    expect(screen.queryByTestId("grid-cell-row-auto")).toBeNull();
    await user.click(screen.getByTestId("grid-cell-back-to-auto"));
    utils.rerender(view("a"));
    expect(nodes().find((item) => item.id.value === "a")!.grid_cell).toEqual({ rows: 2, align: "end" });
    expect(screen.queryByTestId("grid-cell-back-to-auto")).toBeNull();
  });

  it("names the alignment controls as a group by their visible heading", async () => {
    const { view } = setup(makeDoc());
    render(view("a"));
    const group = screen.getByRole("group", { name: "In its cell" });
    expect(group).toContainElement(screen.getByTestId("grid-cell-across"));
    expect(group).toContainElement(screen.getByTestId("grid-cell-down"));
    expect(group.querySelector("#" + group.getAttribute("aria-labelledby")!)).toBeTruthy();
  });

  it("says when a column is past the last one and when a row span reaches past row 100", async () => {
    const user = userEvent.setup();
    const { nodes, view } = setup(makeDoc(2));
    const utils = render(view("a"));
    await typeInto(user, "grid-cell-column", "3", utils.rerender, () => view("a"));
    expect(screen.getByTestId("grid-cell-hint").textContent).toContain("3");
    expect(screen.getByTestId("grid-cell-hint").textContent).toContain("flows");
  });

  it("says when a row span reaches past row 100", async () => {
    const user = userEvent.setup();
    const { nodes, view } = setup(makeDoc());
    const utils = render(view("a"));
    await typeInto(user, "grid-cell-row", "100", utils.rerender, () => view("a"));
    await typeInto(user, "grid-cell-rows", "2", utils.rerender, () => view("a"));
    expect(nodes().find((item) => item.id.value === "a")!.grid_cell).toEqual({ column: 1, row: 100, rows: 2 });
    expect(screen.getByTestId("grid-cell-hint").textContent).toContain("100");
  });

  it("shows a carried cell outside a grid as without effect, and is absent without one", () => {
    const doc = makeDoc();
    doc.manifest.pages[0]!.nodes[0]!.grid_cell = { rows: 2 };
    const { view } = setup(doc);
    const utils = render(view("grid"));
    expect(screen.getByTestId("grid-cell-section")).toBeTruthy();
    expect(screen.getByTestId("grid-cell-hint").textContent).toContain("not placed by a grid");
    utils.unmount();
    const plain = setup(makeDoc());
    render(plain.view("grid"));
    expect(screen.queryByTestId("grid-cell-section")).toBeNull();
  });

  it("shows one Place in the grid section with paired fields and no sentence that repeats a label", () => {
    const { view } = setup(makeDoc());
    render(view("a"));
    const section = screen.getByTestId("grid-cell-section");
    expect(section.tagName).toBe("DETAILS");
    expect((section as HTMLDetailsElement).open).toBe(true);
    expect(within(section).getByRole("heading", { name: "Place in the grid" })).toBeTruthy();
    expect(section.querySelector(".lh-inspector-note")?.textContent).toBe("Automatic");
    const grids = [...section.querySelectorAll(".lh-inspector-grid")];
    expect(grids.length).toBe(2);
    const paired = [...grids[0]!.querySelectorAll("label")].map((label) => label.textContent);
    expect(paired).toEqual(["Column", "Row", "Columns taken", "Rows taken"]);
    expect([...grids[0]!.querySelectorAll("input")].map((input) => input.getAttribute("data-testid"))).toEqual([
      "grid-cell-column",
      "grid-cell-row",
      "grid-span",
      "grid-cell-rows",
    ]);
    expect(within(section).queryByText("Column span")).toBeNull();
    const cell = within(section).getByRole("group", { name: "In its cell" });
    const cellGrid = cell.querySelector(".lh-inspector-grid");
    expect(cellGrid).toBeTruthy();
    expect([...cellGrid!.querySelectorAll("select")].map((select) => select.getAttribute("data-testid"))).toEqual([
      "grid-cell-across",
      "grid-cell-down",
    ]);
    expect(within(cellGrid as HTMLElement).getByLabelText("Across")).toBeTruthy();
    expect(within(cellGrid as HTMLElement).getByLabelText("Down")).toBeTruthy();
    expect(screen.queryByTestId("grid-span-hint")).toBeNull();
    expect(screen.queryByTestId("grid-cell-hint")).toBeNull();
  });

  it("notes the stored place and keeps the Polish words", () => {
    setLocale("pl");
    try {
      const doc = makeDoc();
      doc.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 2, row: 1 };
      const { view } = setup(doc);
      render(view("a"));
      const section = screen.getByTestId("grid-cell-section");
      expect(within(section).getByRole("heading", { name: "Miejsce w siatce" })).toBeTruthy();
      expect(section.querySelector(".lh-inspector-note")?.textContent).toBe("Kolumna 2, wiersz 1");
      expect(within(section).getByLabelText("Zajmuje kolumn")).toBeTruthy();
      expect(within(section).getByLabelText("Zajmuje wierszy")).toBeTruthy();
      expect(within(section).getByRole("group", { name: "W swojej komórce" })).toBeTruthy();
    } finally {
      setLocale("en");
    }
  });

  it("notes the automatic place of a child of a grid in Polish", () => {
    setLocale("pl");
    try {
      const { view } = setup(makeDoc());
      render(view("a"));
      expect(screen.getByTestId("grid-cell-section").querySelector(".lh-inspector-note")?.textContent).toBe("Automatycznie");
    } finally {
      setLocale("en");
    }
  });

  it("writes only the cell of a width range when one is the editing target", () => {
    const doc = makeDoc();
    const retargeted = retargetBatch(doc, setGridCellBatch(doc, parseId("a"), { column: 2, row: 1 }), "narrow");
    expect(retargeted.operations).toEqual([
      { kind: "SetWidthOverride", id: { value: "a" }, range_ids: [{ value: "narrow" }], set: { grid_cell: { column: 2, row: 1 } } },
    ]);
  });

  it("respects disabled", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    render(<GridCellInspector document={store.getDocument()} node={nodes[1]!} disabled apply={() => true} />);
    expect((screen.getByTestId("grid-cell-rows") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("grid-cell-across") as HTMLSelectElement).disabled).toBe(true);
  });
});

describe("GridCellInspector beside a locked layer", () => {
  const lockedAt = (): Document => {
    const doc = makeDoc();
    const nodes = doc.manifest.pages[0]!.nodes;
    nodes[1]!.grid_cell = { column: 1, row: 2 };
    Object.assign(nodes[4]!, { locked: true, grid_cell: { column: 3, row: 2 } });
    return doc;
  };

  it("says that a column, a span or a row put the layer under it", async () => {
    const user = userEvent.setup();
    const said: string[] = [];
    const store = new DocumentStore({ document: lockedAt() });
    const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
    const view = () => (
      <GridCellInspector
        document={store.getDocument()}
        node={nodes()[1]!}
        disabled={false}
        apply={(built) => built.ok && store.applyBatch(built.batch).ok}
        onInfo={(message) => said.push(message)}
      />
    );
    const utils = render(view());
    const under = "“a” now lies under a locked layer.";
    await typeInto(user, "grid-cell-column", "3", utils.rerender, view);
    expect(said).toEqual([under]);
    await typeInto(user, "grid-cell-column", "1", utils.rerender, view);
    await typeInto(user, "grid-span", "3", utils.rerender, view);
    expect(said).toEqual([under, under]);
  });
});
