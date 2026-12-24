import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson, parseId } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode, buttonComponent, linkComponent, cardComponent } from "./dsUi.fixture.tsx";

function mount(api: ReturnType<typeof createApi>, instanceId: string) {
  return render(
    <StoreHarness api={api}>
      {(p) => {
        const node = p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === instanceId)!;
        return (
          <ComponentInstanceInspector
            document={p.document}
            pageId="page-1"
            node={node}
            disabled={false}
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

const btnInstance = (overrides: Record<string, unknown>) =>
  makeNode("inst-btn-swap", "instance", null, {
    name: "Swap me",
    paint: { kind: "none" },
    component_ref: parseId("comp-btn"),
    variant: { tone: "secondary", state: "default" },
    overrides,
  });

const get = (api: ReturnType<typeof createApi>, id: string) =>
  api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;

describe("DS08 UI: zamiana instancji", () => {
  it("zamienia zgodną instancję bez potwierdzenia, zachowuje podpis i wariant; undo/redo", () => {
    const api = createApi(makeDsDoc({ nodes: [btnInstance({ label: "Open docs" })] }));
    mount(api, "inst-btn-swap");
    const panel = within(screen.getByTestId("instance-swap"));
    fireEvent.change(panel.getByLabelText("Zamień na"), { target: { value: "comp-link" } });
    expect(screen.getByTestId("swap-diff")).toHaveTextContent("Komponent: Button → Link");
    expect(screen.queryByTestId("swap-mismatches")).not.toBeInTheDocument();

    fireEvent.click(panel.getByRole("button", { name: "Zamień instancję" }));
    const node = get(api, "inst-btn-swap");
    expect(node.kind).toBe("instance");
    expect(node.component_ref?.value).toBe("comp-link");
    expect(node.overrides).toEqual({ label: "Open docs" });
    expect(node.variant).toEqual({ tone: "secondary", state: "default" });

    api.store.undo();
    expect(get(api, "inst-btn-swap").component_ref?.value).toBe("comp-btn");
    api.store.redo();
    expect(get(api, "inst-btn-swap").component_ref?.value).toBe("comp-link");
    expect(api.errors).toEqual([]);
  });

  it("niezgodny stan wymaga potwierdzenia; Anuluj i brak kliknięcia nie zmieniają dokumentu", () => {
    const api = createApi(makeDsDoc({ nodes: [btnInstance({ label: "Open docs", showIcon: false })] }));
    mount(api, "inst-btn-swap");
    const panel = within(screen.getByTestId("instance-swap"));
    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;

    fireEvent.change(panel.getByLabelText("Zamień na"), { target: { value: "comp-link" } });
    expect(screen.getByTestId("swap-mismatches")).toHaveTextContent("override.showIcon");

    fireEvent.click(panel.getByRole("button", { name: "Zamień instancję…" }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByRole("button", { name: "Potwierdź zamianę i odrzuć niezgodne" })).toHaveFocus();
    expect(canonicalJson(api.store.getDocument())).toBe(before);

    fireEvent.click(dialog.getByRole("button", { name: "Anuluj" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);
    expect(get(api, "inst-btn-swap").component_ref?.value).toBe("comp-btn");

    fireEvent.click(panel.getByRole("button", { name: "Zamień instancję…" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Potwierdź zamianę i odrzuć niezgodne" }));
    const node = get(api, "inst-btn-swap");
    expect(node.component_ref?.value).toBe("comp-link");
    expect(node.overrides).toEqual({ label: "Open docs" });
    expect(api.errors).toEqual([]);
  });

  it("odrzucona przez rdzeń zamiana instancji z treścią slotu na komponent bez slotu nie zmienia dokumentu", () => {
    const card = makeNode("inst-card-swap", "instance", null, {
      name: "Card swap",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
      children: [parseId("slot-fill")],
    });
    const fill = makeNode("slot-fill", "frame", "inst-card-swap", { name: "Fill" });
    const doc = makeDsDoc({ components: [buttonComponent(), linkComponent(), cardComponent()], nodes: [card, fill] });
    const api = createApi(doc);
    mount(api, "inst-card-swap");
    const before = canonicalJson(api.store.getDocument());
    const panel = within(screen.getByTestId("instance-swap"));
    fireEvent.change(panel.getByLabelText("Zamień na"), { target: { value: "comp-link" } });
    fireEvent.click(panel.getByRole("button", { name: /Zamień instancję/ }));
    const dialog = screen.queryByRole("alertdialog");
    if (dialog) fireEvent.click(within(dialog).getByRole("button", { name: "Potwierdź zamianę i odrzuć niezgodne" }));
    expect(api.errors.length).toBeGreaterThan(0);
    expect(api.errors.join(" ")).toMatch(/slot/i);
    expect(canonicalJson(api.store.getDocument())).toBe(before);
  });
});
