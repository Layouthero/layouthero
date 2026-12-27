// 0.3.6 part 6: "Nested instances" speaks of names, not IDs, and lists only parts with properties.
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { parseId, type Component, type Document } from "@layouthero/core";
import { InstanceNestedPanel } from "./InstanceNestedPanel.tsx";
import { buttonComponent, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

function plainComponent(): Component {
  return {
    id: parseId("comp-plain"),
    name: "Plain",
    root_node_id: parseId("plain-root"),
    nodes: [makeNode("plain-root", "frame", null, { children: [parseId("plain-box")] }), makeNode("plain-box", "rect", "plain-root")],
    overrides_whitelist: [],
  };
}

function outer(): Component {
  return {
    id: parseId("comp-outer"),
    name: "Outer",
    root_node_id: parseId("outer-root"),
    nodes: [
      makeNode("outer-root", "frame", null, { children: [parseId("outer-btn"), parseId("outer-plain")] }),
      makeNode("outer-btn", "instance", "outer-root", { name: "Button", component_ref: parseId("comp-btn") }),
      makeNode("outer-plain", "instance", "outer-root", { name: "Plain", component_ref: parseId("comp-plain") }),
    ],
    overrides_whitelist: [],
  };
}

function mount() {
  const document: Document = makeDsDoc({ components: [buttonComponent(), plainComponent(), outer()] });
  const instance = document.manifest.pages[0]!.nodes[0]!;
  instance.component_ref = parseId("comp-outer");
  const onSet = vi.fn();
  const onReset = vi.fn();
  render(
    <InstanceNestedPanel document={document} component={outer()} node={instance} disabled={false} onSet={onSet} onReset={onReset} />,
  );
  return { onSet, onReset };
}

describe("Nested instances", () => {
  it("names the way by layer names, says what a change touches, and lists only parts with properties", () => {
    mount();
    expect(screen.getByText("Zmienia tylko tę jedną instancję w środku, nie komponent.")).toBeTruthy();
    expect(screen.queryByText(/Ścieżka ID/)).toBeNull();
    expect(screen.queryByText(/tpl-/)).toBeNull();
    const targets = screen.getAllByTestId("nested-target");
    expect(targets).toHaveLength(1);
    expect(within(targets[0]!).getByText("Button")).toBeTruthy();
    expect(within(targets[0]!).queryByText("Plain")).toBeNull();
  });

  it("is not drawn at all when no nested instance has properties", () => {
    const document: Document = makeDsDoc({ components: [plainComponent(), outer()] });
    const instance = document.manifest.pages[0]!.nodes[0]!;
    instance.component_ref = parseId("comp-outer");
    const { container } = render(
      <InstanceNestedPanel document={document} component={{ ...outer(), nodes: outer().nodes.filter((n) => n.id.value !== "outer-btn") }} node={instance} disabled={false} onSet={vi.fn()} onReset={vi.fn()} />,
    );
    expect(container.querySelector('[data-testid="nested-target"]')).toBeNull();
  });
});
