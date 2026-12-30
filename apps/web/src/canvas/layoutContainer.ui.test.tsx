// The layout itself: around and evenly, wrapped rows, negative gaps, reverse,
// first on top and baseline, kept when the kind changes.
import { beforeAll, describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { DocumentStore, parseId, type Document, type Layout, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 400, height: 200, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

function makeDoc(layout: Layout, parentOver: Partial<Node> = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("pg"), name: "S",
        nodes: [node("parent", null, ["a", "b"], { layout, ...parentOver }), node("a", "parent", []), node("b", "parent", [])],
        ordered_root_ids: [parseId("parent")],
      }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

let store: DocumentStore;
function Harness({ selection }: { selection: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="pg"
      selection={selection}
      onSelectionChange={() => undefined}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

function setup(layout: Layout, parentOver: Partial<Node> = {}) {
  store = new DocumentStore({ document: makeDoc(layout, parentOver) });
  render(<Harness selection={["parent"]} />);
  return userEvent.setup();
}

const layoutOf = (): Layout => store.getDocument().manifest.pages[0]!.nodes[0]!.layout;

beforeAll(() => setLocale("en"));

const row: Layout = { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
const wrap: Layout = { kind: "wrap", gap: 8, row_gap: 6, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };

describe("layout container fields", () => {
  it("offers Space around and Space evenly as distribution", async () => {
    const user = setup(row);
    await user.click(screen.getByRole("radio", { name: "Space around" }));
    expect((layoutOf() as { distribute?: string }).distribute).toBe("around");
    await user.click(screen.getByRole("radio", { name: "Space evenly" }));
    expect((layoutOf() as { distribute?: string }).distribute).toBe("evenly");
  });

  it("takes a negative gap in a row and refuses it in a grid", async () => {
    const user = setup(row);
    const gap = screen.getByRole("spinbutton", { name: "Gap" });
    await user.clear(gap);
    await user.type(gap, "-8{Enter}");
    expect(layoutOf().gap).toBe(-8);
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    await user.click(screen.getByTestId("layout-kind-grid-confirm"));
    expect(layoutOf().kind).toBe("grid");
    expect(layoutOf().gap).toBe(0);
    await user.clear(screen.getByRole("spinbutton", { name: "Gap" }));
    await user.type(screen.getByRole("spinbutton", { name: "Gap" }), "-4{Enter}");
    expect(layoutOf().gap).toBe(0);
  });

  it("flips the sign of a gap with the ± button", async () => {
    const user = setup(row);
    expect(screen.getByTestId("layout-gap-sign")).toHaveAccessibleName("Change the sign: Gap");
    await user.click(screen.getByTestId("layout-gap-sign"));
    expect(layoutOf().gap).toBe(-8);
    await user.click(screen.getByTestId("layout-gap-sign"));
    expect(layoutOf().gap).toBe(8);
  });

  it("asks before a negative gap becomes 0 when switching to a grid", async () => {
    const user = setup({ ...row, gap: -8 });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(layoutOf().kind).toBe("row");
    expect(screen.getByTestId("layout-kind-grid-warning")).toHaveTextContent("Gap -8 becomes 0. Undo brings it back; switching back does not.");
    await user.click(screen.getByTestId("layout-kind-grid-confirm"));
    expect(layoutOf().kind).toBe("grid");
    expect(layoutOf().gap).toBe(0);
  });

  /** Two rows with a negative gap, and the question asked about the first. */
  async function askedForGrid() {
    const document = makeDoc({ ...row, gap: -8 });
    const other = node("other", null, [], { layout: { ...row, gap: -2 } });
    document.manifest.pages[0]!.nodes.push(other);
    document.manifest.pages[0]!.ordered_root_ids.push(other.id);
    store = new DocumentStore({ document });
    const view = render(<Harness selection={["parent"]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(screen.getByTestId("layout-kind-grid-warning")).toBeInTheDocument();
    return { user, select: (...selection: string[]) => view.rerender(<Harness selection={selection} />) };
  }

  it("drops the question when another layer is chosen, and does not bring it back", async () => {
    const { select } = await askedForGrid();
    select("other");
    expect(screen.queryByTestId("layout-kind-grid-warning")).toBeNull();
    select("parent");
    expect(screen.queryByTestId("layout-kind-grid-warning")).toBeNull();
    expect(layoutOf().kind).toBe("row");
  });

  it("drops the question when the frame changes under it", async () => {
    const { user } = await askedForGrid();
    await user.click(screen.getByTestId("layout-gap-sign"));
    expect(layoutOf().gap).toBe(8);
    expect(screen.queryByTestId("layout-kind-grid-warning")).toBeNull();
  });

  it("closes the question on Escape and gives the focus back to the Grid button", async () => {
    const { user } = await askedForGrid();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("layout-kind-grid-warning")).toBeNull();
    expect(screen.getByRole("radio", { name: "Grid" })).toHaveFocus();
  });

  it("asks under the kinds of layout, so the Grid button stays under the pointer", async () => {
    await askedForGrid();
    const warning = screen.getByTestId("layout-kind-grid-warning");
    const grid = screen.getByRole("radio", { name: "Grid" });
    expect(grid.compareDocumentPosition(warning) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("switches Reverse and First on top", async () => {
    const user = setup(row);
    await user.click(screen.getByTestId("layout-reverse"));
    expect(layoutOf()).toMatchObject({ reverse: true });
    await user.click(screen.getByTestId("layout-stacking"));
    expect(layoutOf()).toMatchObject({ stacking: "first_on_top" });
    await user.click(screen.getByTestId("layout-reverse"));
    expect((layoutOf() as { reverse?: unknown }).reverse).toBeUndefined();
  });

  it("switches Strokes take space, in a grid as well", async () => {
    const user = setup(row);
    const strokes = () => screen.getByRole("checkbox", { name: "Strokes take space" });
    expect(strokes()).not.toBeChecked();
    await user.click(strokes());
    expect(layoutOf()).toMatchObject({ strokes_take_space: true });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(strokes()).toBeChecked();
    await user.click(strokes());
    expect(layoutOf()).not.toHaveProperty("strokes_take_space");
  });

  it("aligns the rows of a wrap and disables it when the height hugs", async () => {
    const user = setup(wrap);
    const rows = screen.getByRole("radiogroup", { name: "Rows" });
    await user.click(within(rows).getByRole("radio", { name: "Center" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ align_content: "center" }));
  });

  it("disables the rows of a wrap when the height hugs", () => {
    setup(wrap, { size_mode: ["fixed", "hug"] });
    const radios = within(screen.getByRole("radiogroup", { name: "Rows" })).getAllByRole("radio");
    expect(radios.length).toBeGreaterThan(0);
    expect(radios.every((radio) => radio.hasAttribute("disabled"))).toBe(true);
  });

  it("offers Baseline as an alignment in a row, not in a column", async () => {
    const user = setup(row);
    await user.click(screen.getByRole("radio", { name: "Baseline" }));
    expect(layoutOf()).toMatchObject({ baseline: true });
    await user.click(screen.getByRole("radio", { name: "Column" }));
    expect(layoutOf()).toMatchObject({ baseline: true });
    expect(screen.queryByRole("radio", { name: "Baseline" })).toBeNull();
  });

  it("keeps distribution, reverse, stacking and baseline when the kind changes", async () => {
    const user = setup({ ...row, distribute: "evenly", reverse: true, stacking: "first_on_top", baseline: true });
    await user.click(screen.getByRole("radio", { name: "Column" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "column", distribute: "evenly", reverse: true, stacking: "first_on_top", baseline: true }));
    await user.click(screen.getByRole("radio", { name: "Wrap" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "wrap", distribute: "evenly", reverse: true, stacking: "first_on_top", baseline: true }));
    await user.click(screen.getByRole("radio", { name: "Row" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "row", distribute: "evenly", reverse: true, stacking: "first_on_top", baseline: true }));
  });

  it("keeps a negative gap and row gap when switching between row, column and wrap", async () => {
    const user = setup({ ...wrap, gap: -6, row_gap: -4 });
    await user.click(screen.getByRole("radio", { name: "Row" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "row", gap: -6 }));
    await user.click(screen.getByRole("radio", { name: "Column" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "column", gap: -6 }));
    await user.click(screen.getByRole("radio", { name: "Wrap" }));
    // Row and column have no row_gap, so it falls back to the gap.
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "wrap", gap: -6, row_gap: -6 }));
  });

  it("keeps stacking when switching to a grid", async () => {
    const user = setup({ ...row, stacking: "first_on_top", reverse: true });
    await user.click(screen.getByRole("radio", { name: "Grid" }));
    expect(layoutOf()).toEqual(expect.objectContaining({ kind: "grid", stacking: "first_on_top" }));
    expect((layoutOf() as { reverse?: unknown }).reverse).toBeUndefined();
  });
});
