// V5-F11: an edit of many leaves locked and hidden layers as they are, says how many, and is one undo step.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, type Document, type Node, type NodeKind } from "@layouthero/core";
import { LayerTree } from "./LayerTree.tsx";
import { MultiSelectionInspector } from "./MultiSelectionInspector.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const fixturePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json");

function makeNode(id: string, kind: NodeKind, parent: string | null, children: string[], extra: Partial<Node> = {}): Node {
  return {
    id: { value: id }, kind, name: id, parent_id: parent ? { value: parent } : null, children: children.map((value) => ({ value })),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}
const words = (characters: string) => ({ characters, font_size: 16, font_id: "inter-regular-4.0" });

/** A frame with three texts, the last one locked. */
function fixtureDocument(): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  page.id = { value: "page-1" };
  page.nodes = [
    makeNode("frame", "frame", null, ["a", "b", "held"]),
    makeNode("a", "text", "frame", [], { text: words("One") }),
    makeNode("b", "text", "frame", [], { text: words("Two") }),
    makeNode("held", "text", "frame", [], { text: words("Held"), locked: true }),
  ];
  page.ordered_root_ids = [{ value: "frame" }];
  page.sections = [];
  document.manifest.pages = [page];
  return document;
}

function harness(view: "tree" | "inspector", initialSelection: string[]) {
  const store = new DocumentStore({ document: fixtureDocument() });
  const onCommand = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
  const selections: string[][] = [];
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const [selection, setSelection] = React.useState<string[]>(initialSelection);
    const run = (batch: CanvasBatch) => {
      const result = onCommand(batch);
      if (result.ok) setDoc(store.getDocument());
      return result;
    };
    const common = { document: doc, pageId: "page-1", selection, onPreview: (batch: CanvasBatch) => previewCanvasCommand(store, batch), onCommand: run };
    return view === "tree" ? (
      <LayerTree {...common} onSelectionChange={(ids) => { selections.push(ids); setSelection(ids); }} />
    ) : (
      <MultiSelectionInspector {...common} onStatus={() => {}} />
    );
  }
  render(<Harness />);
  const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id);
  return { store, node, onCommand, selections };
}
const row = (id: string) => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;
const textBox = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: /text/i });

describe("V5-F11 the layer list", () => {
  it("chooses the parent with Shift+Enter", () => {
    const { selections } = harness("tree", ["a"]);
    fireEvent.click(row("a"));
    fireEvent.keyDown(screen.getByRole("tree"), { key: "Enter", shiftKey: true });
    expect(selections.at(-1)).toEqual(["frame"]);
  });

  it("deletes several but not the locked one, in one step", () => {
    const { store, node, onCommand } = harness("tree", ["a", "b", "held"]);
    fireEvent.click(row("a"), { ctrlKey: true });
    fireEvent.click(row("a"), { ctrlKey: true });
    fireEvent.keyDown(screen.getByRole("tree"), { key: "Delete" });
    expect([node("a"), node("b"), node("held")?.name]).toEqual([undefined, undefined, "held"]);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toMatch(/1 [^.]*left/i);
    act(() => void store.undo());
    expect([node("a")?.name, node("b")?.name]).toEqual(["a", "b"]);
  });
});

describe("V5-F11 hide and show with a locked layer among the chosen", () => {
  const pressMenu = () => {
    fireEvent.contextMenu(row("a"));
    fireEvent.click(screen.getByTestId("layer-menu-visibility"));
  };

  it("hides the others, and shows them again with the next press", () => {
    const { node, onCommand } = harness("tree", ["a", "held"]);
    pressMenu();
    expect([node("a")!.visible, node("held")!.visible]).toEqual([false, true]);
    expect(document.body.textContent).toMatch(/1 [^.]*left/i);
    pressMenu();
    expect([node("a")!.visible, node("held")!.visible]).toEqual([true, true]);
    expect(onCommand).toHaveBeenCalledTimes(2);
    expect(onCommand.mock.calls.every(([batch]) => batch.operations.length > 0)).toBe(true);
  });
});

describe("V5-F11 the words of several texts", () => {
  it("each part of the panel has a key of its own, so none is drawn twice or left behind", () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      harness("inspector", ["a", "b"]);
      expect(said.mock.calls.filter(([text]) => String(text).includes("same key"))).toEqual([]);
    } finally {
      said.mockRestore();
    }
  });

  it("shows Mixed, writes nothing until typed, and never an empty text", () => {
    const { onCommand } = harness("inspector", ["a", "b"]);
    expect(textBox().value).toBe("");
    expect(textBox().placeholder).toMatch(/mixed/i);
    fireEvent.blur(textBox());
    fireEvent.change(textBox(), { target: { value: "x" } });
    fireEvent.change(textBox(), { target: { value: "" } });
    fireEvent.blur(textBox());
    expect(onCommand).not.toHaveBeenCalled();
  });

  it("writes what is typed to each one that can be changed, in one undo step", () => {
    const { store, node, onCommand } = harness("inspector", ["a", "b", "held"]);
    fireEvent.change(textBox(), { target: { value: "Same" } });
    fireEvent.blur(textBox());
    expect(["a", "b", "held"].map((id) => node(id)!.text!.characters)).toEqual(["Same", "Same", "Held"]);
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-selection-left-out]")?.getAttribute("data-selection-left-out")).toBe("1");
    act(() => void store.undo());
    expect(["a", "b"].map((id) => node(id)!.text!.characters)).toEqual(["One", "Two"]);
  });
});
