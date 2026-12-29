// The rename window works on what it was opened for, whatever changes under it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import * as React from "react";
import { DocumentStore, type Document, type Node, type Page } from "@layouthero/core";
import { pageActionDocument } from "./pageActions.fixture.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { BatchRenameDialog } from "./BatchRenameDialog.tsx";

afterEach(cleanup);

/** Two pages of cards; the second card of the first page is locked. */
function cards(): Document {
  const document = pageActionDocument();
  const template = document.manifest.pages[0]!.nodes[0]!;
  const page = (id: string): Page => {
    const nodes: Node[] = Array.from({ length: 3 }, (_, index) => ({
      ...structuredClone(template), id: { value: `${id}-${index}` }, name: `Card ${index}`, parent_id: null, children: [], locked: false,
    }));
    return { id: { value: id }, name: `Strona ${id}`, nodes, ordered_root_ids: nodes.map((node) => node.id) };
  };
  document.manifest.pages = [page("a"), page("b")];
  document.manifest.pages[0]!.nodes[1]!.locked = true;
  return document;
}

const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const rows = () => screen.queryAllByRole("listitem").map((item) => item.textContent);
const apply = () => screen.getByRole("button", { name: "Zastosuj zmianę nazw" }) as HTMLButtonElement;

describe("BatchRenameDialog", () => {
  it("keeps the scope and the page it was opened on when the selection changes meanwhile", () => {
    const store = new DocumentStore({ document: cards() });
    const dialog = (selection: string[], pageId = "a") => (
      <BatchRenameDialog open document={store.getDocument()} pageId={pageId} selection={selection} onCommand={(batch) => applyCanvasCommand(store, batch)} onClose={() => {}} />
    );
    const view = render(dialog(["a-0", "a-2"]));
    const scope = () => (screen.getByLabelText("Zakres") as HTMLSelectElement).value;
    expect(scope()).toBe("selection");
    choose("Zakres", "page");
    view.rerender(dialog(["a-0"]));
    expect(scope()).toBe("page");
    choose("Zakres", "selection");
    // The chosen layers are deleted by someone else: the window does not go over to the whole page.
    view.rerender(dialog([]));
    expect(scope()).toBe("selection");
    expect(screen.getByRole("status").textContent).toBe("Brak warstw do zmiany nazwy.");
    expect(apply().disabled).toBe(true);
    choose("Zakres", "page");
    view.rerender(dialog([], "b"));
    expect(rows()[0]).toBe("Card 0 → Card-01");
    expect(rows()[1]).toContain("zablokow");
  });

  it("starts at its own scope in the first frame when it opens again", () => {
    const frames: string[] = [];
    let watching = false;
    const document = cards();
    const drawn = (open: boolean) => (
      <React.Profiler id="window" onRender={() => { if (watching) frames.push((screen.getByLabelText("Zakres") as HTMLSelectElement).value); }}>
        <BatchRenameDialog open={open} document={document} pageId="a" selection={["a-0"]} onCommand={() => ({ ok: false, error: { code: "VALIDATION", message: "" } })} onClose={() => {}} />
      </React.Profiler>
    );
    const view = render(drawn(true));
    choose("Zakres", "page");
    view.rerender(drawn(false));
    watching = true;
    view.rerender(drawn(true));
    expect(frames[0]).toBe("selection");
  });
});
