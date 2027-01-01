// ED31 curve split and ED30 vector network edits on the real DocumentStore.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, curveSplitDeviation, type Node, type NodeSurface } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { getNetworkPart, setNetworkPart } from "./networkSelection.ts";
import { PATH_EDIT_LIMIT } from "./pathEdit.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

function Harness({ store }: { store: DocumentStore }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="page-1"
      selection={["path"]}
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

const CURVE = {
  id: "c1",
  p0: { x: 0, y: 0 },
  c1: { x: 20, y: 80 },
  c2: { x: 80, y: -20 },
  p1: { x: 100, y: 10 },
};

const NETWORK = {
  vertices: [
    { id: "v", x: 1, y: 1 },
    { id: "a", x: 10, y: 0 },
    { id: "b", x: 0, y: 10 },
    { id: "c", x: 10, y: 10 },
  ],
  edges: [
    { id: "e1", a: "v", b: "a" },
    { id: "e2", a: "v", b: "b" },
    { id: "e3", a: "v", b: "c" },
    { id: "e4", a: "a", b: "b" },
  ],
  regions: [{ id: "r", edge_ids: ["e4", "e1", "e2"], open: false }],
};

function setup(surface: NodeSurface) {
  const node: Node = makeSurfaceNode("path", { kind: "rect", surface });
  const store = new DocumentStore({ document: makeSurfaceDocument([node]) });
  render(<Harness store={store} />);
  return store;
}

const surfaceOf = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes[0]!.surface;

function commit(label: string, value: string) {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

beforeEach(() => {
  localStorage.clear();
  setNetworkPart(null);
  resetLocaleCacheForTests();
});

describe("ED31 curve split UI", () => {
  it("no longer says the canvas ignores curves and networks", () => {
    setup({ curves: [CURVE], network: NETWORK });
    expect(screen.queryByText(/Płótno jeszcze nie rysuje krzywych/)).toBeNull();
  });

  it("splits at t=0.5 into two halves that match the original curve, and undoes in one step", () => {
    const store = setup({ curves: [CURVE] });
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Krzywa 1: podziel" }));
    expect(surfaceOf(store)?.curves?.map((c) => c.id)).toEqual(["c1-a", "c1-b"]);
    expect(store.getRevision()).toBe(revision + 1);
    expect(curveSplitDeviation(CURVE, 0.5)).toBeLessThan(1e-4);
    const [left, right] = surfaceOf(store)!.curves!;
    expect(left!.p1).toEqual(right!.p0);
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)?.curves?.map((c) => c.id)).toEqual(["c1"]);
  });

  it("rejects t outside 0..1 and non-numbers and leaves the document unchanged", () => {
    const store = setup({ curves: [CURVE] });
    const before = JSON.stringify(store.getDocument());
    fireEvent.change(screen.getByLabelText("Krzywa 1: parametr podziału t (0–1)"), { target: { value: "1,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Krzywa 1: podziel" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Parametr t musi być większy od 0 i mniejszy od 1.");
    fireEvent.change(screen.getByLabelText("Krzywa 1: parametr podziału t (0–1)"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Krzywa 1: podziel" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Podaj poprawną liczbę.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("ED30 vector network UI", () => {
  it("moves a shared vertex and keeps the edge endpoints", () => {
    const store = setup({ network: NETWORK });
    commit("Wierzchołek v: X", "4");
    commit("Wierzchołek v: Y", "5");
    const network = surfaceOf(store)!.network!;
    expect(network.vertices.find((v) => v.id === "v")).toMatchObject({ x: 4, y: 5 });
    expect(network.edges.filter((e) => e.a === "v").map((e) => e.id)).toEqual(["e1", "e2", "e3"]);
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.network!.vertices.find((v) => v.id === "v")).toMatchObject({ x: 4, y: 1 });
  });

  it("deletes one edge, keeps the others and opens the region", () => {
    const store = setup({ network: NETWORK });
    fireEvent.click(screen.getByRole("button", { name: "Usuń krawędź e1" }));
    const network = surfaceOf(store)!.network!;
    expect(network.edges.map((e) => e.id)).toEqual(["e2", "e3", "e4"]);
    expect(network.regions[0]).toMatchObject({ open: true, edge_ids: ["e4", "e2"] });
    expect(screen.getByText(/Usunięcie krawędzi otwiera region/)).toBeInTheDocument();
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.network!.edges.length).toBe(4);
  });

  it("rejects a non-numeric vertex coordinate and leaves the document unchanged", () => {
    const store = setup({ network: NETWORK });
    const before = JSON.stringify(store.getDocument());
    commit("Wierzchołek a: X", "abc");
    expect(screen.getByRole("alert")).toHaveTextContent("Podaj poprawną liczbę.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("ED30 network lists: regions, vertices, connections, SVG", () => {
  // c sits left of v, so no two edges cross.
  const PLANAR = { ...NETWORK, vertices: NETWORK.vertices.map((v) => (v.id === "c" ? { ...v, x: -10, y: 0 } : v)) };
  const TWO = {
    ...PLANAR,
    edges: [...NETWORK.edges, { id: "e5", a: "b", b: "c" }],
    regions: [NETWORK.regions[0]!, { id: "s", edge_ids: ["e2", "e5", "e3"], open: false }],
  };
  const networkOf = (store: DocumentStore) => surfaceOf(store)!.network!;

  it("lists regions, selects one without a command, clears and sets its fill in one step each", () => {
    const store = setup({ network: TWO });
    const list = within(screen.getByRole("list", { name: "Regiony" }));
    expect(list.getAllByRole("listitem")).toHaveLength(2);
    const revision = store.getRevision();
    fireEvent.click(list.getByRole("button", { name: "Pokaż na płótnie region s" }));
    expect(list.getByRole("button", { name: "Pokaż na płótnie region s" })).toHaveAttribute("aria-pressed", "true");
    expect(getNetworkPart()).toEqual({ nodeId: "path", kind: "region", id: "s" });
    expect(store.getRevision()).toBe(revision);
    fireEvent.click(list.getByRole("button", { name: "Usuń wypełnienie regionu s" }));
    expect(networkOf(store).regions.map((r) => r.open)).toEqual([false, true]);
    expect(networkOf(store).regions[1]!.edge_ids).toHaveLength(3);
    expect(list.getByText("Bez wypełnienia")).toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: "Wypełnij region s" }));
    expect(networkOf(store).regions).toEqual(TWO.regions);
    expect(store.getRevision()).toBe(revision + 2);
    expect(store.undo().ok).toBe(true);
    expect(networkOf(store).regions[1]!.open).toBe(true);
  });

  it("an open region cannot be filled; the area left by the deleted edge can", () => {
    const store = setup({ network: TWO });
    fireEvent.click(screen.getByRole("button", { name: "Usuń krawędź e2" })); // shared by both regions
    expect(networkOf(store).regions.map((r) => r.open)).toEqual([true, true]);
    expect(screen.getByRole("button", { name: "Wypełnij region r" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Wypełnij zamknięty obszar 1" }));
    expect(networkOf(store).regions).toHaveLength(1);
    expect(networkOf(store).regions[0]!.open).toBe(false);
    expect([...networkOf(store).regions[0]!.edge_ids].sort()).toEqual(["e1", "e3", "e4", "e5"]);
  });

  it("adds a vertex on an edge, deletes a vertex, and connects two vertices", () => {
    const store = setup({ network: PLANAR });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wierzchołek w połowie krawędzi e4" }));
    expect(networkOf(store).vertices.at(-1)).toEqual({ id: "vertex-1", x: 5, y: 5 });
    expect(networkOf(store).regions[0]).toMatchObject({ open: false });
    fireEvent.click(screen.getByRole("button", { name: "Usuń wierzchołek vertex-1" }));
    expect(networkOf(store).vertices).toHaveLength(4);
    expect(networkOf(store).regions[0]).toMatchObject({ open: false });
    fireEvent.change(screen.getByLabelText("Od wierzchołka"), { target: { value: "b" } });
    fireEvent.change(screen.getByLabelText("Do wierzchołka"), { target: { value: "c" } });
    fireEvent.click(screen.getByRole("button", { name: "Połącz wierzchołki" }));
    expect(networkOf(store).edges).toHaveLength(5);
    expect(networkOf(store).regions).toHaveLength(2);
    const before = JSON.stringify(store.getDocument());
    fireEvent.click(screen.getByRole("button", { name: "Połącz wierzchołki" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Te punkty są już połączone.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });

  it("refuses to delete the last edge", () => {
    const store = setup({ network: { vertices: NETWORK.vertices.slice(0, 2), edges: [NETWORK.edges[0]!], regions: [] } });
    fireEvent.click(screen.getByRole("button", { name: "Usuń krawędź e1" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Sieć potrzebuje co najmniej jednej krawędzi");
    expect(networkOf(store).edges).toHaveLength(1);
  });

  it("converts a straight path to a network in one step; a curved path has no such button", () => {
    const store = setup({ curves: OPEN_PATH, path_open: true });
    fireEvent.click(screen.getByRole("button", { name: "Zamień na sieć wektorową" }));
    expect(networkOf(store).edges).toHaveLength(3);
    expect(surfaceOf(store)!.curves).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.curves).toHaveLength(3);
    cleanup();
    setup({ curves: [CURVE] });
    expect(screen.queryByRole("button", { name: "Zamień na sieć wektorową" })).toBeNull();
  });

  it("downloads the network as SVG and shows what the file leaves out", async () => {
    let blob: Blob | null = null;
    const create = vi.fn((value: Blob) => {
      blob = value;
      return "blob:x";
    });
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const store = setup({ network: NETWORK, blend: { mode: "multiply", isolated: false } });
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Pobierz sieć jako SVG" }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(blob!.type).toBe("image/svg+xml");
    expect(screen.getByTestId("network-svg-status")).toHaveTextContent(/Zapisano plik SVG\..*layer blend mode/);
    expect(store.getRevision()).toBe(revision);
    click.mockRestore();
    vi.unstubAllGlobals();
  });
});

// D64: join the ends of a stored path and delete a point.
const SEG = (id: string, x0: number, y0: number, x1: number, y1: number) => ({
  id,
  p0: { x: x0, y: y0 },
  c1: { x: x0, y: y0 },
  c2: { x: x1, y: y1 },
  p1: { x: x1, y: y1 },
});
const OPEN_PATH = [SEG("curve-1", 0, 0, 100, 0), SEG("curve-2", 100, 0, 100, 100), SEG("curve-3", 100, 100, 0, 100)];

describe("D64 Join ends and point delete", () => {
  it("joins the two open ends with one command, closes the path (path_open dropped), and undoes in one step", () => {
    const store = setup({ curves: OPEN_PATH, path_open: true });
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Połącz końce" }));
    const surface = surfaceOf(store)!;
    expect(surface.curves).toHaveLength(4);
    expect(surface.curves![3]!.p1).toEqual(OPEN_PATH[0]!.p0);
    expect(surface.curves![3]!.p0).toEqual(OPEN_PATH[2]!.p1);
    expect(surface.path_open).toBeFalsy();
    expect(store.getRevision()).toBe(revision + 1);
    expect(screen.getByRole("button", { name: "Połącz końce" })).toBeDisabled();
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.curves).toHaveLength(3);
    expect(surfaceOf(store)!.path_open).toBe(true);
  });

  it("is disabled for a path that is already closed", () => {
    setup({ curves: [...OPEN_PATH, SEG("curve-4", 0, 100, 0, 0)] });
    expect(screen.getByRole("button", { name: "Połącz końce" })).toBeDisabled();
  });

  it("deletes an inner point by merging its neighbours, and undoes in one step", () => {
    const store = setup({ curves: OPEN_PATH, path_open: true });
    expect(screen.getByRole("list", { name: "Punkty" }).querySelectorAll("li")).toHaveLength(4);
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Usuń punkt 2" }));
    const curves = surfaceOf(store)!.curves!;
    expect(curves).toHaveLength(2);
    expect(curves[0]!.p0).toEqual({ x: 0, y: 0 });
    expect(curves[0]!.p1).toEqual({ x: 100, y: 100 });
    expect(store.getRevision()).toBe(revision + 1);
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.curves).toHaveLength(3);
  });

  it("refuses to delete a point that would leave less than two and leaves the document unchanged", () => {
    const store = setup({ curves: [OPEN_PATH[0]!], path_open: true });
    const before = JSON.stringify(store.getDocument());
    fireEvent.click(screen.getByRole("button", { name: "Usuń punkt 1" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Nie można usunąć punktu");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("Corner <-> smooth toggle in the Points list", () => {
  it("makes an inner corner point smooth with symmetric handles and undoes in one step; a second press collapses it", () => {
    const store = setup({ curves: OPEN_PATH, path_open: true });
    const revision = store.getRevision();
    const original = structuredClone(surfaceOf(store)!.curves);
    expect(screen.getByRole("button", { name: "Zamień punkt 2 na gładki" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Zamień punkt 2 na gładki" }));
    expect(store.getRevision()).toBe(revision + 1);
    let [c1, c2] = surfaceOf(store)!.curves!;
    // anchor (100,0): arriving along +x, leaving along +y: tangent (1,1)/sqrt2, handle 100/3
    expect(c1!.c2.x).toBeCloseTo(100 - Math.SQRT1_2 * (100 / 3), 2);
    expect(c1!.c2.y).toBeCloseTo(-Math.SQRT1_2 * (100 / 3), 2);
    expect(c2!.c1.x).toBeCloseTo(100 + Math.SQRT1_2 * (100 / 3), 2);
    expect(c2!.c1.y).toBeCloseTo(Math.SQRT1_2 * (100 / 3), 2);
    expect(screen.getByRole("button", { name: "Zamień punkt 2 na narożny" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Zamień punkt 2 na narożny" }));
    expect(store.getRevision()).toBe(revision + 2);
    [c1, c2] = surfaceOf(store)!.curves!;
    expect(c1!.c2).toEqual(c1!.p1);
    expect(c2!.c1).toEqual(c2!.p0);

    expect(store.undo().ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.curves).toEqual(original);
  });

  it("reports an error and changes nothing when a neighbour sits on the point", () => {
    const store = setup({ curves: [SEG("curve-1", 0, 0, 0, 0), SEG("curve-2", 0, 0, 50, 0)], path_open: true });
    const before = JSON.stringify(store.getDocument());
    fireEvent.click(screen.getByRole("button", { name: "Zamień punkt 2 na gładki" }));
    expect(screen.getByRole("alert")).toHaveTextContent("nie można zamienić");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("V5-F07 the Open path box", () => {
  it("unticked, closes a path whose two ends lie on one spot", () => {
    const loop = [SEG("curve-1", 0, 0, 100, 0), SEG("curve-2", 100, 0, 100, 100), SEG("curve-3", 100, 100, 0, 0.02)];
    const store = setup({ curves: loop, path_open: true });
    fireEvent.click(screen.getByRole("checkbox", { name: "Ścieżka otwarta" }));
    const surface = surfaceOf(store)!;
    expect(surface.path_open).toBeUndefined();
    expect(surface.curves).toHaveLength(3);
    expect(surface.curves![2]!.p1).toEqual(surface.curves![0]!.p0);
  });

  it("unticked, leaves the ends of a plain line apart", () => {
    const store = setup({ curves: OPEN_PATH, path_open: true });
    fireEvent.click(screen.getByRole("checkbox", { name: "Ścieżka otwarta" }));
    expect(surfaceOf(store)!.curves).toEqual(OPEN_PATH);
  });
});

describe("V5-F07 handle numbers: bending without a pointer", () => {
  it("bends a straight segment by typing its handle, in one undo step", () => {
    const store = setup({ curves: OPEN_PATH, path_open: true });
    const revision = store.getRevision();
    expect(screen.queryByLabelText("Punkt 1: uchwyt wyjściowy Y")).toBeNull(); // made only when asked for
    fireEvent.click(screen.getByRole("button", { name: "Uchwyty punktu 1" }));
    commit("Punkt 1: uchwyt wyjściowy Y", "-40");
    expect(surfaceOf(store)!.curves![0]!.c1).toEqual({ x: 0, y: -40 });
    expect(store.getRevision()).toBe(revision + 1);
    expect(screen.queryByLabelText("Punkt 1: uchwyt wejściowy Y")).toBeNull(); // the first point of an open path
    expect(store.undo().ok).toBe(true);
    expect(surfaceOf(store)!.curves![0]!.c1).toEqual({ x: 0, y: 0 });
  });
});

describe("V5-F07 a path with more points than are edited one by one", () => {
  it("says why instead of listing them, and keeps every curve", () => {
    const curves = Array.from({ length: PATH_EDIT_LIMIT + 1 }, (_, i) => {
      const [p0, p1] = [{ x: i, y: i % 2 }, { x: i + 1, y: (i + 1) % 2 }];
      return { id: `c${i}`, p0, c1: { ...p0 }, c2: { ...p1 }, p1 };
    });
    const store = setup({ curves, path_open: true });
    expect(screen.getByText(/ma 2002 punktów/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Punkty" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Krzywe" })).toBeNull();
    expect(surfaceOf(store)!.curves).toHaveLength(PATH_EDIT_LIMIT + 1);
  }, 60_000);

  it("does not split a full path past the points that are edited one by one", () => {
    const curves = Array.from({ length: PATH_EDIT_LIMIT - 1 }, (_, i) => {
      const [p0, p1] = [{ x: i, y: i % 2 }, { x: i + 1, y: (i + 1) % 2 }];
      return { id: `c${i}`, p0, c1: { ...p0 }, c2: { ...p1 }, p1 };
    });
    const store = setup({ curves, path_open: true });
    // Looked up straight in the page: a search by role through thousands of rows takes minutes.
    fireEvent.click(document.querySelector('[aria-label="Krzywa 1: podziel"]')!);
    expect(surfaceOf(store)!.curves).toHaveLength(PATH_EDIT_LIMIT - 1);
    expect(document.querySelector('[role="alert"]')).toHaveTextContent("ma już 2000 punktów");
  }, 60_000);
});
