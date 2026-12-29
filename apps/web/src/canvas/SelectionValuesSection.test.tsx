// V5-F11 (0.4.10): "In the selection" in the inspector: one value changed in every place, with one step back (C098, A122).
import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { parseId, type Node, type Token } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const red = { kind: "solid" as const, r: 200, g: 0, b: 0, a: 255 };
const box = (id: string, extra: Partial<Node> = {}): Node => ({ ...makeNode(id, "rect"), paint: red, ...extra });
const ink: Token = { id: parseId("ink"), name: "Ink", kind: { kind: "color" }, value: { r: 10, g: 20, b: 30, a: 255 }, alias: null, scopes: ["fill"] };

function mount(nodes: Node[], options: { tokens?: Token[]; chosen?: string[] } = {}) {
  const api = createApi({ ...makeDsDoc({ components: [], nodes }), tokens: options.tokens ?? [] });
  const selected: string[][] = [];
  let chosen = options.chosen ?? nodes.map((node) => node.id.value);
  const inspector = () => (
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel
          document={p.document}
          pageId="page-1"
          selection={chosen}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onSelectionChange={(ids) => selected.push(ids)}
          onStatus={p.onInfo}
        />
      )}
    </StoreHarness>
  );
  const view = render(inspector());
  const select = (ids: string[]) => {
    chosen = ids;
    view.rerender(inspector());
  };
  const node = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { api, node, selected, select, revision: () => api.store.getDocument().manifest.revision };
}

const section = () => document.querySelector<HTMLDetailsElement>('[data-section="selection-values"]')!;
async function open(user: ReturnType<typeof userEvent.setup>) {
  if (!section().open) await user.click(within(section()).getByText("W zaznaczeniu"));
  await waitFor(() => expect(section().querySelector("[data-row-key]")).not.toBeNull());
  return within(section());
}
const rows = () => [...section().querySelectorAll<HTMLElement>("[data-row-key]")];

describe("the values of the selection in the inspector", () => {
  // First, before any test has opened the part: what the person opens stays open.
  it("is closed until it is asked for, and reads nothing while it is", () => {
    mount([box("a"), box("b")]);
    expect(section().open).toBe(false);
    expect(rows()).toEqual([]);
  });

  it("changes a color in every layer with one step back, leaves the locked one and says so", async () => {
    const user = userEvent.setup();
    const { api, node, revision } = mount([box("a"), box("b"), box("c", { locked: true })]);
    const list = await open(user);
    expect(rows()).toHaveLength(1);
    expect(list.getByText("1 zablokowana")).toBeInTheDocument();
    await user.click(list.getAllByRole("button", { name: "#C80000", exact: true })[0]!);
    const code = list.getByRole("textbox", { name: "Zmień kolor" });
    await user.clear(code);
    await user.type(code, "#0A141E{Enter}");
    expect([node("a"), node("b"), node("c")].map((n) => (n.paint as { r: number }).r)).toEqual([10, 10, 200]);
    expect(revision()).toBe(2);
    expect(list.getByRole("status")).toHaveTextContent("Zmieniono 2 miejsca w 2 warstwach.");
    expect(list.getByRole("status")).toHaveTextContent("zablokowan");
    // The field of the new value takes the focus back.
    await waitFor(() => expect(list.getByRole("textbox", { name: "Zmień kolor" })).toHaveFocus());
    expect(api.store.undo().ok).toBe(true);
    expect((node("a").paint as { r: number }).r).toBe(200);
  });

  it("selects the layers of a row by its count", async () => {
    const user = userEvent.setup();
    const { selected } = mount([box("a"), box("b"), box("c", { paint: { kind: "solid", r: 0, g: 0, b: 9, a: 255 } })]);
    const list = await open(user);
    await user.click(list.getByRole("button", { name: /Zaznacz miejsca o wartości #C80000/ }));
    expect(selected).toEqual([["a", "b"]]);
  });

  it("names the variable that gives a value and takes a variable for another", async () => {
    const user = userEvent.setup();
    const { node, revision } = mount(
      [box("a", { token_bindings: { fill: parseId("ink") } }), box("b", { token_bindings: { fill: parseId("ink") } }), box("c")],
      { tokens: [ink] },
    );
    const list = await open(user);
    await user.click(list.getAllByRole("button", { name: "#0A141E", exact: true })[0]!);
    expect(list.getByText("Odłącza 2 miejsca od Ink")).toBeInTheDocument();
    await user.click(list.getAllByRole("button", { name: "#C80000", exact: true })[0]!);
    await user.selectOptions(list.getByRole("combobox", { name: "Użyj tokenu" }), "ink");
    expect(node("c").token_bindings?.fill?.value).toBe("ink");
    expect(revision()).toBe(2);
  });

  it("refuses an out-of-scope token atomically and clears the notice when the selection changes", async () => {
    const user = userEvent.setup();
    const line = { id: "s1", visible: true, thickness: 1, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 200, g: 0, b: 0, a: 255 } };
    // The variable is for fills only; the stroke of the second layer may not take it.
    const { node, revision, select } = mount(
      [box("a"), box("b", { name: "Outlined", paint: { kind: "none" }, surface: { strokes: [line] } }), box("c"), box("d")],
      { tokens: [ink] },
    );
    const list = await open(user);
    await user.click(list.getAllByRole("button", { name: "#C80000", exact: true })[0]!);
    await user.selectOptions(list.getByRole("combobox", { name: "Użyj tokenu" }), "ink");
    expect(revision()).toBe(1);
    expect(node("a").token_bindings).toBeUndefined();
    expect(list.getByRole("alert")).toHaveTextContent("Token Ink nie jest przeznaczony do: obrys.");
    select(["c", "d"]);
    expect(list.queryByRole("alert")).toBeNull();
  });

  it("shows eight rows and can reveal all fifty-three values", async () => {
    const user = userEvent.setup();
    mount(Array.from({ length: 53 }, (_, i) => box(`n${i}`, { paint: { kind: "solid", r: i, g: 0, b: 0, a: 255 } })));
    const list = await open(user);
    expect(rows()).toHaveLength(8);
    await user.click(list.getByRole("button", { name: "Pokaż wszystkie (53)" }));
    expect(rows()).toHaveLength(53);
  });
});
