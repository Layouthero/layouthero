// Frame from cells, from the inspector: four number fields and one button, ending in the same core
// function as the canvas. The fields say what fits the grid; a refusal is reported, never stored.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, frameFromCells, parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { GridFrameFromCellsInspector } from "./GridFrameFromCellsInspector.tsx";
import { getFrameFromCellsMarking, resetFrameFromCellsMarking, setFrameFromCellsJudgeForTests, setFrameFromCellsMarking, setFrameFromCellsRectangle, setFrameFromCellsBlocked } from "./frameFromCellsUi.ts";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as unknown as Node;
}

const gridLayout: LayoutGrid = {
  kind: "grid", columns: 3, gap: 8, row_gap: 6, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
};

function makeDoc(): Document {
  const children = ["a", "b", "c"].map((id) => node(id, "grid", []));
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "S",
        nodes: [node("grid", null, children.map((child) => child.id.value), { layout: gridLayout }), ...children],
        ordered_root_ids: [parseId("grid")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

beforeEach(() => { setLocale("en"); resetFrameFromCellsMarking(); setFrameFromCellsJudgeForTests((input) => frameFromCells(input)); });
afterEach(() => setFrameFromCellsJudgeForTests(null));

function setup(mutate?: (document: Document) => void) {
  const document = makeDoc();
  mutate?.(document);
  const store = new DocumentStore({ document });
  const messages: string[] = [];
  const errors: string[] = [];
  const view = () => (
    <GridFrameFromCellsInspector
      document={store.getDocument()}
      node={store.getDocument().manifest.pages[0]!.nodes[0]!}
      disabled={false}
      apply={(built) => built.ok && store.applyBatch(built.batch).ok}
      onInfo={(message) => messages.push(message)}
      onInvalid={(message) => errors.push(message)}
    />
  );
  const utils = render(view());
  return { store, messages, errors, rerender: () => utils.rerender(view()) };
}

async function setField(user: ReturnType<typeof userEvent.setup>, testId: string, value: string, rerender: () => void) {
  await user.clear(screen.getByTestId(testId));
  await user.type(screen.getByTestId(testId), `${value}{Enter}`);
  rerender();
}

describe("GridFrameFromCellsInspector", () => {
  it("follows the grid when it gets fewer columns", async () => {
    const viewFor = (columns: number) => {
      const document = makeDoc();
      const grid = document.manifest.pages[0]!.nodes[0]!;
      grid.layout = { ...(grid.layout as LayoutGrid), columns };
      return (
        <GridFrameFromCellsInspector
          document={document}
          node={document.manifest.pages[0]!.nodes[0]!}
          disabled={false}
          apply={(built) => built.ok}
        />
      );
    };
    const utils = render(viewFor(3));
    expect((screen.getByTestId("grid-frame-columns") as HTMLInputElement).value).toBe("2");
    utils.rerender(viewFor(1));
    expect((screen.getByTestId("grid-frame-columns") as HTMLInputElement).value).toBe("1");
  });
  it("toggles the marking mode, and marked cells fill the four fields", async () => {
    const user = userEvent.setup();
    const { rerender } = setup();
    const button = screen.getByTestId("grid-frame-mark-cells");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    await user.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(getFrameFromCellsMarking()).toMatchObject({ on: true, gridId: "grid" });
    // Cells marked on the canvas fill the fields.
    setFrameFromCellsRectangle({ column: 2, row: 2, columns: 2, rows: 1 }, "grid");
    rerender();
    expect((screen.getByTestId("grid-frame-from-column") as HTMLInputElement).value).toBe("2");
    expect((screen.getByTestId("grid-frame-from-row") as HTMLInputElement).value).toBe("2");
    expect((screen.getByTestId("grid-frame-columns") as HTMLInputElement).value).toBe("2");
    expect((screen.getByTestId("grid-frame-rows") as HTMLInputElement).value).toBe("1");
    await user.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("writes a field change back as the marked rectangle while the mode is on", async () => {
    const user = userEvent.setup();
    const { rerender } = setup();
    setFrameFromCellsMarking(true, "grid");
    rerender();
    await setField(user, "grid-frame-from-column", "2", rerender);
    expect(getFrameFromCellsMarking()).toMatchObject({ on: true, gridId: "grid", rectangle: { column: 2, row: 1, columns: 2, rows: 1 } });
  });
  it("frames the rectangle from the four fields and says what stayed", async () => {
    const user = userEvent.setup();
    const { store, messages, rerender } = setup();
    await setField(user, "grid-frame-from-column", "2", rerender);
    await setField(user, "grid-frame-columns", "2", rerender);
    await user.click(screen.getByTestId("grid-frame-from-cells"));
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes.find((item) => item.parent_id?.value === "grid" && item.kind === "frame")).toMatchObject({
      name: "Frame from cells 1", grid_span: { columns: 2 }, grid_cell: { column: 2, row: 1, justify: "stretch", align: "stretch" },
    });
    // a lies wholly outside the rectangle, so it is not named as stayed.
    expect(messages).toEqual(["Made the frame Frame from cells 1."]);
  });

  it("refuses a rectangle past the grid and stores nothing", async () => {
    const user = userEvent.setup();
    const { store, errors, rerender } = setup();
    const revision = store.getDocument().manifest.revision;
    await setField(user, "grid-frame-columns", "4", rerender);
    await user.click(screen.getByTestId("grid-frame-from-cells"));
    expect(errors).toEqual(["The rectangle goes past the grid."]);
    expect(store.getDocument().manifest.revision).toBe(revision);
  });

  it("refuses a locked layer inside and names it", async () => {
    const user = userEvent.setup();
    const { errors, rerender } = setup((document) => {
      document.manifest.pages[0]!.nodes[1]!.locked = true;
    });
    await setField(user, "grid-frame-from-column", "1", rerender);
    await user.click(screen.getByTestId("grid-frame-from-cells"));
    expect(errors).toEqual(["a is locked, so it cannot move into a frame."]);
  });

  it("lines the four labels up with their fields, as the gap and padding rows do", () => {
    setup();
    for (const key of ["from-column", "from-row", "columns", "rows"]) {
      const input = screen.getByTestId(`grid-frame-${key}`);
      const row = input.closest(".lh-inspector-row");
      expect(row, `${key} sits in an inspector row`).not.toBeNull();
      const label = row!.querySelector("label");
      expect(label, `${key} has its label in the same row`).not.toBeNull();
      expect(label!.htmlFor).toBe(input.id);
    }
  });

  it("the hint speaks of the marking mode, and the pressed button reads as on", async () => {
    const user = userEvent.setup();
    setup();
    const hint = window.document.querySelector(".lh-inspector-hint");
    expect(hint?.textContent ?? "").toContain("Mark cells on the canvas");
    const button = screen.getByTestId("grid-frame-mark-cells");
    expect(button.className).toContain("lh-inspector-button--toggle");
    await user.click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("moves the focus to the canvas when the mode is switched on by keyboard, as the hint says", async () => {
    const user = userEvent.setup();
    const canvas = window.document.createElement("div");
    canvas.className = "lh-canvas-view";
    canvas.tabIndex = 0;
    window.document.body.append(canvas);
    try {
      setup();
      screen.getByTestId("grid-frame-mark-cells").focus();
      await user.keyboard("{Enter}");
      expect(getFrameFromCellsMarking().on).toBe(true);
      expect(window.document.activeElement).toBe(canvas);
    } finally {
      canvas.remove();
    }
  });

  it("keeps the focus in a sheet that stands over the canvas", async () => {
    const user = userEvent.setup();
    setup();
    const button = screen.getByTestId("grid-frame-mark-cells");
    const sheet = button.parentElement!;
    sheet.setAttribute("aria-modal", "true");
    const canvas = window.document.createElement("div");
    canvas.className = "lh-canvas-view";
    canvas.tabIndex = 0;
    window.document.body.append(canvas);
    try {
      button.focus();
      await user.keyboard("{Enter}");
      expect(window.document.activeElement).toBe(button);
    } finally {
      canvas.remove();
    }
  });

  it("takes the mark away on Escape at the button, then ends the mode", async () => {
    const user = userEvent.setup();
    const { rerender } = setup();
    const button = screen.getByTestId("grid-frame-mark-cells");
    setFrameFromCellsMarking(true, "grid");
    setFrameFromCellsRectangle({ column: 1, row: 1, columns: 2, rows: 1 }, "grid");
    rerender();
    button.focus();
    await user.keyboard("{Escape}");
    expect(getFrameFromCellsMarking()).toMatchObject({ on: true, rectangle: null });
    await user.keyboard("{Escape}");
    expect(getFrameFromCellsMarking().on).toBe(false);
    expect(window.document.activeElement).toBe(button);
  });
});

describe("the hint of marking on a grid too small to mark cells on", () => {
  const small = "The grid is too small on the screen to mark cells. Zoom in.";

  it("says so where the hint stands, only while it is so", () => {
    setup();
    act(() => setFrameFromCellsMarking(true, "grid"));
    expect(screen.queryByText(small)).toBeNull();
    act(() => setFrameFromCellsBlocked("small"));
    expect(screen.getByRole("status").textContent).toBe(small);
    expect(screen.queryByText(/drag across cells/)).toBeNull();
    act(() => setFrameFromCellsBlocked(null));
    expect(screen.queryByText(small)).toBeNull();
    expect(screen.getByText(/drag across cells/)).toBeTruthy();
  });

  it("says when the grid has a layout of its own at this width", () => {
    setup();
    act(() => setFrameFromCellsMarking(true, "grid"));
    act(() => setFrameFromCellsBlocked("width"));
    expect(screen.getByRole("status").textContent).toBe("The grid has a layout of its own at this width, so cells cannot be marked on the canvas. Use the number fields.");
  });

  it("says it in Polish, and not for a mode of another grid", () => {
    setLocale("pl");
    setup();
    act(() => setFrameFromCellsMarking(true, "grid"));
    act(() => setFrameFromCellsBlocked("small"));
    expect(screen.getByText("Siatka jest na ekranie zbyt mała, by zaznaczać komórki. Przybliż widok.")).toBeTruthy();
    act(() => setFrameFromCellsMarking(true, "another"));
    act(() => setFrameFromCellsBlocked("small"));
    expect(screen.queryByText(/zbyt mała/)).toBeNull();
  });
});
