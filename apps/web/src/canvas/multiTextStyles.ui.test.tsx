// @vitest-environment jsdom
// The style of the letters of many layers at once, and layer values that reach letters with their own (`text.runs.1`).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PINNED_FONT_ID, type Document, type TextBody } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { fillOperations } from "./fillCommand.ts";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const layer = (id: string, over: Partial<TextBody> = {}) =>
  makeNode(id, "text", null, { text: { characters: "Hello", font_size: 20, font_id: PINNED_FONT_ID, ...over } });

function mount(selection: string[], ...nodes: ReturnType<typeof layer>[]) {
  const api = createApi(makeDsDoc({ components: [], nodes }));
  render(
    <StoreHarness api={api}>
      {(p) => (
        <InspectorPanel
          document={p.document}
          pageId="page-1"
          selection={selection}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onSelectionChange={() => {}}
          onStatus={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
  const document = (): Document => api.store.getDocument();
  const text = (id: string) => document().manifest.pages[0]!.nodes.find((node) => node.id.value === id)!.text!;
  return { api, document, text, revision: () => document().manifest.revision };
}
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));

describe("the letters of many layers at once", () => {
  it("underlines all of them in one undo step, and takes it away without a trace", () => {
    const { api, text, revision } = mount(["a", "b"], layer("a"), layer("b", { characters: "Bye" }));
    const before = [text("a"), text("b")];
    press("Underline");
    expect([text("a").runs, text("b").runs]).toEqual([[{ start: 0, end: 5, underline: true }], [{ start: 0, end: 3, underline: true }]]);
    expect(revision()).toBe(2);
    expect(button("Underline")).toHaveAttribute("aria-pressed", "true");
    press("Underline");
    expect([text("a"), text("b")]).toEqual(before);
    expect(api.store.undo().ok).toBe(true);
    expect(api.store.undo().ok).toBe(true);
    expect([text("a"), text("b")]).toEqual(before);
  });

  it("sets the letter case, superscript and a link", () => {
    const { text } = mount(["a", "b"], layer("a"), layer("b"));
    fireEvent.change(screen.getByRole("combobox", { name: "Letter case" }), { target: { value: "upper" } });
    press("Superscript");
    const address = screen.getByRole("textbox", { name: "Link" });
    fireEvent.change(address, { target: { value: "https://example.org/" } });
    fireEvent.keyDown(address, { key: "Enter" });
    const runs = [{ start: 0, end: 5, case: "upper", position: "super", link: "https://example.org/" }];
    expect([text("a").runs, text("b").runs]).toEqual([runs, runs]);
  });

  it("refuses an unsafe address, and italic that the typeface does not have, with a message", () => {
    const { text, revision } = mount(["a", "b"], layer("a"), layer("b"));
    press("Italic");
    expect(screen.getByRole("alert")).toHaveTextContent("Inter has no italic. Add its italic file to the project.");
    const address = screen.getByRole("textbox", { name: "Link" });
    fireEvent.change(address, { target: { value: "javascript:alert(1)" } });
    fireEvent.blur(address);
    expect(screen.getByRole("alert")).toHaveTextContent("Start the address with https://");
    expect([text("a").runs, text("b").runs]).toEqual([undefined, undefined]);
    expect(revision()).toBe(1);
  });

  it("has no such row for one layer, whose letters are styled on the canvas", () => {
    mount(["a"], layer("a"));
    expect(screen.queryByRole("button", { name: "Superscript" })).toBeNull();
  });
});

describe("a value of the layer reaches the letters with their own", () => {
  const styled = () => layer("a", { runs: [{ start: 0, end: 2, font_size: 40, font_weight: 700 }, { start: 3, end: 5, color: { r: 200, g: 0, b: 0, a: 255 } }] });

  it("sets one size on every letter, and keeps the other styles", async () => {
    const user = userEvent.setup();
    const { text } = mount(["a", "b"], styled(), layer("b"));
    const size = screen.getByRole("spinbutton", { name: "Font size" });
    await user.clear(size);
    await user.type(size, "24{Enter}");
    expect(text("a").runs).toEqual([{ start: 0, end: 2, font_weight: 700 }, { start: 3, end: 5, color: { r: 200, g: 0, b: 0, a: 255 } }]);
  });

  it("steps every size from its own when the layers differ", () => {
    const { text } = mount(["a", "b"], styled(), layer("b", { font_size: 30 }));
    const size = screen.getByRole("spinbutton", { name: "Font size" });
    fireEvent.keyDown(size, { key: "ArrowUp" });
    fireEvent.keyUp(size, { key: "ArrowUp" });
    expect([text("a").font_size, text("a").runs![0]!.font_size, text("b").font_size]).toEqual([21, 41, 31]);
  });

  it("sets one weight on every letter", () => {
    const { text } = mount(["a", "b"], styled(), layer("b"));
    fireEvent.change(screen.getByRole("combobox", { name: "Weight" }), { target: { value: "600" } });
    expect(text("a").runs!.map((run) => run.font_weight)).toEqual([undefined, undefined]);
    expect(text("a").runs![0]).toMatchObject({ font_size: 40 });
  });

  it("sets the size of one layer on every letter too", async () => {
    const user = userEvent.setup();
    const { text } = mount(["a"], styled());
    const size = screen.getByRole("spinbutton", { name: "Font size" });
    await user.clear(size);
    await user.type(size, "30{Enter}");
    expect(text("a").font_size).toBe(30);
    expect(text("a").runs![0]).toEqual({ start: 0, end: 2, font_weight: 700 });
  });

  it("gives the new color of the layers to the letters with their own, also where the layer has it already", () => {
    const { api, document } = mount(["a", "b"], styled(), layer("b"));
    const nodes = document().manifest.pages[0]!.nodes;
    const operations = fillOperations(document(), nodes, { r: 0, g: 0, b: 255, a: 255 }, "light");
    expect(operations.map((operation) => operation.kind)).toEqual(["UpdateNode", "SetStyle", "SetStyle"]);
    expect(api.store.applyBatch({ expected_revision: 1, operations }).ok).toBe(true);
    expect(document().manifest.pages[0]!.nodes[0]!.text!.runs).toEqual([{ start: 0, end: 2, font_size: 40, font_weight: 700 }]);
  });
});
