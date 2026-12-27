// 0.3.6: "Push to component" — the preview shows the values, the numbers and what stays.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { createLibraryRelease, parseId, type Component, type Document, type Node } from "@layouthero/core";
import { PushOverridesDialog } from "./PushOverridesDialog.tsx";
import { InstanceLookPanel } from "./InstanceLookPanel.tsx";

const layer = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...extra,
});

function makeDocument(): { document: Document; component: Component; instance: Node } {
  const component: Component = {
    id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
    nodes: [
      layer("card-root", "frame", null, { children: [parseId("box")] }),
      layer("box", "rect", "card-root"),
    ],
    overrides_whitelist: ["box.paint"],
  };
  const instance = layer("use", "instance", null, {
    component_ref: parseId("card"),
    overrides: { "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 }, "ghost.paint": { kind: "solid", r: 200, g: 30, b: 30, a: 255 } },
  });
  const other = layer("use-2", "instance", null, { component_ref: parseId("card") });
  const own = layer("use-3", "instance", null, { component_ref: parseId("card"), overrides: { "box.paint": { kind: "solid", r: 1, g: 2, b: 3, a: 255 } } });
  const document: Document = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId("use"), parseId("use-2"), parseId("use-3")], nodes: [instance, other, own] }],
    },
    tokens: [], components: [component],
  };
  return { document, component, instance };
}

describe("PushOverridesDialog", () => {
  it("shows the values in words, the numbers, and what stays and why", () => {
    const { document } = makeDocument();
    render(<PushOverridesDialog document={document} instanceId="use" onClose={vi.fn()} onPush={vi.fn()} />);
    expect(screen.getByTestId("inst-push-values").textContent).toContain("Kolor warstwy box");
    expect(screen.getByTestId("inst-push-changes").textContent).toBe("Zmieni się 1 inna instancja.");
    expect(screen.getByTestId("inst-push-changes").textContent).toContain("1");
    expect(screen.getByTestId("inst-push-keeps-own").textContent).toContain("1");
    expect(screen.getByTestId("inst-push-kept").textContent).toContain("Kolor");
    expect(screen.getByTestId("inst-push-kept").textContent).not.toContain("ghost.paint");
    expect(screen.getByTestId("inst-push-kept").textContent).toContain("Komponent nie ma już tej warstwy.");
  });

  it("pushes with confirm, and the section button pushes only its own keys", () => {
    const { document, component, instance } = makeDocument();
    const onPushSection = vi.fn();
    render(
      <InstanceLookPanel
        document={document}
        component={component}
        node={instance}
        disabled={false}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        onError={vi.fn()}
        onPushSection={onPushSection}
      />,
    );
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^box/ }));
    fireEvent.click(screen.getByTestId("inst-push-section-surface"));
    expect(onPushSection).toHaveBeenCalledWith(["box.paint"]);
  });

  it("a pinned library is a reason in words and no push", () => {
    const { document } = makeDocument();
    document.library = { pin: "1.0.0", releases: [createLibraryRelease("1.0.0", document.components, null)] };
    render(<PushOverridesDialog document={document} instanceId="use" onClose={vi.fn()} onPush={vi.fn()} />);
    expect(screen.getByTestId("inst-push-refusal")).toBeTruthy();
    expect(screen.queryByTestId("inst-push-confirm")).toBeNull();
  });

  it("a refusal names the component and its button says Close", () => {
    const { document } = makeDocument();
    document.library = { pin: "1.0.0", releases: [createLibraryRelease("1.0.0", document.components, null)] };
    render(<PushOverridesDialog document={document} instanceId="use" onClose={vi.fn()} onPush={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toContain("Card");
    expect(screen.getByRole("button", { name: "Zamknij" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Anuluj" })).toBeNull();
  });

  it("a nothing-to-push refusal also names the component", () => {
    const { document, instance } = makeDocument();
    instance.overrides = {};
    render(<PushOverridesDialog document={document} instanceId="use" onClose={vi.fn()} onPush={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toContain("Card");
    expect(screen.getByRole("button", { name: "Zamknij" })).toBeTruthy();
  });

  it("a not-found refusal uses a title without a name", () => {
    const { document } = makeDocument();
    render(<PushOverridesDialog document={document} instanceId="missing" onClose={vi.fn()} onPush={vi.fn()} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Przekaż");
    expect(screen.getByRole("button", { name: "Zamknij" })).toBeTruthy();
  });
});
