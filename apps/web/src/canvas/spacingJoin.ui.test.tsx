// V5-F08, 0.4.7 on the line of 0.4.6: what equal spacing, repeat and the handles on the canvas have to keep of what
// came since their base.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createFollowingStore, DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { buildArrange } from "./arrange.ts";
import { duplicateSelectionCommand, repeatCommand } from "./duplicate.ts";
import { layoutEdit } from "./layoutEdit.ts";
import { layoutHandles } from "./layoutHandles.ts";
import { cardFromLayers } from "./slot.fixture.ts";
import { resolveBinding } from "../editor/keymap.ts";
import { setLocale } from "../i18n/index.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const sceneFor = (doc: Document, width: number, height: number): RendererScene => {
  const nodes = doc.manifest.pages[0]!.nodes;
  const at = (node: Node): { x: number; y: number } => {
    const parent = node.parent_id ? nodes.find((item) => item.id.value === node.parent_id!.value)! : null;
    return { x: node.geometry.x + (parent?.geometry.x ?? 0), y: node.geometry.y + (parent?.geometry.y ?? 0) };
  };
  return {
    revision: doc.manifest.revision,
    width,
    height,
    layoutContentHash: String(doc.manifest.revision),
    nodes: nodes.map((n) => ({ id: n.id.value, kind: n.kind, ...n.geometry, ...at(n), painted: true })),
    diagnostics: [],
    png: new Uint8Array(0),
    rgba: new Uint8Array(width * height * 4),
  };
};
const fake = async (): Promise<RustRenderer> => ({
  project: sceneFor,
  projectShapes: sceneFor,
  projectWire: () => { throw new Error("unused"); },
  projectShapesWire: () => { throw new Error("unused"); },
  hitTest: () => null,
  dispose: () => {},
});

let store: DocumentStore;

function opened(nodes: Node[], tokens: Document["tokens"] = []): Document {
  const document: Document = boxDocument(nodes);
  document.tokens = tokens;
  document.manifest.pages[0]!.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  store = new DocumentStore({ document });
  return store.getDocument();
}

const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const pageId = () => store.getDocument().manifest.pages[0]!.id.value;
const scene = () => sceneFor(store.getDocument(), 2000, 1500).nodes;

function Harness({ selected }: { selected: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [chosen, setChosen] = React.useState(selected);
  return (
    <CanvasViewport
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => {}}
      selection={chosen}
      onSelectionChange={setChosen}
      initialCamera={{ x: 0, y: 0, zoom: 1 }}
      loadRenderer={fake}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

async function show(selected: string[]): Promise<HTMLElement> {
  render(<Harness selected={selected} />);
  const view = screen.getByRole("application", { name: "Design canvas" });
  view.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 2000, bottom: 1500, width: 2000, height: 1500, toJSON: () => ({}) }) as DOMRect;
  await waitFor(() => expect(window.document.querySelector("[data-space-handle]")).not.toBeNull());
  return view;
}

const handle = (key: string) => window.document.querySelector<HTMLElement>(`[data-space-handle="${key}"]`)!;
function drag(view: HTMLElement, key: string, dx: number, dy: number) {
  fireEvent.pointerDown(handle(key), { button: 0, pointerId: 1, clientX: 500, clientY: 500 });
  fireEvent.pointerMove(view, { pointerId: 1, buttons: 1, clientX: 500 + dx, clientY: 500 + dy });
  fireEvent.pointerUp(view, { pointerId: 1, clientX: 500 + dx, clientY: 500 + dy });
}

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
});

describe("a layer repeated into a grid", () => {
  it("makes copies that hold all that a duplicate holds", () => {
    const rich = boxNode("card", null, ["label"], {
      geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
      semantic_role: "private",
      export_settings: [{ format: "jpg", suffix: "-a" }],
      guides: [{ id: parseId("g"), axis: "x", position: 12 }],
      layout_grids: [{ id: parseId("sq"), kind: "square", size: 8, visible: true }],
      baseline_grid: { offset: 1, step: 8, visible: true },
      token_bindings: { radius: parseId("r") },
    } as Partial<Node>);
    const label = boxNode("label", "card", [], { locked: true, visible: false, semantic_role: "private" });
    const token = { id: parseId("r"), name: "r", kind: { kind: "radius" }, value: 4, alias: null } as Document["tokens"][number];
    const document = opened([rich, label], [token]);
    let n = 0;
    const ids = () => `copy-${(n += 1)}`;
    const twin = duplicateSelectionCommand({ document, pageId: pageId(), selection: ["card"], memory: null, offset: { x: 96, y: 0 }, makeId: ids });
    n = 0;
    const repeated = repeatCommand({ document, pageId: pageId(), id: "card", columns: 2, rows: 1, gap: 16, sceneNodes: scene(), makeId: ids });
    if (!twin.ok || !repeated.ok) throw new Error("refused");
    expect(repeated.batch.operations).toEqual(twin.batch.operations);
  });
});

describe("tidy up and the layers that stay", () => {
  const rect = (id: string, x: number, y: number, more: Partial<Node> = {}): Node =>
    boxNode(id, null, [], { kind: "rect", geometry: { x, y, width: 100, height: 60, rotation: 0 }, ...more });
  const tidy = (selection: string[]) => {
    const built = buildArrange({ document: store.getDocument(), pageId: pageId(), selection, sceneNodes: scene().filter((box) => node(box.id).visible), action: { kind: "tidy" }, whole: true });
    if (built.ok && built.batch.operations.length > 0) applyCanvasCommand(store, built.batch);
    return built.message;
  };

  it("leaves a hidden layer where it is and calls it hidden, not locked", () => {
    opened([rect("a", 0, 0), rect("b", 130, 6), rect("h", 400, 400, { visible: false }), rect("l", 600, 6, { locked: true })]);
    const said = tidy(["a", "b", "h", "l"]);
    expect(said).toContain("Locked layers that stayed: 1.");
    expect(said).toContain("Hidden layers that stayed: 1.");
    expect([node("h").geometry.x, node("h").geometry.y]).toEqual([400, 400]);
    expect(node("b").geometry.y).toBe(node("a").geometry.y);
  });

  it("says the same in Polish", () => {
    setLocale("pl");
    opened([rect("a", 0, 0), rect("b", 130, 6), rect("h", 400, 400, { visible: false })]);
    expect(tidy(["a", "b", "h"])).toContain("Ukryte warstwy zostały na miejscu: 1.");
  });
});

describe("a gap or padding that a token holds, dragged on the canvas", () => {
  const space = (id: string, value: number) => ({ id: parseId(id), name: id, kind: { kind: "spacing" }, value, alias: null }) as Document["tokens"][number];
  const child = (id: string, x: number, y = 20): Node => boxNode(id, "f", [], { kind: "rect", geometry: { x, y, width: 80, height: 60, rotation: 0 } });
  const wrapping = (bindings: Record<string, string>, kind: "row" | "wrap" = "row"): Node[] => [
    boxNode("f", null, ["a", "b", "c"], {
      geometry: { x: 100, y: 100, width: 220, height: 200, rotation: 0 },
      layout: {
        kind, gap: 20, padding: { top: 20, right: 20, bottom: 20, left: 20 }, align: "start",
        ...(kind === "wrap" ? { row_gap: 10 } : {}),
      } as Node["layout"],
      token_bindings: Object.fromEntries(Object.entries(bindings).map(([key, value]) => [key, parseId(value)])),
    }),
    child("a", 20),
    child("b", 120),
    child("c", 20, 90),
  ];
  const layout = () => node("f").layout as Extract<Node["layout"], { kind: "wrap" }>;

  it("lets go of the token of one side, and the drag starts from what is drawn", async () => {
    opened(wrapping({ padding_left: "s" }), [space("s", 32)]);
    const view = await show(["f"]);
    drag(view, "left", 8, 0);
    expect(layout().padding).toEqual({ top: 20, right: 20, bottom: 20, left: 40 });
    expect(node("f").token_bindings?.padding_left).toBeUndefined();
    expect(window.document.body.textContent).toContain("Unlinked from the token.");
    store.undo();
    expect(node("f").token_bindings?.padding_left?.value).toBe("s");
  });

  it("lets go of the token of the space between rows", async () => {
    opened(wrapping({ row_gap: "s" }, "wrap"), [space("s", 12)]);
    const view = await show(["f"]);
    drag(view, "row-0", 0, 6);
    expect(layout().row_gap).toBe(24);
    expect(node("f").token_bindings?.row_gap).toBeUndefined();
  });

  it("keeps the token of a side that the drag does not touch", async () => {
    opened(wrapping({ padding_top: "s" }), [space("s", 32)]);
    const view = await show(["f"]);
    drag(view, "left", 8, 0);
    expect(layout().padding.left).toBe(28);
    expect(layout().padding.top).toBe(20);
    expect(node("f").token_bindings?.padding_top?.value).toBe("s");
  });

  it("starts from the value of the mode of the frame, and lets go of the token as typing does", async () => {
    const nodes = wrapping({ gap: "s" });
    nodes[0] = { ...nodes[0]!, modes: { density: "wide" } } as Node;
    const document: Document = boxDocument(nodes);
    document.token_collections = [{ id: parseId("density"), name: "Density", modes: [{ id: "tight", name: "Tight" }, { id: "wide", name: "Wide" }], default_mode: "tight" }];
    document.tokens = [{ ...space("s", 20), collection: parseId("density"), mode_values: { wide: { value: 32 } } }] as Document["tokens"];
    document.manifest.pages[0]!.ordered_root_ids = [parseId("f")];
    store = new DocumentStore({ document });
    const view = await show(["f"]);
    drag(view, "gap-0-0", 8, 0);
    expect(layout().gap).toBe(48);
    expect(node("f").token_bindings?.gap).toBeUndefined();
    expect(window.document.body.textContent).toContain("Unlinked from the token.");
    store.undo();
    expect(node("f").token_bindings?.gap?.value).toBe("s");
    expect(layout().gap).toBe(20);
  });

  it("names only the values that were set", () => {
    opened(wrapping({ padding_left: "s", padding_top: "s", gap: "s" }), [space("s", 32)]);
    const edit = layoutEdit(node("f"), node("f").layout, ["padding", "padding_left"]);
    expect(edit.released).toBe(true);
    expect(edit.operations.filter((operation) => operation.kind === "BindToken").map((operation) => (operation as { property: string }).property)).toEqual(["padding_left"]);
  });
});

describe("a gap dragged on the source of a component", () => {
  it("reaches the component and its instances as typing does, in one step of undo", async () => {
    const card = cardFromLayers();
    store = createFollowingStore({ document: card.document });
    const laid = applyCanvasCommand(store, {
      expected_revision: store.getRevision(),
      operations: [{ kind: "SetLayout", id: parseId("card"), layout: { kind: "column", gap: 30, padding: { top: 10, right: 10, bottom: 10, left: 10 }, align: "start" } }],
    });
    expect(laid.ok).toBe(true);
    const template = () => store.getDocument().components[0]!.nodes.find((item) => item.parent_id === null || item.parent_id === undefined)!.layout as Extract<Node["layout"], { kind: "column" }>;
    expect(template().gap).toBe(30);
    const view = await show(["card"]);
    drag(view, "gap-0-0", 0, 5);
    expect((node("card").layout as { gap: number }).gap).toBe(40);
    expect(template().gap).toBe(40);
    store.undo();
    expect(template().gap).toBe(30);
    expect((node("card").layout as { gap: number }).gap).toBe(30);
  });
});

describe("the handles on the canvas", () => {
  it("lie under the handles that resize, turn and round, which win where they meet", async () => {
    opened([
      boxNode("f", null, ["a"], { geometry: { x: 100, y: 100, width: 400, height: 200, rotation: 0 }, layout: { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
      boxNode("a", "f", [], { kind: "rect", geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 } }),
    ]);
    await show(["f"]);
    const spacing = handle("top");
    for (const selector of ["[data-handle=\"se\"]", "[data-turn=\"se\"]"]) {
      const own = window.document.querySelector(selector)!;
      // Later in the document is nearer to the person.
      expect(spacing.compareDocumentPosition(own) & Node_FOLLOWING, selector).toBeTruthy();
    }
  });

  it("have no bars between layers too small to stand between", () => {
    const layout = { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } as const;
    const many = Array.from({ length: 30 }, (_, index) => ({ x: index * 10, y: 0, width: 10, height: 40 }));
    const gaps = (zoom: number) => layoutHandles(layout, { width: 300, height: 200 }, many, zoom).filter((item) => item.kind === "gap").length;
    expect(gaps(0.5)).toBe(0);
    expect(gaps(1)).toBe(29);
  });
});

describe("the new keys", () => {
  it.each([
    ["tidy-up", "Alt+Shift+T"],
    ["pack-layers", "Alt+Shift+P"],
  ])("give way to a person's own command on %s", (id, combo) => {
    expect(resolveBinding(id, combo, { profile: "default", overrides: {} })).toBe(combo);
    expect(resolveBinding(id, combo, { profile: "custom", overrides: { outline: combo } })).toBeNull();
    expect(resolveBinding(id, combo, { profile: "custom", overrides: { outline: combo, [id]: "Mod+Alt+9" } })).toBe("Mod+Alt+9");
  });
});

const Node_FOLLOWING = window.Node.DOCUMENT_POSITION_FOLLOWING;
