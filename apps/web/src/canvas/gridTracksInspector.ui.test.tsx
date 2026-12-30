// V5-W02, B086 to B088: the lists of columns and rows in the inspector. Everything the canvas does with a pointer
// is here for the keyboard and for a finger.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { GridTracksInspector } from "./GridTracksInspector.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 400, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

const grid = (over: Partial<LayoutGrid> = {}): LayoutGrid => ({
  kind: "grid", columns: 3, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", ...over,
});

function makeStore(layout: LayoutGrid, count: number, change?: (document: Document) => void): DocumentStore {
  const children = Array.from({ length: count }, (_, index) => node(`c${index}`, "grid", []));
  const parent = node("grid", null, children.map((child) => child.id.value), { layout });
  const document = {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "S", nodes: [parent, ...children], ordered_root_ids: [parseId("grid")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
  change?.(document);
  return new DocumentStore({ document });
}

/** Shows the lists a change that did not come from them: another person, the assistant, a history step. */
let refresh = () => {};

function setup(layout: LayoutGrid, count = 4, change?: (document: Document) => void) {
  const store = makeStore(layout, count, change);
  const said: string[] = [];
  const stored = () => store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid;
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    refresh = () => setDocument(store.getDocument());
    return (
      <GridTracksInspector
        document={document}
        node={document.manifest.pages[0]!.nodes[0]!}
        disabled={false}
        apply={(built) => {
          if (!built.ok || !store.applyBatch(built.batch).ok) return false;
          setDocument(store.getDocument());
          return true;
        }}
        onInfo={(message) => said.push(message)}
        onInvalid={(message) => said.push(message)}
      />
    );
  }
  render(<Harness />);
  return { store, stored, said };
}

const user = () => userEvent.setup();
const button = (name: string) => screen.getByRole("button", { name });

/** jsdom shows what is in a closed part, so the tests need not open one. */
describe("GridTracksInspector", () => {
  beforeEach(() => setLocale("en"));

  it("lists each column and row with its size", async () => {
    setup(grid({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 2 }, { kind: "auto" }] }));
    expect(screen.getByLabelText("Unit of column 1")).toHaveValue("px");
    expect(screen.getByLabelText("Size of column 1")).toHaveValue("80");
    expect(screen.getByLabelText("Size of column 2")).toHaveValue("2");
    expect(screen.queryByLabelText("Size of column 3")).toBeNull();
    expect(screen.getByLabelText("Unit of row 2")).toHaveValue("hug");
    expect(screen.queryByLabelText("Unit of row 3")).toBeNull();
    await user().click(screen.getByRole("button", { name: "What it is for: Column sizes" }));
    expect(screen.getByText(/Hug: as wide as its widest item/)).toBeTruthy();
    expect(screen.getByText(/Auto: by its content, narrower when space runs out/)).toBeTruthy();
    await user().click(screen.getByRole("button", { name: "What it is for: Row sizes" }));
    expect(screen.getByText(/Hug: as high as its highest item/)).toBeTruthy();
  });

  it("says the two content sizes in Polish", async () => {
    setLocale("pl");
    setup(grid());
    await user().click(screen.getByRole("button", { name: "Do czego służy: Rozmiary kolumn" }));
    expect(screen.getByText(/Dopasuj: jak najszerszy element/)).toBeTruthy();
    expect(screen.getByText(/Auto: według zawartości, zwęża się, gdy brakuje miejsca/)).toBeTruthy();
  });

  it("keeps the Hug and Auto sentences behind the help button of each list", async () => {
    setup(grid());
    for (const [title, phrases] of [
      ["Column sizes", ["Hug: as wide as its widest item", "Auto: by its content, narrower when space runs out"]],
      ["Row sizes", ["Hug: as high as its highest item", "Auto: by its content, lower when space runs out"]],
    ] as const) {
      const help = screen.getByRole("button", { name: `What it is for: ${title}` });
      const part = help.closest(".lh-inspector-part")!;
      expect(part.querySelector(".lh-inspector-hint")).toBeNull();
      await user().click(help);
      const text = part.querySelector(".lh-inspector-hint")?.textContent ?? "";
      for (const phrase of phrases) expect(text).toContain(phrase);
    }
  });

  it("changes a unit and a size, and takes the sizes away again", async () => {
    const { stored } = setup(grid());
    await user().selectOptions(screen.getByLabelText("Unit of column 2"), "px");
    expect(stored().column_tracks).toEqual([{ kind: "fr" }, { kind: "px", value: 100 }, { kind: "fr" }]);
    const field = screen.getByLabelText("Size of column 2");
    await user().clear(field);
    await user().type(field, "64{Enter}");
    expect(stored().column_tracks![1]).toEqual({ kind: "px", value: 64 });
    await user().selectOptions(screen.getByLabelText("Unit of column 2"), "fr");
    expect(stored()).toStrictEqual(grid());
  });

  it("refuses a column larger than any size in the editor, with words", async () => {
    const { stored, said } = setup(grid({ column_tracks: [{ kind: "px", value: 100 }, { kind: "fr" }, { kind: "fr" }] }));
    const field = screen.getByLabelText("Size of column 1");
    await user().clear(field);
    await user().type(field, "1000000001{Enter}");
    expect(said.at(-1)).toBe("Enter a size from 0 to 1000000000.");
    expect(stored().column_tracks?.[0]).toEqual({ kind: "px", value: 100 });
  });

  it("adds, moves and removes, and says that only the sizes moved", async () => {
    const { stored, said } = setup(grid({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }));
    await user().click(button("Move column 1 right"));
    expect(stored().column_tracks).toEqual([{ kind: "fr" }, { kind: "px", value: 80 }, { kind: "auto" }]);
    expect(said).toEqual(["The sizes moved with the layers placed in them; flowing layers keep their order."]);
    await user().click(button("Add column"));
    expect(stored().columns).toBe(4);
    await user().click(button("Add row"));
    expect(stored().row_tracks).toEqual([{ kind: "hug" }, { kind: "hug" }]);
    await user().click(button("Remove row 2"));
    expect(stored().row_tracks).toBeUndefined();
  });

  it("says that a moved or removed column put a layer under a locked one", async () => {
    const placed = (document: Document) => {
      const nodes = document.manifest.pages[0]!.nodes;
      nodes[1]!.grid_cell = { column: 1, row: 1 };
      Object.assign(nodes[2]!, { locked: true, grid_cell: { column: 2, row: 1 } });
    };
    const { said } = setup(grid(), 2, placed);
    await user().click(button("Move column 1 right"));
    expect(said).toEqual(["The sizes moved with the layers placed in them; flowing layers keep their order. “c0” now lies under a locked layer."]);
    cleanup();
    const removed = setup(grid(), 2, (document) => {
      placed(document);
      const nodes = document.manifest.pages[0]!.nodes;
      nodes[1]!.grid_cell = { column: 3, row: 1 };
      nodes[2]!.grid_cell = { column: 1, row: 1 };
    });
    // Column 2 goes: c0 steps back to column 2, then column 1 goes and it steps onto the locked layer.
    await user().click(button("Remove column 2"));
    await user().click(screen.getByRole("button", { name: "Remove column" }));
    expect(removed.said).toEqual([]);
    await user().click(button("Remove column 1"));
    await user().click(screen.getByRole("button", { name: "Remove column" }));
    expect(removed.said).toEqual(["“c0” now lies under a locked layer."]);
  });

  it("says how many layers will move before it removes a column", async () => {
    const { stored } = setup(grid(), 4);
    await user().click(button("Remove column 3"));
    expect(stored().columns).toBe(3);
    expect(screen.getByRole("alert").textContent).toContain("2 layers will move.");
    await user().click(button("Cancel"));
    expect(screen.queryByRole("alert")).toBeNull();
    await user().click(button("Remove column 3"));
    await user().click(button("Remove column"));
    expect(stored().columns).toBe(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops the question when another grid with the same columns is shown, and takes nothing from it", async () => {
    const store = makeStore(grid(), 4, (document) => {
      const page = document.manifest.pages[0]!;
      const others = Array.from({ length: 4 }, (_, index) => node(`o${index}`, "other", []));
      page.nodes.push(node("other", null, others.map((child) => child.id.value), { layout: grid() }), ...others);
      page.ordered_root_ids.push(parseId("other"));
    });
    const view = (at: number) => (
      <GridTracksInspector
        document={store.getDocument()}
        node={store.getDocument().manifest.pages[0]!.nodes.filter((item) => item.kind === "frame")[at]!}
        disabled={false}
        apply={(built) => built.ok && store.applyBatch(built.batch).ok}
      />
    );
    const shown = render(view(0));
    await user().click(button("Remove column 3"));
    expect(screen.getByRole("alert")).toBeTruthy();
    shown.rerender(view(1));
    expect(screen.queryByRole("alert")).toBeNull();
    shown.rerender(view(0));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(store.getDocument().manifest.revision).toBe(1);
  });

  it("takes the question back after an undo, and after any change that leaves the columns as they were", async () => {
    const { store } = setup(grid(), 4);
    const rename = (name: string) => ({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "UpdateNode" as const, id: parseId("c0"), patch: { name } }] });
    act(() => {
      expect(store.applyBatch(rename("renamed")).ok).toBe(true);
      refresh();
    });
    await user().click(button("Remove column 3"));
    expect(screen.getByRole("alert")).toBeTruthy();
    act(() => {
      store.undo();
      refresh();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    await user().click(button("Remove column 3"));
    act(() => {
      expect(store.applyBatch(rename("again")).ok).toBe(true);
      refresh();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("closes the question on Escape and goes back to the button that asked", async () => {
    const { stored } = setup(grid(), 4);
    const before = JSON.stringify(stored());
    await user().click(button("Remove column 3"));
    expect(document.activeElement).toBe(button("Cancel"));
    await user().keyboard("{Escape}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(button("Remove column 3"));
    expect(JSON.stringify(stored())).toBe(before);
  });

  it("says Remove row, not Remove column, when a row waits for a second press", async () => {
    const { stored } = setup(grid({ row_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }), 4, (document) => {
      document.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 1, row: 2 };
    });
    await user().click(button("Remove row 1"));
    expect(screen.getByRole("button", { name: "Remove row" })).toBeTruthy();
    await user().click(button("Remove row"));
    expect(stored().row_tracks).toEqual([{ kind: "fr" }, { kind: "auto" }]);
  });

  it("removes a column at once when no layer moves", async () => {
    const { stored } = setup(grid(), 1);
    await user().click(button("Remove column 3"));
    expect(stored().columns).toBe(2);
  });

  it("sets the number of rows and refuses fewer than the layers fill", async () => {
    const store = makeStore(grid(), 4);
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const said: string[] = [];
    const stored = () => store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid;
    function Panel() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={document}
          pageId={pageId}
          selection={["grid"]}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
          onStatus={(message) => said.push(message)}
          onSelectionChange={() => {}}
        />
      );
    }
    render(<Panel />);
    const field = screen.getByLabelText("Rows of the grid");
    await user().clear(field);
    await user().type(field, "4{Enter}");
    expect(stored().row_tracks).toHaveLength(4);
    await user().clear(field);
    await user().type(field, "1{Enter}");
    expect(stored().row_tracks).toHaveLength(4);
    expect(said.at(-1)).toBe("The layers fill 2 rows, so there cannot be fewer.");
  });

  it("disables what would change nothing", () => {
    setup(grid({ columns: 1 }), 2);
    expect((button("Remove column 1") as HTMLButtonElement).disabled).toBe(true);
    expect((button("Move column 1 left") as HTMLButtonElement).disabled).toBe(true);
    // A row that only the layers make is not there to remove.
    expect((button("Remove row 1") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the number of columns of a sized grid", () => {
  beforeEach(() => setLocale("en"));

  it("puts Columns and Rows together in the auto layout part, each with its icon, and starts Row sizes with rows", () => {
    const store = makeStore(grid(), 4);
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    function Panel() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={document}
          pageId={pageId}
          selection={["grid"]}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
          onSelectionChange={() => {}}
        />
      );
    }
    render(<Panel />);
    const columns = window.document.querySelector<HTMLInputElement>('input[id$="-layout-columns"]')!;
    const rows = window.document.querySelector<HTMLInputElement>('input[id$="-layout-rows"]')!;
    expect(columns).toBeTruthy();
    expect(rows).toBeTruthy();
    expect(columns.closest(".lh-inspector-grid")).toBeTruthy();
    expect(columns.closest(".lh-inspector-grid")).toBe(rows.closest(".lh-inspector-grid"));
    const columnField = columns.closest(".lh-inspector-field")!;
    const rowField = rows.closest(".lh-inspector-field")!;
    expect(columnField.querySelector("svg")).toBeTruthy();
    expect(rowField.querySelector("svg")).toBeTruthy();
    expect(columnField.querySelector("label")?.textContent).toContain("Columns");
    expect(rowField.querySelector("label")?.textContent).toContain("Rows");
    expect(rows.getAttribute("aria-label")).toBe("Rows of the grid");
    expect(rows.value).toBe("2");
    const rowSection = window.document.querySelector<HTMLDetailsElement>('details[data-section="grid-rows"]')!;
    expect(rowSection.querySelector(".lh-track-count")).toBeNull();
    expect(rowSection.querySelector("select")?.getAttribute("aria-label")).toBe("Unit of row 1");
  });

  it("keeps one size for each column", async () => {
    const store = makeStore(grid({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "auto" }] }), 3);
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    function Panel() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={document}
          pageId={pageId}
          selection={["grid"]}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
          onSelectionChange={() => {}}
        />
      );
    }
    render(<Panel />);
    const stored = () => store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid;
    const field = window.document.querySelector<HTMLInputElement>('input[id$="-layout-columns"]')!;
    await user().clear(field);
    await user().type(field, "2{Enter}");
    expect(stored().columns).toBe(2);
    expect(stored().column_tracks).toEqual([{ kind: "px", value: 80 }, { kind: "fr" }]);
    expect(screen.getByLabelText("Unit of column 2")).toHaveValue("fr");
  });
});

describe("a removal that waits for a second press", () => {
  beforeEach(() => setLocale("en"));

  it("is forgotten when the list of columns changes, so it cannot take another column", async () => {
    const { store, stored } = setup(grid({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr", value: 2 }, { kind: "auto" }] }));
    await user().click(button("Remove column 1"));
    expect(screen.getByRole("button", { name: "Remove column" })).toBeTruthy();
    const theirs = grid({ columns: 2, column_tracks: [{ kind: "fr", value: 2 }, { kind: "auto" }] });
    act(() => {
      const applied = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "SetLayout", id: parseId("grid"), layout: theirs }] });
      expect(applied.ok).toBe(true);
      refresh();
    });
    expect(screen.queryByRole("button", { name: "Remove column" })).toBeNull();
    expect(stored()).toEqual(theirs);
  });
});

describe("the keyboard in the lists", () => {
  beforeEach(() => setLocale("en"));

  const press = async (name: string) => {
    button(name).focus();
    await user().keyboard("{Enter}");
  };
  const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

  it("goes with a column that is moved, so that it can be moved again", async () => {
    const { stored } = setup(grid({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "fr" }] }));
    await press("Move column 1 right");
    expect(focused()).toBe("Move column 2 right");
    await press("Move column 2 right");
    expect(stored().column_tracks?.[2]).toEqual({ kind: "px", value: 80 });
    // At the end there is no further right: the way back.
    expect(focused()).toBe("Move column 3 left");
  });

  it("goes with a move of equal tracks, whose list is identical but whose revision moved", async () => {
    const { store } = setup(grid(), 4, (document) => {
      document.manifest.pages[0]!.nodes[1]!.grid_cell = { column: 1, row: 1 };
    });
    await press("Move column 1 right");
    expect(focused()).toBe("Move column 2 right");
    // An unrelated change from outside does not move the focus again.
    act(() => {
      const applied = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "SetLayout", id: parseId("grid"), layout: { ...grid(), gap: 4 } }] });
      expect(applied.ok).toBe(true);
      refresh();
    });
    expect(focused()).toBe("Move column 2 right");
  });

  it("stays in the list after a removal", async () => {
    setup(grid({ column_tracks: [{ kind: "px", value: 80 }, { kind: "fr" }, { kind: "fr" }] }), 1);
    await press("Remove column 2");
    expect(focused()).toBe("Remove column 2");
    await press("Remove column 2");
    // One column is left, and it cannot go.
    expect(focused()).toBe("Add column");
  });

  it("goes to the question about layers that move, and back when it is cancelled", async () => {
    setup(grid());
    await press("Remove column 2");
    expect(focused()).toBe("Cancel");
    await user().keyboard("{Enter}");
    expect(focused()).toBe("Remove column 2");
    await press("Remove column 2");
    await press("Remove column");
    expect(focused()).toBe("Remove column 2");
  });
});

describe("a list that is in use", () => {
  beforeEach(() => setLocale("en"));

  it("stays open when the last size of its own goes back to the usual one", async () => {
    const { stored } = setup(grid({ column_tracks: [{ kind: "fr" }, { kind: "px", value: 80 }, { kind: "fr" }] }));
    const section = () => document.querySelector<HTMLDetailsElement>('details[data-section="grid-columns"]')!;
    expect(section().open).toBe(true);
    await user().selectOptions(screen.getByLabelText("Unit of column 2"), "fr");
    expect(stored().column_tracks).toBeUndefined();
    expect(section().open).toBe(true);
  });
});
