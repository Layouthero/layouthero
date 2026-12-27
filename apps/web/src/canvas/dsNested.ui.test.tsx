// Stage 3: DS07 nested instance overrides by stable-ID path, through the validated command API.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { parseId, resolveNestedInstances, type Component, type Document } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, buttonComponent, createApi, instanceOf, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

function cardWithTwoButtons(): Component {
  return {
    id: parseId("comp-two"),
    name: "TwoButtons",
    root_node_id: parseId("two-root"),
    nodes: [
      makeNode("two-root", "frame", null, { children: [parseId("two-b1"), parseId("two-b2")] }),
      makeNode("two-b1", "instance", "two-root", { name: "Button", paint: { kind: "none" }, component_ref: parseId("comp-btn") }),
      makeNode("two-b2", "instance", "two-root", { name: "Button", paint: { kind: "none" }, component_ref: parseId("comp-btn") }),
    ],
    overrides_whitelist: [],
  };
}

function doc(): Document {
  return makeDsDoc({
    components: [buttonComponent(), cardWithTwoButtons()],
    nodes: [
      instanceOf("card-1", "comp-two", { name: "Card 1" }),
      instanceOf("card-2", "comp-two", { name: "Card 2" }),
    ],
  });
}

function mount(document: Document, nodeId: string) {
  const api = createApi(document);
  render(
    <StoreHarness api={api}>
      {(p) => (
        <ComponentInstanceInspector
          document={p.document}
          pageId="page-1"
          node={p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === nodeId)!}
          disabled={false}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onError={p.onError}
          onInfo={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
  return api;
}

const node = (api: ReturnType<typeof createApi>, id: string) =>
  api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const rev = (api: ReturnType<typeof createApi>) => api.store.getDocument().manifest.revision;

describe("DS07 UI: nested overrides addressed by ID path", () => {
  it("lists two same-named nested buttons by path; changing the second leaves the first and the other instance alone; reset; undo", () => {
    const api = mount(doc(), "card-2");
    const targets = screen.getAllByTestId("nested-target");
    expect(targets.map((t) => t.getAttribute("data-path"))).toEqual(["two-b1", "two-b2"]);
    expect(targets.every((t) => within(t).getAllByText(/Button/).length > 0)).toBe(true);

    const r0 = rev(api);
    const input = within(targets[1]!).getByLabelText("label części Button");
    fireEvent.change(input, { target: { value: "Zapłać" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(rev(api)).toBe(r0 + 1); // one revision
    expect(node(api, "card-2").overrides).toEqual({ "two-b2/label": "Zapłać" });
    expect(node(api, "card-1").overrides).toEqual({});
    const tree = resolveNestedInstances(api.store.getDocument(), node(api, "card-2"), "light");
    expect(tree.nested.map((n) => n.property_values.label)).toEqual(["Continue", "Zapłać"]);

    fireEvent.click(within(targets[1]!).getByRole("button", { name: "Przywróć label części Button" }));
    expect(node(api, "card-2").overrides).toEqual({});
    expect(rev(api)).toBe(r0 + 2);

    api.store.undo();
    expect(node(api, "card-2").overrides).toEqual({ "two-b2/label": "Zapłać" });
  });

  it("boolean and select properties are overridable by path too", () => {
    const api = mount(doc(), "card-1");
    fireEvent.click(within(screen.getAllByTestId("nested-target")[0]!).getByLabelText("showIcon części Button"));
    expect(node(api, "card-1").overrides).toEqual({ "two-b1/showIcon": false });
    fireEvent.change(within(screen.getAllByTestId("nested-target")[1]!).getByLabelText("tone części Button"), { target: { value: "secondary" } });
    expect(node(api, "card-1").overrides["two-b2/tone"]).toBe("secondary");
  });

  it("an invalid value is rejected by the command API: no revision, error surfaced", () => {
    const api = mount(doc(), "card-1");
    const r0 = rev(api);
    fireEvent.change(within(screen.getAllByTestId("nested-target")[0]!).getByLabelText("tone części Button"), { target: { value: "ghost" } });
    expect(rev(api)).toBe(r0);
    expect(api.errors.length).toBeGreaterThan(0);
  });

  it("an override whose path vanished is shown as orphaned and can be removed in one revision", () => {
    const d = doc();
    const card2 = d.manifest.pages[0]!.nodes.find((n) => n.id.value === "card-2")!;
    card2.overrides = { "gone-node/label": "stary", "two-b1/label": "ok" };
    const api = mount(d, "card-2");
    const orphans = screen.getByTestId("nested-orphaned");
    expect(within(orphans).getByText("gone-node/label")).toBeInTheDocument();
    expect(within(orphans).queryByText("two-b1/label")).toBeNull();
    const r0 = rev(api);
    fireEvent.click(screen.getByRole("button", { name: "Usuń osierocone nadpisanie gone-node/label" }));
    expect(rev(api)).toBe(r0 + 1);
    expect(node(api, "card-2").overrides).toEqual({ "two-b1/label": "ok" });
    expect(screen.queryByTestId("nested-orphaned")).toBeNull();
  });
});
