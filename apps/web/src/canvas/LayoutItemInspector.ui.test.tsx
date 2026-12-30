// "In this layout" (`layout.item.1`): align, margin, order on top and keep space of a layer
// inside a row, a column, a wrapping row or a grid. One validated command per change.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, type Document, type Layout, type Node } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { LayoutItemInspector } from "./LayoutItemInspector.tsx";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

const rowLayout: Layout = { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
const columnLayout: Layout = { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
const gridLayout: Layout = { kind: "grid", columns: 3, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };

function makeDoc(layout: Layout = rowLayout, children: Array<[string, Partial<Node>?]> = [["a", {}], ["b", {}]], extra: Partial<Node>[] = []): Document {
  const kids = children.map(([id, over]) => node(id, "parent", [], over));
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("pg"), name: "S",
        nodes: [node("parent", null, kids.map((kid) => kid.id.value), { layout }), ...kids, ...extra],
        ordered_root_ids: [parseId("parent")],
      }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function setup(doc: Document) {
  const store = new DocumentStore({ document: doc });
  const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
  const byId = (id: string) => nodes().find((item) => item.id.value === id)!;
  const view = (ids: string[]) => (
    <LayoutItemInspector
      document={store.getDocument()}
      nodes={ids.map(byId)}
      disabled={false}
      apply={(built) => built.ok && store.applyBatch(built.batch).ok}
      onInvalid={vi.fn()}
      onInfo={vi.fn()}
    />
  );
  return { store, nodes, byId, view };
}

beforeEach(() => setLocale("en"));

describe("LayoutItemInspector", () => {
  it("sets and clears the alignment of an item, and offers baseline only in a row", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    const align = screen.getByTestId("layout-item-align");
    expect(align).toBeEnabled();
    expect([...align.options].map((option) => option.value)).toEqual(["", "start", "center", "end", "baseline"]);
    await user.selectOptions(align, "center");
    utils.rerender(view(["a"]));
    expect(byId("a").align_self).toBe("center");
    await user.selectOptions(screen.getByTestId("layout-item-align"), "");
    utils.rerender(view(["a"]));
    expect(byId("a").align_self).toBeUndefined();
  });

  it("does not offer baseline in a column", () => {
    const { view } = setup(makeDoc(columnLayout));
    render(view(["a"]));
    expect([...screen.getByTestId("layout-item-align").options].map((option) => option.value)).toEqual(["", "start", "center", "end"]);
  });

  it("turns the alignment off when the item fills the cross axis", () => {
    const { view } = setup(makeDoc(rowLayout, [["a", { size_mode: ["fixed", "fill"] }]]));
    render(view(["a"]));
    expect(screen.getByTestId("layout-item-align")).toBeDisabled();
    expect(screen.getByTestId("layout-item-align")).toHaveAccessibleDescription(expect.stringMatching(/fill/i));
  });

  it("sets one margin for all sides and clears it at zero", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    const margin = screen.getByTestId("layout-item-margin");
    await user.clear(margin);
    await user.type(margin, "12{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: 12, right: 12, bottom: 12, left: 12 });
    await user.clear(screen.getByTestId("layout-item-margin"));
    await user.type(screen.getByTestId("layout-item-margin"), "0{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toBeUndefined();
  });

  it("flips the sign of a margin with the ± button, and has nothing to flip at zero", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    const sign = screen.getByTestId("layout-item-margin-sign");
    expect(sign).toBeDisabled();
    expect(sign).toHaveAccessibleName("Change the sign: Margin on all sides");
    await user.clear(screen.getByTestId("layout-item-margin"));
    await user.type(screen.getByTestId("layout-item-margin"), "12{Enter}");
    utils.rerender(view(["a"]));
    await user.click(screen.getByTestId("layout-item-margin-sign"));
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: -12, right: -12, bottom: -12, left: -12 });
    await user.click(screen.getByTestId("layout-item-margin-sign"));
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: 12, right: 12, bottom: 12, left: 12 });
  });

  it("labels each side like the paddings, with a label that names the field", async () => {
    const user = userEvent.setup();
    const { view } = setup(makeDoc());
    const { container } = render(view(["a"]));
    await user.click(screen.getByTestId("layout-item-margin-expand"));
    const field = screen.getByTestId("layout-item-margin-top");
    expect(field).toHaveAccessibleName("Margin top");
    expect(container.querySelector(`label[for="${field.id}"]`)).not.toBeNull();
    expect(container.querySelector(`label[for="${field.id}"]`)).toHaveTextContent("Margin top");
  });

  it("names the sign button of one side after that side", async () => {
    const user = userEvent.setup();
    const { view } = setup(makeDoc());
    const utils = render(view(["a"]));
    await user.click(screen.getByTestId("layout-item-margin-expand"));
    expect(screen.getByTestId("layout-item-margin-top-sign")).toHaveAccessibleName("Change the sign: Margin top");
  });

  it("opens four margin fields and keeps only the non-zero sides", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    await user.click(screen.getByTestId("layout-item-margin-expand"));
    await user.clear(screen.getByTestId("layout-item-margin-top"));
    await user.type(screen.getByTestId("layout-item-margin-top"), "4{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: 4 });
  });

  it("changes one side of several layers and keeps each layer's other sides, in one undo step", async () => {
    const user = userEvent.setup();
    const { store, byId, view } = setup(makeDoc(rowLayout, [
      ["a", { margin: { top: 1, right: 2, bottom: 3, left: 4 } }],
      ["b", { margin: { top: 10, right: 20, bottom: 30, left: 40 } }],
    ]));
    const utils = render(view(["a", "b"]));
    await user.clear(screen.getByTestId("layout-item-margin-top"));
    await user.type(screen.getByTestId("layout-item-margin-top"), "5{Enter}");
    utils.rerender(view(["a", "b"]));
    expect(byId("a").margin).toEqual({ top: 5, right: 2, bottom: 3, left: 4 });
    expect(byId("b").margin).toEqual({ top: 5, right: 20, bottom: 30, left: 40 });
    expect(store.undo().ok).toBe(true);
    expect(byId("a").margin).toEqual({ top: 1, right: 2, bottom: 3, left: 4 });
    expect(byId("b").margin).toEqual({ top: 10, right: 20, bottom: 30, left: 40 });
  });

  it("keeps the sides a layer has when another side is set", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc(rowLayout, [["a", { margin: { top: 4 } }]]));
    const utils = render(view(["a"]));
    await user.clear(screen.getByTestId("layout-item-margin-right"));
    await user.type(screen.getByTestId("layout-item-margin-right"), "6{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: 4, right: 6 });
  });

  it("offers one value only while all four sides are the same", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc(rowLayout, [["a", { margin: { top: 4, right: 4, bottom: 4, left: 4 } }]]));
    const utils = render(view(["a"]));
    await user.click(screen.getByTestId("layout-item-margin-expand"));
    expect(screen.getByTestId("layout-item-margin-one-value")).toBeInTheDocument();
    await user.clear(screen.getByTestId("layout-item-margin-top"));
    await user.type(screen.getByTestId("layout-item-margin-top"), "6{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: 6, right: 4, bottom: 4, left: 4 });
    expect(screen.queryByTestId("layout-item-margin-one-value")).toBeNull();
    expect(screen.queryByTestId("layout-item-margin-expand")).toBeNull();
  });

  it("sets the order on top and clears it when emptied", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    const order = screen.getByTestId("layout-item-order");
    await user.type(order, "3{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").stack_order).toBe(3);
    await user.clear(screen.getByTestId("layout-item-order"));
    await user.keyboard("{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").stack_order).toBeUndefined();
  });

  it("runs no command when the order field is left without a change", async () => {
    const user = userEvent.setup();
    const { store, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    const order = screen.getByTestId("layout-item-order");
    expect(order).toHaveAttribute("placeholder", "None");
    await user.type(order, "3{Enter}");
    utils.rerender(view(["a"]));
    const revision = store.getDocument().manifest.revision;
    await user.click(screen.getByTestId("layout-item-order"));
    await user.tab();
    expect(store.getDocument().manifest.revision).toBe(revision);
  });

  it("says Mixed when the orders differ, and an untouched empty field changes nothing", async () => {
    const user = userEvent.setup();
    const { store, byId, view } = setup(makeDoc(rowLayout, [["a", { stack_order: 1 }], ["b", { stack_order: 3 }]]));
    render(view(["a", "b"]));
    const order = screen.getByTestId("layout-item-order");
    expect(order).toHaveAttribute("placeholder", "Mixed");
    const revision = store.getDocument().manifest.revision;
    await user.click(order);
    await user.tab();
    expect(store.getDocument().manifest.revision).toBe(revision);
    expect(byId("a").stack_order).toBe(1);
    expect(byId("b").stack_order).toBe(3);
  });

  it("sets a typed order for all layers of a mixed selection", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc(rowLayout, [["a", { stack_order: 1 }], ["b", { stack_order: 3 }]]));
    render(view(["a", "b"]));
    await user.type(screen.getByTestId("layout-item-order"), "5{Enter}");
    expect(byId("a").stack_order).toBe(5);
    expect(byId("b").stack_order).toBe(5);
  });

  it("clears an order error when another layer is chosen", async () => {
    const user = userEvent.setup();
    const { view } = setup(makeDoc());
    const utils = render(view(["a"]));
    await user.type(screen.getByTestId("layout-item-order"), "100{Enter}");
    expect(screen.getByTestId("layout-item-order-error")).toBeInTheDocument();
    utils.rerender(view(["b"]));
    expect(screen.queryByTestId("layout-item-order-error")).toBeNull();
  });

  it("refuses an order outside -99 to 99", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    await user.type(screen.getByTestId("layout-item-order"), "100{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").stack_order).toBeUndefined();
    expect(screen.getByTestId("layout-item-order-error")).toBeInTheDocument();
  });

  it("says a wrong order once, beside the field, and keeps the focus on Enter", async () => {
    const user = userEvent.setup();
    const { store, byId } = setup(makeDoc());
    const said: string[] = [];
    const view = () => (
      <LayoutItemInspector
        document={store.getDocument()}
        nodes={[byId("a")]}
        disabled={false}
        apply={(built) => built.ok && store.applyBatch(built.batch).ok}
        onInvalid={(message) => said.push(message)}
        onInfo={(message) => said.push(message)}
      />
    );
    const utils = render(view());
    const order = () => screen.getByTestId("layout-item-order");
    await user.type(order(), "100{Enter}");
    utils.rerender(view());
    expect(screen.getAllByText("Enter a whole number from -99 to 99.")).toHaveLength(1);
    expect(said).toEqual([]);
    expect(order()).toHaveFocus();
    await user.clear(order());
    await user.type(order(), "5{Enter}");
    utils.rerender(view());
    expect(byId("a").stack_order).toBe(5);
    expect(screen.queryByTestId("layout-item-order-error")).toBeNull();
    expect(order()).toHaveFocus();
    expect(order()).toHaveValue("5");
  });

  it("leaves hidden and locked layers of a mixed selection as they are, as the panel says", async () => {
    const user = userEvent.setup();
    const { store, byId } = setup(makeDoc(rowLayout, [["a", {}], ["b", { visible: false }], ["c", { locked: true }]]));
    const said: string[] = [];
    const view = () => (
      <LayoutItemInspector
        document={store.getDocument()}
        nodes={[byId("a"), byId("b"), byId("c")]}
        disabled={false}
        apply={(built) => built.ok && store.applyBatch(built.batch).ok}
        onInfo={(message) => said.push(message)}
      />
    );
    const utils = render(view());
    await user.selectOptions(screen.getByTestId("layout-item-align"), "center");
    utils.rerender(view());
    expect(byId("a").align_self).toBe("center");
    expect(byId("b").align_self).toBeUndefined();
    expect(byId("c").align_self).toBeUndefined();
    expect(said).toEqual(["Left unchanged (locked, hidden or a copy of a component): 2."]);
  });

  it("keeps space when hidden, and takes it back", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc());
    const utils = render(view(["a"]));
    await user.click(screen.getByTestId("layout-item-keeps-space"));
    utils.rerender(view(["a"]));
    expect(byId("a").keeps_space).toBe(true);
    await user.click(screen.getByTestId("layout-item-keeps-space"));
    utils.rerender(view(["a"]));
    expect(byId("a").keeps_space).toBeUndefined();
  });

  it("in a grid offers margin and order only", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc(gridLayout));
    const utils = render(view(["a"]));
    expect(screen.queryByTestId("layout-item-align")).toBeNull();
    expect(screen.queryByTestId("layout-item-keeps-space")).toBeNull();
    await user.clear(screen.getByTestId("layout-item-margin"));
    await user.type(screen.getByTestId("layout-item-margin"), "5{Enter}");
    utils.rerender(view(["a"]));
    expect(byId("a").margin).toEqual({ top: 5, right: 5, bottom: 5, left: 5 });
  });

  it("shows nothing for a layer outside an auto layout", () => {
    const { view } = setup(makeDoc({ kind: "none" }));
    const { container } = render(view(["a"]));
    expect(container.firstChild).toBeNull();
  });

  it("shows mixed values for several items and skips a locked one", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc(rowLayout, [["a", { align_self: "center" }], ["b", { align_self: "end" }], ["c", { locked: true }]]));
    const utils = render(view(["a", "b", "c"]));
    const align = screen.getByTestId("layout-item-align");
    expect(align).toHaveValue("mixed");
    expect(align.firstElementChild).toHaveAttribute("disabled");
    expect(align.firstElementChild).toHaveTextContent("Mixed");
    await user.selectOptions(screen.getByTestId("layout-item-align"), "start");
    utils.rerender(view(["a", "b", "c"]));
    expect(byId("a").align_self).toBe("start");
    expect(byId("b").align_self).toBe("start");
    expect(byId("c").align_self).toBeUndefined();
  });

  it("shows keep space as indeterminate when the layers differ", async () => {
    const user = userEvent.setup();
    const { byId, view } = setup(makeDoc(rowLayout, [["a", { keeps_space: true }], ["b", {}]]));
    const utils = render(view(["a", "b"]));
    const box = screen.getByTestId("layout-item-keeps-space") as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    await user.click(box);
    utils.rerender(view(["a", "b"]));
    expect(byId("a").keeps_space).toBe(true);
    expect(byId("b").keeps_space).toBe(true);
  });

  it("calls the field stack order and explains it under the field", () => {
    const { view } = setup(makeDoc());
    render(view(["a"]));
    expect(screen.getByLabelText("Stack order")).toBe(screen.getByTestId("layout-item-order"));
    expect(screen.getByText("A higher number lies on top. Empty: as in the layer list.")).toBeInTheDocument();
  });

  it("uses Margines and Kolejność nakładania in Polish", () => {
    setLocale("pl");
    const { view } = setup(makeDoc());
    render(view(["a"]));
    expect(screen.getByText("Margines")).toBeInTheDocument();
    expect(screen.getByLabelText("Kolejność nakładania")).toBe(screen.getByTestId("layout-item-order"));
    expect(screen.getByText("Wyższa liczba leży wyżej. Puste: jak na liście warstw.")).toBeInTheDocument();
  });

  it("shows the values of an instance from its component, switched off", () => {
    const doc = makeDoc(rowLayout, [["a", { kind: "instance" as Node["kind"], component_ref: parseId("comp") }]]);
    const component = {
      id: parseId("comp"), name: "Chip", root_node_id: parseId("root"),
      nodes: [node("root", null, [], { align_self: "end", margin: { left: 6 }, keeps_space: true, stack_order: 2 })],
      overrides_whitelist: [],
      variant_axes: [],
      properties: [],
    } as unknown as Document["components"][number];
    doc.components = [component];
    const { view } = setup(doc);
    render(view(["a"]));
    expect(screen.getByTestId("layout-item-align")).toBeDisabled();
    expect(screen.getByTestId("layout-item-align")).toHaveValue("end");
    expect(screen.getByTestId("layout-item-margin-left")).toBeDisabled();
    expect(screen.getByTestId("layout-item-margin-left")).toHaveValue("6");
    expect(screen.getByTestId("layout-item-order")).toBeDisabled();
    expect(screen.getByTestId("layout-item-keeps-space")).toBeDisabled();
    expect(screen.getByTestId("layout-item-keeps-space")).toBeChecked();
    expect(screen.getByTestId("layout-item-instance-note")).toBeInTheDocument();
  });

  it("unmounts cleanly when the selection moves from an item to its parent", () => {
    const { view } = setup(makeDoc());
    const { rerender, unmount } = render(view(["a"]));
    expect(screen.getByTestId("layout-item-section")).toBeInTheDocument();
    rerender(view(["parent"]));
    expect(screen.queryByTestId("layout-item-section")).not.toBeInTheDocument();
    rerender(view(["b"]));
    expect(screen.getByTestId("layout-item-section")).toBeInTheDocument();
    unmount();
    expect(() => render(view([]))).not.toThrow();
  });
});
