// Stage 3: DS11 (library versions, diff, pin) and DS15 (code consistency) driven from the UI.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { parseId } from "@layouthero/core";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { StoreHarness, buttonComponent, createApi, instanceOf, makeDsDoc } from "./dsUi.fixture.tsx";

function mount() {
  const doc = makeDsDoc({
    components: [buttonComponent()],
    nodes: [
      instanceOf("inst-a", "comp-btn", { name: "Primary CTA", variant: { tone: "primary", state: "default" } }),
      instanceOf("inst-b", "comp-btn", { name: "Secondary CTA", variant: { tone: "secondary", state: "default" } }),
    ],
  });
  const api = createApi(doc);
  const selections: string[][] = [];
  let command: ((b: Parameters<typeof api.store.applyBatch>[0]) => unknown) | null = null;
  render(
    <StoreHarness api={api}>
      {(p) => (
        command = p.onCommand,
        <LibraryPanel
          document={p.document}
          pageId="page-1"
          selection={[]}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onSelectionChange={(ids) => void selections.push(ids)}
        />
      )}
    </StoreHarness>,
  );
  fireEvent.change(screen.getByTestId("library-section"), { target: { value: "versions" } });
  return {
    api,
    selections,
    /** Edit the document the way any other panel would: through the harness command path. */
    edit: (operations: Parameters<typeof api.store.applyBatch>[0]["operations"]) =>
      act(() => void command!({ expected_revision: api.store.getDocument().manifest.revision, operations })),
  };
}

const rev = (api: ReturnType<typeof createApi>) => api.store.getDocument().manifest.revision;
const publish = (version: string) => {
  fireEvent.change(screen.getByLabelText("Numer nowej wersji"), { target: { value: version } });
  fireEvent.click(screen.getByRole("button", { name: "Opublikuj wersję" }));
};

describe("DS11 UI: publish, diff and pin library versions", () => {
  it("publishes v1 in one revision; the same version again is refused; undo removes it", () => {
    const { api } = mount();
    const r0 = rev(api);
    publish("v1");
    expect(rev(api)).toBe(r0 + 1);
    expect(api.store.getDocument().library?.releases.map((r) => r.version)).toEqual(["v1"]);
    expect(within(screen.getByTestId("release-list")).getByText("v1")).toBeInTheDocument();

    publish("v1");
    expect(rev(api)).toBe(r0 + 1);
    expect(screen.getByRole("alert")).toBeInTheDocument();

    api.store.undo();
    expect(api.store.getDocument().library?.releases ?? []).toEqual([]);
  });

  it("an invalid version number is refused without a revision", () => {
    const { api } = mount();
    const r0 = rev(api);
    publish("wersja 1!");
    expect(rev(api)).toBe(r0);
    expect(screen.getByRole("alert")).toHaveTextContent("Numer wersji:");
  });

  it("shows what changed since the last release, then v1 -> v2, with affected instance counts", () => {
    const { edit } = mount();
    publish("v1");
    expect(screen.getByTestId("release-diff-empty")).toBeInTheDocument(); // live == v1

    // a look-only change shows as such...
    edit([
      {
        kind: "UpdateComponent",
        id: parseId("comp-btn"),
        patch: { node_patches: [{ id: parseId("btn-root"), patch: { paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } } }] },
      },
    ]);
    let rows = within(screen.getByTestId("release-diff")).getAllByTestId("release-diff-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveAttribute("data-change", "content_changed");

    // ...and a new variant value is a contract change that names the affected instances.
    edit([
      {
        kind: "UpdateComponent",
        id: parseId("comp-btn"),
        patch: {
          variant_axes: [
            { name: "tone", values: ["primary", "secondary", "danger"], default_value: "primary" },
            { name: "state", values: ["default", "disabled"], default_value: "default" },
          ],
        },
      },
    ]);
    rows = within(screen.getByTestId("release-diff")).getAllByTestId("release-diff-row");
    expect(rows[0]).toHaveAttribute("data-change", "contract_changed");
    expect(rows[0]).toHaveTextContent("Button");
    expect(rows[0]).toHaveTextContent("instancji w dokumencie: 2");

    publish("v2");
    fireEvent.change(screen.getByLabelText("Od wersji"), { target: { value: "v1" } });
    fireEvent.change(screen.getByLabelText("Do"), { target: { value: "v2" } });
    rows = within(screen.getByTestId("release-diff")).getAllByTestId("release-diff-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveAttribute("data-change", "contract_changed");
    fireEvent.change(screen.getByLabelText("Od wersji"), { target: { value: "v2" } });
    expect(screen.getByTestId("release-diff-empty")).toBeInTheDocument(); // v2 -> v2
  });

  it("pins and unpins a release as one revision each; the state names the reproduced version", () => {
    const { api } = mount();
    publish("v1");
    const r0 = rev(api);
    fireEvent.click(screen.getByRole("button", { name: "Przypnij wersję v1" }));
    expect(rev(api)).toBe(r0 + 1);
    expect(api.store.getDocument().library?.pin).toBe("v1");
    expect(screen.getByTestId("release-pin-state")).toHaveTextContent("Instancje pokazują wersję v1 (komponentów: 1");
    fireEvent.click(screen.getByRole("button", { name: "Zdejmij przypięcie" }));
    expect(rev(api)).toBe(r0 + 2);
    expect(api.store.getDocument().library?.pin ?? null).toBeNull();
    api.store.undo();
    expect(api.store.getDocument().library?.pin).toBe("v1");
  });
});

describe("DS15 UI: consistency with a code contract", () => {
  const contract = (variants: Array<Record<string, string>>) =>
    JSON.stringify([{ component_id: "comp-btn", variants, properties: [{ name: "label", type: "text" }] }]);
  const paste = (text: string) =>
    fireEvent.change(screen.getByLabelText("Kontrakt kodu (JSON)"), { target: { value: text } });

  it("requires a published release before comparing", () => {
    const { api } = mount();
    const r0 = rev(api);
    paste(contract([{ tone: "primary", state: "default" }]));
    expect(screen.getByTestId("code-consistency-blocked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Zapisz wynik porównania" })).toBeDisabled();
    expect(rev(api)).toBe(r0);
  });

  it("previews the missing variant and its instances, saves in one revision, can select an instance, undo", () => {
    const { api, selections } = mount();
    publish("v1");
    paste(contract([{ tone: "primary", state: "default" }]));
    const preview = screen.getByTestId("code-consistency-preview");
    expect(preview).toHaveTextContent("brak w kodzie wariantów: tone=secondary, state=default");
    expect(within(preview).getByTestId("code-consistency-instance")).toHaveTextContent("Secondary CTA");
    expect(api.store.getDocument().library?.code_consistency ?? null).toBeNull(); // preview wrote nothing

    const r0 = rev(api);
    fireEvent.click(screen.getByRole("button", { name: "Zapisz wynik porównania" }));
    expect(rev(api)).toBe(r0 + 1);
    expect(screen.getByTestId("code-consistency-state")).toHaveAttribute("data-verified", "true");
    const stored = screen.getByTestId("code-consistency-stored");
    fireEvent.click(within(stored).getByRole("button", { name: "Zaznacz Secondary CTA" }));
    expect(selections.at(-1)).toEqual(["inst-b"]);

    api.store.undo();
    expect(api.store.getDocument().library?.code_consistency ?? null).toBeNull();
  });

  it("an unreadable repository is saved as 'not verified' ('brak weryfikacji') and keeps the previous mapping", () => {
    const { api } = mount();
    publish("v1");
    paste(contract([{ tone: "primary", state: "default" }]));
    fireEvent.click(screen.getByRole("button", { name: "Zapisz wynik porównania" }));
    fireEvent.click(screen.getByRole("button", { name: "Zapisz: repozytorium niedostępne" }));
    expect(screen.getByTestId("code-consistency-state")).toHaveAttribute("data-verified", "false");
    expect(screen.getByTestId("code-consistency-state")).toHaveTextContent("Brak weryfikacji");
    expect(screen.getByTestId("code-consistency-stored")).toHaveTextContent("tone=secondary, state=default");
    expect(api.store.getDocument().library?.code_consistency?.last_mapping).not.toBeNull();
  });

  it("a malformed contract lists every problem and cannot be saved", () => {
    const { api } = mount();
    publish("v1");
    const r0 = rev(api);
    paste(JSON.stringify([{ component_id: "", variants: [] }, { component_id: "x", variants: [{ tone: 1 }] }]));
    expect(within(screen.getByTestId("code-contract-errors")).getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("button", { name: "Zapisz wynik porównania" })).toBeDisabled();
    paste("{oops");
    expect(screen.getByTestId("code-contract-errors")).toHaveTextContent("To nie jest poprawny JSON.");
    expect(rev(api)).toBe(r0);
  });
});
