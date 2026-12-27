// Stage 5: the inspector and the library in the look of Forma, on the real DocumentStore.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Component, type Node, type Token } from "@layouthero/core";
import { PageBar } from "../editor/PageBar.tsx";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { LibraryEditor } from "./LibraryEditor.tsx";
import { shownGeometry } from "./shownGeometry.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import type { SceneBox } from "./types.ts";

function setup(nodes: Node[], selection: string[], { scene, components = [], tokens = [] }: { scene?: SceneBox[]; components?: Component[]; tokens?: Token[] } = {}) {
  const document = { ...makeSurfaceDocument(nodes), components, tokens };
  const store = new DocumentStore({ document });
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId="page-1"
        selection={selection}
        projectedNodes={scene}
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
  render(<Harness />);
  const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
  return { store, node };
}

const type = (label: string | RegExp, value: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

const box = (id: string, x: number, y: number, width: number, height: number) => ({ id, x, y, width, height, rotation: 0 }) as unknown as SceneBox;

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("fills", () => {
  it("shows the plain colour as the fill, and the first fill of a list starts with it: one undo step each way", () => {
    const { store, node } = setup([makeSurfaceNode("r1")], ["r1"]);
    const part = screen.getByRole("heading", { name: "Wypełnienie" }).closest("details")!;
    expect(part).toHaveAttribute("open");
    expect(within(part).getByDisplayValue("#0A141E")).toBeInTheDocument();
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj wypełnienie" }));
    expect(store.getRevision()).toBe(revision + 1);
    expect(node("r1").surface?.fills?.map((fill) => fill.paint)).toEqual([{ kind: "solid", color: { r: 10, g: 20, b: 30, a: 255 } }]);
    expect(store.undo().ok).toBe(true);
    expect(node("r1").surface?.fills ?? []).toEqual([]);
  });

  it("keeps the colour under a list of fills in view, and takes it away together with its token in one undo step", () => {
    const { store, node } = setup([makeSurfaceNode("r1", { surface: { fills: [{ id: "f", visible: true, opacity: 0.5, blend: "normal", paint: { kind: "solid", color: { r: 255, g: 0, b: 0, a: 255 } } }] } } as Partial<Node>)], ["r1"]);
    const part = within(screen.getByRole("heading", { name: "Wypełnienie" }).closest("details")!);
    const codes = () => part.getAllByRole("textbox").map((field) => (field as HTMLInputElement).value).filter((value) => value.startsWith("#"));
    // The one in front comes first.
    expect(codes()).toEqual(["#FF0000", "#0A141E"]);
    // The opacity of the colour itself is in its code; the row has one opacity, the one of the fill.
    const front = screen.getByLabelText("Wypełnienie 1: kolor");
    fireEvent.change(front, { target: { value: "#00FF0080" } });
    fireEvent.blur(front);
    expect(node("r1").surface?.fills?.[0]).toMatchObject({ opacity: 0.5, paint: { color: { r: 0, g: 255, b: 0, a: 128 } } });
    expect(codes()).toEqual(["#00FF0080", "#0A141E"]);
    fireEvent.change(front, { target: { value: "#FF0000FF" } });
    fireEvent.blur(front);
    const revision = store.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Usuń wypełnienie" }));
    expect(store.getRevision()).toBe(revision + 1);
    expect(node("r1").paint).toEqual({ kind: "none" });
    expect(codes()).toEqual(["#FF0000"]);
    expect(store.undo().ok).toBe(true);
    expect(node("r1").paint).toMatchObject({ kind: "solid", r: 10 });
  });

  it("opens a closed part when something is added to it", () => {
    const { node } = setup([makeSurfaceNode("r1")], ["r1"]);
    const part = screen.getByRole("heading", { name: "Cienie" }).closest("details")!;
    expect(part).not.toHaveAttribute("open");
    fireEvent.click(screen.getByRole("button", { name: "Dodaj cień zewnętrzny" }));
    expect(node("r1").surface?.shadows).toHaveLength(1);
    expect(part).toHaveAttribute("open");
  });
});

describe("corner radius", () => {
  it("one field sets the radius of all corners, also of a layer with four different ones", () => {
    const { store, node } = setup([makeSurfaceNode("r1", { surface: { corners: { radii: [4, 8, 12, 16], proportion_lock: false, smooth: 0 } } } as Partial<Node>)], ["r1"]);
    const revision = store.getRevision();
    expect(screen.getByLabelText("Promień narożników")).toHaveValue("");
    type("Promień narożników", "10");
    expect(store.getRevision()).toBe(revision + 1);
    expect(node("r1").surface?.corners?.radii ?? [node("r1").radius, node("r1").radius, node("r1").radius, node("r1").radius]).toEqual([10, 10, 10, 10]);
  });

  it("shows the radius of the token, and a number typed over it takes the place of the token in one undo step", () => {
    const token = { id: { value: "round" }, name: "Round", kind: { kind: "radius" }, value: 18, alias: null } as Token;
    const layer = makeSurfaceNode("r1", { token_bindings: { radius: { value: "round" } } } as Partial<Node>);
    const { store, node } = setup([layer], ["r1"], { tokens: [token] });
    expect(screen.getByLabelText("Promień narożników")).toHaveValue("18");
    // The smoothing is the layer's own, so the token stays.
    fireEvent.click(screen.getByRole("button", { name: "Każdy narożnik osobno" }));
    type("Gładkość narożników (0–1)", "0,5");
    expect(node("r1").token_bindings?.radius).toEqual({ value: "round" });
    expect(node("r1").surface?.corners?.smooth).toBe(0.5);
    const revision = store.getRevision();
    type("Promień: lewy górny", "4");
    expect(node("r1").token_bindings?.radius).toBeUndefined();
    expect(node("r1").surface?.corners).toMatchObject({ radii: [4, 18, 18, 18], smooth: 0.5 });
    expect(store.getRevision()).toBe(revision + 1);
    expect(store.undo().ok).toBe(true);
    expect(node("r1").token_bindings?.radius).toEqual({ value: "round" });
  });
});

describe("numbers of layers in an auto layout", () => {
  const nodes = () => [
    makeSurfaceNode("row", { kind: "frame", name: "Row", children: [{ value: "a" }, { value: "b" }], layout: { kind: "row", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } } as Partial<Node>),
    makeSurfaceNode("a", { parent_id: { value: "row" }, size_mode: ["fill", "fixed"] } as Partial<Node>),
    makeSurfaceNode("b", { parent_id: { value: "row" }, size_mode: ["hug", "fixed"] } as Partial<Node>),
  ];
  const scene = [box("row", 200, 100, 400, 40), box("a", 200, 100, 270, 40), box("b", 480, 100, 120, 40)];

  it("are the ones on the canvas, in the frame they lie in", () => {
    const page = makeSurfaceDocument(nodes()).manifest.pages[0]!;
    expect(shownGeometry(page, page.nodes[2]!, scene)).toMatchObject({ x: 280, y: 0, width: 120, height: 40 });
    // Without a picture there are only the stored numbers.
    expect(shownGeometry(page, page.nodes[2]!, null)).toMatchObject({ x: 0, y: 0, width: 100 });
  });

  it("X and Y are read only there and say why", () => {
    setup(nodes(), ["b"], { scene });
    const x = screen.getByLabelText("X");
    expect(x).toHaveValue("280");
    expect(x).toHaveAttribute("readonly");
    expect(x).toHaveAccessibleDescription(/auto layout/i);
  });

  it("a width typed for several layers makes filling and hugging sides fixed, in one undo step", () => {
    const { store, node } = setup(nodes(), ["a", "b"], { scene });
    const revision = store.getRevision();
    type("Szerokość", "90");
    expect(store.getRevision()).toBe(revision + 1);
    for (const id of ["a", "b"]) {
      expect(node(id).geometry.width).toBe(90);
      expect(node(id).size_mode).toEqual(["fixed", "fixed"]);
    }
    expect(store.undo().ok).toBe(true);
    expect(node("a").size_mode).toEqual(["fill", "fixed"]);
  });
});

describe("instance", () => {
  const button = {
    id: { value: "comp" },
    name: "Przycisk",
    root_node_id: { value: "root" },
    nodes: [makeSurfaceNode("root", { kind: "frame", name: "Tło", surface: { corners: { radii: [6, 6, 6, 6], proportion_lock: true, smooth: 0 } } } as Partial<Node>)],
    overrides_whitelist: ["paint", "radius", "layout"],
  } as unknown as Component;

  it("shows the colour and the radius it inherits, and leaves out values without a field", () => {
    const { node } = setup([makeSurfaceNode("i1", { kind: "instance", component_ref: { value: "comp" } } as Partial<Node>)], ["i1"], { components: [button] });
    const panel = within(screen.getByTestId("instance-inspector"));
    fireEvent.click(within(panel.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Tło/ }));
    expect(panel.getByRole("textbox", { name: /^Kolor/ })).toHaveValue("#0A141E");
    expect(panel.getByLabelText(/^promień/)).toHaveValue("6");
    expect(panel.queryByText(/^układ/)).toBeNull();
    type(/^promień/, "12");
    expect(node("i1").overrides).toEqual({ radius: 12 });
  });
});

describe("size modes that can work", () => {
  const modes = (name: "Tryb W" | "Tryb H") => {
    const select = screen.getByLabelText<HTMLSelectElement>(name);
    return { select, value: select.value, off: [...select.options].filter((option) => option.disabled).map((option) => option.textContent) };
  };

  it("a picture has no content to fit: that mode says so, and filling the frame is one undo step", () => {
    const { store, node } = setup([makeSurfaceNode("photo", { kind: "image" })], ["photo"]);
    expect(modes("Tryb W")).toMatchObject({ value: "fixed", off: ["Dopasuj (tylko tekst i auto layout)"] });
    fireEvent.change(modes("Tryb W").select, { target: { value: "fill" } });
    expect(node("photo").size_mode).toEqual(["fill", "fixed"]);
    expect(modes("Tryb W").value).toBe("fill");
    expect(store.undo().ok).toBe(true);
    expect(node("photo").size_mode).toEqual(["fixed", "fixed"]);
  });

  it("a text can fit its content", () => {
    setup([makeSurfaceNode("title", { kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" } } as Partial<Node>)], ["title"]);
    expect(modes("Tryb H").off).toEqual([]);
  });

  it("an instance keeps the mode of its component or fills its frame", () => {
    const id = (value: string) => ({ value });
    const root = makeSurfaceNode("root", { kind: "frame", layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }, size_mode: ["hug", "hug"] });
    const component = { id: id("button"), name: "Button", group: "Parts", root_node_id: id("root"), nodes: [root], overrides_whitelist: [], variants: [] } as unknown as Component;
    const { node } = setup([makeSurfaceNode("one", { kind: "instance", component_ref: id("button") as never })], ["one"], { components: [component] });
    // The instance itself says "fixed"; what is drawn is the mode of its component.
    expect(modes("Tryb W")).toMatchObject({ value: "hug", off: ["Stały (ustala to komponent)"] });
    fireEvent.change(modes("Tryb W").select, { target: { value: "fill" } });
    expect(node("one").size_mode[0]).toBe("fill");
    expect(modes("Tryb W")).toMatchObject({ value: "fill", off: ["Stały (ustala to komponent)"] });
  });
});

describe("pages", () => {
  it("Alt with the arrows moves the page in the list", () => {
    const document = makeSurfaceDocument([]);
    document.manifest.pages.push({ ...document.manifest.pages[0]!, id: { value: "page-2" }, name: "Second" });
    const store = new DocumentStore({ document });
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <PageBar
          document={doc}
          activePageId="page-1"
          canEdit
          onSelectPage={() => {}}
          onApply={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    const names = () => store.getDocument().manifest.pages.map((page) => page.name);
    fireEvent.keyDown(screen.getByRole("button", { name: "Page" }), { key: "ArrowDown", altKey: true });
    expect(names()).toEqual(["Second", "Page"]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Page" }), { key: "ArrowUp", altKey: true });
    expect(names()).toEqual(["Page", "Second"]);
  });
});

describe("LibraryEditor", () => {
  it("opens for editing and stays open for a new item, until the user closes it", () => {
    const { rerender, container } = render(<LibraryEditor title="Nowy token">pola</LibraryEditor>);
    const form = container.querySelector("details")!;
    expect(form).not.toHaveAttribute("open");
    rerender(<LibraryEditor title="Zmień token" open>pola</LibraryEditor>);
    expect(form).toHaveAttribute("open");
    rerender(<LibraryEditor title="Nowy token" open={false}>pola</LibraryEditor>);
    expect(form).toHaveAttribute("open");
  });
});
