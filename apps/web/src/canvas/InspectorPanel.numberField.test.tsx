import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson, PINNED_FONT_ID, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function rect(id: string, x: number, width: number, extra: Partial<Node> = {}): Node {
  return {
    id: { value: id },
    kind: extra.kind ?? "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y: 20, width, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [5000, 5000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  } as Node;
}

function documentWith(nodes: Node[]): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  page.nodes = nodes;
  page.ordered_root_ids = nodes.map((node) => ({ value: node.id.value }));
  return document;
}

function setup(nodes: Node[], selection: string[]) {
  const store = new DocumentStore({ document: documentWith(nodes) });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId={pageId}
        selection={selection}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
        onSelectionChange={() => {}}
      />
    );
  }
  render(<Harness />);
  const nodeOf = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { store, nodeOf };
}

const press = (el: HTMLElement, key: string, init: object = {}) => {
  fireEvent.keyDown(el, { key, ...init });
  fireEvent.keyUp(el, { key });
};

describe("UX08 inspector number fields", () => {
  it("scrubbing the W label previews without history, then one revision and one undo step", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const label = screen.getByText("Szerokość");
    const ptr = (type: "pointerDown" | "pointerMove" | "pointerUp", x: number) =>
      fireEvent[type](label, { clientX: x, pointerId: 1, button: 0 });
    ptr("pointerDown", 0);
    ptr("pointerMove", 10);
    ptr("pointerMove", 20);
    expect(screen.getByLabelText("Szerokość")).toHaveValue("90");
    expect(store.getDocument().manifest.revision).toBe(before);
    ptr("pointerUp", 20);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf("a").geometry.width).toBe(90);
    expect(store.undo().ok).toBe(true);
    expect(nodeOf("a").geometry.width).toBe(80);
  });

  it("W ArrowUp makes one revision and one undo step", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const width = screen.getByLabelText("Szerokość");
    press(width, "ArrowUp");
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf("a").geometry.width).toBe(81);
    expect(store.undo().ok).toBe(true);
    expect(nodeOf("a").geometry.width).toBe(80);
  });

  it("holding ArrowUp (key-repeat) stays one revision and one undo step", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const width = screen.getByLabelText("Szerokość");
    fireEvent.keyDown(width, { key: "ArrowUp" });
    fireEvent.keyDown(width, { key: "ArrowUp", repeat: true });
    fireEvent.keyDown(width, { key: "ArrowUp", repeat: true });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.keyUp(width, { key: "ArrowUp" });
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf("a").geometry.width).toBe(83);
    store.undo();
    expect(nodeOf("a").geometry.width).toBe(80);
  });

  it("X typed 12 stays a draft, then Enter makes exactly one revision", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const x = screen.getByLabelText("X");
    fireEvent.change(x, { target: { value: "1" } });
    fireEvent.change(x, { target: { value: "12" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.keyDown(x, { key: "Enter" });
    fireEvent.blur(x);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf("a").geometry.x).toBe(12);
  });

  it("Escape restores X and leaves the document unchanged; invalid W shows the message and does not commit", () => {
    const { store } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const x = screen.getByLabelText("X");
    fireEvent.change(x, { target: { value: "500" } });
    fireEvent.keyDown(x, { key: "Escape" });
    expect(x).toHaveValue("10");
    const width = screen.getByLabelText("Szerokość");
    fireEvent.change(width, { target: { value: "abc" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość geometrii musi być liczbą.");
    expect(width).toHaveAttribute("aria-invalid", "true");
    expect(store.getDocument().manifest.revision).toBe(before);
  });

  it("min W typed value commits once on Enter; arrow clamps at 0", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const minW = screen.getByLabelText(/Min W/);
    fireEvent.change(minW, { target: { value: "30" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.keyDown(minW, { key: "Enter" });
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf("a").min[0]).toBe(30);
    for (let i = 0; i < 4; i++) press(minW, "ArrowDown", { shiftKey: true });
    expect(nodeOf("a").min[0]).toBe(0);
  });

  it("font size ArrowUp is one transaction and typing waits for Enter", () => {
    const text = rect("t", 10, 120, { kind: "text" });
    text.text = { characters: "Hej", font_size: 16, font_id: PINNED_FONT_ID };
    const { store, nodeOf } = setup([text], ["t"]);
    const before = store.getDocument().manifest.revision;
    const size = screen.getByLabelText("Rozmiar tekstu");
    fireEvent.change(size, { target: { value: "2" } });
    fireEvent.change(size, { target: { value: "28" } });
    expect(store.getDocument().manifest.revision).toBe(before);
    fireEvent.keyDown(size, { key: "Enter" });
    expect(nodeOf("t").text?.font_size).toBe(28);
    press(size, "ArrowUp", { shiftKey: true });
    expect(nodeOf("t").text?.font_size).toBe(38);
    expect(store.getDocument().manifest.revision).toBe(before + 2);
  });

  it("rotation field commits a typed value once", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80)], ["a"]);
    const before = store.getDocument().manifest.revision;
    const rot = screen.getByLabelText(/Obrót/);
    fireEvent.change(rot, { target: { value: "45" } });
    fireEvent.blur(rot);
    expect(nodeOf("a").geometry.rotation).toBe(45);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
  });
});

describe("UX08 multi-selection number fields", () => {
  it("shows Mixed ('Różne') for mixed width and a relative step keeps the difference; one undo restores both", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80), rect("b", 50, 140)], ["a", "b"]);
    const before = store.getDocument().manifest.revision;
    const width = screen.getByLabelText("Szerokość");
    expect(width).toHaveValue("");
    expect(width).toHaveAttribute("placeholder", "Różne");
    press(width, "ArrowUp", { shiftKey: true });
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf("a").geometry.width).toBe(90);
    expect(nodeOf("b").geometry.width).toBe(150);
    // untouched properties stay as they were
    expect(nodeOf("a").geometry.x).toBe(10);
    expect(nodeOf("b").geometry.x).toBe(50);
    store.undo();
    expect(nodeOf("a").geometry.width).toBe(80);
    expect(nodeOf("b").geometry.width).toBe(140);
  });

  it("blurring an untouched mixed field writes nothing; a common field steps as an absolute value", () => {
    const { store, nodeOf } = setup([rect("a", 10, 80), rect("b", 50, 140)], ["a", "b"]);
    const before = store.getDocument().manifest.revision;
    const width = screen.getByLabelText("Szerokość");
    width.focus();
    fireEvent.blur(width);
    expect(store.getDocument().manifest.revision).toBe(before);
    press(screen.getByLabelText("Y"), "ArrowUp");
    expect(nodeOf("a").geometry.y).toBe(21);
    expect(nodeOf("b").geometry.y).toBe(21);
  });
});
