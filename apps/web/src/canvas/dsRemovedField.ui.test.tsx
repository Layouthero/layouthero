// M2-04.04: removing a field instances filled locally - the affected list, cancel without loss,
// the difference against a published version, and a rejected recursion.
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parseId, toJson } from "@layouthero/core";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { StoreHarness, buttonComponent, createApi, instanceOf, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

function mount() {
  const nested = buttonComponent();
  // Card holds a nested Button, so the master editor offers to retarget it.
  const card = {
    id: parseId("comp-holder"),
    name: "Holder",
    root_node_id: parseId("holder-root"),
    nodes: [
      makeNode("holder-root", "frame", null, { children: [parseId("holder-btn")] }),
      makeNode("holder-btn", "instance", "holder-root", {
        name: "Nested button",
        paint: { kind: "none" },
        component_ref: parseId("comp-btn"),
      }),
    ],
    overrides_whitelist: [],
  };
  const api = createApi(
    makeDsDoc({
      components: [nested, card],
      nodes: [
        instanceOf("inst-a", "comp-btn", {
          name: "Primary CTA",
          variant: { tone: "secondary", state: "default" },
          overrides: { "btn-label.text.characters": "Kup teraz" },
        }),
        instanceOf("inst-b", "comp-btn", { name: "Plain CTA" }),
      ],
    }),
  );
  let command: ((b: Parameters<typeof api.store.applyBatch>[0]) => unknown) | null = null;
  render(
    <StoreHarness api={api}>
      {(p) => (
        (command = p.onCommand),
        (<LibraryPanel document={p.document} pageId="page-1" selection={[]} onCommand={p.onCommand} onPreview={p.onPreview} />)
      )}
    </StoreHarness>,
  );
  return {
    api,
    edit: (operations: Parameters<typeof api.store.applyBatch>[0]["operations"]) =>
      act(() => void command!({ expected_revision: api.store.getDocument().manifest.revision, operations })),
  };
}

/** The library shows one section at a time, chosen from a list. */
const tab = (name: string) => {
  const list = screen.getByTestId("library-section");
  fireEvent.change(list, { target: { value: within(list).getByRole<HTMLOptionElement>("option", { name }).value } });
};

describe("M2-04.04 removed fields, local values and recursion", () => {
  it("lists the affected instances before removing an axis, and Cancel loses nothing", async () => {
    const { api } = mount();
    tab("Komponenty");
    fireEvent.click(screen.getByRole("button", { name: /^Button/ }));
    const before = toJson(api.store.getDocument());
    const editor = screen.getByTestId("component-variants-editor");
    fireEvent.click(within(editor).getAllByRole("button", { name: "Usuń oś" })[0]!);

    const dialog = screen.getByRole("dialog", { name: "Usunąć oś „tone”?" });
    const list = within(dialog).getByTestId("axis-affected-instances");
    expect(list).toHaveTextContent("Primary CTA w: Main");
    expect(list).not.toHaveTextContent("Plain CTA");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Anuluj" })).toHaveFocus());
    fireEvent.click(within(dialog).getByRole("button", { name: "Anuluj" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(toJson(api.store.getDocument())).toBe(before);
  });

  it("shows the removed field and the instances with a local value in the version difference", () => {
    const { api, edit } = mount();
    tab("Wersje i kod");
    fireEvent.change(screen.getByLabelText("Numer nowej wersji"), { target: { value: "v1" } });
    fireEvent.click(screen.getByRole("button", { name: "Opublikuj wersję" }));
    edit([{ kind: "UpdateComponent", id: parseId("comp-btn"), patch: { overrides_whitelist: ["paint"] } }]);

    const fields = within(screen.getByTestId("release-diff")).getByTestId("release-diff-fields");
    expect(fields).toHaveTextContent("Usunięto: pole edytowalne „btn-label.text.characters”. Instancje z lokalną wartością: 1");
    expect(within(fields).getByTestId("release-diff-instance")).toHaveTextContent("Primary CTA w: Main");
    // Reading the difference changes nothing: the local value is still in the document.
    expect(
      api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-a")!.overrides,
    ).toEqual({ "btn-label.text.characters": "Kup teraz" });
  });

  it("rejects a component nested inside itself without writing", () => {
    const { api } = mount();
    tab("Komponenty");
    fireEvent.click(screen.getByRole("button", { name: /^Holder/ }));
    const before = toJson(api.store.getDocument());
    fireEvent.change(screen.getByLabelText(/Nested button/), { target: { value: "comp-holder" } });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(toJson(api.store.getDocument())).toBe(before);
  });
});

describe("M2-04.04 confirming the removal", () => {
  it("removes the axis after confirmation as one undoable step", () => {
    const { api } = mount();
    tab("Komponenty");
    fireEvent.click(screen.getByRole("button", { name: /^Button/ }));
    const before = toJson(api.store.getDocument());
    fireEvent.click(within(screen.getByTestId("component-variants-editor")).getAllByRole("button", { name: "Usuń oś" })[0]!);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Usuń oś" }));
    const button = api.store.getDocument().components.find((c) => c.id.value === "comp-btn")!;
    expect(button.variant_axes?.map((axis) => axis.name)).toEqual(["state"]);
    expect(api.store.undo().ok).toBe(true);
    const sameButStamp = (json: string) => json.replace(/"(revision|updated_at)":("[^"]*"|\d+),?/g, "");
    expect(sameButStamp(toJson(api.store.getDocument()))).toBe(sameButStamp(before));
  });
});
