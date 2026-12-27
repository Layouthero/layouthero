import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson, resolveInstance } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode, buttonComponent, linkComponent, cardComponent } from "./dsUi.fixture.tsx";
import { parseId } from "@layouthero/core";

function mount(api: ReturnType<typeof createApi>, instanceId: string, disabled = false) {
  return render(
    <StoreHarness api={api}>
      {(p) => {
        const node = p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === instanceId)!;
        return (
          <ComponentInstanceInspector
            document={p.document}
            pageId="page-1"
            node={node}
            disabled={disabled}
            onCommand={p.onCommand}
            onPreview={p.onPreview}
            onError={p.onError}
            onInfo={p.onInfo}
          />
        );
      }}
    </StoreHarness>,
  );
}

const inst = (api: ReturnType<typeof createApi>, id: string) =>
  api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;

describe("DS05 UI: instance properties", () => {
  it("edits boolean/text/select through SetOverride, resets and undoes", () => {
    const api = createApi(makeDsDoc());
    mount(api, "inst-btn-1");
    const group = within(screen.getByTestId("instance-properties"));

    fireEvent.click(group.getByLabelText(/showIcon/));
    // A text is committed when the field is left, so that typing is one step.
    fireEvent.change(group.getByLabelText(/^label/), { target: { value: "Send invoice" } });
    fireEvent.blur(group.getByLabelText(/^label/));
    fireEvent.change(group.getByLabelText(/^tone/), { target: { value: "secondary" } });

    let node = inst(api, "inst-btn-1");
    expect(node.kind).toBe("instance");
    expect(node.component_ref?.value).toBe("comp-btn");
    expect(node.overrides).toMatchObject({ showIcon: false, label: "Send invoice", tone: "secondary" });
    const resolved = resolveInstance(api.store.getDocument(), node, "light");
    expect(resolved.property_values).toEqual({ showIcon: false, label: "Send invoice", tone: "secondary" });
    expect(group.getByLabelText(/showIcon/)).not.toBeChecked();
    expect(group.getByLabelText(/^label/)).toHaveValue("Send invoice");

    // reset one property -> back to default, others stay
    fireEvent.click(group.getByRole("button", { name: "Resetuj właściwość label" }));
    node = inst(api, "inst-btn-1");
    expect(node.overrides).not.toHaveProperty("label");
    expect(node.overrides).toHaveProperty("showIcon", false);
    expect(group.getByLabelText(/^label/)).toHaveValue("Continue");

    // undo restores the previously overridden label
    api.store.undo();
    expect(inst(api, "inst-btn-1").overrides).toHaveProperty("label", "Send invoice");
    expect(api.errors).toEqual([]);
  });

  it("a refused change (locked instance) leaves the document and shows an error", () => {
    const doc = makeDsDoc({
      components: [buttonComponent(), linkComponent(), cardComponent()],
      nodes: [
        makeNode("inst-btn-1", "instance", null, {
          name: "Primary CTA",
          paint: { kind: "none" },
          component_ref: parseId("comp-btn"),
          locked: true,
        }),
      ],
    });
    const api = createApi(doc);
    mount(api, "inst-btn-1");
    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;
    const field = within(screen.getByTestId("instance-properties")).getByLabelText(/^label/);
    fireEvent.change(field, { target: { value: "Zablokowane" } });
    fireEvent.blur(field);
    expect(api.errors.length).toBe(1);
    expect(field).toHaveValue("Continue");
    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);
  });

  it("counts among the other changes only what no property holds", () => {
    const button = { ...buttonComponent(), overrides_whitelist: ["btn-label.text.characters"] };
    const api = createApi(
      makeDsDoc({
        components: [button, linkComponent(), cardComponent()],
        nodes: [
          makeNode("inst-btn-1", "instance", null, {
            name: "Primary CTA",
            paint: { kind: "none" },
            component_ref: parseId("comp-btn"),
            overrides: { "btn-label.text.characters": "Send", tone: "secondary" },
          }),
        ],
      }),
    );
    mount(api, "inst-btn-1");
    // `tone` is a property; the direct text wins over the property `label`, so it stays in sight.
    expect(screen.getByTestId("instance-other-changes")).toHaveTextContent("Inne zmiany (1)");
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Label/ }));
    expect((within(screen.getByTestId("instance-look")).getByLabelText("Tekst") as HTMLInputElement).value).toBe("Send");
  });

  it("disabled mode blocks the property controls", () => {
    const api = createApi(makeDsDoc());
    mount(api, "inst-btn-1", true);
    const group = within(screen.getByTestId("instance-properties"));
    expect(group.getByLabelText(/showIcon/)).toBeDisabled();
    expect(group.getByLabelText(/^label/)).toBeDisabled();
    expect(group.getByLabelText(/^tone/)).toBeDisabled();
  });
});
