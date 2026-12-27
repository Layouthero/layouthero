// V5-F05: an instance may change what a token sets in its component, by another token too.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { parseId, resolveInstance, type Token } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeDsDoc, buttonComponent } from "./dsUi.fixture.tsx";

const token = (id: string, kind: Token["kind"]["kind"], value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null }) as Token;
const KEY = "btn-label.token_bindings.characters";

function bound() {
  const button = buttonComponent();
  const nodes = button.nodes.map((node) => (node.id.value === "btn-label" ? { ...node, token_bindings: { characters: parseId("say") } } : node));
  const doc = makeDsDoc({ components: [{ ...button, nodes, overrides_whitelist: [KEY], properties: [], variant_axes: [], variants: [] }] });
  doc.manifest.pages[0]!.nodes.splice(1);
  delete doc.manifest.pages[0]!.nodes[0]!.variant;
  doc.manifest.pages[0]!.ordered_root_ids.splice(1);
  doc.tokens = [token("say", "text", "Pay"), token("other", "text", "Send"), token("wide", "number", 200)];
  doc.manifest.required_features = ["tokens.types.1", "tokens.bindings.2"];
  return createApi(doc);
}

describe("an instance of a component with a bound layer", () => {
  it("chooses another token of a fitting kind, and goes back to the one of the component", () => {
    const api = bound();
    const instance = () => api.store.getDocument().manifest.pages[0]!.nodes[0]!;
    const drawn = () => resolveInstance(api.store.getDocument(), instance(), "light").resolved_nodes.find((entry) => entry.template_node_id.value === "btn-label")!.node.text!.characters;
    render(
      <StoreHarness api={api}>
        {(p) => (
          <ComponentInstanceInspector
            document={p.document}
            pageId="page-1"
            node={p.document.manifest.pages[0]!.nodes[0]!}
            disabled={false}
            onCommand={p.onCommand}
            onPreview={p.onPreview}
            onError={p.onError}
            onInfo={p.onInfo}
          />
        )}
      </StoreHarness>,
    );
    expect(drawn()).toBe("Pay");
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Label/ }));
    const select = within(screen.getByTestId("instance-look-leftover")).getByRole("combobox");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Dziedziczony", "say", "other"]);
    expect(screen.getByTestId("instance-look-leftover")).toHaveTextContent("Label — treść tekstu: token");
    fireEvent.change(select, { target: { value: "other" } });
    expect(api.errors).toEqual([]);
    expect(instance().overrides[KEY]).toEqual({ token_id: "other" });
    expect(drawn()).toBe("Send");
    fireEvent.change(select, { target: { value: "" } });
    expect(instance().overrides).not.toHaveProperty(KEY);
    expect(drawn()).toBe("Pay");
  });
});
