import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson, resolveInstanceSlots, validateStrict } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeDsDoc } from "./dsUi.fixture.tsx";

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

const slotsOf = (api: ReturnType<typeof createApi>) => {
  const d = api.store.getDocument();
  const n = d.manifest.pages[0]!.nodes.find((x) => x.id.value === "inst-card-1")!;
  return resolveInstanceSlots(d, n).slots[0]!;
};

describe("DS06 UI: content slots", () => {
  it("fills a slot, removes the content and restores the example (with undo)", () => {
    const api = createApi(makeDsDoc());
    mount(api, "inst-card-1");
    const panel = within(screen.getByTestId("instance-slots"));
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("treść zastępcza (przykład)");
    expect(slotsOf(api).using_fallback).toBe(true);

    fireEvent.change(panel.getByLabelText("Typ treści slotu content"), { target: { value: "kind:frame" } });
    fireEvent.click(panel.getByRole("button", { name: "Dodaj do slotu content" }));
    expect(slotsOf(api).using_fallback).toBe(false);
    expect(slotsOf(api).fill_node_ids).toHaveLength(1);
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("własna treść (1)");
    expect(validateStrict(api.store.getDocument()).ok).toBe(true);

    fireEvent.change(panel.getByLabelText("Typ treści slotu content"), { target: { value: "comp:comp-btn" } });
    fireEvent.click(panel.getByRole("button", { name: "Dodaj do slotu content" }));
    expect(slotsOf(api).fill_node_ids).toHaveLength(2);

    fireEvent.click(panel.getByRole("button", { name: "Przywróć przykład slotu content" }));
    expect(slotsOf(api).using_fallback).toBe(true);
    expect(slotsOf(api).fill_node_ids).toHaveLength(0);
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("treść zastępcza (przykład)");

    api.store.undo();
    expect(slotsOf(api).fill_node_ids).toHaveLength(2);
    expect(api.errors).toEqual([]);
  });

  it("the slot limit blocks a third item; kinds that are not allowed are not offered; the document stays", () => {
    const api = createApi(makeDsDoc());
    mount(api, "inst-card-1");
    const panel = within(screen.getByTestId("instance-slots"));
    const select = panel.getByLabelText("Typ treści slotu content") as HTMLSelectElement;
    const values = [...select.options].map((o) => o.value);
    expect(values).toContain("kind:frame");
    expect(values).toContain("kind:text");
    expect(values).toContain("comp:comp-btn");
    expect(values).not.toContain("kind:image");
    expect(values).not.toContain("comp:comp-link"); // outside allowed_components
    expect(values).not.toContain("comp:comp-card");

    fireEvent.click(panel.getByRole("button", { name: "Dodaj do slotu content" }));
    fireEvent.click(panel.getByRole("button", { name: "Dodaj do slotu content" }));
    expect(slotsOf(api).fill_node_ids).toHaveLength(2);

    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;
    const add = panel.getByRole("button", { name: "Dodaj do slotu content" });
    expect(add).toBeDisabled();
    fireEvent.click(add);
    expect(panel.getByText(/Limit slotu osiągnięty \(2\)/)).toBeInTheDocument();
    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);
  });
});
