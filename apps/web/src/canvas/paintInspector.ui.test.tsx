// V5-F04: the inspector controls of stroke sides, painted strokes, clip content and paint on text and pictures.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { newStroke } from "./surfaceEdit.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";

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

function setup(nodes: Node[], selection: string[] = [nodes[0]!.id.value]) {
  const store = new DocumentStore({ document: makeSurfaceDocument(nodes) });
  render(<Harness store={store} selection={selection} />);
  return store;
}
const nodeOf = (store: DocumentStore, id = "r1") => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const stroked = (id: string, extra: Partial<Node> = {}) => makeSurfaceNode(id, { surface: { strokes: [newStroke([])] }, ...extra });
const textNode = (extra: Partial<Node> = {}) =>
  makeSurfaceNode("r1", { kind: "text", text: { characters: "Hello", font_id: "inter", font_size: 16, font_weight: 400, line_height: 20, letter_spacing: 0, align: "left" }, ...extra });

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("strokes of chosen sides", () => {
  it("turns sides off one by one, keeps one, and writes no key for all four", () => {
    const store = setup([stroked("r1")]);
    const side = (name: string) => screen.getByRole("button", { name: `Obrys 1: ${name}` });
    fireEvent.click(side("lewy bok"));
    expect(nodeOf(store).surface?.strokes?.[0]?.sides).toEqual(["top", "right", "bottom"]);
    fireEvent.click(side("lewy bok"));
    expect(nodeOf(store).surface?.strokes?.[0]).not.toHaveProperty("sides");
    for (const name of ["prawy bok", "dolny bok", "lewy bok"]) fireEvent.click(side(name));
    expect(nodeOf(store).surface?.strokes?.[0]?.sides).toEqual(["top"]);
    expect((side("górny bok") as HTMLButtonElement).disabled).toBe(true);
  });

  it("places dashes on corners only while the stroke has dashes", () => {
    const store = setup([makeSurfaceNode("r1", { surface: { strokes: [{ ...newStroke([]), dash: [4, 2] }] } })]);
    const fit = screen.getByRole("checkbox", { name: "Obrys 1: kreski w narożnikach" });
    fireEvent.click(fit);
    expect(nodeOf(store).surface?.strokes?.[0]?.dash_fit).toBe("corners");
    const dash = screen.getByLabelText("Obrys 1: kreski (np. 4 2)");
    fireEvent.change(dash, { target: { value: "" } });
    fireEvent.blur(dash);
    expect(nodeOf(store).surface?.strokes?.[0]?.dash).toEqual([]);
    expect(nodeOf(store).surface?.strokes?.[0]).not.toHaveProperty("dash_fit");
  });

  it("offers no sides on an ellipse, which still takes a gradient", () => {
    const store = setup([stroked("r1", { kind: "ellipse" })]);
    expect(screen.queryByRole("button", { name: "Obrys 1: lewy bok" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Obrys 1: rodzaj"), { target: { value: "linear" } });
    expect(nodeOf(store).surface?.strokes?.[0]?.paint).toMatchObject({ kind: "gradient", gradient: { kind: "linear" } });
  });
});

describe("paint of a stroke", () => {
  it("goes to a gradient, changes a stop, and back to one color", () => {
    const store = setup([stroked("r1")]);
    const kind = () => screen.getByLabelText("Obrys 1: rodzaj");
    fireEvent.change(kind(), { target: { value: "radial" } });
    const offset = screen.getByLabelText("Obrys 1, gradient, punkt 1: pozycja (0–1)");
    fireEvent.change(offset, { target: { value: "0,2" } });
    fireEvent.blur(offset);
    expect(nodeOf(store).surface?.strokes?.[0]?.paint).toMatchObject({ gradient: { kind: "radial", stops: [{ offset: 0.2 }, { offset: 1 }] } });
    fireEvent.change(kind(), { target: { value: "solid" } });
    expect(nodeOf(store).surface?.strokes?.[0]).not.toHaveProperty("paint");
  });
});

describe("paint on text and pictures", () => {
  it("paints the letters of a text and drops the entries an old file kept there", () => {
    const store = setup([textNode({ surface: { strokes: [{ ...newStroke([]), thickness: 9 }] } })]);
    expect(screen.queryByLabelText("Obrys 1: grubość")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    expect(nodeOf(store).surface?.on_content).toBe(true);
    expect(nodeOf(store).surface?.fills).toHaveLength(1);
    expect(nodeOf(store).surface).not.toHaveProperty("strokes");
    expect(screen.queryByLabelText("Wypełnienie 1: tryb mieszania")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Wypełnienie 1: usuń" }));
    expect(nodeOf(store).surface).toBeUndefined();
  });

  it("outlines the letters of a text without dashes or sides", () => {
    const store = setup([textNode()]);
    fireEvent.click(screen.getByRole("button", { name: "Dodaj obrys" }));
    expect(nodeOf(store).surface?.on_content).toBe(true);
    expect(screen.queryByLabelText("Obrys 1: kreski (np. 4 2)")).toBeNull();
    expect(screen.queryByRole("button", { name: "Obrys 1: lewy bok" })).toBeNull();
  });

  it("lays a first fill over a picture, see-through enough to keep it", () => {
    const store = setup([makeSurfaceNode("r1", { kind: "image", paint: { kind: "none" } })]);
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    expect(nodeOf(store).surface?.on_content).toBe(true);
    expect(nodeOf(store).surface?.fills?.[0]).toMatchObject({ opacity: 0.3 });
  });
});

describe("clip content", () => {
  const frame = (id: string, extra: Partial<Node> = {}) => makeSurfaceNode(id, { kind: "frame", ...extra });

  it("is on for a frame until turned off, and only a frame has it", () => {
    const store = setup([frame("r1")]);
    const box = screen.getByRole("checkbox", { name: "Przycinaj zawartość" }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(nodeOf(store).clip_content).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Przycinaj zawartość" }));
    expect(nodeOf(store)).not.toHaveProperty("clip_content");
  });

  it("is mixed for frames that differ, and sets them all in one undo step", () => {
    const store = setup([frame("r1"), frame("r2", { clip_content: false }), makeSurfaceNode("r3")], ["r1", "r2", "r3"]);
    const box = screen.getByRole("checkbox", { name: "Przycinaj zawartość" }) as HTMLInputElement;
    expect(box.indeterminate).toBe(true);
    const revision = store.getRevision();
    fireEvent.click(box);
    expect(store.getRevision()).toBe(revision + 1);
    expect(nodeOf(store, "r2")).not.toHaveProperty("clip_content");
    expect(nodeOf(store, "r3")).not.toHaveProperty("clip_content");
  });
});

describe("many layers", () => {
  it("changes the sides of every stroked box, and a new color takes the place of a gradient", () => {
    const painted = { ...newStroke([]), paint: { kind: "gradient" as const, gradient: { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: { r: 0, g: 0, b: 0, a: 255 } }, { id: "b", offset: 1, color: { r: 9, g: 9, b: 9, a: 255 } }] } } };
    const store = setup([stroked("r1"), makeSurfaceNode("r2", { surface: { strokes: [painted] } }), stroked("r3", { kind: "ellipse" })], ["r1", "r2", "r3"]);
    fireEvent.click(screen.getByRole("button", { name: "Obrys: lewy bok" }));
    expect(nodeOf(store, "r1").surface?.strokes?.[0]?.sides).toEqual(["top", "right", "bottom"]);
    expect(nodeOf(store, "r2").surface?.strokes?.[0]?.sides).toEqual(["top", "right", "bottom"]);
    expect(nodeOf(store, "r3").surface?.strokes?.[0]).not.toHaveProperty("sides");
    const colour = screen.getByLabelText("Kolor obrysu");
    fireEvent.change(colour, { target: { value: "#ff0000" } });
    fireEvent.keyDown(colour, { key: "Enter" });
    fireEvent.blur(colour);
    expect(nodeOf(store, "r2").surface?.strokes?.[0]).not.toHaveProperty("paint");
    expect(nodeOf(store, "r2").surface?.strokes?.[0]?.color).toMatchObject({ r: 255, g: 0, b: 0 });
  });
});


describe("canvas color of a page", () => {
  const page = (store: DocumentStore) => store.getDocument().manifest.pages[0]!;

  it("is set with no layer selected, opaque, and goes back to the default", () => {
    const store = setup([stroked("r1")], []);
    const field = screen.getByLabelText("Kolor płótna") as HTMLInputElement;
    expect(field.placeholder).toBe("Domyślny");
    expect(screen.queryByRole("button", { name: "Przywróć domyślny kolor" })).toBeNull();
    fireEvent.change(field, { target: { value: "#20203080" } });
    fireEvent.blur(field);
    expect(page(store).canvas_color).toEqual({ r: 32, g: 32, b: 48, a: 255 });
    fireEvent.click(screen.getByRole("button", { name: "Przywróć domyślny kolor" }));
    expect(page(store)).not.toHaveProperty("canvas_color");
  });
});
