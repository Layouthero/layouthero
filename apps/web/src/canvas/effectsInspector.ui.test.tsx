// V5-F04, 0.2.6: the inspector controls of blend modes, shadows and blurs, for every kind of layer.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node } from "@layouthero/core";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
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
const surfaceOf = (store: DocumentStore, id = "r1") => nodeOf(store, id).surface;
const textNode = (extra: Partial<Node> = {}) =>
  makeSurfaceNode("r1", { kind: "text", text: { characters: "Hello", font_id: "inter", font_size: 16, font_weight: 400, line_height: 20, letter_spacing: 0, align: "left" }, ...extra });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const type = (label: string, value: string) => {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
};
const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
const optionsOf = (label: string) => Array.from((screen.getByLabelText(label) as HTMLSelectElement).options).map((o) => o.value);

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("blend modes", () => {
  it("lists all sixteen in the groups people know, for a layer and for a fill", () => {
    setup([makeSurfaceNode("r1")]);
    press("Dodaj wypełnienie");
    for (const label of ["Tryb mieszania warstwy", "Wypełnienie 1: tryb mieszania"]) {
      const select = screen.getByLabelText(label);
      expect(optionsOf(label)).toHaveLength(16);
      expect(Array.from(select.querySelectorAll("optgroup")).map((group) => [group.label, group.querySelectorAll("option").length]))
        .toEqual([["Ściemnianie", 3], ["Rozjaśnianie", 3], ["Kontrast", 3], ["Porównanie", 2], ["Barwa", 4]]);
    }
  });

  it("mixes a fill of a text too", () => {
    const store = setup([textNode()]);
    press("Dodaj wypełnienie");
    choose("Wypełnienie 1: tryb mieszania", "overlay");
    expect(surfaceOf(store)?.fills?.[0]?.blend).toBe("overlay");
  });

  it("mixes a text, and leaves no key behind when it goes back", () => {
    const store = setup([textNode()]);
    choose("Tryb mieszania warstwy", "difference");
    expect(surfaceOf(store)).toEqual({ blend: { mode: "difference", isolated: false }, on_content: true });
    expect(screen.queryByRole("checkbox", { name: "Izoluj grupę" })).toBeNull();
    choose("Tryb mieszania warstwy", "normal");
    expect(surfaceOf(store)).toBeUndefined();
  });

  it("mixes a group as one picture", () => {
    const store = setup([makeSurfaceNode("r1", { kind: "group" })]);
    expect(screen.queryByLabelText("Rodzaj rozmycia")).toBeNull();
    choose("Tryb mieszania warstwy", "multiply");
    expect(surfaceOf(store)).toEqual({ blend: { mode: "multiply", isolated: true } });
    tick("Izoluj grupę");
    expect(surfaceOf(store)).toEqual({ blend: { mode: "multiply", isolated: false } });
  });

  it("mixes a frame with layers inside as one picture", () => {
    const frame = makeSurfaceNode("r1", { kind: "frame", children: [{ value: "c1" }] });
    const store = setup([frame, makeSurfaceNode("c1", { parent_id: { value: "r1" } })]);
    choose("Tryb mieszania warstwy", "screen");
    expect(surfaceOf(store)?.blend).toEqual({ mode: "screen", isolated: true });
  });
});

describe("shadows", () => {
  it("casts a drop and an inner shadow from a text, without spread", () => {
    const store = setup([textNode()]);
    press("Dodaj cień zewnętrzny");
    expect(surfaceOf(store)?.on_content).toBe(true);
    expect(surfaceOf(store)?.shadows?.[0]).toMatchObject({ kind: "outer", spread: 0 });
    expect(screen.queryByLabelText("Cień 1: rozrzut")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Cień 1: także pod warstwą" })).toBeNull();
    press("Dodaj cień wewnętrzny");
    expect(surfaceOf(store)?.shadows?.map((s) => s.kind)).toEqual(["outer", "inner"]);
  });

  it("casts a shadow from a picture, whose box keeps its spread", () => {
    const store = setup([makeSurfaceNode("r1", { kind: "image" })]);
    press("Dodaj cień wewnętrzny");
    expect(surfaceOf(store)?.shadows?.[0]).toMatchObject({ kind: "inner" });
    expect(surfaceOf(store)).not.toHaveProperty("on_content");
    expect(screen.getByLabelText("Cień 1: rozrzut")).toBeTruthy();
  });

  it("puts a drop shadow behind the layer too, and takes that back when it turns inner", () => {
    const store = setup([makeSurfaceNode("r1")]);
    press("Dodaj cień zewnętrzny");
    tick("Cień 1: także pod warstwą");
    expect(surfaceOf(store)?.shadows?.[0]?.behind).toBe(true);
    choose("Cień 1: rodzaj", "inner");
    expect(surfaceOf(store)?.shadows?.[0]).not.toHaveProperty("behind");
    expect(screen.queryByRole("checkbox", { name: "Cień 1: także pod warstwą" })).toBeNull();
  });
});

describe("blurs", () => {
  it("adds up to three more, and removing the first keeps the others", () => {
    const store = setup([makeSurfaceNode("r1")]);
    expect(screen.queryByRole("button", { name: "Dodaj rozmycie" })).toBeNull();
    choose("Rodzaj rozmycia", "layer");
    press("Dodaj rozmycie");
    expect(surfaceOf(store)?.more_blur).toEqual([{ kind: "background", radius: 8 }]);
    type("Rozmycie 2: promień", "3");
    press("Dodaj rozmycie");
    press("Dodaj rozmycie");
    expect(surfaceOf(store)?.more_blur).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Dodaj rozmycie" })).toBeNull();
    press("Rozmycie 1: usuń");
    expect(surfaceOf(store)?.blur).toEqual({ kind: "background", radius: 3 });
    expect(surfaceOf(store)?.more_blur).toHaveLength(2);
    press("Rozmycie 3: usuń");
    press("Rozmycie 2: usuń");
    expect(surfaceOf(store)).not.toHaveProperty("more_blur");
    choose("Rodzaj rozmycia", "none");
    expect(surfaceOf(store)).toBeUndefined();
  });

  it("changes strength along a line, down the layer at first", () => {
    const store = setup([makeSurfaceNode("r1", { surface: { blur: { kind: "layer", radius: 10 } } })]);
    tick("Rozmycie 1: stopniowe");
    expect(surfaceOf(store)?.blur?.progressive).toEqual({ x0: 0.5, y0: 0, x1: 0.5, y1: 1, start: 0 });
    type("Rozmycie 1: promień na początku", "2");
    type("Rozmycie 1: koniec X (%)", "80");
    expect(surfaceOf(store)?.blur?.progressive).toEqual({ x0: 0.5, y0: 0, x1: 0.8, y1: 1, start: 2 });
    tick("Rozmycie 1: stopniowe");
    expect(surfaceOf(store)?.blur).toEqual({ kind: "layer", radius: 10 });
  });

  it("blurs a text by itself only", () => {
    const store = setup([textNode()]);
    expect(optionsOf("Rodzaj rozmycia")).toEqual(["none", "layer"]);
    choose("Rodzaj rozmycia", "layer");
    expect(surfaceOf(store)).toEqual({ blur: { kind: "layer", radius: 8 }, on_content: true });
    press("Dodaj rozmycie");
    expect(surfaceOf(store)?.more_blur).toEqual([{ kind: "layer", radius: 8 }]);
    expect(optionsOf("Rozmycie 2: rodzaj")).toEqual(["layer"]);
  });

  it("blurs a picture and what is behind it", () => {
    const store = setup([makeSurfaceNode("r1", { kind: "image" })]);
    choose("Rodzaj rozmycia", "background");
    expect(surfaceOf(store)?.blur).toEqual({ kind: "background", radius: 8 });
  });
});

describe("many layers", () => {
  const mixed = () => [
    makeSurfaceNode("r1", { surface: { blend: { mode: "multiply", isolated: false } } }),
    textNode({ id: { value: "t1" } } as Partial<Node>),
    makeSurfaceNode("g1", { kind: "group" }),
  ];
  const all = ["r1", "t1", "g1"];
  const each = (store: DocumentStore) => all.map((id) => surfaceOf(store, id));

  it("says the blend modes differ, and sets one for all in one undo step", () => {
    const store = setup(mixed(), all);
    expect((screen.getByLabelText("Tryb mieszania warstwy") as HTMLSelectElement).value).toBe("");
    const before = JSON.stringify(each(store));
    choose("Tryb mieszania warstwy", "overlay");
    expect(each(store)).toEqual([
      { blend: { mode: "overlay", isolated: false } },
      { blend: { mode: "overlay", isolated: false }, on_content: true },
      { blend: { mode: "overlay", isolated: true } },
    ]);
    store.undo();
    expect(JSON.stringify(each(store))).toBe(before);
  });

  it("gives the layers that can cast one a drop shadow, and changes it for all of them", () => {
    const store = setup(mixed(), all);
    press("Dodaj cień zewnętrzny wszystkim");
    expect(surfaceOf(store, "r1")?.shadows).toHaveLength(1);
    expect(surfaceOf(store, "t1")?.shadows).toHaveLength(1);
    expect(surfaceOf(store, "g1")?.shadows).toBeUndefined();
    type("Cienie zaznaczenia: rozmycie", "12");
    expect([surfaceOf(store, "r1")?.shadows?.[0]?.blur, surfaceOf(store, "t1")?.shadows?.[0]?.blur]).toEqual([12, 12]);
    tick("Cienie zaznaczenia: także pod warstwą");
    expect(surfaceOf(store, "r1")?.shadows?.[0]?.behind).toBe(true);
    // Letters cast their shadow behind them already.
    expect(surfaceOf(store, "t1")?.shadows?.[0]).not.toHaveProperty("behind");
    press("Usuń cienie zaznaczenia");
    expect([surfaceOf(store, "r1")?.shadows, surfaceOf(store, "t1")?.shadows]).toEqual([undefined, undefined]);
  });

  it("blurs all that can, and keeps what is behind letters sharp", () => {
    const store = setup(mixed(), all);
    choose("Rozmycie zaznaczenia: rodzaj", "layer");
    type("Rozmycie zaznaczenia: promień", "5");
    expect([surfaceOf(store, "r1")?.blur, surfaceOf(store, "t1")?.blur]).toEqual([{ kind: "layer", radius: 5 }, { kind: "layer", radius: 5 }]);
    expect(surfaceOf(store, "g1")).toBeUndefined();
    tick("Rozmycie zaznaczenia: stopniowe");
    expect(surfaceOf(store, "t1")?.blur?.progressive).toEqual({ x0: 0.5, y0: 0, x1: 0.5, y1: 1, start: 0 });
    choose("Rozmycie zaznaczenia: rodzaj", "background");
    expect([surfaceOf(store, "r1")?.blur?.kind, surfaceOf(store, "t1")?.blur?.kind]).toEqual(["background", "layer"]);
    choose("Rozmycie zaznaczenia: rodzaj", "none");
    expect([surfaceOf(store, "r1")?.blur, surfaceOf(store, "t1")]).toEqual([undefined, undefined]);
  });
});
