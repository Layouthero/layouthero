// 0.3.6 (C020): "Reset size" takes an own side back, so the instance follows the component again.
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson, parseId, type Component, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";

const fixturePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json");

function layer(id: string, kind: Node["kind"], width: number, extra: Partial<Node> = {}): Node {
  return {
    id: { value: id },
    kind,
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 20, width, height: 40, rotation: 0 },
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

/** A card whose root is a plain frame with one child, and the instance of it on the page. */
function cardComponent(childExtra: Partial<Node> = {}, rootExtra: Partial<Node> = {}): Component {
  const child = { ...layer("card-child", "rect", 40), parent_id: parseId("card-root"), ...childExtra };
  const root = { ...layer("card-root", "frame", 200, rootExtra), children: [child.id], geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } };
  return { id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), nodes: [root, child], overrides_whitelist: [] };
}

function documentWith(nodes: Node[], components: Component[]): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  page.nodes = nodes;
  page.ordered_root_ids = nodes.map((node) => node.id);
  document.components = components;
  return document;
}

function setup(instance: Node, component: Component) {
  const store = new DocumentStore({ document: documentWith([instance], [component]) });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId={pageId}
        selection={[instance.id.value]}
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
  const nodeOf = () => store.getDocument().manifest.pages[0]!.nodes[0]!;
  return { store, nodeOf };
}

const instance = (own_size?: [boolean, boolean], extra: Partial<Node> = {}): Node =>
  layer("use", "instance", 260, { component_ref: parseId("card"), own_size, ...extra });

beforeEach(() => setLocale("en"));
afterEach(() => setLocale("pl"));

describe("Reset size", () => {
  it("resets an own width, says so, and undo brings it back", () => {
    const { store, nodeOf } = setup(instance([true, false]), cardComponent());
    const button = screen.getByRole("button", { name: "Reset size" });
    expect(button).toHaveAttribute("title", "Width follows the component again.");
    const before = store.getDocument().manifest.revision;
    fireEvent.click(button);
    expect(store.getDocument().manifest.revision).toBe(before + 1);
    expect(nodeOf().own_size).toBeUndefined();
    expect(screen.getByText("The size follows the component again.")).toBeTruthy();
    store.undo();
    expect(nodeOf().own_size).toEqual([true, false]);
  });

  it("names the height alone, and both sides together", () => {
    setup(instance([false, true]), cardComponent());
    expect(screen.getByRole("button", { name: "Reset size" })).toHaveAttribute("title", "Height follows the component again.");
    cleanup();
    setup(instance([true, true]), cardComponent());
    expect(screen.getByRole("button", { name: "Reset size" })).toHaveAttribute("title", "Width and height follow the component again.");
  });

  it("is not there when nothing is own, or on a locked layer", () => {
    setup(instance(), cardComponent());
    expect(screen.queryByRole("button", { name: "Reset size" })).toBeNull();
    cleanup();
    setup(instance([true, false], { locked: true }), cardComponent());
    expect(screen.queryByRole("button", { name: "Reset size" })).toBeNull();
  });

  it("warns that nothing inside moves when the root is plain and no child is placed", () => {
    setup(instance([true, false]), cardComponent());
    expect(screen.getByText("Nothing inside moves with this size.")).toBeTruthy();
  });

  it("does not warn when a child of the root is placed", () => {
    setup(instance([true, false]), cardComponent({ placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } as Node["placement"] }));
    expect(screen.queryByText("Nothing inside moves with this size.")).toBeNull();
  });

  it("does not warn when the root has a layout", () => {
    setup(instance([true, false]), cardComponent({}, { layout: { kind: "row", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" } }));
    expect(screen.queryByText("Nothing inside moves with this size.")).toBeNull();
  });
});
