// paint.opacity.1 in the inspector: the opacity of one layer, several layers and an instance.
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toJson, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const layer = (id: string, opacity?: number): Node => ({ ...makeNode(id, "rect", null), ...(opacity === undefined ? {} : { opacity }) });
const page = (...nodes: Node[]) => makeDsDoc({ components: [], nodes });

function mount(document: Document, selection: string[]) {
  const api = createApi(document);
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
  const node = (id: string) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
  return { api, node, revision: () => api.store.getDocument().manifest.revision };
}
const field = () => screen.getByLabelText("Krycie warstwy (%)");

describe("opacity of a layer", () => {
  it("is set in per cent with the keyboard, one undo step each, and 100 takes the field away", async () => {
    const user = userEvent.setup();
    const { api, node, revision } = mount(page(layer("a")), ["a"]);
    const before = toJson(api.store.getDocument());
    expect(field()).toHaveValue("100");
    field().focus();
    await user.keyboard("{Control>}a{/Control}35{Enter}");
    expect(node("a").opacity).toBe(0.35);
    await user.keyboard("{ArrowDown}");
    expect(node("a").opacity).toBe(0.34);
    await user.keyboard("{Control>}a{/Control}100{Enter}");
    expect(node("a")).not.toHaveProperty("opacity");
    expect(revision()).toBe(4);
    for (let i = 0; i < 3; i += 1) expect(api.store.undo().ok).toBe(true);
    expect(toJson(api.store.getDocument())).not.toMatch(/opacity/);
    expect(before).not.toMatch(/opacity/);
  });

  it("refuses a value outside 0 to 100 and changes nothing", async () => {
    const user = userEvent.setup();
    const { revision } = mount(page(layer("a")), ["a"]);
    await user.clear(field());
    await user.type(field(), "140{Enter}");
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(revision()).toBe(1);
  });

  it("shows mixed layers as mixed, steps each from its own value in one step and sets all at once", async () => {
    const user = userEvent.setup();
    const { api, node, revision } = mount(page(layer("a", 0.5), layer("b")), ["a", "b"]);
    expect(field()).toHaveValue("");
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyUp(field(), { key: "ArrowDown" });
    expect([node("a").opacity, node("b").opacity]).toEqual([0.49, 0.99]);
    expect(revision()).toBe(2);
    await user.type(field(), "20{Enter}");
    expect([node("a").opacity, node("b").opacity]).toEqual([0.2, 0.2]);
    expect(revision()).toBe(3);
    expect(api.store.undo().ok).toBe(true);
    expect([node("a").opacity, node("b").opacity]).toEqual([0.49, 0.99]);
  });

  it("is the instance's own field on an instance", async () => {
    const user = userEvent.setup();
    const { node } = mount(makeDsDoc(), ["inst-btn-1"]);
    await user.clear(field());
    await user.type(field(), "50{Enter}");
    expect(node("inst-btn-1").opacity).toBe(0.5);
  });
});
