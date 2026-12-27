import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { canonicalJson, resolveInstanceSlots, validateStrict, type Node } from "@layouthero/core";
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

describe("a layer added to a slot", () => {
  const padding = { top: 0, right: 0, bottom: 0, left: 0 };
  /** What Add puts into the slot of a card whose content stands in this layout, with this width. */
  const added = (kind: "text" | "frame", layout: Node["layout"], width: Node["size_mode"][0], placed: Node["size_mode"][0] = "fixed"): Node => {
    const doc = makeDsDoc();
    const root = doc.components.find((c) => c.id.value === "comp-card")!.nodes.find((n) => n.id.value === "card-root")!;
    root.layout = layout;
    root.size_mode = [width, root.size_mode[1]];
    const card = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!;
    card.size_mode = [placed, card.size_mode[1]];
    const api = createApi(doc);
    const shown = mount(api, "inst-card-1");
    const panel = within(screen.getByTestId("instance-slots"));
    fireEvent.change(panel.getByLabelText("Typ treści slotu content"), { target: { value: `kind:${kind}` } });
    fireEvent.click(panel.getByRole("button", { name: "Dodaj do slotu content" }));
    expect(api.errors).toEqual([]);
    const [id] = slotsOf(api).fill_node_ids;
    shown.unmount();
    return api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id!.value)!;
  };

  it("a text takes the width of its words, so that it squeezes nothing beside it", () => {
    expect(added("text", { kind: "row", gap: 8, padding, align: "start" }, "hug").size_mode).toEqual(["hug", "hug"]);
    expect(added("text", { kind: "row", gap: 8, padding, align: "start" }, "fixed").size_mode).toEqual(["hug", "hug"]);
    expect(added("text", { kind: "none" }, "fixed").size_mode).toEqual(["hug", "hug"]);
  });

  it("a text fills the width of a column that has one of its own, and is as high as its lines", () => {
    const column: Node["layout"] = { kind: "column", gap: 8, padding, align: "start" };
    expect(added("text", column, "fixed").size_mode).toEqual(["fill", "hug"]);
    expect(added("text", column, "hug", "fill").size_mode).toEqual(["fill", "hug"]);
    expect(added("text", column, "hug").size_mode).toEqual(["hug", "hug"]);
  });

  it("is named by its kind in the language of the interface", () => {
    expect(added("frame", { kind: "none" }, "fixed").name).toBe("Treść slotu (ramka)");
  });
});
