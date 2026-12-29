// V5-F11 (C100): the window says where a color is before it changes it everywhere, and what it leaves.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentStore, type Document, type Node, type Rgba } from "@layouthero/core";
import { pageActionDocument } from "./pageActions.fixture.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { ReplaceColorDialog } from "./ReplaceColorDialog.tsx";

afterEach(cleanup);

const RED: Rgba = { r: 200, g: 30, b: 40, a: 255 };
const NEAR: Rgba = { r: 202, g: 30, b: 40, a: 255 };

/** Three red layers, one of them locked, one almost red, and a variable that is red. */
function painted(): Document {
  const document = pageActionDocument();
  const template = document.manifest.pages[0]!.nodes[0]!;
  const layer = (name: string, color: Rgba, locked = false): Node => ({
    ...structuredClone(template), id: { value: name }, name, parent_id: null, children: [], locked,
    paint: { kind: "solid", ...color }, surface: undefined, overrides: {},
  });
  const nodes = [layer("one", RED), layer("two", RED), layer("held", RED, true), layer("close", NEAR)];
  document.manifest.pages = [{ id: { value: "a" }, name: "Home", nodes, ordered_root_ids: nodes.map((node) => node.id) }];
  document.components = [];
  document.tokens = [{ id: { value: "brand" }, name: "brand", kind: { kind: "color" }, value: RED, alias: null }];
  return document;
}

function open(document = painted()) {
  const store = new DocumentStore({ document });
  const said = vi.fn();
  render(<ReplaceColorDialog open document={store.getDocument()} onCommand={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} onStatus={said} />);
  const colors = () => store.getDocument().manifest.pages[0]!.nodes.map((node) => (node.paint.kind === "solid" ? [node.paint.r, node.paint.g] : null));
  return { store, said, colors };
}
const summary = () => screen.getByRole("status").textContent!;
const apply = () => screen.getByRole("button", { name: "Zamień kolor" }) as HTMLButtonElement;
const newColor = (code: string) => {
  const field = screen.getByLabelText("Nowy kolor", { selector: "input" });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: code } });
  fireEvent.blur(field);
};

describe("ReplaceColorDialog", () => {
  it("counts places by kind and names what stays, before anything changes", () => {
    open();
    expect((screen.getByLabelText(/Kolor do zamiany/) as HTMLSelectElement).value).toBe("#C81E28");
    expect(summary()).toContain("Miejsca do zmiany: 2");
    expect(summary()).toContain("Wypełnienia: 2");
    expect(screen.getByText("Zostają bez zmian: 1")).toBeTruthy();
    expect(screen.getByRole("list", { name: "Miejsca bez zmian" }).textContent).toContain("Home / held Wypełnieniazablokowane");
    expect(apply().disabled).toBe(true);
  });

  it("takes the keyboard also when the file has no color at all", () => {
    const document = painted();
    document.manifest.pages[0]!.nodes = [];
    document.manifest.pages[0]!.ordered_root_ids = [];
    document.tokens = [];
    open(document);
    expect(screen.queryByLabelText(/Kolor do zamiany/)).toBeNull();
    expect(window.document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("changes the places, the ticked variable and the ticked similar color in one step", () => {
    const { store, said, colors } = open();
    newColor("#00FF00");
    expect(apply().disabled).toBe(false);
    for (const box of screen.getAllByRole("checkbox")) expect((box as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: /brand/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /#CA1E28/ }));
    expect(summary()).toContain("Miejsca do zmiany: 4");
    expect(summary()).toContain("Tokeny: 1");
    fireEvent.click(apply());
    expect(colors()).toEqual([[0, 255], [0, 255], [200, 30], [0, 255]]);
    expect(store.getDocument().tokens[0]!.value).toEqual({ r: 0, g: 255, b: 0, a: 255 });
    expect(said.mock.calls[0]![0]).toContain("4");
    store.undo();
    expect(colors()).toEqual([[200, 30], [200, 30], [200, 30], [202, 30]]);
  });

  it("says so when the new color is the old one, and keeps the token choice in sight", () => {
    const { store } = open();
    newColor("#C81E28");
    expect(summary()).toBe("Nowy kolor jest taki sam jak stary.");
    expect(screen.getByRole("checkbox", { name: /brand/ })).toBeTruthy();
    expect(apply().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /brand/ }));
    expect(apply().disabled).toBe(true);
    expect(store.getDocument().manifest.revision).toBe(painted().manifest.revision);
    // With a similar color ticked there is something to change.
    fireEvent.click(screen.getByRole("checkbox", { name: /#CA1E28/ }));
    expect(summary()).toContain("Miejsca do zmiany: 1");
    expect(apply().disabled).toBe(false);
  });

  it("offers a color only a variable holds, also written as a hex code", () => {
    const document = painted();
    document.tokens.push({ id: { value: "accent" }, name: "accent", kind: { kind: "color" }, value: "#123456" as never, alias: null });
    open(document);
    const from = screen.getByLabelText(/Kolor do zamiany/) as HTMLSelectElement;
    fireEvent.change(from, { target: { value: "#123456" } });
    expect(screen.getByRole("checkbox", { name: /accent/ })).toBeTruthy();
  });

  it("keeps the color it was opened on when the project changes meanwhile", () => {
    const document = painted();
    const store = new DocumentStore({ document });
    const dialog = () => <ReplaceColorDialog open document={store.getDocument()} onCommand={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} />;
    const view = render(dialog());
    const from = () => screen.getByLabelText(/Kolor do zamiany/) as HTMLSelectElement;
    newColor("#00FF00");
    const blue = { kind: "solid" as const, r: 0, g: 0, b: 200, a: 255 };
    // Someone else adds blue layers: blue is the most used color now, and the window stays on red.
    const template = store.getDocument().manifest.pages[0]!.nodes[0]!;
    const added = [1, 2, 3, 4, 5].map((n) => ({ kind: "CreateNode" as const, page_id: { value: "a" }, node: { ...structuredClone(template), id: { value: `blue-${n}` }, name: `blue-${n}`, paint: blue } }));
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: added }).ok).toBe(true);
    view.rerender(dialog());
    expect(from().value).toBe("#C81E28");
    expect(summary()).toContain("Miejsca do zmiany: 2");
    // And then repaints the red ones: the window says there is no place left, and offers nothing to press.
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: { value: "held" }, patch: { locked: false } }] }).ok).toBe(true);
    const repaint = ["one", "two", "held"].map((id) => ({ kind: "UpdateNode" as const, id: { value: id }, patch: { paint: blue } }));
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: repaint }).ok).toBe(true);
    store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateToken", id: { value: "brand" }, patch: { value: blue } }] });
    view.rerender(dialog());
    expect(from().value).toBe("#C81E28");
    expect(from().selectedOptions[0]!.textContent).toBe("#C81E28 · miejsca: 0");
    expect(summary()).toContain("Żadne miejsce");
    expect(apply().disabled).toBe(true);
  });

  it("says so when the project has no color", () => {
    const document = painted();
    document.manifest.pages[0]!.nodes = [];
    document.manifest.pages[0]!.ordered_root_ids = [];
    document.tokens = [];
    open(document);
    expect(screen.getByRole("status").textContent).toBe("W tym projekcie nie ma jeszcze kolorów.");
    expect(apply().disabled).toBe(true);
  });
});

describe("the color window on saved styles and the values of tokens", () => {
  it("names the saved styles that change and offers a color that only a mode or a shadow token holds", () => {
    const document = painted();
    const blue = { r: 10, g: 60, b: 220, a: 255 };
    const green = { r: 0, g: 128, b: 0, a: 255 };
    document.styles = [{ id: { value: "look" }, name: "Card look", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: RED } }] }];
    document.token_collections = [{ id: { value: "brands" }, name: "Brands", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }];
    document.tokens.push(
      { id: { value: "accent" }, name: "accent", kind: { kind: "color" }, value: RED, alias: null, collection: { value: "brands" }, mode_values: { b: { value: blue } } },
      { id: { value: "lift" }, name: "lift", kind: { kind: "shadow" }, value: [{ kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: green }], alias: null },
    );
    open(document);
    expect(summary()).toContain("Zmieniane zapisane style: Card look");
    const offered = [...(screen.getByLabelText("Kolor do zamiany") as HTMLSelectElement).options].map((option) => option.value);
    expect(offered).toEqual(expect.arrayContaining(["#0A3CDC", "#008000"]));
  });
});
