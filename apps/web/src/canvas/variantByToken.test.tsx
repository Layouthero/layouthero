// V5-F05 (0.3.2): a token chooses the variant of an instance, from the instance's inspector.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DocumentStore, parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";

const node = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 80, height: 24, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

const chip: Component = {
  id: parseId("chip"), name: "Chip", group: "Actions", root_node_id: parseId("chip-root"),
  nodes: [node("chip-root", "frame")],
  overrides_whitelist: [],
  variant_axes: [{ name: "size", values: ["large", "small"], default_value: "large" }],
  variants: [{ combination: { size: "large" }, properties: {} }, { combination: { size: "small" }, properties: {} }],
};

const token = (id: string, kind: string, value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null }) as Token;

function base(extra: Partial<Node> = {}): DocumentStore {
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Variants",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("one")], nodes: [node("one", "instance", { component_ref: parseId("chip"), ...extra })] }],
        required_features: ["components.variants", ...(extra.variant_tokens ? ["tokens.bindings.4"] : [])],
      },
      tokens: [token("density", "text", "small"), token("odd", "text", "huge"), token("gap", "number", 4)],
      components: [chip],
    } as unknown as Document,
  });
}

function open(store: DocumentStore) {
  const said: string[] = [];
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    return (
      <ComponentInstanceInspector
        document={document}
        pageId="page-1"
        node={document.manifest.pages[0]!.nodes[0]!}
        disabled={false}
        onCommand={(batch) => {
          const result = store.applyBatch(batch);
          if (result.ok) setDocument(store.getDocument());
          return result;
        }}
        onError={(message) => said.push(message)}
        onInfo={(message) => said.push(message)}
      />
    );
  }
  return { view: render(<Harness />), said };
}

const one = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes[0]!;
const axis = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLSelectElement>('[data-variant-axis="size"]')!;
const chooser = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLSelectElement>('[data-variant-token="size"]')!;

describe("ComponentInstanceInspector: a token chooses a variant", () => {
  it("offers text and on/off tokens, and shows the variant the chosen one gives", () => {
    const store = base();
    const { view } = open(store);
    expect([...chooser(view).options].map((option) => option.value)).toEqual(["", "density", "odd"]);
    fireEvent.change(chooser(view), { target: { value: "density" } });
    expect(one(store).variant_tokens).toEqual({ size: "density" });
    expect(axis(view).value).toBe("small");
    fireEvent.change(chooser(view), { target: { value: "" } });
    expect(one(store).variant_tokens).toBeUndefined();
    expect(axis(view).value).toBe("large");
  });

  it("lets the token go when a variant is chosen by hand, in one undo step", () => {
    const store = base({ variant_tokens: { size: "density" } });
    const { view, said } = open(store);
    fireEvent.change(axis(view), { target: { value: "large" } });
    expect(one(store).variant_tokens).toBeUndefined();
    expect(one(store).variant).toEqual({ size: "large" });
    expect(said.at(-1)).toContain("density");
    store.undo();
    expect(one(store).variant_tokens).toEqual({ size: "density" });
  });

  it("says when the token gives a value the component does not have", () => {
    const store = base({ variant_tokens: { size: "odd" } });
    const { view } = open(store);
    expect(axis(view).value).toBe("large");
    expect(screen.getByTestId("instance-variant-token-problem").textContent).toContain("size");
    expect(screen.queryByTestId("instance-variant-recovery")).toBeNull();
  });
});
