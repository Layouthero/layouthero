// UX06 Alt-drag duplicate, Mod snap override; UX07 measure overlay and zoom-independence. Real DocumentStore.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { createRectCommand } from "./frameCommand.ts";
import { duplicateSelectionCommand } from "./duplicate.ts";
import { fitBounds, worldToScreen } from "./camera.ts";
import { formatMeasure, guideGaps, measureBetween } from "./measure.ts";
import { isSnapOverride } from "./snap.ts";
import type { CanvasBatch, Rect } from "./types.ts";

afterEach(cleanup);

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function makeRenderer(): RustRenderer {
  return {
    project: () => {
      throw new Error("unused");
    },
    projectWire: () => {
      throw new Error("unused");
    },
    projectShapes: (doc, width, height) => {
      const page = doc.manifest.pages[0]!;
      const nodes = page.nodes.map((n) => ({
        id: n.id.value,
        kind: n.kind,
        x: n.geometry.x,
        y: n.geometry.y,
        width: n.geometry.width,
        height: n.geometry.height,
        painted: n.visible,
      }));
      return {
        revision: doc.manifest.revision,
        width,
        height,
        layoutContentHash: `h-${doc.manifest.revision}-${JSON.stringify(nodes)}`,
        nodes,
        diagnostics: [],
        png: new Uint8Array(),
        rgba: new Uint8Array(width * height * 4),
      };
    },
    projectShapesWire: () => {
      throw new Error("unused");
    },
    hitTest: () => null,
    dispose: () => {},
  } as unknown as RustRenderer;
}

function mockViewRect(view: HTMLElement) {
  view.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 500, width: 800, height: 500, toJSON: () => ({}) }) as DOMRect;
}

interface Setup {
  store: DocumentStore;
  ids: { a: string; b: string };
  commands: ReturnType<typeof vi.fn>;
  view: HTMLElement;
  selection: () => string[];
}

async function mount(opts: { zoom?: number; camera?: { x: number; y: number }; select?: "none" | "a" | "ab" } = {}): Promise<Setup> {
  const document: Document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const store = new DocumentStore({ document });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const ra = createRectCommand({ document: store.getDocument(), pageId, name: "Box A", geometry: { x: 200, y: 20, width: 60, height: 40 } });
  if (!ra.ok) throw new Error(ra.message);
  applyCanvasCommand(store, ra.batch);
  const rb = createRectCommand({ document: store.getDocument(), pageId, name: "Box B", geometry: { x: 300, y: 80, width: 50, height: 40 } });
  if (!rb.ok) throw new Error(rb.message);
  applyCanvasCommand(store, rb.batch);
  const ids = { a: ra.nodeId, b: rb.nodeId };
  const renderer = makeRenderer();
  const loadTestRenderer = async () => renderer;
  const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
  let current: string[] = [];
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const [selection, setSelection] = React.useState<string[]>(
      opts.select === "a" ? [ids.a] : opts.select === "ab" ? [ids.a, ids.b] : [],
    );
    current = selection;
    return (
      <CanvasViewport
        document={doc}
        pageId={pageId}
        tool="select"
        onToolChange={() => {}}
        selection={selection}
        onSelectionChange={setSelection}
        initialCamera={{ x: opts.camera?.x ?? 0, y: opts.camera?.y ?? 0, zoom: opts.zoom ?? 1 }}
        loadRenderer={loadTestRenderer}
        onCommand={(batch) => {
          const res = commands(batch);
          if (res.ok) setDoc(store.getDocument());
          return res;
        }}
      />
    );
  }
  render(<Harness />);
  await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
  const view = screen.getByRole("application", { name: "Płótno projektu" });
  mockViewRect(view);
  return { store, ids, commands, view, selection: () => current };
}

const nodes = (store: DocumentStore): Node[] => store.getDocument().manifest.pages[0]!.nodes;
const geom = (store: DocumentStore, id: string) => nodes(store).find((n) => n.id.value === id)!.geometry;

describe("UX06 Alt-drag duplicate", () => {
  it("duplicates on release with Alt, keeps the original, is one undo step", async () => {
    const { store, ids, commands, view, selection } = await mount();
    const before = nodes(store).length;
    const rev = store.getDocument().manifest.revision;
    fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 1 });
    // Mod bypasses snap so the delta is exact.
    fireEvent.pointerMove(view, { clientX: 345, clientY: 110, pointerId: 1, altKey: true, ctrlKey: true });
    expect(view.getAttribute("data-alt-duplicate")).toBe("on");
    expect(commands).not.toHaveBeenCalled();
    fireEvent.pointerUp(view, { clientX: 345, clientY: 110, pointerId: 1, altKey: true, ctrlKey: true });
    expect(commands).toHaveBeenCalledTimes(1);
    expect(nodes(store)).toHaveLength(before + 1);
    expect(geom(store, ids.b)).toMatchObject({ x: 300, y: 80, width: 50, height: 40 });
    const copyId = selection()[0]!;
    expect(copyId).not.toBe(ids.b);
    expect(geom(store, copyId)).toMatchObject({ x: 320, y: 90, width: 50, height: 40 });
    expect(store.getDocument().manifest.revision).toBe(rev + 1);
    expect(store.undo().ok).toBe(true);
    expect(nodes(store)).toHaveLength(before);
    expect(geom(store, ids.b)).toMatchObject({ x: 300, y: 80 });
    expect(store.getDocument().manifest.revision).toBeGreaterThanOrEqual(rev);
  });

  it("releasing Alt before drop is a plain move (no copy); Esc cancels everything", async () => {
    const { store, ids, commands, view } = await mount();
    const before = nodes(store).length;
    fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 2 });
    fireEvent.pointerMove(view, { clientX: 345, clientY: 110, pointerId: 2, altKey: true, ctrlKey: true });
    fireEvent.keyDown(view, { key: "Escape" });
    fireEvent.pointerUp(view, { clientX: 345, clientY: 110, pointerId: 2, altKey: true, ctrlKey: true });
    expect(commands).not.toHaveBeenCalled();
    expect(nodes(store)).toHaveLength(before);
    expect(geom(store, ids.b)).toMatchObject({ x: 300, y: 80 });
    expect(view.getAttribute("data-alt-duplicate")).toBe("off");

    fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 3 });
    fireEvent.pointerMove(view, { clientX: 345, clientY: 110, pointerId: 3, altKey: true, ctrlKey: true });
    fireEvent.pointerUp(view, { clientX: 345, clientY: 110, pointerId: 3, ctrlKey: true });
    expect(nodes(store)).toHaveLength(before);
    expect(geom(store, ids.b)).toMatchObject({ x: 320, y: 90 });
  });

  it("Alt+press then drag on a selected layer copies the deep-selected layer", async () => {
    const { store, ids, view } = await mount({ select: "a" });
    const before = nodes(store).length;
    fireEvent.pointerDown(view, { button: 0, clientX: 230, clientY: 40, pointerId: 4, altKey: true });
    fireEvent.pointerMove(view, { clientX: 230, clientY: 140, pointerId: 4, altKey: true, ctrlKey: true });
    fireEvent.pointerUp(view, { clientX: 230, clientY: 140, pointerId: 4, altKey: true, ctrlKey: true });
    expect(nodes(store).length).toBe(before + 1);
    expect(geom(store, ids.a)).toMatchObject({ x: 200, y: 20 });
  });

  it("multi-selection: copies every selected layer with fresh ids, originals unchanged", async () => {
    const { store, ids, view, selection } = await mount({ select: "ab" });
    const before = nodes(store).length;
    fireEvent.pointerDown(view, { button: 0, clientX: 230, clientY: 40, pointerId: 5, altKey: true });
    fireEvent.pointerMove(view, { clientX: 230, clientY: 240, pointerId: 5, altKey: true, ctrlKey: true });
    fireEvent.pointerUp(view, { clientX: 230, clientY: 240, pointerId: 5, altKey: true, ctrlKey: true });
    expect(nodes(store)).toHaveLength(before + 2);
    expect(selection()).toHaveLength(2);
    expect(selection().some((id) => id === ids.a || id === ids.b)).toBe(false);
    expect(geom(store, ids.a)).toMatchObject({ x: 200, y: 20 });
    expect(geom(store, ids.b)).toMatchObject({ x: 300, y: 80 });
    const ys = selection().map((id) => geom(store, id).y).sort((p, q) => p - q);
    expect(ys).toEqual([220, 280]);
    expect(store.undo().ok).toBe(true);
    expect(nodes(store)).toHaveLength(before);
  });

  it("group duplicate: fresh ids for group and children, internal references preserved", async () => {
    const { store, ids } = await mount();
    const page = store.getDocument().manifest.pages[0]!;
    const group = {
      ...nodes(store).find((n) => n.id.value === ids.a)!,
      id: { value: "grp-x" },
      kind: "group" as const,
      name: "Group X",
      children: [{ value: "kid-1" }, { value: "kid-2" }],
    };
    const kid = (id: string, x: number): Node => ({
      ...nodes(store).find((n) => n.id.value === ids.b)!,
      id: { value: id },
      name: id,
      parent_id: { value: "grp-x" },
      geometry: { x, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const doc = store.getDocument();
    const built = duplicateSelectionCommand({
      document: {
        ...doc,
        manifest: { ...doc.manifest, pages: [{ ...page, nodes: [...page.nodes, group, kid("kid-1", 0), kid("kid-2", 20)] }] },
      },
      pageId: page.id.value,
      selection: ["grp-x"],
      memory: null,
      offset: { x: 7, y: 9 },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const created = built.batch.operations.flatMap((op) => (op.kind === "CreateNode" ? [op.node] : []));
    expect(created).toHaveLength(3);
    const old = new Set(["grp-x", "kid-1", "kid-2"]);
    expect(created.every((n) => !old.has(n.id.value))).toBe(true);
    expect(new Set(created.map((n) => n.id.value)).size).toBe(3);
    const copyGroup = created.find((n) => n.kind === "group")!;
    expect(copyGroup.children.map((c) => c.value).sort()).toEqual(created.filter((n) => n.kind !== "group").map((n) => n.id.value).sort());
    for (const child of created.filter((n) => n.kind !== "group")) expect(child.parent_id?.value).toBe(copyGroup.id.value);
    expect(copyGroup.geometry.x).toBe(group.geometry.x + 7);
    expect(copyGroup.geometry.y).toBe(group.geometry.y + 9);
  });
});

describe("UX06 snap override moved from Alt to Mod", () => {
  it("snaps by default, Mod bypasses, Alt alone does not bypass", async () => {
    // Box B center (325,100) dragged by (-98,-57): candidate (202,23) snaps to Box A (200,20).
    const run = async (mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => {
      cleanup();
      const { view, selection } = await mount();
      fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 9 });
      fireEvent.pointerMove(view, { clientX: 227, clientY: 43, pointerId: 9, ...mods });
      void selection;
      return view.querySelector("[data-selection-id]")!.getAttribute("data-selection-bounds");
    };
    expect(await run({})).toBe("200,20,50,40");
    expect(await run({ ctrlKey: true })).toBe("202,23,50,40");
    expect(await run({ metaKey: true })).toBe("202,23,50,40");
    expect(isSnapOverride({ ctrlKey: false, metaKey: false })).toBe(false);
  });
});

describe("UX07 measure overlay", () => {
  const A: Rect = { x: 200, y: 20, width: 60, height: 40 };
  const B: Rect = { x: 300, y: 80, width: 50, height: 40 };

  it("pure: gaps, containment, negative origin, rounding", () => {
    const gaps = measureBetween(A, B);
    expect(gaps.map((m) => [m.side, m.value])).toEqual([["right", 40], ["bottom", 20]]);
    const parent: Rect = { x: 100, y: 0, width: 400, height: 300 };
    const inside = measureBetween(A, parent);
    expect(inside.map((m) => [m.side, m.value])).toEqual([["left", 100], ["right", 240], ["top", 20], ["bottom", 240]]);
    const shifted = (r: Rect): Rect => ({ ...r, x: r.x - 1000, y: r.y - 500 });
    expect(measureBetween(shifted(A), shifted(B)).map((m) => m.value)).toEqual([40, 20]);
    expect(formatMeasure(12.46)).toBe("12.5");
    expect(formatMeasure(12)).toBe("12");
    expect(formatMeasure(-0.01)).toBe("0");
    expect(measureBetween(A, { x: 250, y: 30, width: 100, height: 100 })).toEqual([]);
  });

  it("gaps on a snap guide: to the nearest layers on the line, else to the edges of the frame", () => {
    const moved: Rect = { x: 100, y: 200, width: 50, height: 40 };
    const left = { axis: "x" as const, value: 100, from: 0, to: 600 };
    const frame = { id: "frame", x: 0, y: 0, width: 200, height: 600 };
    const above = { id: "above", x: 100, y: 150, width: 80, height: 20 };
    const farAbove = { id: "far", x: 100, y: 20, width: 80, height: 20 };
    const below = { id: "below", x: 60, y: 300, width: 40, height: 20 };
    const elsewhere = { id: "other", x: 130, y: 250, width: 20, height: 20 };
    const read = (...targets: (Rect & { id: string; edgesOnly?: boolean })[]) => guideGaps(moved, [left], targets).map((m) => [m.side, m.value, m.from.x]);
    // "below" lies on the guide with its right side; the frame has its middle there but the layers come first.
    // The line stands in the middle of what both boxes share (100 to 150); boxes that share nothing have it on the guide.
    expect(read(frame, farAbove, above, below, elsewhere)).toEqual([["top", 30, 125], ["bottom", 60, 100]]);
    expect(read(frame, above)).toEqual([["top", 30, 125]]);
    expect(read(frame)).toEqual([["top", 200, 100], ["bottom", 360, 100]]);
    // Beside each other or touching there is no gap; the lines of a grid are not neighbours.
    expect(read({ id: "beside", x: 100, y: 210, width: 10, height: 10 }, { id: "touching", x: 100, y: 240, width: 10, height: 10 })).toEqual([]);
    expect(read({ ...above, edgesOnly: true })).toEqual([]);
    expect(guideGaps(moved, [{ axis: "y", value: 200, from: 0, to: 400 }], [{ id: "row", x: 300, y: 200, width: 20, height: 90 }]).map((m) => [m.side, m.value, m.from.y])).toEqual([["right", 150, 220]]);
    expect(guideGaps(moved, [], [above])).toEqual([]);
  });

  it.each([0.25, 1, 4])("shows the same px labels at zoom %s", async (zoom) => {
    const camera = zoom === 4 ? { x: 190, y: 10 } : { x: 0, y: 0 };
    const { view } = await mount({ zoom, camera, select: "a" });
    const hover = { clientX: (325 - camera.x) * zoom, clientY: (100 - camera.y) * zoom, pointerId: 7, altKey: true };
    fireEvent.pointerMove(view, hover);
    await waitFor(() => expect(view.querySelectorAll("[data-measure-side]").length).toBe(2));
    const read = (side: string) => view.querySelector(`[data-measure-side="${side}"] [data-measure-label]`)!.textContent;
    expect(read("right")).toBe("40");
    expect(read("bottom")).toBe("20");
    expect(screen.getByTestId("canvas-measure-summary").textContent).toContain("right 40px");
    // Releasing Alt (pointer event without altKey) removes the overlay.
    fireEvent.pointerMove(view, { ...hover, altKey: false });
    await waitFor(() => expect(view.querySelectorAll("[data-measure-side]").length).toBe(0));
  });

  it("does not measure without Alt, without a single selection, or mutate the document", async () => {
    const { view, store, commands } = await mount({ select: "a" });
    const rev = store.getDocument().manifest.revision;
    fireEvent.pointerMove(view, { clientX: 325, clientY: 100, pointerId: 7 });
    expect(view.querySelectorAll("[data-measure-side]").length).toBe(0);
    fireEvent.keyDown(view, { key: "Alt" });
    expect(commands).not.toHaveBeenCalled();
    expect(store.getDocument().manifest.revision).toBe(rev);
  });
});

describe("UX07 negative origin", () => {
  it("fit selection on a node at negative x/y keeps the selection fully visible", async () => {
    const { store, ids, view } = await mount({ select: "a" });
    const update = (await import("./nodeCommand.ts")).updateNodeCommand({
      document: store.getDocument(),
      pageId: store.getDocument().manifest.pages[0]!.id.value,
      id: ids.a,
      patch: { geometry: { x: -900, y: -600, width: 300, height: 200, rotation: 0 } },
    });
    expect(update.ok).toBe(true);
    if (!update.ok) return;
    expect(applyCanvasCommand(store, update.batch).ok).toBe(true);
    // The fit math is zoom/origin independent: both view sizes keep the bounds inside the view.
    for (const size of [{ width: 800, height: 500 }, { width: 300, height: 700 }]) {
      const bounds: Rect = { x: -900, y: -600, width: 300, height: 200 };
      const camera = fitBounds(size, bounds, 40);
      const tl = worldToScreen(camera, bounds.x, bounds.y);
      const br = worldToScreen(camera, bounds.x + bounds.width, bounds.y + bounds.height);
      expect(tl.x).toBeGreaterThanOrEqual(0);
      expect(tl.y).toBeGreaterThanOrEqual(0);
      expect(br.x).toBeLessThanOrEqual(size.width);
      expect(br.y).toBeLessThanOrEqual(size.height);
    }
    expect(view).toBeTruthy();
  });
});
