import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { componentLayerId, componentLayersFrom, createFollowingStore, DocumentStore } from "@layouthero/core";
import { pageActionDocument } from "../canvas/pageActions.fixture.ts";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { DeletePagesDialog, DuplicatePageDialog, MoveToPageDialog } from "./PageDialogs.tsx";

afterEach(cleanup);

describe("DeletePagesDialog", () => {
  it("says what each page holds and deletes the checked ones in one step", () => {
    const store = new DocumentStore({ document: pageActionDocument() });
    const done = vi.fn();
    render(<DeletePagesDialog open={["p-b"]} document={store.getDocument()} activePageId="p-a" onApply={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} onDone={done} />);
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((box) => box.checked)).toEqual([false, true, false]);
    expect(screen.getByRole("dialog").textContent).toContain("Połączenia: 2");
    fireEvent.click(boxes[2]!);
    fireEvent.click(screen.getByRole("button", { name: "Usuń strony (2)" }));
    expect(store.getDocument().manifest.pages.map((page) => page.name)).toEqual(["Home"]);
    expect(done).toHaveBeenCalledWith("p-a", "Usunięte strony: 2. Cofnięcie przywraca poprzedni stan.");
  });

  it("says that one empty page stays, and does nothing with no page checked", () => {
    const document = pageActionDocument();
    render(<DeletePagesDialog open={[]} document={document} activePageId="p-a" onApply={vi.fn()} onClose={() => {}} onDone={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Usuń strony (0)" }) as HTMLButtonElement).disabled).toBe(true);
    for (const box of screen.getAllByRole("checkbox")) fireEvent.click(box);
    expect(screen.getByRole("status").textContent).toBe("W pliku zostanie jedna pusta strona.");
  });
});

describe("DuplicatePageDialog", () => {
  it("names the links before the copy is made", () => {
    const confirm = vi.fn();
    render(<DuplicatePageDialog broken={["„gone” → „Next”"]} onClose={() => {}} onConfirm={confirm} />);
    expect(screen.getByRole("listitem").textContent).toBe("„gone” → „Next”");
    fireEvent.click(screen.getByRole("button", { name: "Powiel" }));
    expect(confirm).toHaveBeenCalledOnce();
  });
});

// Inside the editor's `main` a window's backdrop does not reach the edges: the page windows belong to the body.
it("the windows that delete and duplicate pages stand in the body of the document", () => {
  const document = pageActionDocument();
  render(<div><DeletePagesDialog open={["p-b"]} document={document} activePageId="p-a" onApply={vi.fn()} onClose={() => {}} onDone={vi.fn()} /></div>);
  expect(screen.getByRole("dialog").parentElement).toBe(window.document.body);
  cleanup();
  render(<div><DuplicatePageDialog broken={["a"]} onClose={() => {}} onConfirm={() => {}} /></div>);
  expect(screen.getByRole("dialog").parentElement).toBe(window.document.body);
});

describe("MoveToPageDialog", () => {
  const open = (ids: string[]) => {
    const store = new DocumentStore({ document: pageActionDocument() });
    const done = vi.fn();
    render(<MoveToPageDialog open={ids} document={store.getDocument()} pageId="p-a" sceneNodes={null} onCommand={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} onDone={done} />);
    return { store, done };
  };

  it("names the links and the section that are lost, and moves after a yes", () => {
    const { store, done } = open(["next"]);
    const said = screen.getByRole("dialog").textContent;
    expect(said).toContain("„Start” → „Next”");
    expect(said).toContain("Opuszcza sekcję: Flow");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "p-c" } });
    fireEvent.click(screen.getByRole("button", { name: "Przenieś i usuń połączenia (1)" }));
    expect(store.getDocument().manifest.pages[2]!.nodes.map((node) => node.name)).toEqual(["Next"]);
    expect(done.mock.calls[0]![0]).toContain("Empty");
  });

  it.each([
    [false, "Komponent zmienia się razem z nimi i traci te warstwy"],
    [true, "Następna aktualizacja ze źródła usunie je z komponentu"],
  ])("says when a layer leaves a component source and stops being private (update by hand: %s)", (byHand, sentence) => {
    const loaded = pageActionDocument();
    const page = loaded.manifest.pages[0]!;
    const group = page.nodes.find((node) => node.id.value === "group")!;
    group.semantic_role = "private";
    const store = new DocumentStore({ document: loaded });
    const made = applyCanvasCommand(store, {
      expected_revision: 1,
      operations: [{ kind: "CreateComponent", component: { id: { value: "comp" }, name: "Pair", root_node_id: { value: componentLayerId("comp", "group") }, nodes: componentLayersFrom("comp", page, group), overrides_whitelist: [] } }],
    });
    expect(made.ok).toBe(true);
    const document = structuredClone(store.getDocument());
    if (byHand) document.components[0]!.update_by_hand = true;
    // The sentence says what the move does to the component, not what it did before changes followed by themselves.
    const follows = createFollowingStore({ document: structuredClone(document) });
    expect(follows.applyBatch({ expected_revision: document.manifest.revision, operations: [{ kind: "MoveNodeToPage", id: { value: "one" }, page_id: { value: "p-b" } }] }).ok).toBe(true);
    expect(follows.getDocument().components[0]!.nodes.some((node) => node.name === "one")).toBe(byHand);
    render(<MoveToPageDialog open={["one"]} document={document} pageId="p-a" sceneNodes={null} onCommand={vi.fn()} onClose={() => {}} onDone={vi.fn()} />);
    const said = screen.getByRole("dialog").textContent;
    expect(said).toContain("„one” (komponent „Pair”)");
    expect(said).toContain(sentence);
    expect(said).toContain("trafią do eksportów i do agentów");
  });

  it("says which modes the layers are seen in on the other page", () => {
    const store = new DocumentStore({ document: pageActionDocument() });
    const run = (operation: Parameters<typeof applyCanvasCommand>[1]["operations"][number]) =>
      expect(applyCanvasCommand(store, { expected_revision: store.getRevision(), operations: [operation] }).ok).toBe(true);
    run({ kind: "CreateTokenCollection", collection: { id: { value: "brand" }, name: "Brand", modes: [{ id: "day", name: "Day" }, { id: "night", name: "Night" }] } });
    run({ kind: "SetPageModes", id: { value: "p-a" }, modes: { brand: "night" } });
    run({ kind: "SetPageModes", id: { value: "p-c" }, modes: { brand: "night" } });
    render(<MoveToPageDialog open={["next"]} document={store.getDocument()} pageId="p-a" sceneNodes={null} onCommand={vi.fn()} onClose={() => {}} onDone={vi.fn()} />);
    const said = () => screen.getByRole("dialog").textContent;
    expect(said()).toContain("Brand: Night → Day");
    // A page in the same modes loses nothing.
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "p-c" } });
    expect(said()).not.toContain("Brand:");
  });

  it("does not offer to move a locked layer", () => {
    open(["pinned"]);
    expect(screen.getByRole("alert").textContent).toContain("„Pinned”");
    expect((screen.getByRole("button", { name: "Przenieś" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
