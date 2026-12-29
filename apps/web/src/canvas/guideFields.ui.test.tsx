// V5-F08: what the inspector does for guides and grids, without a ruler and without a pointer on the canvas.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Guide, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import type { GuideRef } from "./guideEdit.ts";
import type { SceneBox } from "./types.ts";
import { getViewPreferences } from "./viewPreferences.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";

const guide = (id: string, axis: "x" | "y", position: number, more: Partial<Guide> = {}): Guide => ({ id: parseId(id), axis, position, ...more });

function startDocument(pageGuides: Guide[] = [], frameMore: Partial<Node> = {}): Document {
  const frame = boxNode("frame", null, [], { geometry: { x: 100, y: 200, width: 600, height: 400, rotation: 0 }, ...frameMore } as Partial<Node>);
  const document = boxDocument([frame]);
  document.manifest.pages[0]!.ordered_root_ids = [frame.id];
  if (pageGuides.length > 0) document.manifest.pages[0]!.guides = pageGuides;
  return document;
}

let store: DocumentStore;
let chosenNow: GuideRef | null;

function Harness({ selection, chosen, scene }: { selection: string[]; chosen: GuideRef | null; scene?: SceneBox[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [ref, setRef] = React.useState(chosen);
  chosenNow = ref;
  return (
    <InspectorPanel
      document={doc}
      pageId={doc.manifest.pages[0]!.id.value}
      selection={selection}
      onSelectionChange={() => {}}
      projectedNodes={scene ?? null}
      guide={ref}
      onGuideChange={setRef}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

function open(document: Document, selection: string[] = [], chosen: GuideRef | null = null, scene?: SceneBox[]) {
  store = new DocumentStore({ document });
  return render(<Harness selection={selection} chosen={chosen} scene={scene} />);
}

/** A frame at canvas x 400 with a frame inside it, 20 from its left edge, and a page guide at x 500. */
function nestedDocument(): Document {
  const outer = boxNode("outer", null, ["inner"], { geometry: { x: 400, y: 0, width: 600, height: 400, rotation: 0 } } as Partial<Node>);
  const inner = boxNode("inner", "outer", [], { kind: "frame", geometry: { x: 20, y: 30, width: 200, height: 200, rotation: 0 } } as Partial<Node>);
  const document = boxDocument([outer, inner]);
  document.manifest.pages[0]!.ordered_root_ids = [outer.id];
  document.manifest.pages[0]!.guides = [guide("g", "x", 500)];
  return document;
}
const owners = () => Object.fromEntries(page().nodes.map((n) => [n.id.value, (n.guides ?? []).map((g) => g.position)]));
const belongsTo = (value: string) =>
  fireEvent.change(within(region("Selected guide")).getByLabelText("Vertical guide 1: belongs to"), { target: { value } });

const page = () => store.getDocument().manifest.pages[0]!;
const pageGuides = () => page().guides ?? [];
const frameGuides = () => page().nodes[0]!.guides ?? [];
const grids = () => page().nodes[0]!.layout_grids ?? [];
const region = (name: string) => screen.getByRole("region", { name });
/** A number field commits on Enter. */
function type(field: HTMLElement, value: string): void {
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
}

beforeEach(() => {
  window.localStorage.clear();
  setLocale("en");
});

describe("V5-F08: guides in the inspector", () => {
  it("adds a guide of the page with its direction and position, when nothing is selected", () => {
    open(startDocument());
    const guides = region("Page guides");
    fireEvent.change(within(guides).getByLabelText("Direction"), { target: { value: "y" } });
    fireEvent.change(within(guides).getByLabelText("Position (px)"), { target: { value: "321" } });
    fireEvent.click(within(guides).getByRole("button", { name: "Add guide" }));
    expect(pageGuides().map((g) => [g.axis, g.position])).toEqual([["y", 321]]);
  });

  // A merge keeps two guides whose ids differ; a counted id would be the same for both people.
  it("gives a new guide an id of its own, also when two people each add one to the same document", () => {
    const base = startDocument();
    const added = (position: string): Document => {
      const view = open(structuredClone(base));
      const guides = region("Page guides");
      fireEvent.change(within(guides).getByLabelText("Position (px)"), { target: { value: position } });
      fireEvent.click(within(guides).getByRole("button", { name: "Add guide" }));
      view.unmount();
      return store.getDocument();
    };
    // A merge keeps guides with different ids (the merge tests of the two copies); here each gets its own.
    const both = [added("10"), added("50")].flatMap((document) => document.manifest.pages[0]!.guides ?? []);
    expect(both.map((g) => g.position)).toEqual([10, 50]);
    expect(new Set(both.map((g) => g.id.value)).size).toBe(2);
  });

  it("offers the middle of a frame for a new guide of that frame", () => {
    open(startDocument(), ["frame"]);
    const guides = region("Guides");
    expect((within(guides).getByLabelText("Position (px)") as HTMLInputElement).value).toBe("300");
    fireEvent.click(within(guides).getByRole("button", { name: "Add guide" }));
    expect(frameGuides().map((g) => [g.axis, g.position])).toEqual([["x", 300]]);
    expect(pageGuides()).toEqual([]);
  });

  it("sets the exact position, locks, colors and deletes a guide of a list", () => {
    open(startDocument([], { guides: [guide("g", "x", 40)] }), ["frame"]);
    const guides = region("Guides");
    type(within(guides).getByLabelText("Vertical guide 1: X position"), "41.5");
    expect(frameGuides()[0]!.position).toBe(41.5);
    fireEvent.click(within(guides).getByLabelText("Vertical guide 1: locked on the canvas"));
    expect(frameGuides()[0]!.locked).toBe(true);
    // A lock holds the guide on the canvas, not here.
    type(within(guides).getByLabelText("Vertical guide 1: X position"), "60");
    expect(frameGuides()[0]!.position).toBe(60);
    fireEvent.click(within(guides).getByRole("button", { name: "Vertical guide 1: delete" }));
    expect(frameGuides()).toEqual([]);
  });

  it("shows the guide chosen on the canvas and gives it to the page or to a frame where it stands", () => {
    open(startDocument([guide("g", "x", 150)]), [], { owner: null, id: "g" });
    const chosen = region("Selected guide");
    const owner = within(chosen).getByLabelText("Vertical guide 1: belongs to");
    fireEvent.change(owner, { target: { value: "frame" } });
    expect(pageGuides()).toEqual([]);
    expect(frameGuides().map((g) => [g.axis, g.position])).toEqual([["x", 50]]);
    expect(chosenNow).toEqual({ owner: "frame", id: "g" });
    fireEvent.change(within(region("Selected guide")).getByLabelText("Vertical guide 1: belongs to"), { target: { value: "" } });
    expect(pageGuides().map((g) => g.position)).toEqual([150]);
  });

  it("keeps a guide where it stands when it is given to a frame inside a frame, and back", () => {
    open(nestedDocument(), [], { owner: null, id: "g" });
    belongsTo("inner");
    expect(owners().inner).toEqual([80]);
    belongsTo("outer");
    expect(owners().outer).toEqual([100]);
    belongsTo("");
    expect(pageGuides().map((g) => g.position)).toEqual([500]);
  });

  it("counts from where a frame is drawn, which a layout may move from its own numbers", () => {
    const box = (id: string, x: number): SceneBox => ({ id, kind: "frame", x, y: 0, width: 200, height: 200, rotation: 0, painted: true });
    open(nestedDocument(), [], { owner: null, id: "g" }, [box("outer", 400), box("inner", 450)]);
    belongsTo("inner");
    expect(owners().inner).toEqual([50]);
  });

  it("gives a guide over under a new id when its own is taken there", () => {
    open(startDocument([guide("guide-1", "x", 150)], { guides: [guide("guide-1", "y", 10)] }), [], { owner: null, id: "guide-1" });
    fireEvent.change(within(region("Selected guide")).getByLabelText("Vertical guide 1: belongs to"), { target: { value: "frame" } });
    expect(frameGuides().map((g) => [g.axis, g.position])).toEqual([["y", 10], ["x", 50]]);
    const [kept, moved] = frameGuides().map((g) => g.id.value);
    expect(kept).toBe("guide-1");
    expect(moved).not.toBe("guide-1");
    expect(chosenNow).toEqual({ owner: "frame", id: moved });
    expect(pageGuides()).toEqual([]);
  });

  it("changes nothing of a locked frame", () => {
    open(startDocument([], { locked: true, guides: [guide("g", "x", 40)] } as Partial<Node>), ["frame"]);
    const guides = region("Guides");
    expect((within(guides).getByLabelText("Vertical guide 1: X position") as HTMLInputElement).disabled).toBe(true);
    expect((within(guides).getByRole("button", { name: "Add guide" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("V5-F08: rows and square grids in the inspector", () => {
  it("adds rows and squares, and edits each where it stands", () => {
    open(startDocument(), ["frame"]);
    const section = region("Layout grids");
    fireEvent.change(within(section).getByLabelText("New grid"), { target: { value: "rows" } });
    fireEvent.click(within(section).getByRole("button", { name: "Save layout grid" }));
    fireEvent.change(within(section).getByLabelText("New grid"), { target: { value: "square" } });
    fireEvent.change(within(section).getByLabelText("Square size (px)"), { target: { value: "24" } });
    fireEvent.click(within(section).getByRole("button", { name: "Save layout grid" }));
    expect(grids().map((g) => g.kind)).toEqual(["rows", "square"]);
    type(within(section).getByLabelText("Grid 1: Rows"), "5");
    type(within(section).getByLabelText("Grid 2: Square size (px)"), "32");
    expect(grids()).toMatchObject([{ kind: "rows", count: 5, margin: 0, gutter: 16 }, { kind: "square", size: 32 }]);
    fireEvent.change(within(section).getByLabelText("Grid 2: kind"), { target: { value: "columns" } });
    expect(grids()[1]).toMatchObject({ kind: "columns", count: 4, margin: 0, gutter: 16 });
  });

  it("names the delete button of a grid by its place, never by its id", () => {
    open(
      startDocument([], {
        layout_grids: [
          { id: parseId("grid-8f3a1c9e"), kind: "square", size: 8, visible: true },
          { id: parseId("grid-2b7d40aa"), kind: "square", size: 16, visible: true },
        ],
      } as Partial<Node>),
      ["frame"],
    );
    const section = region("Layout grids");
    fireEvent.click(within(section).getByRole("button", { name: "Delete grid 2" }));
    expect(grids().map((g) => g.id.value)).toEqual(["grid-8f3a1c9e"]);
    expect(section.innerHTML).not.toMatch(/aria-label="[^"]*grid-[0-9a-f]{8}/);
  });

  it("refuses rows that do not fit in the height", () => {
    open(startDocument(), ["frame"]);
    const section = region("Layout grids");
    fireEvent.change(within(section).getByLabelText("New grid"), { target: { value: "rows" } });
    fireEvent.change(within(section).getByLabelText("Grid row count"), { target: { value: "40" } });
    fireEvent.click(within(section).getByRole("button", { name: "Save layout grid" }));
    expect(within(section).getByRole("alert").textContent).toBe("These rows do not fit in the height of the frame.");
    expect(grids()).toEqual([]);
  });

  it("saves the grids of a frame for new frames of this computer, and forgets them", () => {
    open(startDocument([], { layout_grids: [{ id: parseId("s"), kind: "square", size: 8, visible: true }] } as Partial<Node>), ["frame"]);
    const section = region("Layout grids");
    fireEvent.click(within(section).getByRole("button", { name: "Use for new frames" }));
    expect(getViewPreferences().newFrameGrids).toMatchObject([{ kind: "square", size: 8 }]);
    fireEvent.click(within(section).getByRole("button", { name: "Stop adding grids to new frames" }));
    expect(getViewPreferences().newFrameGrids).toEqual([]);
  });
});
