import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { PINNED_FONT_ID, canonicalJson, findLibraryDuplicates, parseId, type Component } from "@layouthero/core";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode, plainComponent } from "./dsUi.fixture.tsx";

function card(id: string, name: string, text: string, extra: Partial<Component> = {}): Component {
  return plainComponent(
    id,
    name,
    [
      makeNode(`${id}-root`, "frame", null, { children: [parseId(`${id}-text`)] }),
      makeNode(`${id}-text`, "text", `${id}-root`, {
        text: { characters: text, font_size: 14, font_id: PINNED_FONT_ID },
      }),
    ],
    `${id}-root`,
    extra,
  );
}

const inst = (id: string, comp: string) =>
  makeNode(id, "instance", null, { name: id, paint: { kind: "none" }, component_ref: parseId(comp) });

function mount(api: ReturnType<typeof createApi>, reports: Array<{ m: string; err: boolean }>) {
  return render(
    <StoreHarness api={api}>
      {(p) => (
        <ComponentLibrarySection
          document={p.document}
          pageId="page-1"
          selectedNode={null}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          report={(m, err) => void reports.push({ m, err })}
        />
      )}
    </StoreHarness>,
  );
}

const comp = (api: ReturnType<typeof createApi>, id: string) =>
  api.store.getDocument().components.find((c) => c.id.value === id);
const node = (api: ReturnType<typeof createApi>, id: string) =>
  api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;

describe("DS10 UI: library duplicates", () => {
  it("merges an identical duplicate after confirmation (instances moved), undo restores", () => {
    const api = createApi(
      makeDsDoc({
        components: [card("card-a", "Card A", "Hello"), card("card-b", "Card B", "Hello")],
        nodes: [inst("inst-a", "card-a"), inst("inst-b", "card-b")],
      }),
    );
    const reports: Array<{ m: string; err: boolean }> = [];
    mount(api, reports);
    expect(findLibraryDuplicates(api.store.getDocument()).hits).toHaveLength(1);
    const panel = within(screen.getByTestId("library-duplicates"));

    fireEvent.click(panel.getByRole("button", { name: "Scal Card B do Card A…" }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByRole("button", { name: "Potwierdź scalenie" })).toHaveFocus();
    expect(comp(api, "card-b")).toBeDefined(); // nothing before confirmation

    fireEvent.click(dialog.getByRole("button", { name: "Potwierdź scalenie" }));
    expect(comp(api, "card-b")).toBeUndefined();
    expect(comp(api, "card-a")).toBeDefined();
    expect(node(api, "inst-b").component_ref?.value).toBe("card-a");
    expect(node(api, "inst-b").kind).toBe("instance");
    expect(screen.queryByTestId("library-duplicates")).not.toBeInTheDocument();
    expect(reports.at(-1)).toMatchObject({ err: false });

    api.store.undo();
    expect(comp(api, "card-b")).toBeDefined();
    expect(node(api, "inst-b").component_ref?.value).toBe("card-b");
  });

  it("Cancel does not change the document; another contract blocks the merge; similar names are not merged", () => {
    const api = createApi(
      makeDsDoc({
        components: [
          card("card-a", "Card A", "Hello"),
          card("card-c", "Card C", "Hello", {
            properties: [{ name: "elevated", type: "boolean", default: false }],
          }),
          card("card-name", "Card 2", "Inny tekst"),
          card("card-other", "Card kopia", "Jeszcze inny"),
        ],
        nodes: [inst("inst-a", "card-a"), inst("inst-c", "card-c")],
      }),
    );
    const reports: Array<{ m: string; err: boolean }> = [];
    mount(api, reports);
    const panel = within(screen.getByTestId("library-duplicates"));
    const before = canonicalJson(api.store.getDocument());
    const revision = api.store.getDocument().manifest.revision;

    // the contract differs (on a tie the core picks the pattern) -> the button is disabled, with an explanation
    const mergeC = panel.getByRole("button", { name: /^Scal Card (A|C) do Card (A|C)…$/ });
    expect(mergeC).toBeDisabled();
    expect(panel.getByTestId("merge-blocked")).toHaveTextContent("Kontrakt właściwości różni się");
    // What is different is said in words, without the message and the hashes of the core.
    expect(panel.getByTestId("duplicate-group")).toHaveTextContent("Te komponenty wyglądają tak samo, ale mają inne właściwości.");
    expect(panel.getByTestId("duplicate-group")).not.toHaveTextContent(/visual subtree|[0-9a-f]{16}/);
    fireEvent.click(mergeC);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // similar names without a matching subtree: only a note, no merge button
    expect(panel.getByTestId("rejected-name-matches")).toHaveTextContent("Card 2 ↔ Card kopia");
    expect(panel.queryByRole("button", { name: /Card 2/ })).not.toBeInTheDocument();

    expect(canonicalJson(api.store.getDocument())).toBe(before);
    expect(api.store.getDocument().manifest.revision).toBe(revision);
  });

  it("Cancel in the confirmation window leaves the document unchanged", () => {
    const api = createApi(
      makeDsDoc({
        components: [card("card-a", "Card A", "Hello"), card("card-b", "Card B", "Hello")],
        nodes: [inst("inst-b", "card-b")],
      }),
    );
    mount(api, []);
    const before = canonicalJson(api.store.getDocument());
    fireEvent.click(screen.getByRole("button", { name: "Scal Card B do Card A…" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Anuluj" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(canonicalJson(api.store.getDocument())).toBe(before);
  });

  it("the merge is blocked while the duplicate is nested in another component", () => {
    const wrapper = plainComponent(
      "comp-wrap",
      "Wrapper",
      [
        makeNode("wrap-root", "frame", null, { children: [parseId("wrap-inner")] }),
        makeNode("wrap-inner", "instance", "wrap-root", { paint: { kind: "none" }, component_ref: parseId("card-b") }),
      ],
      "wrap-root",
    );
    const api = createApi(
      makeDsDoc({
        components: [card("card-a", "Card A", "Hello"), card("card-b", "Card B", "Hello"), wrapper],
        nodes: [inst("inst-b", "card-b")],
      }),
    );
    mount(api, []);
    const btn = screen.getByRole("button", { name: "Scal Card B do Card A…" });
    expect(btn).toBeDisabled();
    expect(screen.getByTestId("merge-blocked")).toHaveTextContent("Używany przez komponenty: Wrapper");
  });
});
