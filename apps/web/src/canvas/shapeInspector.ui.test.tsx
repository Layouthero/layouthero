// V5-F07: the "Shape" part of the inspector and the line ends of a stroke, on the real DocumentStore.
import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { hasSides } from "./strokeCommand.ts";
import { canLieBehind } from "./effectsCommand.ts";
import { convertToPathBatch } from "./shapeTools.ts";
import { useShapeConvert } from "./useShapeConvert.tsx";

function Harness({ store, selection }: { store: DocumentStore; selection: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="page-1"
      selection={selection}
      onSelectionChange={() => {}}
      onPreview={(batch) => previewCanvasCommand(store, batch)}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

function setup(node: Node) {
  const store = new DocumentStore({ document: makeSurfaceDocument([node]) });
  render(<Harness store={store} selection={[node.id.value]} />);
  return store;
}
const stored = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "r1")!;
const commit = (label: string, value: string) => {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("the Shape part", () => {
  it("changes the sides of a polygon as one undo step and refuses what is out of range", () => {
    const store = setup({ ...makeSurfaceNode("r1"), shape: { kind: "polygon", sides: 5 } });
    const revision = store.getRevision();
    commit("Boki", "7");
    expect(stored(store).shape).toEqual({ kind: "polygon", sides: 7 });
    expect(store.getRevision()).toBe(revision + 1);
    commit("Boki", "2");
    expect(screen.getByText("Podaj liczbę całkowitą od 3 do 60.")).toBeInTheDocument();
    expect(stored(store).shape).toEqual({ kind: "polygon", sides: 7 });
    expect(store.getRevision()).toBe(revision + 1);
  });

  it("has no corner fields and no sides of a stroke: a shape is not a box", () => {
    const node = makeSurfaceNode("r1");
    setup({
      ...node,
      shape: { kind: "star", points: 5, ratio: 0.4 },
      surface: { strokes: [{ id: "s", visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }] },
    });
    expect(screen.queryByLabelText("Promień rogów")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Każdy narożnik osobno" })).toBeNull();
    expect(screen.queryByLabelText("Zakończenie na końcu obrysu 1")).toBeNull();
    expect(screen.queryByRole("group", { name: "Strony obrysu 1" })).toBeNull();
  });

  it("gives a plain ellipse an arc and takes it away again with a full sweep", () => {
    const store = setup({ ...makeSurfaceNode("r1"), kind: "ellipse" });
    commit("Rozpiętość łuku w stopniach", "180");
    expect(stored(store).shape).toEqual({ kind: "arc", start: 0, sweep: 180, inner: 0 });
    commit("Otwór, część promienia", "50");
    expect(stored(store).shape).toEqual({ kind: "arc", start: 0, sweep: 180, inner: 0.5 });
    commit("Otwór, część promienia", "0");
    commit("Rozpiętość łuku w stopniach", "360");
    expect(stored(store).shape).toBeUndefined();
  });

  it("turns a shape into a path only after asking", () => {
    const store = setup({ ...makeSurfaceNode("r1"), shape: { kind: "polygon", sides: 4 } });
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Zamień na ścieżkę" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Liczby boków i promienia rogów nie będzie można już zmienić.");
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(store.getRevision()).toBe(revision);
    fireEvent.click(screen.getByRole("button", { name: "Zamień na ścieżkę" }));
    fireEvent.click(screen.getByRole("button", { name: "Zamień" }));
    expect(stored(store).shape).toBeUndefined();
    expect(stored(store).surface?.curves).toHaveLength(4);
    expect(store.getRevision()).toBe(revision + 1);
    expect(store.undo().ok).toBe(true);
    expect(stored(store).shape).toEqual({ kind: "polygon", sides: 4 });
  });
});

describe("converting keeps the design at other widths", () => {
  const polygon: Node = { ...makeSurfaceNode("r1"), shape: { kind: "polygon", sides: 4 } };

  // A path is drawn from one set of points, which belong to the layer at every width: points computed for the box of a
  // width range would be what every other width draws.
  it("is not offered while a width range is being changed", () => {
    const document = makeSurfaceDocument([structuredClone(polygon)]);
    document.required_features = ["layout.width-overrides.1", "shapes.1"];
    document.manifest.breakpoints = [{ id: { value: "phone" }, name: "Phone", max_width: 767 }];
    document.manifest.pages[0]!.nodes[0]!.width_overrides = [{ range_ids: [{ value: "phone" }], set: { size: { width: 30 } } }];
    render(<InspectorPanel document={document} pageId="page-1" selection={["r1"]} onSelectionChange={() => {}} onCommand={() => ({ ok: true, value: { revision: 1, changed_ids: [], undo_ref: null } })} widthRangeId="phone" />);
    expect(screen.getByRole("button", { name: "Zamień na ścieżkę" })).toBeDisabled();
    expect(screen.getByText("Ścieżka jest taka sama przy każdej szerokości. Aby zamienić, wybierz „Wszystkie”.")).toBeInTheDocument();
  });

  it("keeps a side that fills, writing the shown box as path_box and no size of its own", () => {
    const node: Node = { ...polygon, size_mode: ["fill", "fixed"] };
    setup(node);
    fireEvent.click(screen.getByRole("button", { name: "Zamień na ścieżkę" }));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("stały rozmiar");

    // The box as the engine has it carries a place too; that is not the place that was typed.
    const shown = { x: 500, y: 600, width: 300, height: 200, rotation: 0 };
    const batch = convertToPathBatch(makeSurfaceDocument([node]), node, shown);
    const operation = batch.operations[0];
    expect(operation.kind).toBe("UpdateNode");
    if (operation.kind !== "UpdateNode") return;
    expect(operation.patch).toMatchObject({ shape: null, surface: expect.objectContaining({ path_box: { width: 300, height: 200 } }) });
    expect(operation.patch).not.toHaveProperty("geometry");
    expect(operation.patch).not.toHaveProperty("size_mode");
  });

  it("says nothing about the size when both sides are fixed", () => {
    setup(polygon);
    fireEvent.click(screen.getByRole("button", { name: "Zamień na ścieżkę" }));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("stały rozmiar");
  });
});

describe("asking for the points of a shape", () => {
  const ask = (node: Node) => {
    const document = makeSurfaceDocument([node]);
    const reports: string[] = [];
    const hook = renderHook(() =>
      useShapeConvert({ document, page: document.manifest.pages[0]!, sceneNodes: null, onCommand: () => ({ ok: true, value: { revision: 1, changed_ids: [], undo_ref: null } }), report: (message) => void reports.push(message), enter: () => true }),
    );
    let taken = false;
    act(() => void (taken = hook.result.current.ask(node)));
    const dialog = render(<>{hook.result.current.dialog}</>);
    const offered = dialog.queryByRole("dialog") !== null;
    dialog.unmount();
    return { taken, offered, reports };
  };
  const polygon: Node = { ...makeSurfaceNode("r1"), shape: { kind: "polygon", sides: 4 } };

  // Point editing takes every path, so a turned shape and a ring lead to their points as any other shape does.
  it("offers the path for every shape, turned and ring too", () => {
    for (const node of [
      polygon,
      { ...polygon, geometry: { ...polygon.geometry, rotation: 20 } },
      { ...polygon, kind: "ellipse" as const, shape: { kind: "arc" as const, start: 0, sweep: 270, inner: 0.5 } },
      { ...polygon, kind: "ellipse" as const, shape: { kind: "arc" as const, start: 0, sweep: 360, inner: 0.5 } },
    ]) {
      expect(ask(node)).toMatchObject({ taken: true, offered: true, reports: [] });
    }
  });
});

describe("line ends", () => {
  it("are chosen for each end of an open path, and none removes the key", () => {
    const line = {
      ...makeSurfaceNode("r1"),
      surface: {
        curves: [{ id: "c1", p0: { x: 0, y: 0 }, c1: { x: 0, y: 0 }, c2: { x: 90, y: 0 }, p1: { x: 90, y: 0 } }],
        path_open: true,
        strokes: [{ id: "s", visible: true, thickness: 2, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }],
      },
    };
    const store = setup(line);
    fireEvent.change(screen.getByLabelText("Zakończenie na końcu obrysu 1"), { target: { value: "arrow" } });
    expect(stored(store).surface?.strokes?.[0]?.end_head).toBe("arrow");
    fireEvent.change(screen.getByLabelText("Zakończenie na początku obrysu 1"), { target: { value: "circle" } });
    expect(stored(store).surface?.strokes?.[0]?.start_head).toBe("circle");
    fireEvent.change(screen.getByLabelText("Zakończenie na końcu obrysu 1"), { target: { value: "" } });
    expect(stored(store).surface?.strokes?.[0]).not.toHaveProperty("end_head");
  });
});

describe("looks of a box that a shape has not", () => {
  const drop = { id: "d", visible: true, kind: "outer" as const, blur: 8, spread: 0, offset_x: 0, offset_y: 4, color: { r: 0, g: 0, b: 0, a: 80 } };
  const triangle: Node = { ...makeSurfaceNode("r1"), shape: { kind: "polygon", sides: 3 } };
  const note = "Figura rysuje cienie z ostrą krawędzią, bez cieni wewnętrznych i bez zaokrąglonych narożników.";

  it("are not offered for several layers either", () => {
    expect(hasSides(triangle)).toBe(false);
    expect(canLieBehind(triangle, drop)).toBe(false);
    expect(canLieBehind(makeSurfaceNode("r1"), drop)).toBe(true);
  });

  it("are named when the layer still has them", () => {
    setup({ ...triangle, surface: { shadows: [{ ...drop, kind: "inner" }] } });
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("are named for an ellipse whose shadow an arc would lose", () => {
    setup({ ...makeSurfaceNode("r1"), kind: "ellipse", surface: { shadows: [{ ...drop, behind: true }] } });
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("are named for a shadow with a soft edge", () => {
    setup({ ...triangle, surface: { shadows: [drop] } });
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("are not named for a hard drop shadow", () => {
    setup({ ...triangle, surface: { shadows: [{ ...drop, blur: 0 }] } });
    expect(screen.queryByText(note)).toBeNull();
  });
});

describe("after Convert to path from the inspector", () => {
  it.each([
    ["a star", { ...makeSurfaceNode("r1"), shape: { kind: "star", points: 5, ratio: 0.5 } }],
    ["an arc", { ...makeSurfaceNode("r1", { kind: "ellipse" }), shape: { kind: "arc", start: 0, sweep: 90, inner: 0 } }],
  ] as Array<[string, Node]>)("the keyboard goes to the canvas, as after the same step there (%s)", (_name, node) => {
    const canvas = document.createElement("div");
    canvas.setAttribute("role", "application");
    canvas.tabIndex = 0;
    const design = document.createElement("div");
    design.className = "lh-design";
    canvas.setAttribute("data-camera", "0,0,1");
    design.append(canvas);
    document.body.append(design);
    try {
      setup(node);
      const button = screen.getByRole("button", { name: "Zamień na ścieżkę" });
      button.focus();
      fireEvent.click(button);
      fireEvent.click(screen.getByRole("button", { name: "Zamień" }));
      expect(document.activeElement).toBe(canvas);
    } finally {
      design.remove();
    }
  });
});

describe("the question before Convert to path", () => {
  it.each([
    ["polygon", "rect", { kind: "polygon", sides: 5 }, "Liczby boków i promienia rogów"],
    ["star", "rect", { kind: "star", points: 5, ratio: 0.5 }, "Liczby ramion, wewnętrznych rogów i promienia rogów"],
    ["arc", "ellipse", { kind: "arc", start: 0, sweep: 90, inner: 0 }, "Początku, rozpiętości i otworu łuku"],
  ] as const)("names what goes with a shape of kind %s", (_kind, layer, shape, words) => {
    setup({ ...makeSurfaceNode("r1", { kind: layer }), shape });
    fireEvent.click(screen.getByRole("button", { name: "Zamień na ścieżkę" }));
    expect(screen.getByRole("dialog").textContent).toContain(words);
  });
});

describe("after Convert to path in the inspector sheet of a phone", () => {
  it("the keyboard stays in the sheet, not on the canvas behind it", () => {
    const store = new DocumentStore({ document: makeSurfaceDocument([{ ...makeSurfaceNode("r1"), shape: { kind: "star", points: 5, ratio: 0.5 } }]) });
    render(
      <div role="dialog" aria-modal="true">
        <button type="button" role="tab" aria-selected="true">Otwarta karta</button>
        <Harness store={store} selection={["r1"]} />
      </div>,
    );
    const button = screen.getByRole("button", { name: "Zamień na ścieżkę" });
    button.focus();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Zamień" }));
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Otwarta karta" }));
  });
});
