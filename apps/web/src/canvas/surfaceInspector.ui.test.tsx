// ED21–ED27, ED33 UI: inspector "Appearance" section on the real DocumentStore.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node, type NodeSurface } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { SurfaceInspector } from "./SurfaceInspector.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import type { Asset } from "../components/AssetPanel.tsx";
import { scanDomAccessibility } from "../a11y/scanner.ts";

function Harness({
  store,
  selection,
  assets,
}: {
  store: DocumentStore;
  selection: string[];
  assets?: readonly Asset[];
}) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="page-1"
      selection={selection}
      assets={assets}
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

function surfaceOf(store: DocumentStore, id = "r1"): NodeSurface | undefined {
  return store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!.surface;
}

function setup(node: Node = makeSurfaceNode("r1"), extra: Node[] = [], assets?: readonly Asset[]) {
  const store = new DocumentStore({ document: makeSurfaceDocument([node, ...extra]) });
  render(<Harness store={store} selection={[node.id.value]} assets={assets} />);
  return store;
}

function commitNumber(label: string, value: string) {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

function undoOnce(store: DocumentStore) {
  expect(store.undo().ok).toBe(true);
}

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

/** One field sets all four corners; the four numbers come on request, or where they differ. */
function eachCorner() {
  const button = screen.getByRole("button", { name: "Każdy narożnik osobno" });
  if (button.getAttribute("aria-pressed") === "false") fireEvent.click(button);
}

describe("ED33 corner radii UI", () => {
  it("edits one corner independently, one undo step, authored value kept", () => {
    const store = setup();
    eachCorner();
    const revision = store.getRevision();
    commitNumber("Promień: lewy górny", "12");
    expect(surfaceOf(store)?.corners?.radii).toEqual([12, 0, 0, 0]);
    expect(store.getRevision()).toBe(revision + 1);
    commitNumber("Promień: prawy dolny", "30");
    expect(surfaceOf(store)?.corners?.radii).toEqual([12, 0, 30, 0]);
    undoOnce(store);
    expect(surfaceOf(store)?.corners?.radii).toEqual([12, 0, 0, 0]);
    undoOnce(store);
    expect(surfaceOf(store)).toBeUndefined();
  });

  it("linked corners copy one radius to all four", () => {
    const store = setup();
    eachCorner();
    fireEvent.click(screen.getByLabelText("Powiąż narożniki"));
    expect(surfaceOf(store)?.corners?.proportion_lock).toBe(true);
    commitNumber("Promień: prawy górny", "8");
    expect(surfaceOf(store)?.corners?.radii).toEqual([8, 8, 8, 8]);
    fireEvent.click(screen.getByLabelText("Powiąż narożniki"));
    commitNumber("Promień: lewy dolny", "2");
    expect(surfaceOf(store)?.corners?.radii).toEqual([8, 8, 8, 2]);
  });

  it("rejects a negative radius and leaves the document unchanged", () => {
    const store = setup();
    eachCorner();
    const before = JSON.stringify(store.getDocument());
    commitNumber("Promień: lewy górny", "-3");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi wynosić co najmniej 0.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    commitNumber("Promień: lewy górny", "abc");
    expect(screen.getByRole("alert")).toHaveTextContent("Podaj poprawną liczbę.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("ED24/ED21/ED22 fill stack UI", () => {
  it("adds, restyles, reorders, hides and removes fills with one undo per action", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    expect(surfaceOf(store)?.fills?.map((f) => f.id)).toEqual(["fill-1", "fill-2"]);

    commitNumber("Wypełnienie 2: krycie (%)", "50");
    expect(surfaceOf(store)?.fills?.[1]?.opacity).toBe(0.5);

    fireEvent.change(screen.getByLabelText("Wypełnienie 1: tryb mieszania"), { target: { value: "multiply" } });
    expect(surfaceOf(store)?.fills?.[0]?.blend).toBe("multiply");

    fireEvent.click(screen.getByLabelText("Wypełnienie 1: widoczne"));
    expect(surfaceOf(store)?.fills?.[0]?.visible).toBe(false);

    fireEvent.click(screen.getByLabelText("Wypełnienie 1: wyżej w stosie"));
    expect(surfaceOf(store)?.fills?.map((f) => f.id)).toEqual(["fill-2", "fill-1"]);

    fireEvent.click(screen.getByLabelText("Wypełnienie 1: usuń"));
    expect(surfaceOf(store)?.fills?.map((f) => f.id)).toEqual(["fill-1"]);

    undoOnce(store);
    expect(surfaceOf(store)?.fills?.map((f) => f.id)).toEqual(["fill-2", "fill-1"]);
    undoOnce(store);
    expect(surfaceOf(store)?.fills?.map((f) => f.id)).toEqual(["fill-1", "fill-2"]);
  });

  it("edits linear, radial and angular gradients including stops", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "linear" } });
    let paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind).toBe("linear");
    expect(paint.kind === "gradient" && paint.gradient.stops.length).toBe(2);

    fireEvent.click(screen.getByLabelText("Gradient 1: dodaj punkt"));
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.stops.length).toBe(3);

    commitNumber("Gradient 1, punkt 1: pozycja (0–1)", "0,25");
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.stops[0]!.offset).toBe(0.25);

    commitNumber("Gradient 1: x1", "0,8");
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind === "linear" && paint.gradient.x1).toBe(0.8);

    fireEvent.click(screen.getByLabelText("Gradient 1: usuń punkt 3"));
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.stops.length).toBe(2);

    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "radial" } });
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind).toBe("radial");
    expect(paint.kind === "gradient" && paint.gradient.stops.length).toBe(2);
    commitNumber("Gradient 1: r", "0,7");
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind === "radial" && paint.gradient.r).toBe(0.7);

    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "angular" } });
    commitNumber("Gradient 1: rotation", "360");
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind === "angular" && paint.gradient.rotation).toBe(360);

    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "solid" } });
    expect(surfaceOf(store)!.fills![0]!.paint.kind).toBe("solid");
    undoOnce(store);
    expect(surfaceOf(store)!.fills![0]!.paint.kind).toBe("gradient");
  });

  it("rejects removing a stop below two and leaves the document unchanged", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "linear" } });
    const before = JSON.stringify(store.getDocument());
    const revision = store.getRevision();
    fireEvent.click(screen.getByLabelText("Gradient 1: usuń punkt 1"));
    expect(screen.getByRole("alert")).toHaveTextContent("Gradient ma co najmniej dwa kolory. Aby został jeden, zmień wypełnienie na „Kolor”.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(store.getRevision()).toBe(revision);
  });

  it("rejects an out-of-range opacity and stop offset", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "linear" } });
    const before = JSON.stringify(store.getDocument());
    commitNumber("Wypełnienie 1: krycie (%)", "150");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi mieścić się w zakresie 0–100.");
    commitNumber("Gradient 1, punkt 2: pozycja (0–1)", "2");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi mieścić się w zakresie 0–1.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("ED24 broken image repair UI", () => {
  const solidFill = {
    id: "bg",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "solid" as const, color: { r: 0, g: 0, b: 255, a: 255 } },
  };
  const brokenFill = {
    id: "img",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "image" as const, asset_ref: "missing.png", status: "broken" as const, repair_ref: "repair-1" },
  };

  it("shows repair_ref and replaces only the broken image fill with one undo step", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, brokenFill] } }));
    expect(screen.getByText(/repair-1/)).toBeInTheDocument();
    const before = JSON.stringify(surfaceOf(store)!.fills![0]);
    fireEvent.click(screen.getByRole("button", { name: "Wypełnienie 2: zamień obraz" }));
    const fills = surfaceOf(store)?.fills ?? [];
    expect(fills[1]?.paint).toEqual({ kind: "image", asset_ref: "repair-1", status: "ok" });
    expect(JSON.stringify(fills[0])).toBe(before);
    expect(screen.queryByRole("button", { name: "Wypełnienie 2: zamień obraz" })).toBeNull();
    expect(screen.queryByText(/Uszkodzony obraz/)).toBeNull();
    undoOnce(store);
    expect(surfaceOf(store)?.fills?.[1]?.paint).toEqual(brokenFill.paint);
    expect(JSON.stringify(surfaceOf(store)?.fills?.[0])).toBe(before);
  });

  it("keeps an ok image without a replace action and leaves other fills untouched", () => {
    const okFill = {
      ...brokenFill,
      paint: { kind: "image" as const, asset_ref: "ok.png", status: "ok" as const },
    };
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, okFill] } }));
    const before = JSON.stringify(store.getDocument());
    expect(screen.queryByRole("button", { name: /zamień obraz/ })).toBeNull();
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });

  it("rejects a replacement with an empty asset_ref and leaves the document unchanged", () => {
    const store = new DocumentStore({ document: makeSurfaceDocument([makeSurfaceNode("r1")]) });
    const badNode = makeSurfaceNode("r1", {
      surface: { fills: [{ ...brokenFill, paint: { ...brokenFill.paint, repair_ref: "" } }] },
    });
    let error = "";
    const before = JSON.stringify(store.getDocument());
    const revision = store.getRevision();
    render(
      <SurfaceInspector
        document={store.getDocument()}
        node={badNode}
        disabled={false}
        apply={(built) => {
          if (!built.ok) {
            error = built.message;
            return false;
          }
          const result = applyCanvasCommand(store, built.batch);
          if (!result.ok) error = result.error.message;
          return result.ok;
        }}
        onError={(message) => {
          error = message;
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Wypełnienie 1: zamień obraz" }));
    expect(error).toBe("Tej zmiany nie można wykonać. Sprawdź wartości i spróbuj ponownie.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(store.getRevision()).toBe(revision);
  });
});

describe("D06 turning a fill into an image fill", () => {
  const png: Asset = { id: "asset-img1", sha256: "sha-img1", mime_type: "image/png", byte_size: 10, url: "data:image/png;base64,AA==" };
  const font: Asset = { id: "asset-font", sha256: "sha-font", mime_type: "font/woff2", byte_size: 10, url: "blob:x" };
  const solid = {
    id: "bg",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "solid" as const, color: { r: 0, g: 0, b: 255, a: 255 } },
  };

  it("offers Image on a colour fill and starts from the first stored image, as one undo step", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solid] } }), [], [font, png]);
    const revision = store.getRevision();
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "image" } });
    expect(surfaceOf(store)?.fills?.[0]?.paint).toEqual({ kind: "image", asset_ref: "sha-img1", status: "ok" });
    expect(store.getRevision()).toBe(revision + 1);
    undoOnce(store);
    expect(surfaceOf(store)?.fills?.[0]?.paint).toEqual(solid.paint);
  });

  it("says what to do when the project has no image yet and leaves the document alone", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solid] } }), [], [font]);
    const before = JSON.stringify(store.getDocument());
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "image" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Najpierw dodaj obraz w panelu Zasoby");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("ED24 asset picker UI", () => {
  const assets: Asset[] = [
    { id: "asset-img1", sha256: "sha-img1", mime_type: "image/png", byte_size: 10, url: "data:image/png;base64,AA==" },
    { id: "asset-img2", sha256: "sha-img2", mime_type: "image/svg+xml", byte_size: 10, url: "data:image/svg+xml;base64,AA==" },
    { id: "asset-font", sha256: "sha-font", mime_type: "font/woff2", byte_size: 10, url: "blob:x" },
  ];
  const solidFill = {
    id: "bg",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "solid" as const, color: { r: 0, g: 0, b: 255, a: 255 } },
  };
  const brokenFill = {
    id: "img",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "image" as const, asset_ref: "missing.png", status: "broken" as const, repair_ref: "repair-1" },
  };
  const okFill = { ...brokenFill, paint: { kind: "image" as const, asset_ref: "old", status: "ok" as const } };
  const pickerName = "Wypełnienie 2: wybierz zasób";

  it("lists the pictures by the names people know, and no fonts", () => {
    setup(makeSurfaceNode("r1", { name: "Hero", surface: { fills: [solidFill, { ...okFill, paint: { ...okFill.paint, asset_ref: "sha-img2" } }] } }), [], assets);
    const options = [...(screen.getByLabelText(pickerName) as HTMLSelectElement).options].filter((option) => option.value).map((option) => option.text);
    expect(options).toEqual(["Obraz 1", "Hero"]);
  });

  it("sets asset_ref on the chosen broken fill only, one undo step", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, brokenFill] } }), [], assets);
    const before = JSON.stringify(surfaceOf(store)!.fills![0]);
    fireEvent.change(screen.getByLabelText(pickerName), { target: { value: "sha-img2" } });
    const fills = surfaceOf(store)?.fills ?? [];
    expect(fills[1]?.paint).toEqual({ kind: "image", asset_ref: "sha-img2", status: "ok" });
    expect(JSON.stringify(fills[0])).toBe(before);
    expect(screen.queryByRole("button", { name: "Wypełnienie 2: zamień obraz" })).toBeNull();
    undoOnce(store);
    expect(surfaceOf(store)?.fills?.[1]?.paint).toEqual(brokenFill.paint);
    expect(JSON.stringify(surfaceOf(store)?.fills?.[0])).toBe(before);
    expect(store.undo().ok).toBe(false);
  });

  it("works for an ok fill, keeps repair button for broken, and undo restores", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, okFill] } }), [], assets);
    const before = JSON.stringify(surfaceOf(store));
    fireEvent.change(screen.getByLabelText(pickerName), { target: { value: "sha-img1" } });
    expect(surfaceOf(store)?.fills?.[1]?.paint).toEqual({ kind: "image", asset_ref: "sha-img1", status: "ok" });
    undoOnce(store);
    expect(JSON.stringify(surfaceOf(store))).toBe(before);
  });

  it("keeps the repair button next to the picker for a broken fill", () => {
    setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, brokenFill] } }), [], assets);
    expect(screen.getByRole("button", { name: "Wypełnienie 2: zamień obraz" })).toBeInTheDocument();
    expect(screen.getByLabelText(pickerName).tagName).toBe("SELECT");
  });

  it("offers no picker on non-image fills and does not list what is no image", () => {
    setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, brokenFill] } }), [], assets);
    expect(screen.queryByLabelText("Wypełnienie 1: wybierz zasób")).toBeNull();
    const values = [...(screen.getByLabelText(pickerName) as HTMLSelectElement).options].map((option) => option.value);
    expect(values).toContain("sha-img1");
    expect(values).not.toContain("sha-font");
  });

  it("rejects a non-image asset with an alert and leaves the document unchanged", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, brokenFill] } }), [], assets);
    const before = JSON.stringify(store.getDocument());
    const revision = store.getRevision();
    fireEvent.change(screen.getByLabelText(pickerName), { target: { value: "sha-font" } });
    // A font does not stand in the list, so it is not found there.
    expect(screen.getByRole("alert")).toHaveTextContent("Nie znaleziono zasobu.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(store.getRevision()).toBe(revision);
  });

  it("rejects a missing asset with an alert and leaves the document unchanged", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [solidFill, brokenFill] } }), [], assets);
    const before = JSON.stringify(store.getDocument());
    fireEvent.change(screen.getByLabelText(pickerName), { target: { value: "ghost" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Nie znaleziono zasobu.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });

  it("is disabled for a locked layer", () => {
    setup(makeSurfaceNode("r1", { locked: true, surface: { fills: [solidFill, brokenFill] } }), [], assets);
    expect(screen.getByLabelText(pickerName)).toBeDisabled();
  });
});

describe("ED22 angular export note UI", () => {
  it("shows the export decision as read-only text and undo restores the rotation", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "angular" } });
    const note = screen.getByText(/Eksport gradientu kątowego: obiekt r1/);
    // 100x40 is not square: the note states what a conic-gradient would lose and that the export
    // therefore draws this layer as a PNG image.
    expect(note).toHaveTextContent(/conic-gradient.*100 × 40.*nawet o \d+(\.\d+)?°.*obraz PNG/);
    expect(note).not.toHaveTextContent(/zapisują go jako conic-gradient, który/);
    expect(note).toHaveAttribute("data-angular-export", "non-square-box");
    expect(note.tagName).toBe("P");
    expect(note.closest("button, input, select, textarea")).toBeNull();
    commitNumber("Gradient 1: rotation", "360");
    let paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind === "angular" && paint.gradient.rotation).toBe(360);
    undoOnce(store);
    paint = surfaceOf(store)!.fills![0]!.paint;
    expect(paint.kind === "gradient" && paint.gradient.kind === "angular" && paint.gradient.rotation).toBe(0);
    expect(screen.getByText(/Eksport gradientu kątowego: obiekt r1/)).toBeInTheDocument();
  });

  it("rejects an out-of-range stop offset on an angular gradient and leaves the document unchanged", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "angular" } });
    const before = JSON.stringify(store.getDocument());
    const revision = store.getRevision();
    commitNumber("Gradient 1, punkt 2: pozycja (0–1)", "2");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi mieścić się w zakresie 0–1.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(store.getRevision()).toBe(revision);
    expect(screen.getByText(/Eksport gradientu kątowego: obiekt r1/)).toHaveTextContent(/conic-gradient/);
    expect(screen.queryByText(/raster/i)).toBeNull();
  });
});

describe("ED23 stroke stack UI", () => {
  it("adds a stroke and edits align, cap, join, dash and thickness", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj obrys" }));
    expect(surfaceOf(store)?.strokes?.[0]).toMatchObject({ id: "stroke-1", align: "center", thickness: 1 });
    commitNumber("Obrys 1: grubość", "4");
    fireEvent.change(screen.getByLabelText("Obrys 1: położenie"), { target: { value: "outer" } });
    fireEvent.change(screen.getByLabelText("Obrys 1: zakończenie"), { target: { value: "round" } });
    fireEvent.change(screen.getByLabelText("Obrys 1: łączenie"), { target: { value: "bevel" } });
    commitNumber("Obrys 1: kreski (np. 4 2)", "6, 3");
    expect(surfaceOf(store)?.strokes?.[0]).toMatchObject({
      thickness: 4,
      align: "outer",
      cap: "round",
      join: "bevel",
      dash: [6, 3],
    });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj obrys" }));
    fireEvent.click(screen.getByLabelText("Obrys 1: wyżej w stosie"));
    expect(surfaceOf(store)?.strokes?.map((s) => s.id)).toEqual(["stroke-2", "stroke-1"]);
    undoOnce(store);
    expect(surfaceOf(store)?.strokes?.map((s) => s.id)).toEqual(["stroke-1", "stroke-2"]);
  });

  it("rejects inner alignment on an open path and a negative dash", () => {
    const node = makeSurfaceNode("r1", {
      surface: {
        path_open: true,
        strokes: [
          {
            id: "s1",
            visible: true,
            thickness: 2,
            align: "center",
            cap: "butt",
            join: "miter",
            dash: [],
            color: { r: 0, g: 0, b: 0, a: 255 },
          },
        ],
      },
    });
    const store = setup(node);
    const before = JSON.stringify(store.getDocument());
    fireEvent.change(screen.getByLabelText("Obrys 1: położenie"), { target: { value: "inner" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Otwarta ścieżka może mieć obrys tylko na środku linii. Ustaw obrys „Na środku”.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    commitNumber("Obrys 1: kreski (np. 4 2)", "4 -2");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi wynosić co najmniej 0.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("ED23 path_open UI", () => {
  const pathNetwork = {
    vertices: [
      { id: "v1", x: 0, y: 0 },
      { id: "v2", x: 10, y: 0 },
    ],
    edges: [{ id: "e1", a: "v1", b: "v2" }],
    regions: [],
  };
  const centerStroke = {
    id: "s1",
    visible: true,
    thickness: 2,
    align: "center" as const,
    cap: "butt" as const,
    join: "miter" as const,
    dash: [],
    color: { r: 0, g: 0, b: 0, a: 255 },
  };

  it("toggles path_open on a node with a path and undo clears it", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { network: pathNetwork, strokes: [centerStroke] } }));
    const checkbox = screen.getByLabelText("Ścieżka otwarta");
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(surfaceOf(store)?.path_open).toBe(true);
    expect(screen.getByLabelText("Ścieżka otwarta")).toBeChecked();
    undoOnce(store);
    expect(surfaceOf(store)?.path_open).toBeUndefined();
  });

  it("rejects opening a path with an inner or outer stroke and leaves the document unchanged", () => {
    const store = setup(
      makeSurfaceNode("r1", {
        surface: { network: pathNetwork, strokes: [{ ...centerStroke, align: "outer" }] },
      }),
    );
    const before = JSON.stringify(store.getDocument());
    const revision = store.getRevision();
    fireEvent.click(screen.getByLabelText("Ścieżka otwarta"));
    expect(screen.getByRole("alert")).toHaveTextContent("Otwarta ścieżka może mieć obrys tylko na środku linii. Ustaw obrys „Na środku”.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(store.getRevision()).toBe(revision);
  });

  it("hides the path_open checkbox for nodes without a path", () => {
    setup();
    expect(screen.queryByLabelText("Ścieżka otwarta")).toBeNull();
  });
});

describe("ED25 shadow UI", () => {
  it("adds outer and inner shadows and edits them", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj cień zewnętrzny" }));
    fireEvent.click(screen.getByRole("button", { name: "Dodaj cień wewnętrzny" }));
    expect(surfaceOf(store)?.shadows?.map((s) => s.kind)).toEqual(["outer", "inner"]);
    commitNumber("Cień 1: rozmycie", "24");
    commitNumber("Cień 1: przesunięcie X", "-6");
    expect(surfaceOf(store)?.shadows?.[0]).toMatchObject({ blur: 24, offset_x: -6 });
    fireEvent.change(screen.getByLabelText("Cień 2: rodzaj"), { target: { value: "outer" } });
    expect(surfaceOf(store)?.shadows?.[1]?.kind).toBe("outer");
    fireEvent.click(screen.getByLabelText("Cień 1: widoczny"));
    expect(surfaceOf(store)?.shadows?.[0]?.visible).toBe(false);
    fireEvent.click(screen.getByLabelText("Cień 2: usuń"));
    expect(surfaceOf(store)?.shadows?.map((s) => s.id)).toEqual(["shadow-1"]);
    undoOnce(store);
    expect(surfaceOf(store)?.shadows?.length).toBe(2);
  });

  it("rejects a negative blur and leaves the document unchanged", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj cień zewnętrzny" }));
    const before = JSON.stringify(store.getDocument());
    for (const field of ["rozmycie", "rozrzut"]) {
      commitNumber(`Cień 1: ${field}`, "-5");
      expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi wynosić co najmniej 0.");
      expect(JSON.stringify(store.getDocument())).toBe(before);
    }
    commitNumber("Cień 1: rozmycie", "-1");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi wynosić co najmniej 0.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("D63 mask kind in the inspector", () => {
  const masked = (kind: "alpha" | "vector") =>
    makeSurfaceNode("r1", { surface: { mask: { kind, mask_id: "m1" } } });
  const maskNode = () => makeSurfaceNode("m1", { kind: "ellipse" });

  it("shows the stored kind and switches alpha <-> vector as one undo step", () => {
    const store = setup(masked("alpha"), [maskNode()]);
    const select = screen.getByLabelText("Rodzaj maski") as HTMLSelectElement;
    expect(select.value).toBe("alpha");
    const revision = store.getRevision();
    fireEvent.change(select, { target: { value: "vector" } });
    expect(surfaceOf(store)?.mask).toEqual({ kind: "vector", mask_id: "m1" });
    expect(store.getRevision()).toBe(revision + 1);
    undoOnce(store);
    expect(surfaceOf(store)?.mask).toEqual({ kind: "alpha", mask_id: "m1" });
  });

  it("shows a stored vector mask", () => {
    setup(masked("vector"), [maskNode()]);
    expect((screen.getByLabelText("Rodzaj maski") as HTMLSelectElement).value).toBe("vector");
  });

  it("has no mask section without a mask", () => {
    setup(makeSurfaceNode("r1"), [maskNode()]);
    expect(screen.queryByLabelText("Rodzaj maski")).toBeNull();
  });
});

describe("ED26/ED27 blur and blend UI", () => {
  it("sets background blur and layer blend, then clears them", () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText("Rodzaj rozmycia"), { target: { value: "background" } });
    expect(surfaceOf(store)?.blur).toEqual({ kind: "background", radius: 8 });
    commitNumber("Promień rozmycia", "16");
    expect(surfaceOf(store)?.blur?.radius).toBe(16);
    fireEvent.change(screen.getByLabelText("Tryb mieszania warstwy"), { target: { value: "multiply" } });
    fireEvent.click(screen.getByLabelText("Izoluj grupę"));
    expect(surfaceOf(store)?.blend).toEqual({ mode: "multiply", isolated: true });
    expect(screen.queryByText(/Płótno jeszcze nie rysuje rozmycia/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Rodzaj rozmycia"), { target: { value: "none" } });
    expect(surfaceOf(store)?.blur).toBeUndefined();
    undoOnce(store);
    expect(surfaceOf(store)?.blur?.radius).toBe(16);
  });

  it("keeps an unknown stored blend mode selectable without rewriting it", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { blend: { mode: "vivid-light", isolated: false } } }));
    const select = screen.getByLabelText("Tryb mieszania warstwy") as HTMLSelectElement;
    expect(select.value).toBe("vivid-light");
    expect(within(select).getByRole("option", { name: "vivid-light" })).toBeInTheDocument();
    expect(surfaceOf(store)?.blend?.mode).toBe("vivid-light");
  });

  it("rejects a negative blur radius", () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText("Rodzaj rozmycia"), { target: { value: "layer" } });
    const before = JSON.stringify(store.getDocument());
    commitNumber("Promień rozmycia", "-4");
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość musi wynosić co najmniej 0.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });
});

describe("surface section visibility", () => {
  it("offers no corners for an icon, which is drawn from its curves", () => {
    const line = { id: "c", p0: { x: 0, y: 0 }, c1: { x: 8, y: 0 }, c2: { x: 16, y: 0 }, p1: { x: 24, y: 0 } };
    setup(makeSurfaceNode("r1", { surface: { curves: [line], drawing_box: { width: 24, height: 24, line_width: 2 } } }));
    expect(screen.queryByRole("group", { name: "Narożniki" })).toBeNull();
    expect(screen.queryByLabelText("Powiąż narożniki")).toBeNull();
  });

  it("offers a text no corners, and is disabled for locked layers", () => {
    const store = new DocumentStore({
      document: makeSurfaceDocument([
        makeSurfaceNode("t1", { kind: "text", text: { characters: "Hi", font_size: 14, font_id: "x" } } as Partial<Node>),
        makeSurfaceNode("r1", { locked: true }),
      ]),
    });
    const { unmount } = render(<Harness store={store} selection={["t1"]} />);
    expect(screen.getByRole("button", { name: "Dodaj obrys" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Promień: lewy górny")).not.toBeInTheDocument();
    unmount();
    render(<Harness store={store} selection={["r1"]} />);
    expect(screen.getByRole("button", { name: "Dodaj wypełnienie" })).toBeDisabled();
  });
});

describe("GO05/GO06 rules for the Appearance section", () => {
  it("has no critical or high scanner findings with every group populated", () => {
    const store = setup();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "linear" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj obrys" }));
    fireEvent.click(screen.getByRole("button", { name: "Dodaj cień wewnętrzny" }));
    fireEvent.change(screen.getByLabelText("Rodzaj rozmycia"), { target: { value: "layer" } });
    expect(surfaceOf(store)).toBeDefined();
    const region = screen.getByRole("region", { name: "Wygląd" });
    const report = scanDomAccessibility(region, "Inspector(Wygląd)", { requireMainLandmark: false, requireSingleH1: false });
    expect(report.findings.filter((f) => f.severity === "critical" || f.severity === "high")).toEqual([]);
    for (const control of region.querySelectorAll("input, select, button")) {
      const named =
        control.getAttribute("aria-label") ||
        (control.id && region.querySelector(`label[for="${control.id}"]`)) ||
        control.closest("label")?.textContent?.trim() ||
        control.textContent?.trim();
      expect(named, control.outerHTML).toBeTruthy();
    }
  });

  it("takes the note from the real exporters: exact on a square box, the measured shift otherwise, unfixed boxes named", () => {
    const square = makeSurfaceNode("r1", { geometry: { x: 0, y: 0, width: 80, height: 80, rotation: 0 } });
    setup(square);
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "angular" } });
    const exact = screen.getByText(/Eksport gradientu kątowego: obiekt r1/);
    expect(exact).toHaveTextContent("HTML i React zapisują go jako conic-gradient, bez utraty.");
    expect(exact).toHaveAttribute("data-angular-export", "exact");
  });

  it("names the unfixed-proportions image export and the stretch on resize for a Fill/Hug box", () => {
    setup(makeSurfaceNode("r1", { size_mode: ["fill", "fixed"] }));
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    fireEvent.change(screen.getByLabelText("Wypełnienie 1: rodzaj"), { target: { value: "angular" } });
    const note = screen.getByText(/Eksport gradientu kątowego: obiekt r1/);
    expect(note).toHaveTextContent(/proporcje pola nie są stałe.*obraz PNG w wyeksportowanym rozmiarze.*rozciągnie obraz/);
    expect(note).toHaveAttribute("data-angular-export", "unfixed-box");
  });
});

describe("image fill scale mode UI", () => {
  const imageFill = {
    id: "img",
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "image" as const, asset_ref: "sha-img1", status: "ok" as const },
  };
  const modeLabel = "Wypełnienie 1: skalowanie obrazu";
  const tileLabel = "Wypełnienie 1: skala kafelka";

  it("sets scale_mode in one undo step and shows tile scale only for tile", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [imageFill] } }));
    const before = JSON.stringify(surfaceOf(store));
    expect(screen.queryByLabelText(tileLabel)).toBeNull();
    fireEvent.change(screen.getByLabelText(modeLabel), { target: { value: "tile" } });
    expect(surfaceOf(store)?.fills?.[0]?.paint).toMatchObject({ kind: "image", scale_mode: "tile" });
    expect(screen.getByLabelText(tileLabel)).toBeInTheDocument();
    undoOnce(store);
    expect(JSON.stringify(surfaceOf(store))).toBe(before);
    expect(store.undo().ok).toBe(false);
  });

  it("choosing fill removes the key; leaving tile drops tile_scale", () => {
    const store = setup(makeSurfaceNode("r1", { surface: { fills: [imageFill] } }));
    fireEvent.change(screen.getByLabelText(modeLabel), { target: { value: "tile" } });
    commitNumber(tileLabel, "2");
    expect(surfaceOf(store)?.fills?.[0]?.paint).toMatchObject({ scale_mode: "tile", tile_scale: 2 });
    fireEvent.change(screen.getByLabelText(modeLabel), { target: { value: "fit" } });
    const fit = surfaceOf(store)?.fills?.[0]?.paint as Record<string, unknown>;
    expect(fit.scale_mode).toBe("fit");
    expect("tile_scale" in fit).toBe(false);
    fireEvent.change(screen.getByLabelText(modeLabel), { target: { value: "fill" } });
    const fill = surfaceOf(store)?.fills?.[0]?.paint as Record<string, unknown>;
    expect("scale_mode" in fill).toBe(false);
  });
});

describe("letting a token of an item go", () => {
  const RED = { r: 220, g: 20, b: 30, a: 255 };
  const strokeSetup = () => {
    const node = makeSurfaceNode("r1");
    node.surface = { strokes: [{ id: "s1", visible: true, thickness: 1, align: "center", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } }] };
    const document = makeSurfaceDocument([node]);
    document.tokens = [
      { id: { value: "red" }, name: "red", kind: { kind: "color" }, value: RED, alias: null },
      { id: { value: "thick" }, name: "thick", kind: { kind: "number" }, value: 6, alias: null },
    ];
    const store = new DocumentStore({ document });
    render(<Harness store={store} selection={["r1"]} />);
    return store;
  };
  const choose = (property: "color" | "width", value: string) => {
    const select = window.document.querySelector<HTMLSelectElement>(`[data-item-token="strokes-s1-${property}"] select`)!;
    fireEvent.change(select, { target: { value } });
  };

  it("keeps the color and the width that are seen, in one undo step", () => {
    const store = strokeSetup();
    choose("color", "red");
    choose("width", "thick");
    const revision = store.getRevision();
    choose("color", "");
    expect(store.getRevision()).toBe(revision + 1);
    expect(surfaceOf(store)!.strokes![0]).toMatchObject({ color: RED, thickness: 1, width_token: "thick" });
    expect(surfaceOf(store)!.strokes![0]).not.toHaveProperty("color_token");
    choose("width", "");
    expect(surfaceOf(store)!.strokes![0]).toMatchObject({ color: RED, thickness: 6 });
    expect(surfaceOf(store)!.strokes![0]).not.toHaveProperty("width_token");
    undoOnce(store);
    expect(surfaceOf(store)!.strokes![0]).toMatchObject({ width_token: "thick" });
  });
});
