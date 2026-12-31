// Percent sizes (`layout.item.1` `size_rel`): the width and height mode menus offer
// "% of the parent" and "% of the main frame", with the pixels beside the percent.
import { beforeAll, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";

function node(id: string, kind: "frame" | "rect", parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

function makeDoc(parentOver: Partial<Node> = {}, childOver: Partial<Node> = {}): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("pg"), name: "S",
        nodes: [
          node("parent", "frame", null, ["child"], {
            geometry: { x: 0, y: 0, width: 400, height: 200, rotation: 0 },
            layout: { kind: "row", gap: 10, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
            ...parentOver,
          }),
          node("child", "rect", "parent", [], childOver),
        ],
        ordered_root_ids: [parseId("parent")],
      }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

let store: DocumentStore;
type Box = { id: string; kind: string; x: number; y: number; width: number; height: number; painted: boolean };
function Harness({ selection, projectedNodes, rangeBoxes }: { selection: string[]; projectedNodes?: Box[]; rangeBoxes?: Box[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="pg"
      projectedNodes={projectedNodes ?? null}
      rangeBoxes={rangeBoxes ?? null}
      selection={selection}
      onSelectionChange={() => undefined}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

function setup(selection = ["child"]) {
  store = new DocumentStore({ document: makeDoc() });
  render(<Harness selection={selection} />);
  return userEvent.setup();
}

const child = (): Node => store.getDocument().manifest.pages[0]!.nodes[1]!;

beforeAll(() => setLocale("en"));

describe("percent sizes in the size mode menus", () => {
  it("offers % of the parent and % of the main frame and stores the percent", async () => {
    const user = setup();
    const mode = screen.getByLabelText("Width mode");
    expect([...mode.options].map((option) => option.value)).toContain("percent-parent");
    expect([...mode.options].map((option) => option.value)).toContain("percent-main");
    await user.selectOptions(mode, "percent-parent");
    expect(screen.getByTestId("size-rel-width")).toBeInTheDocument();
    await user.clear(screen.getByTestId("size-rel-width"));
    await user.type(screen.getByTestId("size-rel-width"), "50{Enter}");
    expect(child().size_rel).toEqual({ width: { percent: 50, of: "parent" } });
    expect(screen.getByText(/200 px/)).toBeInTheDocument();
  });

  /** The child in a frame of its own inside the main frame: 400 px of parent, 1,000 px of main frame. */
  function nested(over: Partial<Node> = {}): Document {
    const doc = makeDoc({ parent_id: parseId("main") }, over);
    doc.manifest.pages[0]!.nodes.unshift(node("main", "frame", null, ["parent"], { geometry: { x: 0, y: 0, width: 1000, height: 600, rotation: 0 } }));
    doc.manifest.pages[0]!.ordered_root_ids = [parseId("main")];
    return doc;
  }
  const inner = (): Node => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "child")!;

  it("stores % of the main frame when it is chosen, for both sides, and shows it", async () => {
    store = new DocumentStore({ document: nested() });
    render(<Harness selection={["child"]} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Width mode"), "percent-main");
    await user.selectOptions(screen.getByLabelText("Height mode"), "percent-main");
    expect(inner().size_rel).toEqual({ width: { percent: 10, of: "main_frame" }, height: { percent: 6.667, of: "main_frame" } });
    for (const label of ["Width mode", "Height mode"]) expect(screen.getByLabelText(label)).toHaveValue("percent-main");
    expect(screen.getByText(/About 100 px/)).toBeInTheDocument();
  });

  it("shows a stored % of the main frame, and changes it to % of the parent at the same size", async () => {
    store = new DocumentStore({ document: nested({ size_rel: { width: { percent: 30, of: "main_frame" } } }) });
    const box = (id: string, kind: string, width: number, height: number) => ({ id, kind, x: 0, y: 0, width, height, painted: true });
    render(<Harness selection={["child"]} projectedNodes={[box("main", "frame", 1000, 600), box("parent", "frame", 400, 200), box("child", "rect", 300, 40)]} />);
    expect(screen.getByLabelText("Width mode")).toHaveValue("percent-main");
    await userEvent.setup().selectOptions(screen.getByLabelText("Width mode"), "percent-parent");
    expect(inner().size_rel).toEqual({ width: { percent: 75, of: "parent" } });
  });

  it("starts at the percent that keeps the size on the canvas", async () => {
    store = new DocumentStore({ document: makeDoc({ layout: { kind: "row", gap: 0, padding: { top: 0, right: 40, bottom: 0, left: 40 }, align: "start" } }) });
    render(<Harness selection={["child"]} />);
    await userEvent.setup().selectOptions(screen.getByLabelText("Width mode"), "percent-parent");
    expect(child().size_rel).toEqual({ width: { percent: 31.25, of: "parent" } });
  });

  it("counts in the sizes of the width range that is shown", async () => {
    const doc = makeDoc();
    doc.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }];
    store = new DocumentStore({ document: doc });
    const box = (id: string, kind: string, width: number) => ({ id, kind, x: 0, y: 0, width, height: 40, painted: true });
    render(<Harness selection={["child"]} projectedNodes={[box("parent", "frame", 400), box("child", "rect", 100)]} rangeBoxes={[box("parent", "frame", 200), box("child", "rect", 80)]} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
    await user.selectOptions(screen.getByLabelText("Width mode"), "percent-parent");
    expect(child().width_overrides?.[0]?.set.size_rel).toEqual({ width: { percent: 40, of: "parent" } });
    expect(screen.getByText(/About 80 px/)).toBeInTheDocument();
  });

  it("Fixed holds the size that the percent gave", async () => {
    store = new DocumentStore({ document: makeDoc({}, { size_rel: { width: { percent: 50, of: "parent" } } }) });
    const box = (id: string, kind: string, width: number, height: number) => ({ id, kind, x: 0, y: 0, width, height, painted: true });
    render(<Harness selection={["child"]} projectedNodes={[box("parent", "frame", 400, 200), box("child", "rect", 200, 40)]} />);
    await userEvent.setup().selectOptions(screen.getByLabelText("Width mode"), "fixed");
    expect([child().geometry.width, child().size_rel]).toEqual([200, undefined]);
  });

  it("turns back to a plain mode and clears the percent", async () => {
    const user = setup();
    await user.selectOptions(screen.getByLabelText("Width mode"), "percent-parent");
    await user.clear(screen.getByTestId("size-rel-width"));
    await user.type(screen.getByTestId("size-rel-width"), "25{Enter}");
    expect(child().size_rel).toEqual({ width: { percent: 25, of: "parent" } });
    await user.selectOptions(screen.getByLabelText("Width mode"), "fill");
    expect(child().size_rel).toBeUndefined();
    expect(child().size_mode).toEqual(["fill", "fixed"]);
  });

  it("shows the drawn width of a percent axis, dashed like Fill", () => {
    store = new DocumentStore({ document: makeDoc({}, { size_rel: { width: { percent: 50, of: "parent" } } }) });
    render(<Harness selection={["child"]} projectedNodes={[{ id: "parent", kind: "frame", x: 0, y: 0, width: 400, height: 200, painted: true }, { id: "child", kind: "rect", x: 0, y: 0, width: 200, height: 40, painted: true }]} />);
    const width = document.querySelector<HTMLInputElement>('[data-geometry-field="width"]')!;
    expect(width).toHaveValue("200");
    expect(width).toHaveAttribute("data-size-follows", "percent");
  });

  it("says the limits when a percent goes past 1000, and keeps the stored percent", async () => {
    const user = setup();
    await user.selectOptions(screen.getByLabelText("Width mode"), "percent-parent");
    await user.clear(screen.getByTestId("size-rel-width"));
    await user.type(screen.getByTestId("size-rel-width"), "1001{Enter}");
    expect(screen.getByText(/between 0 and 1000/)).toBeInTheDocument();
    expect(child().size_rel).toEqual({ width: { percent: 25, of: "parent" } });
  });

  it("keeps the % hint outside the field it centres on", () => {
    store = new DocumentStore({ document: makeDoc({}, { size_rel: { width: { percent: 50, of: "parent" } } }) });
    render(<Harness selection={["child"]} />);
    const hint = screen.getByText(/200 px/);
    expect(hint.closest(".lh-inspector-field")).toBeNull();
    expect(document.querySelector('[data-testid="size-rel-width"]')?.parentElement).toHaveAttribute("data-short", "%");
  });

  it("counts About N px from the drawn size of the parent", () => {
    store = new DocumentStore({ document: makeDoc({}, { size_rel: { width: { percent: 50, of: "parent" } } }) });
    render(<Harness selection={["child"]} projectedNodes={[{ id: "parent", kind: "frame", x: 0, y: 0, width: 800, height: 200, painted: true }, { id: "child", kind: "rect", x: 0, y: 0, width: 400, height: 40, painted: true }]} />);
    expect(screen.getByText(/About 400 px/)).toBeInTheDocument();
  });

  it("disables % of the parent when the parent hugs that axis", () => {
    store = new DocumentStore({ document: makeDoc({ size_mode: ["hug", "fixed"] }) });
    render(<Harness selection={["child"]} />);
    const option = [...screen.getByLabelText("Width mode").options].find((item) => item.value === "percent-parent")!;
    expect(option.disabled).toBe(true);
    expect(option.textContent).toMatch(/hug/i);
  });

  it("warns to use Fill when two percents and the gap overflow the parent", async () => {
    const doc = makeDoc({}, { size_rel: { width: { percent: 60, of: "parent" } } });
    doc.manifest.pages[0]!.nodes.push(node("other", "rect", "parent", [], { size_rel: { width: { percent: 60, of: "parent" } } }));
    doc.manifest.pages[0]!.nodes[0]!.children = [parseId("child"), parseId("other")];
    store = new DocumentStore({ document: doc });
    render(<Harness selection={["child"]} />);
    expect(screen.getByTestId("size-rel-overflow")).toHaveTextContent(/Fill/);
  });
});

// The layout takes a percent of a grid cell and of a slot, not of the whole parent. Choosing a percent has to read
// the same room, or the layer changes its size on the canvas.
describe("a percent chosen in a grid or a slot keeps the size", () => {
  type Scene = React.ComponentProps<typeof Harness>["projectedNodes"];
  const box = (id: string, width: number, height: number, over: Record<string, unknown> = {}) => ({ id, kind: "rect", x: 0, y: 0, width, height, painted: true, ...over });

  async function choose(document: Document, scene: Scene, label: string): Promise<void> {
    store = new DocumentStore({ document });
    render(<Harness selection={["child"]} projectedNodes={scene} />);
    await userEvent.setup().selectOptions(screen.getByLabelText(label), "percent-parent");
  }

  const grid = () => makeDoc(
    { layout: { kind: "grid", columns: 2, gap: 20, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } } as Partial<Node>,
    { geometry: { x: 0, y: 0, width: 95, height: 40, rotation: 0 } },
  );
  const gridScene = () => [
    box("parent", 400, 200, { tracks: { columns: [[0, 190], [210, 190]], rows: [[0, 80]] } }),
    box("child", 95, 40),
  ] as Scene;

  it("takes the width of the cell", async () => {
    await choose(grid(), gridScene(), "Width mode");
    expect(child().size_rel).toEqual({ width: { percent: 50, of: "parent" } });
    expect(screen.getByText(/95 px/)).toBeInTheDocument();
  });

  it("takes the height of the row", async () => {
    await choose(grid(), gridScene(), "Height mode");
    expect(child().size_rel).toEqual({ height: { percent: 50, of: "parent" } });
  });

  it.each([["names the slot", "body"], ["names none", undefined]])("takes the slot, inside the padding of its frame, when the layer %s", async (_case, slot) => {
    const document = makeDoc({}, { geometry: { x: 0, y: 0, width: 45, height: 30, rotation: 0 }, ...(slot ? { slot } : {}) } as Partial<Node>);
    const holder = document.manifest.pages[0]!.nodes[0]! as unknown as Record<string, unknown>;
    holder.kind = "instance";
    holder.component_ref = parseId("card");
    holder.layout = { kind: "none" };
    (document as unknown as { components: unknown[] }).components = [{
      id: parseId("card"), name: "Card", root_node_id: parseId("tpl-root"), overrides_whitelist: [],
      slots: [{ id: "body", name: "Body", node_id: parseId("tpl-slot"), allowed_kinds: ["rect"] }],
      nodes: [
        node("tpl-root", "frame", null, ["tpl-slot"]),
        node("tpl-slot", "frame", "tpl-root", [], { geometry: { x: 0, y: 0, width: 100, height: 70, rotation: 0 }, layout: { kind: "row", gap: 0, padding: { top: 5, right: 5, bottom: 5, left: 5 }, align: "start" } } as Partial<Node>),
      ],
    }];
    const scene = [box("parent", 400, 200, { slots: [{ id: "body", x: 0, y: 0, width: 100, height: 70, shows: true }] }), box("child", 45, 30)] as Scene;
    await choose(document, scene, "Width mode");
    expect(child().size_rel).toEqual({ width: { percent: 50, of: "parent" } });
  });
});
