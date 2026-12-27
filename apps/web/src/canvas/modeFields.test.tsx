// V5-F05 (0.3.2): the "Modes" part of the inspector, for a layer and for a page.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { DocumentStore, parseId, toJson, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { LayerTree } from "./LayerTree.tsx";
import { ModeFields } from "./ModeFields.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";

function node(id: string, parent: string | null, children: string[], kind: Node["kind"] = "frame"): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId),
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function base(): Document {
  return {
    manifest: {
      format_version: 1,
      schema_version: "1.0.0",
      document_id: parseId("doc"),
      project_id: parseId("project"),
      title: "Modes",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      revision: 0,
      active_branch: null,
      pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("outer")], nodes: [node("outer", null, ["inner"]), node("inner", "outer", [], "rect")] }],
      required_features: ["tokens.modes.2"],
    },
    tokens: [],
    token_collections: [
      { id: parseId("density"), name: "Density", modes: [{ id: "compact", name: "Compact" }, { id: "roomy", name: "Roomy" }], default_mode: "compact" },
      { id: parseId("brand"), name: "Brand", modes: [{ id: "one", name: "One" }] },
      { id: parseId("plain"), name: "Plain" },
    ],
    components: [],
  } as unknown as Document;
}

function Harness({ store, nodeId }: { store: DocumentStore; nodeId?: string }) {
  const [document, setDocument] = React.useState(() => store.getDocument());
  const page = document.manifest.pages[0]!;
  const apply = (built: NodeCommandResult) => {
    if (!built.ok) return false;
    const result = store.applyBatch(built.batch);
    if (result.ok) setDocument(store.getDocument());
    return result.ok;
  };
  return <ModeFields document={document} page={page} node={page.nodes.find((item) => item.id.value === nodeId)} disabled={false} idPrefix="t" apply={apply} />;
}

const choice = (container: HTMLElement, collection: string) => container.querySelector<HTMLSelectElement>(`select[data-mode-collection="${collection}"]`);
const labels = (select: HTMLSelectElement) => [...select.options].map((option) => option.textContent);

describe("ModeFields", () => {
  it("is open for use in the inspector when no layer is chosen", () => {
    const store = new DocumentStore({ document: base() });
    function Panel() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={document}
          pageId="page-1"
          selection={[]}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
          onSelectionChange={() => {}}
        />
      );
    }
    const { container } = render(<Panel />);
    const select = choice(container, "density")!;
    expect(select.disabled).toBe(false);
    fireEvent.change(select, { target: { value: "roomy" } });
    expect(store.getDocument().manifest.pages[0]!.modes).toEqual({ density: "roomy" });
  });

  it("offers one choice for each collection with more than one mode, the inherited one first", () => {
    const store = new DocumentStore({ document: base() });
    const { container } = render(<Harness store={store} nodeId="inner" />);
    expect(container.querySelectorAll("select[data-mode-collection]")).toHaveLength(1);
    expect(labels(choice(container, "density")!)).toEqual(["Dziedzicz (Compact)", "Compact", "Roomy"]);
  });

  it("names the mode of the nearest layer or page around as the inherited one", () => {
    const document = base();
    document.manifest.pages[0]!.modes = { density: "roomy" };
    const store = new DocumentStore({ document });
    const inner = render(<Harness store={store} nodeId="inner" />);
    expect(labels(choice(inner.container, "density")!)[0]).toBe("Dziedzicz (Roomy)");
    inner.unmount();
    store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "UpdateNode", id: parseId("outer"), patch: { modes: { density: "compact" } } }] });
    const again = render(<Harness store={store} nodeId="inner" />);
    expect(labels(choice(again.container, "density")!)[0]).toBe("Dziedzicz (Compact)");
  });

  it("sets the mode of a layer and takes it away again, each as one undo step", () => {
    const store = new DocumentStore({ document: base() });
    const before = toJson(store.getDocument());
    const { container } = render(<Harness store={store} nodeId="outer" />);
    fireEvent.change(choice(container, "density")!, { target: { value: "roomy" } });
    const outer = () => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "outer")!;
    expect(outer().modes).toEqual({ density: "roomy" });
    fireEvent.change(choice(container, "density")!, { target: { value: "" } });
    expect(outer().modes).toBeUndefined();
    store.undo();
    store.undo();
    expect(toJson(store.getDocument())).toContain('"tokens.modes.2"');
    expect(JSON.parse(toJson(store.getDocument())).manifest.pages).toEqual(JSON.parse(before).manifest.pages);
  });

  it("sets the mode of the page when no layer is chosen", () => {
    const store = new DocumentStore({ document: base() });
    const { container } = render(<Harness store={store} />);
    expect(labels(choice(container, "density")!)[0]).toBe("Domyślny (Compact)");
    fireEvent.change(choice(container, "density")!, { target: { value: "roomy" } });
    expect(store.getDocument().manifest.pages[0]!.modes).toEqual({ density: "roomy" });
  });

  it("opens for a frame and for a layer with a mode of its own, and stays folded otherwise", () => {
    const open = (nodeId: string, document = base()) => {
      const view = render(<Harness store={new DocumentStore({ document })} nodeId={nodeId} />);
      const result = view.container.querySelector("details")!.open;
      view.unmount();
      return result;
    };
    expect(open("outer")).toBe(true);
    expect(open("inner")).toBe(false);
    const own = base();
    own.manifest.pages[0]!.nodes[1]!.modes = { density: "roomy" };
    expect(open("inner", own)).toBe(true);
  });

  it("is not there for a document without modes", () => {
    const document = base();
    delete document.token_collections;
    delete document.manifest.required_features;
    const { container } = render(<Harness store={new DocumentStore({ document })} nodeId="outer" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("layer list", () => {
  it("marks a frame that switches modes and says which", () => {
    const document = base();
    document.manifest.pages[0]!.nodes[0]!.modes = { density: "roomy" };
    const view = render(<LayerTree document={document} pageId="page-1" selection={[]} onSelectionChange={() => {}} />);
    expect(view.getByTestId("layer-modes-outer")).toHaveAttribute("title", "tryby: Density: Roomy");
    expect(view.queryByTestId("layer-modes-inner")).toBeNull();
  });
});
