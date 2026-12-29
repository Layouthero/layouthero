import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import {
  CommandError,
  DocumentStore,
  fromJson,
  parseId,
  toJson,
  PINNED_FONT_ID,
  type Document,
  type Page,
  type Node,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { Design } from "../routes/Design.tsx";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { fitBounds, intoView, nextZoomStep, normalizeRect, screenToWorld, zoomAtPoint } from "./camera.ts";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { pl } from "../i18n/index.ts";
import {
  createEllipseCommand,
  createFrameCommand,
  createRectCommand,
  createTextCommand,
} from "./frameCommand.ts";
import {
  updateNodeCommand,
  updateNodesGeometryCommand,
  setStyleCommand,
  moveNodeOrderCommand,
  deleteNodeCommand,
} from "./nodeCommand.ts";
import {
  describeSelectionBlock,
  marqueeSelectable,
  selectionBlock,
  toggleSelection,
  topmostSelectable,
  topmostIds,
  worldToLocalRect,
} from "./selection.ts";
import { collectSnapTargets, snapMoveRect, snapResizeRect } from "./snap.ts";
import type { EditorSession } from "../editor/useEditorSession.ts";
import type { CanvasBatch, CanvasTool, SceneBox } from "./types.ts";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function loadFixture() {
  const text = fs.readFileSync(fixturePath, "utf8");
  const document = fromJson(text);
  return { text, document };
}

async function missingWasm(): Promise<never> {
  throw new Error("Rust renderer WASM is unavailable (test)");
}

function node(id: string, parent: string | null, children: string[], extra: Partial<Node> = {}): Node {
  return {
    id: { value: id },
    kind: extra.kind ?? "rect",
    name: extra.name ?? id,
    parent_id: parent ? { value: parent } : null,
    children: children.map((child) => ({ value: child })),
    visible: extra.visible ?? true,
    locked: extra.locked ?? false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100, 100],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function multiDocument(): Document {
  const { document } = loadFixture();
  const page = document.manifest.pages[0]!;
  const rectA = node("rect-a", null, [], {
    name: "Rect A",
    geometry: { x: 10, y: 20, width: 80, height: 40, rotation: 0 },
  });
  const rectB = node("rect-b", null, [], {
    name: "Rect B",
    geometry: { x: 50, y: 20, width: 140, height: 60, rotation: 15 },
  });
  const textNode = node("text-c", null, [], {
    name: "Text C",
    kind: "text",
    geometry: { x: 30, y: 100, width: 120, height: 24, rotation: 0 },
  });
  textNode.text = { characters: "Hello", font_size: 16, font_id: PINNED_FONT_ID };
  const autoParent = node("auto-parent", null, ["auto-child", "auto-fill"], {
    name: "Auto Parent",
    kind: "frame",
    geometry: { x: 300, y: 20, width: 200, height: 100, rotation: 0 },
  });
  autoParent.layout = {
    kind: "row",
    gap: 8,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    align: "start",
  };
  const autoChild = node("auto-child", "auto-parent", [], {
    name: "Auto Fixed",
    geometry: { x: 5, y: 6, width: 100, height: 30, rotation: 0 },
  });
  const autoFill = node("auto-fill", "auto-parent", [], {
    name: "Auto Fill",
    geometry: { x: 9, y: 10, width: 50, height: 25, rotation: 0 },
  });
  autoFill.size_mode = ["fill", "fixed"];
  const lockedRect = node("locked-rect", null, [], {
    name: "Locked Rect",
    locked: true,
    geometry: { x: 5, y: 5, width: 30, height: 30, rotation: 0 },
  });
  const hiddenRect = node("hidden-rect", null, [], {
    name: "Hidden Rect",
    visible: false,
    geometry: { x: 15, y: 15, width: 35, height: 35, rotation: 0 },
  });
  const groupNode = node("group-node", null, [], {
    name: "Group Node",
    kind: "group",
    geometry: { x: 200, y: 150, width: 90, height: 45, rotation: 0 },
  });
  page.id = { value: "page-multi" };
  page.nodes = [
    rectA,
    rectB,
    textNode,
    autoParent,
    autoChild,
    autoFill,
    lockedRect,
    hiddenRect,
    groupNode,
  ];
  page.ordered_root_ids = [
    rectA,
    rectB,
    textNode,
    autoParent,
    lockedRect,
    hiddenRect,
    groupNode,
  ].map((item) => ({ value: item.id.value }));
  const otherRect = node("other-page-rect", null, [], {
    name: "Other Page Rect",
    geometry: { x: 5, y: 5, width: 25, height: 25, rotation: 0 },
  });
  const otherPage: Page = {
    id: { value: "page-other" },
    name: "Other",
    nodes: [otherRect],
    ordered_root_ids: [{ value: "other-page-rect" }],
  };
  document.manifest.pages = [page, otherPage];
  document.manifest.revision = 20;
  return document;
}

function renderMultiInspector(document: Document, selection: string[]) {
  const store = new DocumentStore({ document });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const preview = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
  const command = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId={pageId}
        selection={selection}
        onPreview={(batch) => preview(batch)}
        onCommand={(batch) => {
          const result = command(batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
        onSelectionChange={() => {}}
      />
    );
  }
  const view = render(<Harness />);
  return { store, pageId, preview, command, ...view };
}

function storeNode(store: DocumentStore, id: string): Node {
  return store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
}

/** UX08: numeric inspector fields keep a draft and commit once on Enter. */
function typeAndCommit(element: HTMLElement, value: string): void {
  fireEvent.change(element, { target: { value } });
  fireEvent.keyDown(element, { key: "Enter" });
}

describe("canvas camera", () => {
  it("keeps the cursor's world point fixed while zooming", () => {
    const camera = { x: 10, y: 20, zoom: 2 };
    const before = screenToWorld(camera, 30, 40);
    const next = zoomAtPoint(camera, 30, 40, 4);
    const after = screenToWorld(next, 30, 40);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(next.zoom).toBe(4);
  });

  it("fits a page inside the view and normalizes a reversed drag", () => {
    const fitted = fitBounds({ width: 640, height: 400 }, { x: 0, y: 0, width: 160, height: 120 }, 24);
    expect(fitted.zoom).toBeGreaterThan(1);
    expect(fitted.zoom).toBeLessThanOrEqual(8);
    const center = screenToWorld(fitted, 320, 200);
    expect(center.x).toBeCloseTo(80);
    expect(center.y).toBeCloseTo(60);
    // What is out of view comes in by the shortest way; what is in view, or larger than the view, is another matter.
    const near = intoView({ x: 0, y: 0, zoom: 2 }, { width: 640, height: 400 }, { x: 300, y: 20, width: 100, height: 50 }, 24, { top: 40, bottom: 0 });
    expect(near).toEqual({ x: 92, y: -12, zoom: 2 });
    expect(intoView(near, { width: 640, height: 400 }, { x: 300, y: 20, width: 100, height: 50 }, 24)).toEqual(near);
    expect(intoView(near, { width: 640, height: 400 }, { x: 0, y: 0, width: 600, height: 50 }, 24).zoom).toBeCloseTo(592 / 600);
    expect(normalizeRect(90, 80, 10, 10)).toEqual({ x: 10, y: 10, width: 80, height: 70 });
    expect(normalizeRect(0, 0, 0.4, 10)).toBeNull();
  });
});

describe("selection respects hidden and locked ancestors", () => {
  const page: Page = {
    id: { value: "page" },
    name: "Page",
    ordered_root_ids: [{ value: "root" }],
    nodes: [
      node("root", null, ["mid"], { name: "Root", kind: "frame", geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } }),
      node("mid", "root", ["child"], { name: "Mid", locked: true, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }),
      node("child", "mid", [], { name: "Child", geometry: { x: 10, y: 10, width: 20, height: 20, rotation: 0 } }),
      node("ghost", null, [], { name: "Ghost", visible: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } }),
    ],
  };
  page.ordered_root_ids = [{ value: "root" }, { value: "ghost" }];

  const scene: SceneBox[] = [
    { id: "root", x: 0, y: 0, width: 200, height: 200, painted: true },
    { id: "mid", x: 0, y: 0, width: 100, height: 100, painted: true },
    { id: "child", x: 10, y: 10, width: 20, height: 20, painted: true },
    { id: "ghost", x: 0, y: 0, width: 10, height: 10, painted: false },
  ];

  it("falls through a locked ancestor to the unlocked root", () => {
    const hit = topmostSelectable(page, scene, 15, 15);
    expect(hit.id).toBe("root");
    expect(hit.reason).toBe("locked-ancestor");
    expect(selectionBlock(page, "child")).toEqual({ ok: false, reason: "locked-ancestor" });
    expect(describeSelectionBlock(page, "child", "locked-ancestor")).toBe(
      "Warstwa Child jest w zablokowanej warstwie.",
    );
    expect(selectionBlock(page, "mid").ok).toBe(false);
    expect(selectionBlock(page, "ghost")).toEqual({ ok: false, reason: "hidden" });
  });

  it("does not select a hidden node or an empty point", () => {
    const hiddenParent: Page = {
      id: { value: "page" },
      name: "Page",
      ordered_root_ids: [{ value: "root" }],
      nodes: [
        node("root", null, ["child"], {
          name: "Root",
          visible: false,
          kind: "frame",
          geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        node("child", "root", [], {
          name: "Child",
          geometry: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
        }),
      ],
    };
    const hiddenScene: SceneBox[] = [
      { id: "root", x: 0, y: 0, width: 100, height: 100, painted: true },
      { id: "child", x: 10, y: 10, width: 20, height: 20, painted: true },
    ];
    const hit = topmostSelectable(hiddenParent, hiddenScene, 15, 15);
    expect(hit.id).toBeNull();
    expect(hit.reason).toBe("hidden-ancestor");
    expect(topmostSelectable(page, scene, 500, 500).id).toBeNull();
    expect(toggleSelection(["root"], "root")).toEqual([]);
    expect(toggleSelection(["root"], "child")).toEqual(["root", "child"]);
  });
});

describe("frame command on the M1-04 fixture", () => {
  it("uses the fixture revision and does not write a second copy or a save", () => {
    const { document } = loadFixture();
    const originalNodes = document.manifest.pages[0]!.nodes.length;
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    expect(page.id.value).toBe("page-m104");
    expect(store.getRevision()).toBe(7);

    const built = createFrameCommand({
      document: store.getDocument(),
      pageId: page.id.value,
      name: "Ramka 2",
      geometry: { x: 180, y: 8, width: 40, height: 24 },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.batch.expected_revision).toBe(document.manifest.revision);
    expect(built.batch.expected_revision).toBe(7);

    const stale = applyCanvasCommand(store, { ...built.batch, expected_revision: 6 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("REVISION_CONFLICT");
    expect(store.getRevision()).toBe(7);

    const preview = previewCanvasCommand(store, {
      ...built.batch,
      idempotency_key: `create-frame:${built.nodeId}`,
    });
    expect(preview.ok).toBe(true);
    expect(store.getRevision()).toBe(7);

    const applied = applyCanvasCommand(store, {
      ...built.batch,
      idempotency_key: `create-frame:${built.nodeId}`,
    });
    expect(applied.ok).toBe(true);
    expect(store.getRevision()).toBe(8);
    const replay = applyCanvasCommand(store, {
      ...built.batch,
      idempotency_key: `create-frame:${built.nodeId}`,
    });
    expect(replay.ok).toBe(true);
    expect(store.getRevision()).toBe(8);

    const next = store.getDocument();
    const created = next.manifest.pages[0]!.nodes.find((item) => item.id.value === built.nodeId);
    expect(created?.kind).toBe("frame");
    expect(created?.parent_id).toBeNull();
    expect(created?.geometry).toMatchObject({ x: 180, y: 8, width: 40, height: 24 });
    expect(next.manifest.pages[0]!.ordered_root_ids.some((id) => id.value === built.nodeId)).toBe(true);
    expect(next.manifest.pages[0]!.nodes).toHaveLength(originalNodes + 1);
    expect(document.manifest.revision).toBe(7);
    expect(document.manifest.pages[0]!.nodes).toHaveLength(originalNodes);

    const other = structuredClone(store.getDocument());
    other.manifest.pages.push({
      id: { value: "page-other" },
      name: "Other",
      nodes: [],
      ordered_root_ids: [],
    });
    const otherStore = new DocumentStore({ document: other });
    const builtOther = createFrameCommand({
      document: otherStore.getDocument(),
      pageId: "page-other",
      name: "Frame",
      geometry: { x: 0, y: 0, width: 20, height: 20 },
    });
    expect(builtOther.ok).toBe(true);
    if (!builtOther.ok) return;
    expect(builtOther.batch.operations[0]).toMatchObject({
      kind: "CreateNode",
      page_id: { value: "page-other" },
    });
    const appliedOther = applyCanvasCommand(otherStore, builtOther.batch);
    expect(appliedOther.ok).toBe(true);
    const nextOther = otherStore.getDocument();
    expect(nextOther.manifest.pages[0]!.nodes.some((item) => item.id.value === builtOther.nodeId)).toBe(false);
    expect(nextOther.manifest.pages[1]!.nodes.some((item) => item.id.value === builtOther.nodeId)).toBe(true);
    expect(
      nextOther.manifest.pages[1]!.ordered_root_ids.some((id) => id.value === builtOther.nodeId),
    ).toBe(true);

    const missing = createFrameCommand({
      document: otherStore.getDocument(),
      pageId: "page-missing",
      name: "Frame",
      geometry: { x: 0, y: 0, width: 20, height: 20 },
    });
    expect(missing.ok).toBe(false);
  });
});

describe("Design canvas on the fixture", () => {
  it("keeps the unconnected shell empty", () => {
    render(<Design />);
    expect(screen.getByText(/Puste płótno/i)).toBeInTheDocument();
    for (const name of ["Wybierz (V)", "Ramka (F)", "Prostokąt (R)", "Elipsa (O)", "Pióro (P)", "Tekst (T)", "Rączka (H)"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("selects from the keyboard tree, skips locked nodes, takes a hidden one, and creates a frame through the command service", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const batches: number[] = [];

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const pageId = doc.manifest.pages[0]!.id.value;
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={missingWasm}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            batches.push(batch.expected_revision);
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/WASM is unavailable/);
    });
    expect(screen.getByText("Wersja 7")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pióro (P)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Elipsa (O)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Tekst (T)" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Ramka (F)" })).toBeEnabled();
    const fitSelectionBtn = screen.getByRole("button", { name: "Dopasuj zaznaczenie" });
    expect(fitSelectionBtn).toBeDisabled();
    expect(fitSelectionBtn).toHaveAccessibleDescription("Zaznacz co najmniej jedną warstwę, aby dopasować widok do zaznaczenia.");

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();
    // Ghost lies on top of the frame, so it is the first row; the frame has a layout, so its first layer comes first.
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(screen.getByText("Zaznaczono Card (prostokąt).")).toBeInTheDocument();
    const selectedCardRow = screen.getByRole("treeitem", { name: /Card/ });
    expect(selectedCardRow).toHaveAttribute("aria-selected", "true");
    expect(selectedCardRow).toHaveAttribute("data-node-id", "card");
    const inspectorAside = globalThis.document.querySelector('aside[aria-label="Inspektor"]')!;
    expect(inspectorAside.querySelector('[data-selection-id="card"]')).not.toBeNull();
    expect(inspectorAside.querySelector('[data-selection-ids="card"]')).not.toBeNull();

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(screen.getByText("Warstwa Badge jest zablokowana.")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Badge/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByRole("treeitem", { name: /Card/ })).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(tree, { key: "Home" });
    fireEvent.keyDown(tree, { key: "Enter" });
    expect(screen.getByRole("treeitem", { name: /Ghost/ })).toHaveAttribute("aria-selected", "true");
    // Back to Card: what follows is about a layer that the canvas shows.
    fireEvent.click(screen.getByRole("treeitem", { name: /Card/ }));

    const zoom = () => within(screen.getByRole("group", { name: "Powiększenie i dopasowanie" })).getByText(/\d+%/).textContent;
    const fitZoom = zoom();
    expect(fitZoom).toMatch(/^Powiększenie \d+%$/);
    const enabledFitSelection = screen.getByRole("button", { name: "Dopasuj zaznaczenie" });
    expect(enabledFitSelection).toBeEnabled();
    expect(enabledFitSelection).not.toHaveAttribute("aria-describedby");
    fireEvent.click(enabledFitSelection);
    expect(zoom()).not.toBe(fitZoom);

    fireEvent.click(screen.getByRole("button", { name: "Ramka (F)" }));
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(canvas, { key: "Enter" });
    expect(batches).toEqual([7]);
    expect(screen.getByText("Wersja 8")).toBeInTheDocument();
    expect(screen.getByText(/Utworzono ramkę w wersji 8/)).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: /Ramka 2/ })).toBeInTheDocument();
    expect(store.getRevision()).toBe(8);
  });

  it("restores focus when the layers drawer closes", async () => {
    const fixture = loadFixture().document;
    render(
      <Design
        document={fixture}
        pageId={fixture.manifest.pages[0]!.id.value}
        loadRenderer={missingWasm}
        onCommand={() => {
          throw new Error("drawer test must not commit");
        }}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Warstwy" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Warstwy" });
    await waitFor(() => expect(within(dialog).getByRole("tree", { name: "Warstwy" })).toHaveFocus());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe("pointer pan and frame preview", () => {
  it("pans with the hand tool and commits a dragged frame only on pointer up", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: { expected_revision: number }) => {
      const result = applyCanvasCommand(store, batch as never);
      return result;
    });
    const previews = vi.fn((batch: { expected_revision: number }) =>
      previewCanvasCommand(store, batch as never),
    );

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [tool, setTool] = React.useState<CanvasTool>("hand");
      const [selection, setSelection] = React.useState<string[]>([]);
      return (
        <CanvasViewport
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          tool={tool}
          onToolChange={setTool}
          selection={selection}
          onSelectionChange={setSelection}
          initialCamera={{ x: 0, y: 0, zoom: 1 }}
          loadRenderer={missingWasm}
          onPreview={(batch) => {
            const result = previews(batch);
            return result;
          }}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    view.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 640,
        bottom: 400,
        width: 640,
        height: 400,
        toJSON() {
          return {};
        },
      }) as DOMRect;
    await waitFor(() => expect(view).not.toHaveAttribute("aria-busy"));

    fireEvent.keyDown(view, { key: "f" });
    fireEvent.pointerDown(view, { button: 0, clientX: 10, clientY: 10, pointerId: 2 });
    fireEvent.pointerMove(view, { clientX: 90, clientY: 80, pointerId: 2 });
    fireEvent.keyDown(view, { key: "Escape" });
    fireEvent.pointerUp(view, { clientX: 90, clientY: 80, pointerId: 2 });
    expect(commands).not.toHaveBeenCalled();

    fireEvent.pointerDown(view, { button: 0, clientX: 10, clientY: 10, pointerId: 3 });
    fireEvent.pointerMove(view, { clientX: 90, clientY: 80, pointerId: 3 });
    fireEvent.pointerUp(view, { clientX: 90, clientY: 80, pointerId: 3 });
    expect(previews).toHaveBeenCalledTimes(1);
    expect(commands).toHaveBeenCalledTimes(1);
    expect(commands.mock.calls[0]?.[0].expected_revision).toBe(7);
    const created = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.name === "Ramka 2");
    expect(created?.geometry).toMatchObject({ x: 10, y: 10, width: 80, height: 70, rotation: 0 });
    // Drawn over the frame of the page, so it goes into it, also before the first picture (P1-B-05).
    expect(created?.parent_id).toEqual({ value: "canvas" });

    fireEvent.keyDown(view, { key: "h" });
    fireEvent.pointerDown(view, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(view, { clientX: 140, clientY: 80, pointerId: 1 });
    fireEvent.pointerUp(view, { clientX: 140, clientY: 80, pointerId: 1 });
    expect(view.getAttribute("data-camera")).toBe("-40.0,20.0,1.000");
  });
});

describe("rectangle commands on the M1-04 fixture", () => {
  it("creates a rectangle through CreateNode and does not bump revision on replay", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    expect(store.getRevision()).toBe(7);

    const built = createRectCommand({
      document: store.getDocument(),
      pageId: page.id.value,
      name: "Prostokąt 1",
      geometry: { x: 5, y: 5, width: 30, height: 20 },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.batch.expected_revision).toBe(7);
    expect(built.nodeId).not.toBe("card");

    const applied = applyCanvasCommand(store, built.batch);
    expect(applied.ok).toBe(true);
    expect(store.getRevision()).toBe(8);
    const rect = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === built.nodeId);
    expect(rect?.kind).toBe("rect");
    expect(rect?.geometry).toMatchObject({ x: 5, y: 5, width: 30, height: 20, rotation: 0 });
    expect(rect?.paint).toEqual({ kind: "solid", r: 255, g: 255, b: 255, a: 255 });
    expect(rect?.parent_id).toBeNull();

    const stale = applyCanvasCommand(store, { ...built.batch, expected_revision: 7 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("REVISION_CONFLICT");
    expect(store.getRevision()).toBe(8);
  });

  it("refuses a rectangle with sub-pixel dimensions", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    const built = createRectCommand({
      document: store.getDocument(),
      pageId: page.id.value,
      name: "Prostokąt",
      geometry: { x: 0, y: 0, width: 0.4, height: 10 },
    });
    expect(built.ok).toBe(false);
    expect(store.getRevision()).toBe(7);
  });

  it("renames and reshapes a rectangle through UpdateNode", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;

    const renamed = applyCanvasCommand(store, updateNodeCommand({ document: store.getDocument(), pageId: page.id.value, id: "card", patch: { name: "Karta" } }).batch);
    expect(renamed.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "card")?.name).toBe("Karta");

    const reshaped = applyCanvasCommand(store, updateNodeCommand({ document: store.getDocument(), pageId: page.id.value, id: "card", patch: { geometry: { x: 1, y: 2, width: 40, height: 30, rotation: 0 } } }).batch);
    expect(reshaped.ok).toBe(true);
    expect(store.getRevision()).toBe(9);
    const card = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "card")!;
    expect(card.geometry).toMatchObject({ x: 1, y: 2, width: 40, height: 30, rotation: 0 });
  });

  it("rejects invalid geometry without mutating the document", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    const bad = updateNodeCommand({ document: store.getDocument(), pageId: page.id.value, id: "card", patch: { geometry: { x: 0, y: 0, width: -5, height: 10, rotation: 0 } } });
    expect(bad.ok).toBe(false);
    const applied = bad.ok ? applyCanvasCommand(store, bad.batch) : { ok: false, error: { code: "VALIDATION", message: "" } };
    expect(applied.ok).toBe(false);
    expect(store.getRevision()).toBe(7);
  });

  it("changes fill color through SetStyle", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;

    const applied = applyCanvasCommand(store, setStyleCommand({ document: store.getDocument(), id: "card", paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 } }).batch);
    expect(applied.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "card")?.paint).toEqual({ kind: "solid", r: 10, g: 20, b: 30, a: 255 });
  });

  it("changes paint order through MoveNode", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const page = store.getDocument().manifest.pages[0]!;
    const canvas = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "canvas")!;
    expect(canvas.children.map((item) => item.value)).toEqual(["card", "badge", "orbit", "turned"]);

    const moved = applyCanvasCommand(store, moveNodeOrderCommand({ document: store.getDocument(), pageId: page.id.value, id: "card", newIndex: 2 }).batch);
    expect(moved.ok).toBe(true);
    const reordered = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "canvas")!;
    expect(reordered.children.map((item) => item.value)).toEqual(["badge", "orbit", "card", "turned"]);

    const noop = moveNodeOrderCommand({ document: store.getDocument(), pageId: page.id.value, id: "card", newIndex: 2 });
    expect(noop.ok).toBe(true);
    expect(noop.batch.operations).toHaveLength(0);
  });

  it("deletes a node through DeleteNode and protects locked nodes", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });

    const deleted = applyCanvasCommand(store, deleteNodeCommand({ document: store.getDocument(), pageId: "page-m104", id: "turned" }).batch);
    expect(deleted.ok).toBe(true);
    expect(store.getRevision()).toBe(8);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "turned")).toBeUndefined();

    const locked = applyCanvasCommand(store, updateNodeCommand({ document: store.getDocument(), pageId: "page-m104", id: "badge", patch: { name: "x" } }).batch);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error.code).toBe("LOCKED");
    expect(store.getRevision()).toBe(8);
  });
});

describe("selection helpers", () => {
  it("topmostIds drops descendants of selected nodes", () => {
    const { document } = loadFixture();
    const page = document.manifest.pages[0]!;
    expect(topmostIds(page, ["canvas", "card", "badge", "ghost"])).toEqual(["canvas", "ghost"]);
    expect(topmostIds(page, ["card", "badge"])).toEqual(["card", "badge"]);
  });
});

describe("Design keyboard actions on the fixture", () => {
  function harness(document: Document) {
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [currentTool, setCurrentTool] = React.useState<CanvasTool>("select");
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool={currentTool}
          onToolChange={setCurrentTool}
          selection={["card"]}
          onSelectionChange={() => {}}
          loadRenderer={missingWasm}
          initialCamera={{ x: 0, y: 0, zoom: 1 }}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }
    return { store, commands, render: () => render(<Harness />), pageId };
  }

  it("deletes the selected node with Delete and clears selection", () => {
    const { store, commands, render } = harness(loadFixture().document);
    render();
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(view, { key: "Delete" });
    expect(commands).toHaveBeenCalledTimes(1);
    expect(commands.mock.calls[0]?.[0].operations).toHaveLength(1);
    expect(commands.mock.calls[0]?.[0].operations[0].kind).toBe("DeleteNode");
    expect(store.getRevision()).toBe(8);
  });

  it("nudges a single selected node with arrow keys", () => {
    const { document } = loadFixture();
    // The card stands on its own X and Y: one held by an auto layout does not move with the arrows.
    for (const node of document.manifest.pages[0]!.nodes) node.layout = { kind: "none" };
    const { store, commands, render } = harness(document);
    render();
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(commands).toHaveBeenCalledTimes(1);
    const op = commands.mock.calls[0]?.[0].operations[0];
    expect(op.kind).toBe("UpdateNode");
    expect((op as { patch: { geometry: Geometry } }).patch.geometry).toMatchObject({ x: 1, y: 0, width: 80, height: 40 });
    expect(store.getRevision()).toBe(8);
  });

  it("does not nudge a single selected node its parent puts in place", () => {
    // The fixture's card sits in a column frame: the parent puts it in place, so an arrow
    // writes no X and Y nobody sees (V5-W02, 0.5.0).
    const { store, commands, render } = harness(loadFixture().document);
    const before = store.getRevision();
    render();
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(before);
  });

  function slotHarness(hostLayout: Node["layout"]) {
    const node = (id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node => ({
      id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null,
      children: children.map(parseId), visible: true, locked: false,
      geometry: { x: 10, y: 10, width: 20, height: 20, rotation: 0 }, layout: { kind: "none" },
      size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
      asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
    });
    const document = {
      manifest: {
        format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
        created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
        pages: [{ id: parseId("pg"), name: "P", nodes: [
          node("use", null, ["item"], { kind: "instance", component_ref: parseId("card") }),
          node("item", "use", [], { slot: "actions" }),
        ], ordered_root_ids: [parseId("use")] }],
        active_branch: null, revision: 0,
      },
      tokens: [],
      components: [{
        id: parseId("card"), name: "card", root_node_id: parseId("card-root"), overrides_whitelist: [],
        nodes: [node("card-root", null, ["host"]), node("host", "card-root", [], { layout: hostLayout })],
        slots: [{ name: "Actions", node_id: parseId("host"), id: "actions", allowed_kinds: ["frame"] }],
      }],
    } as unknown as Document;
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const statuses: string[] = [];
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [currentTool, setCurrentTool] = React.useState<CanvasTool>("select");
      return (
        <CanvasViewport
          document={doc} pageId={pageId} tool={currentTool} onToolChange={setCurrentTool}
          selection={["item"]} onSelectionChange={() => {}}
          loadRenderer={missingWasm} initialCamera={{ x: 0, y: 0, zoom: 1 }}
          onStatus={(message) => statuses.push(message)}
          onCommand={(batch) => { const result = commands(batch); if (result.ok) setDoc(store.getDocument()); return result; }}
        />
      );
    }
    return { store, commands, statuses, render: () => render(<Harness />) };
  }

  it("does not nudge slot content held by its slot frame's layout, and says so", () => {
    const { store, commands, statuses, render } = slotHarness({ kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" });
    render();
    fireEvent.keyDown(screen.getByRole("application", { name: "Płótno projektu" }), { key: "ArrowRight" });
    expect(commands).not.toHaveBeenCalled();
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "item")!.geometry.x).toBe(10);
    expect(statuses.at(-1)).toMatch(/slot/i);
  });

  it("nudges slot content whose slot frame has no layout", () => {
    const { commands, render } = slotHarness({ kind: "none" });
    render();
    fireEvent.keyDown(screen.getByRole("application", { name: "Płótno projektu" }), { key: "ArrowRight" });
    expect(commands).toHaveBeenCalledTimes(1);
    expect(commands.mock.calls[0]?.[0].operations[0].kind).toBe("UpdateNode");
  });

  it("switches to the rectangle tool with R", () => {
    const { render } = harness(loadFixture().document);
    render();
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(view, { key: "r" });
    expect(view.className).toContain("lh-canvas-view--rect");
  });

  it("commits a dragged rectangle with the rect tool", async () => {
    const { store, commands, render } = harness(loadFixture().document);
    render();
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    view.getBoundingClientRect = () =>
      ({
        x: 0, y: 0, left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400,
        toJSON() { return {}; },
      }) as DOMRect;
    // The canvas takes no drawing until it knows whether the engine is there.
    await waitFor(() => expect(view).not.toHaveAttribute("aria-busy"));
    fireEvent.keyDown(view, { key: "r" });
    await waitFor(() => expect(view.className).toContain("lh-canvas-view--rect"));
    fireEvent.pointerDown(view, { button: 0, clientX: 10, clientY: 10, pointerId: 4 });
    fireEvent.pointerMove(view, { clientX: 90, clientY: 80, pointerId: 4 });
    fireEvent.pointerUp(view, { clientX: 90, clientY: 80, pointerId: 4 });
    expect(commands).toHaveBeenCalledTimes(1);
    const callResult = commands.mock.results[0];
    expect(callResult?.value.ok).toBe(true);
    expect(commands.mock.calls[0]?.[0].operations[0].kind).toBe("CreateNode");
    const pageNodes = store.getDocument().manifest.pages[0]!.nodes;
    const node = pageNodes.find((item) => item.kind === "rect" && item.name.startsWith("Prostokąt"));
    expect(node?.geometry).toMatchObject({ x: 10, y: 10, width: 80, height: 70, rotation: 0 });
  });
});

describe("Inspector panel", () => {
  it("exposes name, geometry, color, lock and order for a selected rectangle", () => {
    const { document } = loadFixture();
    const commands = vi.fn((batch: CanvasBatch) => ({ ok: true } as any));
    render(
      <InspectorPanel
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        selection={["card"]}
        onCommand={commands}
        onSelectionChange={() => {}}
      />,
    );
    expect(screen.getByLabelText(/Nazwa/)).toHaveValue("Card");
    expect(screen.getByLabelText(/Szerokość/)).toHaveValue("80");
    expect(screen.getByLabelText("Wypełnienie")).toBeInTheDocument();
    expect(screen.getByLabelText(/Zablokowana/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Ukryta/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Usuń warstwę/ })).toBeInTheDocument();
  });

  it("sends an UpdateNode batch when the name changes", () => {
    const { document } = loadFixture();
    const commands = vi.fn((batch: CanvasBatch) => ({ ok: true } as any));
    render(
      <InspectorPanel
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        selection={["card"]}
        onCommand={commands}
        onSelectionChange={() => {}}
      />,
    );
    const name = screen.getByLabelText(/Nazwa/);
    fireEvent.change(name, { target: { value: "Karta" } });
    expect(commands).toHaveBeenCalledTimes(1);
    const op = commands.mock.calls[0]?.[0].operations[0];
    expect(op.kind).toBe("UpdateNode");
    expect((op as { patch: { name: string } }).patch.name).toBe("Karta");
  });

  it("disables fields for a locked node", () => {
    const { document } = loadFixture();
    const commands = vi.fn((batch: CanvasBatch) => ({ ok: true } as any));
    render(
      <InspectorPanel
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        selection={["badge"]}
        onCommand={commands}
        onSelectionChange={() => {}}
      />,
    );
    expect(screen.getByLabelText(/Nazwa/)).toBeDisabled();
    expect(screen.getByLabelText(/Szerokość/)).toBeDisabled();
    expect(screen.getByLabelText(/Zablokowana/)).toBeDisabled();
  });

  it("exposes selected IDs for empty and multiple selections", () => {
    const { document } = loadFixture();
    const props = {
      document,
      pageId: document.manifest.pages[0]!.id.value,
      onCommand: vi.fn((batch: CanvasBatch) => ({ ok: true } as any)),
      onSelectionChange: () => {},
    };
    const { container, rerender } = render(<InspectorPanel {...props} selection={[]} />);
    expect(screen.getByText("Brak zaznaczenia")).toBeInTheDocument();
    expect(container.querySelector('[data-selection-ids=""]')).not.toBeNull();

    rerender(<InspectorPanel {...props} selection={["card", "badge"]} />);
    expect(screen.getByText("Zaznaczone warstwy: 2.")).toBeInTheDocument();
    expect(container.querySelector('[data-selection-ids="card badge"]')).not.toBeNull();
    expect(container.querySelector("[data-selection-id]")).toBeNull();
  });
});

describe("M1-09.02 multi-selection common geometry inspector", () => {
  it("applies X-only to two differing widths as one canonical previewed batch and one undo restores both", () => {
    const { store, preview, command, container } = renderMultiInspector(multiDocument(), [
      "rect-b",
      "rect-a",
    ]);
    expect(screen.getByText("Zaznaczone warstwy: 2.")).toBeInTheDocument();
    expect(container.querySelector('[data-selection-ids="rect-b rect-a"]')).not.toBeNull();
    expect(container.querySelector("[data-selection-id]")).toBeNull();

    const x = screen.getByLabelText("X") as HTMLInputElement;
    const y = screen.getByLabelText("Y") as HTMLInputElement;
    const width = screen.getByLabelText("Szerokość") as HTMLInputElement;
    const height = screen.getByLabelText("Wysokość") as HTMLInputElement;
    expect(x).toHaveValue("");
    expect(x).toHaveAttribute("placeholder", "Różne");
    expect(x).toHaveAttribute("data-mixed", "true");
    expect(x).toHaveAccessibleDescription(/Różne wartości/);
    expect(y).toHaveValue("20");
    expect(y).toHaveAttribute("data-mixed", "false");
    expect(width).toHaveValue("");
    expect(width).toHaveAttribute("data-mixed", "true");
    expect(width).toHaveAccessibleDescription(/Różne wartości/);
    expect(height).toHaveValue("");
    expect(height).toHaveAttribute("data-mixed", "true");

    typeAndCommit(x, "25");
    expect(preview).toHaveBeenCalledTimes(1);
    expect(command).toHaveBeenCalledTimes(1);
    expect(preview.mock.invocationCallOrder[0]).toBeLessThan(command.mock.invocationCallOrder[0]);
    const batch = command.mock.calls[0]![0];
    expect(batch.expected_revision).toBe(20);
    expect(batch.operations).toEqual([
      {
        kind: "UpdateNode",
        id: { value: "rect-a" },
        patch: { geometry: { x: 25, y: 20, width: 80, height: 40, rotation: 0 } },
      },
      {
        kind: "UpdateNode",
        id: { value: "rect-b" },
        patch: { geometry: { x: 25, y: 20, width: 140, height: 60, rotation: 15 } },
      },
    ]);
    expect(Object.keys((batch.operations[0] as { patch: object }).patch)).toEqual(["geometry"]);
    expect(store.getRevision()).toBe(21);
    expect(storeNode(store, "rect-a").geometry).toEqual({ x: 25, y: 20, width: 80, height: 40, rotation: 0 });
    expect(storeNode(store, "rect-b").geometry).toEqual({ x: 25, y: 20, width: 140, height: 60, rotation: 15 });
    expect(storeNode(store, "rect-a").name).toBe("Rect A");
    expect(storeNode(store, "rect-b").name).toBe("Rect B");
    expect(x).toHaveValue("25");
    expect(x).toHaveAttribute("data-mixed", "false");
    expect(width).toHaveValue("");
    expect(width).toHaveAttribute("data-mixed", "true");

    const undone = store.undo({ expected_revision: store.getRevision() });
    expect(undone.ok).toBe(true);
    expect(storeNode(store, "rect-a").geometry).toEqual({ x: 10, y: 20, width: 80, height: 40, rotation: 0 });
    expect(storeNode(store, "rect-b").geometry).toEqual({ x: 50, y: 20, width: 140, height: 60, rotation: 15 });
  });

  it("respects auto-layout field constraints and allows only effective fields", () => {
    const doc = multiDocument();
    const pageId = doc.manifest.pages[0]!.id.value;
    const xBlocked = updateNodesGeometryCommand({
      document: doc,
      pageId,
      ids: ["auto-child", "rect-a"],
      field: "x",
      value: 25,
    });
    expect(xBlocked.ok).toBe(false);
    if (!xBlocked.ok) expect(xBlocked.message).toMatch(/O położeniu warstwy Auto Fixed decyduje układ ramki/);
    // A typed side no longer fills, as for one layer and as when it is dragged on the canvas.
    const widthTyped = updateNodesGeometryCommand({
      document: doc,
      pageId,
      ids: ["auto-child", "auto-fill"],
      field: "width",
      value: 90,
    });
    expect(widthTyped.ok).toBe(true);
    if (widthTyped.ok) {
      expect(widthTyped.batch.operations.map((operation) => (operation as { patch: Partial<Node> }).patch)).toEqual([
        { geometry: { x: 5, y: 6, width: 90, height: 30, rotation: 0 } },
        { geometry: { x: 9, y: 10, width: 90, height: 25, rotation: 0 }, size_mode: ["fixed", "fixed"] },
      ]);
    }
    const heightAllowed = updateNodesGeometryCommand({
      document: doc,
      pageId,
      ids: ["auto-child", "auto-fill"],
      field: "height",
      value: 40,
    });
    expect(heightAllowed.ok).toBe(true);
    if (heightAllowed.ok) {
      expect(heightAllowed.batch.operations).toEqual([
        {
          kind: "UpdateNode",
          id: { value: "auto-child" },
          patch: { geometry: { x: 5, y: 6, width: 100, height: 40, rotation: 0 } },
        },
        {
          kind: "UpdateNode",
          id: { value: "auto-fill" },
          patch: { geometry: { x: 9, y: 10, width: 50, height: 40, rotation: 0 } },
        },
      ]);
    }

    const { unmount } = renderMultiInspector(doc, ["auto-child", "auto-fill"]);
    const x = screen.getByLabelText("X");
    const y = screen.getByLabelText("Y");
    const width = screen.getByLabelText("Szerokość");
    const height = screen.getByLabelText("Wysokość");
    // As for one layer: the value can be read and copied, and is not one to type.
    for (const place of [x, y]) {
      expect(place).toBeEnabled();
      expect(place).toHaveAttribute("readonly");
    }
    for (const size of [width, height]) expect(size).not.toHaveAttribute("readonly");
    expect(x).toHaveAccessibleDescription(/O położeniu warstwy Auto Fixed decyduje układ ramki/);
    expect(screen.getByText("To miejsce wyznacza auto layout ramki.")).toBeInTheDocument();
    unmount();
  });

  it("shows geometry only for common supported types and rejects unsupported kinds", () => {
    const doc = multiDocument();
    const pageId = doc.manifest.pages[0]!.id.value;
    const supported = updateNodesGeometryCommand({
      document: doc,
      pageId,
      ids: ["rect-a", "text-c"],
      field: "x",
      value: 42,
    });
    expect(supported.ok).toBe(true);
    if (supported.ok) {
      expect(supported.batch.operations.map((op) => (op.kind === "UpdateNode" ? op.id.value : ""))).toEqual([
        "rect-a",
        "text-c",
      ]);
    }
    const unsupported = updateNodesGeometryCommand({
      document: doc,
      pageId,
      ids: ["rect-a", "group-node"],
      field: "x",
      value: 42,
    });
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) expect(unsupported.message).toMatch(/nie obsługuje edycji geometrii/);

    const first = renderMultiInspector(doc, ["rect-a", "text-c"]);
    expect(screen.getByLabelText("X")).toBeEnabled();
    expect(screen.getByLabelText("Szerokość")).toBeEnabled();
    first.unmount();

    const second = renderMultiInspector(doc, ["rect-a", "group-node"]);
    expect(screen.queryByLabelText("X")).not.toBeInTheDocument();
    expect(screen.getByText("Brak wspólnych pól geometrii dla zaznaczonych typów warstw.")).toBeInTheDocument();
    second.unmount();
  });

  it("blocks locked, hidden, ancestor-blocked, missing and cross-page nodes atomically", () => {
    const doc = multiDocument();
    const pageId = doc.manifest.pages[0]!.id.value;
    const cases = [
      { ids: ["rect-a", "locked-rect"], pattern: /Locked Rect jest zablokowana/ },
      { ids: ["rect-a", "hidden-rect"], pattern: /Hidden Rect jest ukryta/ },
      { ids: ["rect-a", "other-page-rect"], pattern: /nie ma na tej stronie/ },
      { ids: ["rect-a", "missing-node"], pattern: /nie ma na tej stronie/ },
    ];
    for (const item of cases) {
      const built = updateNodesGeometryCommand({
        document: doc,
        pageId,
        ids: item.ids,
        field: "x",
        value: 25,
      });
      expect(built.ok).toBe(false);
      if (!built.ok) expect(built.message).toMatch(item.pattern);
    }
    const ancestorDoc = multiDocument();
    ancestorDoc.manifest.pages[0]!.nodes.find((item) => item.id.value === "auto-parent")!.locked = true;
    const ancestorBlocked = updateNodesGeometryCommand({
      document: ancestorDoc,
      pageId,
      ids: ["auto-child", "rect-a"],
      field: "height",
      value: 40,
    });
    expect(ancestorBlocked.ok).toBe(false);
    if (!ancestorBlocked.ok) expect(ancestorBlocked.message).toMatch(/w zablokowanej warstwie/);

    // V5-F11: the inspector changes the rest of a selection and counts what it leaves out; with nothing left it
    // refuses with the reason.
    const none = renderMultiInspector(doc, ["locked-rect", "hidden-rect"]);
    expect(screen.getByLabelText("X")).toBeDisabled();
    expect(screen.getByText("Edycja niedostępna: Warstwa Locked Rect jest zablokowana.")).toBeInTheDocument();
    expect(none.preview).not.toHaveBeenCalled();
    expect(none.command).not.toHaveBeenCalled();
    none.unmount();

    const part = renderMultiInspector(doc, ["rect-a", "locked-rect", "hidden-rect"]);
    expect(part.container.querySelector('[data-selection-left-out="2"]')).not.toBeNull();
    typeAndCommit(screen.getByLabelText("X"), "25");
    expect(part.command).toHaveBeenCalledTimes(1);
    expect(part.command.mock.calls[0]![0].operations.map((operation) => (operation as { id: { value: string } }).id.value)).toEqual(["rect-a"]);
    for (const id of ["locked-rect", "hidden-rect"]) {
      expect(storeNode(part.store, id).geometry).toEqual(doc.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!.geometry);
    }
    part.unmount();

    const missing = renderMultiInspector(doc, ["rect-a", "missing-node"]);
    expect(screen.queryByLabelText("X")).not.toBeInTheDocument();
    expect(screen.getByText("Zaznaczona warstwa nie istnieje na tej stronie.")).toBeInTheDocument();
    missing.unmount();
  });

  it("keeps preview, validation and command failures atomic with accessible errors", () => {
    const doc = multiDocument();
    const pageId = doc.manifest.pages[0]!.id.value;
    const store = new DocumentStore({ document: doc });
    const before = structuredClone(store.getDocument());
    const preview = vi.fn(() => ({ ok: false as const, error: new CommandError("VALIDATION", "Preview rejected") }));
    const command = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const previewFailure = render(
      <InspectorPanel
        document={store.getDocument()}
        pageId={pageId}
        selection={["rect-a", "rect-b"]}
        onPreview={preview}
        onCommand={command}
        onSelectionChange={() => {}}
      />,
    );
    typeAndCommit(screen.getByLabelText("X"), "42");
    expect(preview).toHaveBeenCalledTimes(1);
    expect(command).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Preview rejected");
    expect(screen.getByLabelText("X")).toHaveAttribute("aria-invalid", "true");
    expect(store.getDocument()).toEqual(before);
    expect(store.getRevision()).toBe(20);
    previewFailure.unmount();

    const conflictStore = new DocumentStore({ document: multiDocument() });
    const conflictBefore = structuredClone(conflictStore.getDocument());
    const conflictPreview = vi.fn((batch: CanvasBatch) => previewCanvasCommand(conflictStore, batch));
    const conflictCommand = vi.fn((batch: CanvasBatch) =>
      applyCanvasCommand(conflictStore, { ...batch, expected_revision: batch.expected_revision - 1 }),
    );
    const commandFailure = render(
      <InspectorPanel
        document={conflictStore.getDocument()}
        pageId={pageId}
        selection={["rect-a", "rect-b"]}
        onPreview={conflictPreview}
        onCommand={conflictCommand}
        onSelectionChange={() => {}}
      />,
    );
    typeAndCommit(screen.getByLabelText("X"), "42");
    expect(conflictPreview).toHaveBeenCalledTimes(1);
    expect(conflictCommand).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent(pl["cmdErr.REVISION_CONFLICT"]);
    expect(conflictStore.getDocument()).toEqual(conflictBefore);
    expect(conflictStore.getRevision()).toBe(20);
    commandFailure.unmount();

    const invalid = renderMultiInspector(multiDocument(), ["rect-a", "rect-b"]);
    typeAndCommit(screen.getByLabelText("X"), "abc");
    expect(invalid.preview).not.toHaveBeenCalled();
    expect(invalid.command).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Wartość geometrii musi być liczbą.");
    expect(screen.getByLabelText("X")).toHaveAttribute("aria-invalid", "true");
    typeAndCommit(screen.getByLabelText("Szerokość"), "0");
    expect(invalid.preview).not.toHaveBeenCalled();
    expect(invalid.command).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/mniejsza niż 1/);
    expect(screen.getByLabelText("Szerokość")).toHaveAttribute("aria-invalid", "true");
    expect(invalid.store.getRevision()).toBe(20);
    expect(storeNode(invalid.store, "rect-a").geometry.width).toBe(80);
    expect(storeNode(invalid.store, "rect-b").geometry.width).toBe(140);
    invalid.unmount();
  });
});

describe("M1-09 ellipse and text commands, projection, IME and keyboard isolation", () => {
  it("creates ellipse and empty pinned-font text via CreateNode and updates text separately from layer name", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;

    const ellipseBuilt = createEllipseCommand({
      document: store.getDocument(),
      pageId,
      name: "Elipsa 1",
      geometry: { x: 20, y: 20, width: 60, height: 40 },
    });
    expect(ellipseBuilt.ok).toBe(true);
    if (!ellipseBuilt.ok) return;
    const ellipseApplied = applyCanvasCommand(store, ellipseBuilt.batch);
    expect(ellipseApplied.ok).toBe(true);
    expect(store.getRevision()).toBe(8);
    const ellipseNode = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((item) => item.id.value === ellipseBuilt.nodeId);
    expect(ellipseNode?.kind).toBe("ellipse");

    const textBuilt = createTextCommand({
      document: store.getDocument(),
      pageId,
      name: "Tekst 1",
      geometry: { x: 100, y: 20, width: 160, height: 48 },
    });
    expect(textBuilt.ok).toBe(true);
    if (!textBuilt.ok) return;
    const textApplied = applyCanvasCommand(store, textBuilt.batch);
    expect(textApplied.ok).toBe(true);
    expect(store.getRevision()).toBe(9);
    const textNode = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((item) => item.id.value === textBuilt.nodeId)!;
    expect(textNode.kind).toBe("text");
    expect(textNode.name).toBe("Tekst 1");
    expect(textNode.text).toEqual({
      characters: "",
      font_size: 16,
      font_id: PINNED_FONT_ID,
    });

    const badText = updateNodeCommand({
      document: store.getDocument(),
      pageId,
      id: textNode.id.value,
      patch: { text: { characters: "Bad", font_size: 0, font_id: PINNED_FONT_ID } },
    });
    expect(badText.ok).toBe(false);
    expect(store.getRevision()).toBe(9);

    const updatedText = updateNodeCommand({
      document: store.getDocument(),
      pageId,
      id: textNode.id.value,
      patch: { text: { characters: "Nagłówek", font_size: 28, font_id: PINNED_FONT_ID } },
    });
    expect(updatedText.ok).toBe(true);
    if (!updatedText.ok) return;
    expect(applyCanvasCommand(store, updatedText.batch).ok).toBe(true);
    const afterText = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((item) => item.id.value === textNode.id.value)!;
    expect(afterText.name).toBe("Tekst 1");
    expect(afterText.text).toEqual({
      characters: "Nagłówek",
      font_size: 28,
      font_id: PINNED_FONT_ID,
    });

    const stale = applyCanvasCommand(store, { ...updatedText.batch, expected_revision: 8 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe("REVISION_CONFLICT");
  });

  it("hit-tests ellipse interior without hitting bounding-box corners", () => {
    const page: Page = {
      id: { value: "p" },
      name: "P",
      ordered_root_ids: [{ value: "bg" }, { value: "el" }],
      nodes: [
        node("bg", null, [], { name: "Bg", kind: "rect", geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }),
        node("el", null, [], { name: "El", kind: "ellipse", geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }),
      ],
    };
    const scene: SceneBox[] = [
      { id: "bg", kind: "rect", x: 0, y: 0, width: 100, height: 100, painted: true },
      { id: "el", kind: "ellipse", x: 0, y: 0, width: 100, height: 100, painted: true },
    ];
    expect(topmostSelectable(page, scene, 50, 50).id).toBe("el");
    expect(topmostSelectable(page, scene, 2, 2).id).toBe("bg");
  });

  it("uses projectShapes in CanvasViewport and creates ellipse and text through preview and command service", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const project = vi.fn(() => {
      throw new Error("CanvasViewport should call projectShapes, not project");
    });
    const projectShapes = vi.fn((doc: Document, width: number, height: number) => ({
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: `hash-${doc.manifest.revision}`,
      nodes: doc.manifest.pages[0]!.nodes.map((item) => ({
        id: item.id.value,
        kind: item.kind,
        x: item.geometry.x,
        y: item.geometry.y,
        width: item.geometry.width,
        height: item.geometry.height,
        painted: item.visible,
      })),
      diagnostics: [],
      png: new Uint8Array(),
      rgba: new Uint8Array(width * height * 4),
    }));
    const fakeRenderer: RustRenderer = {
      project,
      projectWire: project,
      projectShapes,
      projectShapesWire: project,
      hitTest: () => null,
      dispose: () => {},
    };
    const previews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          loadRenderer={async () => fakeRenderer}
          onPreview={(batch) => previews(batch)}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => expect(projectShapes).toHaveBeenCalled());
    expect(project).not.toHaveBeenCalled();

    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(canvas, { key: "o" });
    expect(canvas.className).toContain("lh-canvas-view--ellipse");
    fireEvent.keyDown(canvas, { key: "Enter" });
    expect(previews).toHaveBeenCalledTimes(1);
    expect(commands).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Utworzono elipsę w wersji 8/)).toBeInTheDocument();

    fireEvent.keyDown(canvas, { key: "t" });
    expect(canvas.className).toContain("lh-canvas-view--text");
    fireEvent.keyDown(canvas, { key: "Enter" });
    const inline = screen.getByLabelText(/Edytuj tekst/);
    expect(inline).toHaveFocus();
    expect(commands).toHaveBeenCalledTimes(1);
    fireEvent.change(inline, { target: { value: "Ala" } });
    fireEvent.keyDown(inline, { key: "Enter", ctrlKey: true });
    expect(commands).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Utworzono tekst w wersji 9/)).toBeInTheDocument();

    const textNode = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.kind === "text")!;
    expect(textNode.text).toEqual({ characters: "Ala", font_size: 16, font_id: PINNED_FONT_ID });
    expect(screen.getByLabelText(/Treść tekstu/)).toHaveValue("Ala");
    expect(screen.getByLabelText(/Nazwa/)).toHaveValue(textNode.name);
  });

  it("passes only the active page to renderer.projectShapes and keeps the canonical document intact", async () => {
    const { document } = loadFixture();
    const firstPageId = document.manifest.pages[0]!.id.value;
    const secondPage = {
      id: { value: "page-second" },
      name: "Second",
      nodes: [node("second-root", null, [], { name: "Second Root" })],
      ordered_root_ids: [{ value: "second-root" }],
    };
    const twoPage = structuredClone(document);
    twoPage.manifest.pages.push(secondPage);
    const store = new DocumentStore({ document: twoPage });
    const received: Document[] = [];
    const project = vi.fn(() => {
      throw new Error("CanvasViewport should call projectShapes, not project");
    });
    const fakeRenderer: RustRenderer = {
      project,
      projectWire: project,
      projectShapes: (doc, width, height) => {
        received.push(structuredClone(doc));
        return {
          revision: doc.manifest.revision,
          width,
          height,
          layoutContentHash: "hash",
          nodes: [],
          diagnostics: [],
          png: new Uint8Array(),
          rgba: new Uint8Array(width * height * 4),
        };
      },
      projectShapesWire: project,
      hitTest: () => null,
      dispose: () => {},
    };

    function Harness() {
      const [activePageId, setActivePageId] = React.useState("page-second");
      return (
        <>
          <button type="button" onClick={() => setActivePageId(firstPageId)}>
            First page
          </button>
          <CanvasViewport
            document={store.getDocument()}
            pageId={activePageId}
            tool="select"
            onToolChange={() => undefined}
            selection={[]}
            onSelectionChange={() => undefined}
            onCommand={() => {
              throw new Error("no command expected");
            }}
            loadRenderer={async () => fakeRenderer}
          />
        </>
      );
    }

    render(<Harness />);
    await waitFor(() => expect(received.length).toBeGreaterThan(0));
    expect(received.at(-1)!.manifest.pages.map((page) => page.id.value)).toEqual(["page-second"]);
    expect(received.at(-1)!.manifest.pages[0]!.name).toBe("Second");
    expect(store.getDocument().manifest.pages.map((page) => page.id.value)).toEqual([
      firstPageId,
      "page-second",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "First page" }));
    await waitFor(() => {
      expect(received.at(-1)!.manifest.pages.map((page) => page.id.value)).toEqual([firstPageId]);
    });
    expect(store.getDocument().manifest.pages).toHaveLength(2);
    expect(project).not.toHaveBeenCalled();
  });

  it("defers IME composition, prevents double commit on Enter/blur, supports rollback and retry on error", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const textBuilt = createTextCommand({
      document: store.getDocument(),
      pageId,
      name: "Tekst 1",
      geometry: { x: 10, y: 10, width: 120, height: 40 },
    });
    expect(textBuilt.ok).toBe(true);
    if (!textBuilt.ok) return;
    applyCanvasCommand(store, textBuilt.batch);

    let failNext = false;
    const commands = vi.fn((batch: CanvasBatch) => {
      if (failNext) {
        return {
          ok: false as const,
          error: new CommandError("REVISION_CONFLICT", "Stale revision"),
        };
      }
      return applyCanvasCommand(store, batch);
    });

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={doc}
          pageId={pageId}
          selection={[textBuilt.nodeId]}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
          onSelectionChange={() => {}}
        />
      );
    }

    render(<Harness />);
    const textarea = screen.getByLabelText(/Treść tekstu/);
    const sizeInput = screen.getByLabelText(/Rozmiar tekstu/);
    const nameInput = screen.getByLabelText(/Nazwa/);

    // IME composition must not send partial states or commit on Enter during composition
    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "ni" } });
    fireEvent.change(textarea, { target: { value: "nihon" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(commands).not.toHaveBeenCalled();

    // Blur while composing must not send partial composition
    fireEvent.blur(textarea);
    expect(commands).not.toHaveBeenCalled();

    // When composition ends after blur, finalized text commits once
    fireEvent.compositionEnd(textarea, { target: { value: "日本" } });
    expect(commands).toHaveBeenCalledTimes(1);
    expect((commands.mock.calls[0]?.[0].operations[0] as { patch: { text: { characters: string } } }).patch.text.characters).toBe("日本");

    // Subsequent Enter + blur on already-committed value must NOT double-commit
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.blur(textarea);
    expect(commands).toHaveBeenCalledTimes(1);

    // Explicit Enter commit followed by blur must only commit once
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "Akapit" } });
    expect(commands).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.blur(textarea);
    expect(commands).toHaveBeenCalledTimes(2);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === textBuilt.nodeId)?.name).toBe("Tekst 1");

    // Escape rolls back draft without committing
    fireEvent.change(textarea, { target: { value: "Do cofnięcia" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(textarea).toHaveValue("Akapit");
    expect(commands).toHaveBeenCalledTimes(2);

    // Failed commit shows alert, preserves draft, and can be retried cleanly
    failNext = true;
    fireEvent.change(textarea, { target: { value: "Ponów" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(commands).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("alert")).toHaveTextContent("Stale revision");
    expect(textarea).toHaveValue("Ponów");

    failNext = false;
    fireEvent.click(screen.getByRole("button", { name: "Zastosuj tekst" }));
    expect(commands).toHaveBeenCalledTimes(4);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === textBuilt.nodeId)?.text?.characters).toBe("Ponów");

    // Font size validation & update
    typeAndCommit(sizeInput, "0");
    expect(screen.getByRole("alert")).toHaveTextContent(/dodatnią/);
    expect(commands).toHaveBeenCalledTimes(4);
    typeAndCommit(sizeInput, "24");
    expect(commands).toHaveBeenCalledTimes(5);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === textBuilt.nodeId)?.text).toEqual({
      characters: "Ponów",
      font_size: 24,
      font_id: PINNED_FONT_ID,
    });

    // IME in layer name also waits for compositionEnd
    fireEvent.compositionStart(nameInput);
    fireEvent.change(nameInput, { target: { value: "n" } });
    expect(commands).toHaveBeenCalledTimes(5);
    fireEvent.compositionEnd(nameInput, { target: { value: "Nagłówek" } });
    expect(commands).toHaveBeenCalledTimes(6);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === textBuilt.nodeId)?.name).toBe("Nagłówek");
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === textBuilt.nodeId)?.text?.characters).toBe("Ponów");
  });

  it("isolates canvas keyboard shortcuts while editing text and respects locked/hidden ancestors", () => {
    const base = loadFixture().document;
    const store = new DocumentStore({ document: base });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const textBuilt = createTextCommand({
      document: store.getDocument(),
      pageId,
      name: "Tekst",
      geometry: { x: 10, y: 10, width: 120, height: 40 },
    });
    expect(textBuilt.ok).toBe(true);
    if (!textBuilt.ok) return;
    applyCanvasCommand(store, textBuilt.batch);

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={missingWasm}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    const { unmount } = render(<Harness />);
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    fireEvent.click(within(tree).getByRole("treeitem", { name: /Tekst, tekst/ }));
    const textarea = screen.getByLabelText(/Treść tekstu/);
    textarea.focus();

    for (const key of ["v", "f", "r", "o", "t", "h", "Delete", "Backspace", "ArrowRight", " "]) {
      fireEvent.keyDown(textarea, { key });
    }
    expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
    expect(store.getDocument().manifest.pages[0]!.nodes.some((n) => n.id.value === textBuilt.nodeId)).toBe(true);
    unmount();

    // Locked ancestor disables text editing
    const lockedDoc = structuredClone(store.getDocument());
    const canvasNode = lockedDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    canvasNode.locked = true;
    const childText: Node = {
      ...node("locked-child-text", "canvas", [], { kind: "text", name: "ChildText" }),
      text: { characters: "Locked", font_size: 16, font_id: PINNED_FONT_ID },
    };
    canvasNode.children.push({ value: "locked-child-text" });
    lockedDoc.manifest.pages[0]!.nodes.push(childText);

    render(
      <InspectorPanel
        document={lockedDoc}
        pageId={pageId}
        selection={["locked-child-text"]}
        onCommand={() => ({ ok: false, error: new CommandError("LOCKED", "Locked") })}
        onSelectionChange={() => {}}
      />,
    );
    expect(screen.getByLabelText(/Treść tekstu/)).toBeDisabled();
    expect(screen.getByLabelText(/Rozmiar tekstu/)).toBeDisabled();
    // Without a draft there is nothing to apply, so the button is not shown at all.
    expect(screen.queryByRole("button", { name: "Zastosuj tekst" })).not.toBeInTheDocument();
  });
});

describe("C1-02 snap, drag, resize, marquee, synthetic trackpad wheel, stale bounds and focus", () => {
  function makeShapeRenderer(projectCounter?: { count: number }): RustRenderer {
    return {
      project: () => {
        throw new Error("use projectShapes");
      },
      projectWire: () => {
        throw new Error("use projectShapes");
      },
      projectShapes: (doc, width, height) => {
        if (projectCounter) projectCounter.count += 1;
        const page = doc.manifest.pages[0]!;
        const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
        const nodes = page.nodes.map((n) => {
          let x = n.geometry.x;
          let y = n.geometry.y;
          if (n.parent_id) {
            const p = byId.get(n.parent_id.value);
            if (p && p.layout.kind === "none") {
              x += p.geometry.x;
              y += p.geometry.y;
            } else if (p && p.id.value === "canvas" && n.id.value === "card") {
              x = p.geometry.x + 10;
              y = p.geometry.y + 10;
            }
          }
          return {
            id: n.id.value,
            kind: n.kind,
            x,
            y,
            width: n.geometry.width,
            height: n.geometry.height,
            painted: n.visible && n.geometry.rotation === 0,
          };
        });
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
    };
  }

  function mockViewRect(view: HTMLElement, width: number, height: number) {
    view.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON() {
          return {};
        },
      }) as DOMRect;
  }

  it("snaps move and resize deterministically by screen-space threshold and honors Alt override", () => {
    const targets = [
      { id: "t1", x: 100, y: 50, width: 80, height: 40 },
    ];
    // At zoom=1, 6px threshold catches x=104 -> 100
    const snapped = snapMoveRect({ x: 104, y: 47, width: 40, height: 20 }, targets, 1);
    expect(snapped.rect).toEqual({ x: 100, y: 50, width: 40, height: 20 });
    expect(snapped.guides).toHaveLength(2);

    // At zoom=2, 6px screen threshold = 3 world px, so x=104 does NOT snap while x=102 DOES snap
    expect(snapMoveRect({ x: 104, y: 80, width: 40, height: 20 }, targets, 2).rect.x).toBe(104);
    expect(snapMoveRect({ x: 102, y: 80, width: 40, height: 20 }, targets, 2).rect.x).toBe(100);

    // Alt / disabled bypasses snapping
    expect(snapMoveRect({ x: 104, y: 47, width: 40, height: 20 }, targets, 1, { disabled: true })).toEqual({
      rect: { x: 104, y: 47, width: 40, height: 20 },
      guides: [],
    });

    // Resize east edge snaps right edge (140+38=178 -> 180)
    const resized = snapResizeRect({ x: 140, y: 50, width: 38, height: 20 }, "e", targets, 1);
    expect(resized.rect).toEqual({ x: 140, y: 50, width: 40, height: 20 });

    // collectSnapTargets excludes subtree and hidden nodes
    const { document } = loadFixture();
    const page = document.manifest.pages[0]!;
    const collected = collectSnapTargets(page, null, ["canvas"]);
    expect(collected).toEqual([]);
  });

  it("supports drag-to-move with snap guides, single-transaction commit, handle resize, and Escape cancel", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;

    const r1 = createRectCommand({
      document: store.getDocument(),
      pageId,
      name: "Box A",
      geometry: { x: 200, y: 20, width: 60, height: 40 },
    });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    applyCanvasCommand(store, r1.batch);

    const r2 = createRectCommand({
      document: store.getDocument(),
      pageId,
      name: "Box B",
      geometry: { x: 300, y: 80, width: 50, height: 40 },
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    applyCanvasCommand(store, r2.batch);

    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const renderer = makeShapeRenderer();
    const loadTestRenderer = async () => renderer;

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [tool, setTool] = React.useState<CanvasTool>("select");
      const [selection, setSelection] = React.useState<string[]>([]);
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool={tool}
          onToolChange={setTool}
          selection={selection}
          onSelectionChange={setSelection}
          initialCamera={{ x: 0, y: 0, zoom: 1 }}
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
    mockViewRect(view, 800, 500);

    // Click Box B center (325, 100) and drag by (-98, -57) toward Box A (200, 20): candidate (202, 23) snaps left-to-left to (200, 20)
    fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 10 });
    fireEvent.pointerMove(view, { clientX: 227, clientY: 43, pointerId: 10 });
    // No command committed during move preview, and snap guides + live bounds update
    expect(commands).not.toHaveBeenCalled();
    expect(view.querySelectorAll('[data-snap-axis="x"]').length).toBeGreaterThan(0);
    expect(view.querySelector('[data-selection-id]')?.getAttribute("data-selection-bounds")).toBe("200,20,50,40");

    // Escape cancels mid-drag without committing
    fireEvent.keyDown(view, { key: "Escape" });
    fireEvent.pointerUp(view, { clientX: 227, clientY: 43, pointerId: 10 });
    expect(commands).not.toHaveBeenCalled();

    // Drag again and commit on pointerUp (1 transaction)
    fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 11 });
    fireEvent.pointerMove(view, { clientX: 227, clientY: 43, pointerId: 11 });
    fireEvent.pointerUp(view, { clientX: 227, clientY: 43, pointerId: 11 });
    expect(commands).toHaveBeenCalledTimes(1);
    const movedBoxB = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === r2.nodeId)!;
    expect(movedBoxB.geometry).toMatchObject({ x: 200, y: 20, width: 50, height: 40 });
    // Immediately check selection bounds reflect updated document without stale bounds
    expect(view.querySelector('[data-selection-id]')?.getAttribute("data-selection-bounds")).toBe("200,20,50,40");

    // Resize via SE handle at (250, 60) -> drag +30,+20 with Shift (aspect 50:40 = 1.25)
    fireEvent.pointerDown(view, { button: 0, clientX: 250, clientY: 60, pointerId: 12 });
    fireEvent.pointerMove(view, { clientX: 280, clientY: 80, pointerId: 12, shiftKey: true, ctrlKey: true });
    expect(commands).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(view, { clientX: 280, clientY: 80, pointerId: 12, shiftKey: true, ctrlKey: true });
    expect(commands).toHaveBeenCalledTimes(2);
    const resizedBoxB = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === r2.nodeId)!;
    expect(resizedBoxB.geometry.width / resizedBoxB.geometry.height).toBeCloseTo(50 / 40, 2);
    expect(resizedBoxB.geometry.width).toBeGreaterThan(50);

    // Marquee selection across Box A (200..260, 20..60) from empty space (350, 10) -> (190, 200)
    fireEvent.pointerDown(view, { button: 0, clientX: 350, clientY: 10, pointerId: 13 });
    fireEvent.pointerMove(view, { clientX: 190, clientY: 200, pointerId: 13 });
    fireEvent.pointerUp(view, { clientX: 190, clientY: 200, pointerId: 13 });
    expect(view.querySelectorAll("[data-selection-id]").length).toBeGreaterThanOrEqual(2);
  });

  it("a picture keeps its proportions when a corner is dragged, Shift lets it go", async () => {
    const { document } = loadFixture();
    const seed = new DocumentStore({ document });
    const pageId = seed.getDocument().manifest.pages[0]!.id.value;
    const created = createRectCommand({ document: seed.getDocument(), pageId, name: "Photo", geometry: { x: 300, y: 80, width: 80, height: 40 } });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    applyCanvasCommand(seed, created.batch);
    const pictured = structuredClone(seed.getDocument());
    const photo = pictured.manifest.pages[0]!.nodes.find((n) => n.id.value === created.nodeId)!;
    Object.assign(photo, { kind: "image", asset_ref: "sha256:photo" });
    const store = new DocumentStore({ document: pictured });
    const renderer = makeShapeRenderer();
    const loadTestRenderer = async () => renderer;

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={[created.ok ? created.nodeId : ""]}
          onSelectionChange={() => {}}
          initialCamera={{ x: 0, y: 0, zoom: 1 }}
          loadRenderer={loadTestRenderer}
          onCommand={(batch) => {
            const res = applyCanvasCommand(store, batch);
            if (res.ok) setDoc(store.getDocument());
            return res;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(view, 800, 500);
    const size = () => {
      const { width, height } = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === created.nodeId)!.geometry;
      return [width, height];
    };
    const drag = (from: [number, number], to: [number, number], shiftKey: boolean, pointerId: number) => {
      fireEvent.pointerDown(view, { button: 0, clientX: from[0], clientY: from[1], pointerId });
      fireEvent.pointerMove(view, { clientX: to[0], clientY: to[1], pointerId, shiftKey, ctrlKey: true });
      fireEvent.pointerUp(view, { clientX: to[0], clientY: to[1], pointerId, shiftKey, ctrlKey: true });
    };

    drag([380, 120], [420, 125], false, 21);
    expect(size()).toEqual([120, 60]);
    drag([420, 140], [440, 200], true, 22);
    expect(size()).toEqual([140, 120]);
  });

  it("PF11 coalesces a pointer-move burst to the last position per frame, commits once on release before the frame, and restores state on pointer loss", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const created = createRectCommand({
      document: store.getDocument(),
      pageId,
      name: "Box M",
      geometry: { x: 300, y: 80, width: 50, height: 40 },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    applyCanvasCommand(store, created.batch);

    // Deterministic frame scheduler: capture rAF callbacks and fire them manually.
    const frames = new Map<number, () => void>();
    let nextHandle = 1;
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: () => void) => {
      const handle = nextHandle++;
      frames.set(handle, cb);
      return handle;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((handle: number) => {
      frames.delete(handle);
    }) as typeof cancelAnimationFrame;
    const fireFrame = () => {
      const pending = [...frames.values()];
      frames.clear();
      act(() => {
        for (const cb of pending) cb();
      });
    };

    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const renderer = makeShapeRenderer();
    // One loader for every render: a new one would start the engine again in the middle of the drag.
    const loadRenderer = async () => renderer;
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [selection, setSelection] = React.useState<string[]>([]);
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={selection}
          onSelectionChange={setSelection}
          initialCamera={{ x: 0, y: 0, zoom: 1 }}
          loadRenderer={loadRenderer}
          onCommand={(batch) => {
            const res = commands(batch);
            if (res.ok) setDoc(store.getDocument());
            return res;
          }}
        />
      );
    }

    try {
      render(<Harness />);
      await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
      const view = screen.getByRole("application", { name: "Płótno projektu" });
      mockViewRect(view, 800, 500);
      const bounds = () =>
        view.querySelector(`[data-selection-id="${created.nodeId}"]`)?.getAttribute("data-selection-bounds");

      // Drag Box M center (325,100). Burst of moves within one frame, Alt bypasses snap.
      fireEvent.pointerDown(view, { button: 0, clientX: 325, clientY: 100, pointerId: 20 });
      fireEvent.pointerMove(view, { clientX: 280, clientY: 70, pointerId: 20, ctrlKey: true });
      // Leading edge applied the first move; no command yet.
      expect(commands).not.toHaveBeenCalled();
      expect(bounds()).toBe("255,50,50,40");
      fireEvent.pointerMove(view, { clientX: 250, clientY: 50, pointerId: 20, ctrlKey: true });
      fireEvent.pointerMove(view, { clientX: 240, clientY: 45, pointerId: 20, ctrlKey: true });
      fireEvent.pointerMove(view, { clientX: 227, clientY: 43, pointerId: 20, ctrlKey: true });
      // Intermediate moves coalesced: still the leading position until the frame runs.
      expect(bounds()).toBe("255,50,50,40");
      fireFrame();
      // Trailing edge renders only the last position of the burst.
      expect(bounds()).toBe("202,23,50,40");
      expect(commands).not.toHaveBeenCalled();

      // Release before the next frame: exact final position, one history operation.
      fireEvent.pointerUp(view, { clientX: 227, clientY: 43, pointerId: 20, ctrlKey: true });
      expect(commands).toHaveBeenCalledTimes(1);
      const moved = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === created.nodeId)!;
      expect(moved.geometry).toMatchObject({ x: 202, y: 23, width: 50, height: 40 });
      expect(store.getDocument().manifest.revision).toBe(9); // fixture rev 7 + create + one move

      // Pointer loss mid-drag restores a consistent state with no commit.
      const before = store.getDocument().manifest.revision;
      fireEvent.pointerDown(view, { button: 0, clientX: 227, clientY: 43, pointerId: 21 });
      fireEvent.pointerMove(view, { clientX: 200, clientY: 30, pointerId: 21, ctrlKey: true });
      fireEvent.pointerMove(view, { clientX: 180, clientY: 20, pointerId: 21, ctrlKey: true });
      fireEvent.pointerCancel(view, { pointerId: 21 });
      fireFrame();
      expect(commands).toHaveBeenCalledTimes(1);
      expect(store.getDocument().manifest.revision).toBe(before);
      const unchanged = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === created.nodeId)!;
      expect(unchanged.geometry).toMatchObject({ x: 202, y: 23, width: 50, height: 40 });
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCaf;
    }
  });

  it("handles synthetic trackpad wheel pan, cursor-anchored zoom, zero-delta no-op, and avoids stale viewport bounds", async () => {
    const { document } = loadFixture();
    const renderer = makeShapeRenderer();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;

    render(
      <CanvasViewport
        document={store.getDocument()}
        pageId={pageId}
        tool="select"
        onToolChange={() => {}}
        selection={[]}
        onSelectionChange={() => {}}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        loadRenderer={async () => renderer}
        onCommand={(batch) => applyCanvasCommand(store, batch)}
      />,
    );
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(view, 320, 400);
    fireEvent(window, new Event("resize"));
    expect(view.getAttribute("data-view-size")).toBe("320x400");

    // Zero-delta Ctrl+wheel must NOT zoom
    fireEvent.wheel(view, { ctrlKey: true, deltaY: 0, clientX: 160, clientY: 200 });
    expect(view.getAttribute("data-camera")).toBe("0.0,0.0,1.000");

    // Synthetic trackpad 2D diagonal pan
    fireEvent.wheel(view, { deltaX: 30, deltaY: 15 });
    expect(view.getAttribute("data-camera")).toBe("30.0,15.0,1.000");

    // Synthetic trackpad pinch zoom keeps world point under (160, 200) fixed
    const camBefore = view.getAttribute("data-camera")!.split(",").map(Number);
    const worldBefore = screenToWorld({ x: camBefore[0]!, y: camBefore[1]!, zoom: camBefore[2]! }, 160, 200);
    fireEvent.wheel(view, { ctrlKey: true, deltaY: -80, clientX: 160, clientY: 200 });
    const camAfter = view.getAttribute("data-camera")!.split(",").map(Number);
    expect(camAfter[2]!).toBeGreaterThan(1);
    const worldAfter = screenToWorld({ x: camAfter[0]!, y: camAfter[1]!, zoom: camAfter[2]! }, 160, 200);
    // The attribute has one decimal; the camera itself lies on whole pixels of the screen (P1-B-01).
    const drift = (zoom: number) => 0.15 + 0.5 / zoom;
    expect(Math.abs(worldAfter.x - worldBefore.x)).toBeLessThan(drift(camAfter[2]!));
    expect(Math.abs(worldAfter.y - worldBefore.y)).toBeLessThan(drift(camAfter[2]!));

    // The half pixel does not add up: after forty steps in and out the same point is under the cursor.
    for (let step = 0; step < 40; step += 1) {
      fireEvent.wheel(view, { ctrlKey: true, deltaY: step % 4 < 2 ? -7 : 7, clientX: 160, clientY: 200 });
    }
    const camLate = view.getAttribute("data-camera")!.split(",").map(Number);
    const worldLate = screenToWorld({ x: camLate[0]!, y: camLate[1]!, zoom: camLate[2]! }, 160, 200);
    expect(Math.abs(worldLate.x - worldBefore.x)).toBeLessThan(drift(camLate[2]!));
    expect(Math.abs(worldLate.y - worldBefore.y)).toBeLessThan(drift(camLate[2]!));

    // Line-mode wheel (deltaMode: 1 -> 16px per unit)
    const beforeLine = view.getAttribute("data-camera")!.split(",").map(Number);
    fireEvent.wheel(view, { deltaMode: 1, deltaX: 0, deltaY: 1 });
    const afterLine = view.getAttribute("data-camera")!.split(",").map(Number);
    expect(afterLine[1]! - beforeLine[1]!).toBeCloseTo(16 / afterLine[2]!, 1);
  });

  it("does not double-execute +/-/Delete shortcuts with EditorChrome and emits zero duplicate DOM IDs in Inspector Drawer", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const mockEditor: EditorSession = {
      storage: null,
      revision: store.getRevision(),
      canUndo: false,
      canRedo: false,
      undoTarget: null,
      historyUnavailable: false,
      history: [],
      namedPoints: [],
      conflict: null,
      notice: null,
      apply: (batch) => commands(batch),
      undo: () => {},
      redo: () => {},
      save: () => {},
      notify: () => {},
      nameCheckpoint: () => null,
      copyNamedPoint: async () => ({ ok: false, message: "not used" }),
      restore: () => {},
    };

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          loadRenderer={missingWasm}
          editor={mockEditor}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const res = commands(batch);
            if (res.ok) setDoc(store.getDocument());
            return res;
          }}
        />
      );
    }

    const { container } = render(<Harness />);
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    canvas.focus();

    // Press "+" once: the zoom goes ONE step up, to the next round number, not two.
    const beforeZoom = Number(canvas.getAttribute("data-camera")!.split(",")[2]);
    fireEvent.keyDown(canvas, { key: "+" });
    const afterZoom = Number(canvas.getAttribute("data-camera")!.split(",")[2]);
    expect(afterZoom).toBe(nextZoomStep(beforeZoom, "in"));

    // Select a node via LayerTree and open Inspector Drawer -> zero duplicate element IDs
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Inspektor" }));
    await screen.findByRole("dialog", { name: "Inspektor" });

    const ids = Array.from(container.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);

    // Close drawer and delete selected node via canvas Delete key -> single command call
    fireEvent.keyDown(window.document, { key: "Escape" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Delete" });
    expect(commands).toHaveBeenCalledTimes(1);
  });

  it("opens controlled Design history outside Router and delegates copy navigation to the route owner", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const onOpenCopyProject = vi.fn();
    const mockEditor: EditorSession = {
      storage: null,
      revision: store.getRevision(),
      canUndo: false,
      canRedo: false,
      undoTarget: null,
      historyUnavailable: false,
      history: [],
      namedPoints: [
        {
          id: "point-7",
          name: "Start",
          revision: 7,
          document,
          createdAt: "2026-12-18T00:00:00.000Z",
        },
      ],
      conflict: null,
      notice: null,
      apply: (batch) => applyCanvasCommand(store, batch),
      undo: () => {},
      redo: () => {},
      save: () => {},
      notify: () => {},
      nameCheckpoint: () => null,
      copyNamedPoint: async () => ({
        ok: true,
        projectId: "proj-copy",
        pageId: "page-copy",
        title: "Copy",
        copiedAssetHashes: [],
      }),
      restore: () => {},
      compareRevision: () => null,
    };

    render(
      <Design
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        loadRenderer={missingWasm}
        editor={mockEditor}
        onOpenCopyProject={onOpenCopyProject}
        onCommand={(batch) => applyCanvasCommand(store, batch)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Historia" }));
    expect(screen.getByRole("dialog", { name: "Historia" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Otwórz jako kopię projektu" }));
    await waitFor(() => expect(onOpenCopyProject).toHaveBeenCalledWith("proj-copy", "page-copy"));
    expect(screen.queryByRole("dialog", { name: "Historia" })).not.toBeInTheDocument();
  });

  it("marqueeSelectable matches painted unlocked non-clipped bounds", () => {
    const { document } = loadFixture();
    const page = document.manifest.pages[0]!;
    const scene: SceneBox[] = [
      { id: "canvas", kind: "frame", x: 0, y: 0, width: 160, height: 120, painted: true },
      { id: "card", kind: "rect", x: 10, y: 10, width: 80, height: 40, painted: true },
      { id: "badge", kind: "rect", x: 10, y: 58, width: 24, height: 16, painted: true },
      { id: "orbit", kind: "ellipse", x: 10, y: 82, width: 20, height: 20, painted: true },
      { id: "turned", kind: "rect", x: 10, y: 110, width: 30, height: 10, painted: false },
      { id: "ghost", kind: "rect", x: 140, y: 4, width: 8, height: 8, painted: false },
    ];
    // Covers card & badge (locked, skipped) & canvas, misses orbit/turned/ghost
    const hits = marqueeSelectable(page, scene, { x: 15, y: 15, width: 40, height: 50 });
    expect(hits).toEqual(["canvas", "card"]);
    expect(hits).not.toContain("badge");
  });

  it("edits auto-layout, sizing, min/max, diagnoses overflow/impossible constraints, and supports undo/redo (Screen 20 / M2-01)", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              if (store.undo().ok) setDoc(store.getDocument());
            }}
          >
            UndoTest
          </button>
          <button
            type="button"
            onClick={() => {
              if (store.redo().ok) setDoc(store.getDocument());
            }}
          >
            RedoTest
          </button>
          <InspectorPanel
            document={doc}
            pageId={pageId}
            selection={["canvas"]}
            onCommand={(batch) => {
              const res = applyCanvasCommand(store, batch);
              if (res.ok) setDoc(store.getDocument());
              return res;
            }}
            onSelectionChange={() => {}}
          />
        </div>
      );
    }

    render(<Harness />);

    // 1. Switch layout axis from column to row and adjust gap/padding/align
    fireEvent.click(screen.getByRole("radio", { name: "Wiersz" }));
    typeAndCommit(screen.getByLabelText("Odstęp"), "16");
    fireEvent.blur(screen.getByLabelText("Odstęp"));
    const along = within(screen.getByRole("radiogroup", { name: "Rozkład" }));
    const across = within(screen.getByRole("radiogroup", { name: "Wyrównanie" }));
    fireEvent.click(along.getByRole("radio", { name: "Równe odstępy" }));
    typeAndCommit(screen.getByLabelText(/Padding lewo/), "20");
    fireEvent.blur(screen.getByLabelText(/Padding lewo/));

    const updatedCanvas = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    expect(updatedCanvas.layout).toEqual({
      kind: "row",
      gap: 16,
      padding: { top: 10, right: 10, bottom: 10, left: 20 },
      align: "justify",
    });

    // The other axis is separate; the field of the main axis is written only when one align is not enough.
    const layoutNow = () => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!.layout;
    fireEvent.click(across.getByRole("radio", { name: "Środek" }));
    expect(layoutNow()).toMatchObject({ align: "center", distribute: "between" });
    expect(along.getByRole("radio", { name: "Równe odstępy" })).toBeChecked();
    fireEvent.click(across.getByRole("radio", { name: "Początek" }));
    expect(layoutNow()).toEqual(updatedCanvas.layout);

    // 2. Edit size_mode (fixed/fill/hug) and min/max bounds
    fireEvent.change(screen.getByLabelText(/Tryb W/), { target: { value: "fill" } });
    fireEvent.change(screen.getByLabelText(/Tryb H/), { target: { value: "hug" } });
    typeAndCommit(screen.getByLabelText(/Min W/), "120");
    typeAndCommit(screen.getByLabelText(/Max W/), "1440");

    const sizedCanvas = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    expect(sizedCanvas.size_mode).toEqual(["fill", "hug"]);
    expect(sizedCanvas.min).toEqual([120, 0]);
    expect(sizedCanvas.max).toEqual([1440, 10000]);

    // 3. Impossible constraint (Min W > Max W) is rejected with alert and leaves revision unchanged
    const revBeforeInvalid = store.getRevision();
    typeAndCommit(screen.getByLabelText(/Min W/), "2000");
    expect(screen.getByRole("alert")).toHaveTextContent(/min/i);
    expect(store.getRevision()).toBe(revBeforeInvalid);

    // 4. Overflow diagnostic is displayed in InspectorPanel (row children 80+24+20+30 + gaps exceed 160-30=130)
    const diags = screen.getByRole("list", { name: "Diagnostyka układu" });
    expect(diags.querySelector("[data-diagnostic=OVERFLOW_HORIZONTAL]")).toBeInTheDocument();

    // 5. Undo reverts Max W back cleanly
    fireEvent.click(screen.getByRole("button", { name: "UndoTest" }));
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")?.max[0],
    ).toBe(10000);
    fireEvent.click(screen.getByRole("button", { name: "RedoTest" }));
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")?.max[0],
    ).toBe(1440);
  });

  it("edits wrap and grid controls (row_gap, columns 1..12) in InspectorPanel, validates bounds, locks drag, and supports undo/redo", () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              if (store.undo().ok) setDoc(store.getDocument());
            }}
          >
            UndoWrapGrid
          </button>
          <button
            type="button"
            onClick={() => {
              if (store.redo().ok) setDoc(store.getDocument());
            }}
          >
            RedoWrapGrid
          </button>
          <InspectorPanel
            document={doc}
            pageId={pageId}
            selection={["canvas"]}
            onCommand={(batch) => {
              const res = applyCanvasCommand(store, batch);
              if (res.ok) setDoc(store.getDocument());
              return res;
            }}
            onSelectionChange={() => {}}
          />
        </div>
      );
    }

    render(<Harness />);

    // 1. Switch to wrap and edit row_gap
    fireEvent.click(screen.getByRole("radio", { name: "Zawijanie" }));
    typeAndCommit(screen.getByLabelText(/Odstęp między wierszami/), "14");
    fireEvent.blur(screen.getByLabelText(/Odstęp między wierszami/));
    const afterWrap = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    expect(afterWrap.layout).toEqual({
      kind: "wrap",
      gap: 8,
      row_gap: 14,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      align: "start",
    });
    expect(
      worldToLocalRect(store.getDocument().manifest.pages[0]!, null, "card", {
        x: 10,
        y: 10,
        width: 80,
        height: 30,
      }).autoLayoutParent,
    ).toBe("wrap");

    // 2. Switch to grid and edit columns and row_gap
    fireEvent.click(screen.getByRole("radio", { name: "Siatka" }));
    typeAndCommit(screen.getByLabelText(/Kolumny/), "3");
    fireEvent.blur(screen.getByLabelText(/Kolumny/));
    typeAndCommit(screen.getByLabelText(/Odstęp między wierszami/), "18");
    fireEvent.blur(screen.getByLabelText(/Odstęp między wierszami/));
    const afterGrid = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")!;
    expect(afterGrid.layout).toEqual({
      kind: "grid",
      columns: 3,
      gap: 8,
      row_gap: 18,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      align: "start",
    });
    expect(
      worldToLocalRect(store.getDocument().manifest.pages[0]!, null, "card", {
        x: 10,
        y: 10,
        width: 80,
        height: 30,
      }).autoLayoutParent,
    ).toBe("grid");

    // 3. Reject out-of-range columns (0 and 13) and negative row_gap without changing revision
    const revBeforeInvalid = store.getRevision();
    typeAndCommit(screen.getByLabelText(/Kolumny/), "0");
    fireEvent.blur(screen.getByLabelText(/Kolumny/));
    expect(screen.getByRole("alert")).toHaveTextContent(/kolumn/i);
    expect(store.getRevision()).toBe(revBeforeInvalid);

    typeAndCommit(screen.getByLabelText(/Kolumny/), "13");

    fireEvent.blur(screen.getByLabelText(/Kolumny/));
    expect(screen.getByRole("alert")).toHaveTextContent(/kolumn/i);
    expect(store.getRevision()).toBe(revBeforeInvalid);

    typeAndCommit(screen.getByLabelText(/Odstęp między wierszami/), "-5");

    fireEvent.blur(screen.getByLabelText(/Odstęp między wierszami/));
    expect(screen.getByRole("alert")).toHaveTextContent("Odstęp między wierszami nie może być ujemny.");
    expect(store.getRevision()).toBe(revBeforeInvalid);

    // 4. Undo reverts row_gap/columns/grid back to wrap cleanly, redo restores grid
    fireEvent.click(screen.getByRole("button", { name: "UndoWrapGrid" }));
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")?.layout,
    ).toMatchObject({ kind: "grid", columns: 3, row_gap: 14 });
    fireEvent.click(screen.getByRole("button", { name: "UndoWrapGrid" }));
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")?.layout,
    ).toMatchObject({ kind: "grid", columns: 2, row_gap: 14 });
    fireEvent.click(screen.getByRole("button", { name: "UndoWrapGrid" }));
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")?.layout,
    ).toMatchObject({ kind: "wrap", row_gap: 14 });
    fireEvent.click(screen.getByRole("button", { name: "RedoWrapGrid" }));
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "canvas")?.layout,
    ).toMatchObject({ kind: "grid", columns: 2, row_gap: 14 });
  });

  it("synchronizes keyboard tree selection, canvas selection box and inspector by the same node ID", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    const renderer = makeShapeRenderer();

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={async () => renderer}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const res = applyCanvasCommand(store, batch);
            if (res.ok) setDoc(store.getDocument());
            return res;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(view, 800, 500);
    fireEvent(window, new Event("resize"));

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "Enter" });

    await waitFor(() => {
      expect(view.querySelector('[data-selection-id="card"]')).not.toBeNull();
    });
    const selectedRow = screen.getByRole("treeitem", { name: /Card/ });
    expect(selectedRow).toHaveAttribute("aria-selected", "true");
    expect(selectedRow).toHaveAttribute("data-node-id", "card");
    expect(tree).toHaveAttribute("aria-activedescendant", selectedRow.id);
    expect(view.querySelectorAll("[data-selection-id]")).toHaveLength(1);
    expect(view.querySelector('[data-selection-id="card"]')).not.toBeNull();

    const inspector = globalThis.document.querySelector('aside[aria-label="Inspektor"]')!;
    expect(inspector.querySelector('[data-selection-id="card"]')).not.toBeNull();
    expect(inspector.querySelector('[data-selection-ids="card"]')).not.toBeNull();
    expect(screen.getByText("Zaznaczono Card (prostokąt).")).toBeInTheDocument();
  });

  // M1-08.01: the literal case - a nested object, picked with the keyboard, at 25% and at 400%.
  it.each([0.25, 4])("points at one nested ID in tree, canvas and inspector at zoom %s", async (zoom) => {
    const { document } = loadFixture();
    const page = document.manifest.pages[0]!;
    const card = page.nodes.find((item) => item.id.value === "card")!;
    card.kind = "frame";
    card.children = [{ value: "group" }];
    const group = node("group", "card", ["deep"], { name: "Group" });
    group.kind = "frame";
    group.geometry = { x: 4, y: 4, width: 60, height: 40, rotation: 0 };
    const deep = node("deep", "group", [], { name: "Deep" });
    deep.geometry = { x: 2, y: 2, width: 20, height: 10, rotation: 0 };
    page.nodes.push(group, deep);
    const store = new DocumentStore({ document });

    render(
      <Design
        document={store.getDocument()}
        pageId={page.id.value}
        initialCamera={{ x: 0, y: 0, zoom }}
        loadRenderer={async () => makeShapeRenderer()}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => applyCanvasCommand(store, batch)}
      />,
    );
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(view, 800, 500);
    fireEvent(window, new Event("resize"));

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    const row = within(tree).getByRole("treeitem", { name: /Deep/ });
    tree.focus();
    for (let step = 0; step < 20 && tree.getAttribute("aria-activedescendant") !== row.id; step += 1) {
      fireEvent.keyDown(tree, { key: "ArrowDown" });
    }
    fireEvent.keyDown(tree, { key: "Enter" });

    await waitFor(() => expect(view.querySelector('[data-selection-id="deep"]')).not.toBeNull());
    expect(view.querySelectorAll("[data-selection-id]")).toHaveLength(1);
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(row).toHaveAttribute("data-node-id", "deep");
    expect(tree.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
    const inspector = globalThis.document.querySelector('aside[aria-label="Inspektor"]')!;
    expect(inspector.querySelector('[data-selection-ids="deep"]')).not.toBeNull();
    // The box is drawn at the zoomed size: a 20 px wide layer.
    expect((view.querySelector('[data-selection-id="deep"]') as HTMLElement).style.width).toBe(`${20 * zoom}px`);
  });
});

describe("M1-09.01 layer filter and keyboard reorder", () => {
  function addNestedLeaves() {
    const { document } = loadFixture();
    const page = document.manifest.pages[0]!;
    const card = page.nodes.find((item) => item.id.value === "card")!;
    card.kind = "frame";
    const alpha = node("leaf-alpha", "card", [], { name: "Alpha Match" });
    const middle = node("leaf-mid", "card", [], { name: "Ukryty Środek" });
    const zeta = node("leaf-zeta", "card", [], { name: "Zeta Match" });
    card.children = [{ value: "leaf-alpha" }, { value: "leaf-mid" }, { value: "leaf-zeta" }];
    page.nodes.push(alpha, middle, zeta);
    return document;
  }

  function treeRowIds(): string[] {
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    return Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]')).map(
      (item) => item.dataset.nodeId ?? "",
    );
  }

  function cardChildren(store: DocumentStore): string[] {
    const card = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((item) => item.id.value === "card")!;
    return card.children.map((item) => item.value);
  }

  it("filters the active page with visible ancestors and keeps keyboard focus", async () => {
    const { document } = loadFixture();
    const store = new DocumentStore({ document });
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          loadRenderer={missingWasm}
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
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/WASM is unavailable/));

    const filter = screen.getByLabelText("Filtruj warstwy");
    filter.focus();
    fireEvent.change(filter, { target: { value: "card" } });
    expect(filter).toHaveFocus();
    expect(treeRowIds()).toEqual(["canvas", "card"]);
    const canvasRow = screen.getByRole("treeitem", { name: /Canvas/ });
    const cardRow = screen.getByRole("treeitem", { name: /Card/ });
    expect(canvasRow).toHaveAttribute("data-filter-context", "true");
    expect(canvasRow).toHaveAttribute("aria-label", expect.stringContaining("poza wynikiem wyszukiwania"));
    expect(cardRow).not.toHaveAttribute("data-filter-context");
    expect(screen.queryByRole("treeitem", { name: /Badge/ })).not.toBeInTheDocument();
    expect(screen.getByText("Pokazano 2 z 6 warstw")).toBeInTheDocument();

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(tree).toHaveAttribute("aria-activedescendant", cardRow.id);
    expect(tree).toHaveFocus();

    fireEvent.keyDown(tree, { key: "End" });
    expect(tree).toHaveAttribute("aria-activedescendant", screen.getByRole("treeitem", { name: /Card/ }).id);
    filter.focus();
    fireEvent.keyDown(filter, { key: "Escape" });
    expect(filter).toHaveValue("");
    expect(filter).toHaveFocus();
    expect(treeRowIds()).toEqual(["ghost", "canvas", "card", "badge", "orbit", "turned"]);

    fireEvent.change(filter, { target: { value: "nie-ma-takiej" } });
    expect(screen.queryByRole("tree", { name: "Warstwy" })).not.toBeInTheDocument();
    expect(screen.getByText("Brak warstw pasujących do filtra.")).toBeInTheDocument();
    expect(filter).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Wyczyść filtr" }));
    expect(filter).toHaveFocus();
    expect(treeRowIds()).toEqual(["ghost", "canvas", "card", "badge", "orbit", "turned"]);
  });

  it("reorders a nested child in canonical sibling order while filtered and preserves hidden siblings", async () => {
    const document = addNestedLeaves();
    const store = new DocumentStore({ document });
    const previews: CanvasBatch[] = [];
    const commands: CanvasBatch[] = [];
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          loadRenderer={missingWasm}
          onPreview={(batch) => {
            previews.push(batch);
            return previewCanvasCommand(store, batch);
          }}
          onCommand={(batch) => {
            commands.push(batch);
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/WASM is unavailable/));

    const filter = screen.getByLabelText("Filtruj warstwy");
    fireEvent.change(filter, { target: { value: "MATCH" } });
    expect(treeRowIds()).toEqual(["canvas", "card", "leaf-zeta", "leaf-alpha"]);
    expect(screen.queryByRole("treeitem", { name: /Ukryty Środek/ })).not.toBeInTheDocument();

    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "End" });
    const alphaRow = screen.getByRole("treeitem", { name: /Alpha Match/ });
    expect(tree).toHaveAttribute("aria-activedescendant", alphaRow.id);

    const beforeRevision = store.getRevision();
    fireEvent.keyDown(tree, { key: "ArrowUp", altKey: true });
    expect(store.getRevision()).toBe(beforeRevision + 1);
    expect(previews).toHaveLength(1);
    expect(commands).toHaveLength(1);
    expect(commands[0]!.operations).toEqual([
      { kind: "MoveNode", id: { value: "leaf-alpha" }, parent_id: { value: "card" }, index: 1 },
    ]);
    expect(cardChildren(store)).toEqual(["leaf-mid", "leaf-alpha", "leaf-zeta"]);
    expect(tree).toHaveFocus();
    expect(tree).toHaveAttribute("aria-activedescendant", alphaRow.id);
    expect(screen.getByText("Przesunięto Alpha Match do przodu.")).toBeInTheDocument();
    expect(treeRowIds()).toEqual(["canvas", "card", "leaf-zeta", "leaf-alpha"]);

    fireEvent.click(screen.getByRole("button", { name: "Wyczyść filtr" }));
    expect(treeRowIds()).toEqual([
      "ghost",
      "canvas",
      "card",
      "leaf-zeta",
      "leaf-alpha",
      "leaf-mid",
      "badge",
      "orbit",
      "turned",
    ]);
    expect(cardChildren(store)).toEqual(["leaf-mid", "leaf-alpha", "leaf-zeta"]);

    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(cardChildren(store)).toEqual(["leaf-alpha", "leaf-mid", "leaf-zeta"]);
    expect(store.redo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(cardChildren(store)).toEqual(["leaf-mid", "leaf-alpha", "leaf-zeta"]);
  });

  it("blocks filtered keyboard reorder under a locked ancestor without a command", async () => {
    const document = addNestedLeaves();
    const page = document.manifest.pages[0]!;
    page.nodes.find((item) => item.id.value === "canvas")!.locked = true;
    const store = new DocumentStore({ document });
    const onCommand = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const onPreview = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={doc.manifest.pages[0]!.id.value}
          loadRenderer={missingWasm}
          onPreview={onPreview}
          onCommand={(batch) => {
            const result = onCommand(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/WASM is unavailable/));

    const filter = screen.getByLabelText("Filtruj warstwy");
    fireEvent.change(filter, { target: { value: "match" } });
    expect(treeRowIds()).toEqual(["canvas", "card", "leaf-zeta", "leaf-alpha"]);
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    tree.focus();
    fireEvent.keyDown(tree, { key: "End" });
    const alphaRow = screen.getByRole("treeitem", { name: /Alpha Match/ });
    expect(alphaRow).toHaveAttribute("aria-disabled", "true");
    expect(tree).toHaveAttribute("aria-activedescendant", alphaRow.id);

    const beforeRevision = store.getRevision();
    fireEvent.keyDown(tree, { key: "ArrowUp", altKey: true });
    expect(store.getRevision()).toBe(beforeRevision);
    expect(onPreview).not.toHaveBeenCalled();
    expect(onCommand).not.toHaveBeenCalled();
    expect(cardChildren(store)).toEqual(["leaf-alpha", "leaf-mid", "leaf-zeta"]);
    expect(screen.getByText("Warstwa Alpha Match jest w zablokowanej warstwie.")).toBeInTheDocument();
    expect(tree).toHaveFocus();
  });
});

describe("M1-09.03 inline text editing on canvas", () => {
  function inlineDocument(): { document: Document; pageId: string; textId: string } {
    const { document } = loadFixture();
    const page = document.manifest.pages[0]!;
    const textNode = node("inline-text", null, [], {
      name: "Nagłówek",
      kind: "text",
      geometry: { x: 100, y: 80, width: 200, height: 60, rotation: 0 },
    });
    textNode.text = { characters: "Start", font_size: 20, font_id: PINNED_FONT_ID };
    page.nodes.push(textNode);
    page.ordered_root_ids.push({ value: "inline-text" });
    return { document, pageId: page.id.value, textId: "inline-text" };
  }

  function makeInlineRenderer(): RustRenderer {
    return {
      project: () => {
        throw new Error("use projectShapes");
      },
      projectWire: () => {
        throw new Error("use projectShapes");
      },
      projectShapes: (doc, width, height) => {
        const page = doc.manifest.pages[0]!;
        const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
        const nodes = page.nodes.map((n) => {
          let x = n.geometry.x;
          let y = n.geometry.y;
          if (n.parent_id) {
            const p = byId.get(n.parent_id.value);
            if (p && p.layout.kind === "none") {
              x += p.geometry.x;
              y += p.geometry.y;
            }
          }
          return {
            id: n.id.value,
            kind: n.kind,
            x,
            y,
            width: n.geometry.width,
            height: n.geometry.height,
            painted: n.visible && n.geometry.rotation === 0,
          };
        });
        return {
          revision: doc.manifest.revision,
          width,
          height,
          layoutContentHash: `inline-${doc.manifest.revision}-${JSON.stringify(nodes)}`,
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
    };
  }

  function mockViewRect(element: HTMLElement, width = 800, height = 500) {
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      }),
    });
  }

  function storeNode(store: DocumentStore, id: string): Node {
    return store
      .getDocument()
      .manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
  }

  it("opens on pointer double-click with camera and active page, keeps IME and draft local, commits once, and preserves text across reopen and undo", async () => {
    const { document, pageId, textId } = inlineDocument();
    const store = new DocumentStore({ document });
    const previews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const renderer = makeInlineRenderer();

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [selection, setSelection] = React.useState<string[]>([]);
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={selection}
          onSelectionChange={setSelection}
          initialCamera={{ x: 20, y: 10, zoom: 2 }}
          loadRenderer={async () => renderer}
          onPreview={(batch) => previews(batch)}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(view);

    // World (150, 100) inside the text node maps to screen (260, 180) at camera (20, 10, zoom 2).
    fireEvent.doubleClick(view, { clientX: 260, clientY: 180 });
    const textarea = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("Start");
    const editor = textarea.closest("[data-inline-editor]") as HTMLElement;
    expect(editor).toHaveAttribute("data-inline-editor-id", textId);
    expect(editor).toHaveAttribute("data-inline-editor-page", pageId);
    expect(editor).toHaveAttribute("data-inline-editor-world", "100,80,200,60");
    expect(editor).toHaveAttribute("data-inline-editor-camera", "20,10,2");
    expect(editor.style.left).toBe("160px");
    expect(editor.style.top).toBe("140px");
    expect(editor.style.width).toBe("400px");
    expect(editor.style.minHeight).toBe("120px");
    expect(textarea.style.fontSize).toBe("40px");

    fireEvent.compositionStart(textarea);
    fireEvent.change(textarea, { target: { value: "ni" } });
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.getByLabelText(/Edytuj tekst: Nagłówek/)).toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: "nihon" } });
    fireEvent.compositionEnd(textarea, { target: { value: "日本" } });
    expect(textarea).toHaveValue("日本");
    expect(previews).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(7);

    const finalText = "Zażółć gęślą jaźń\n😀\nDruga linia";
    fireEvent.change(textarea, { target: { value: finalText } });
    expect(textarea).toHaveValue(finalText);
    expect(previews).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(7);

    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź tekst" }));
    expect(previews).toHaveBeenCalledTimes(1);
    expect(commands).toHaveBeenCalledTimes(1);
    const batch = commands.mock.calls[0]![0];
    expect(batch.expected_revision).toBe(7);
    expect(batch.operations).toEqual([
      {
        kind: "UpdateNode",
        id: { value: textId },
        patch: {
          text: { characters: finalText, font_size: 20, font_id: PINNED_FONT_ID },
        },
      },
    ]);
    expect(store.getRevision()).toBe(8);
    expect(storeNode(store, textId).text).toEqual({
      characters: finalText,
      font_size: 20,
      font_id: PINNED_FONT_ID,
    });
    expect(storeNode(store, textId).name).toBe("Nagłówek");
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(view).toHaveFocus();
    expect(screen.getByText(/Zmieniono tekst w Nagłówek w wersji 8/)).toBeInTheDocument();

    const reopened = fromJson(toJson(store.getDocument()));
    const reopenedNode = reopened.manifest.pages[0]!.nodes.find((item) => item.id.value === textId)!;
    expect(reopenedNode.text?.characters).toBe(finalText);

    const undo = store.undo({ expected_revision: store.getRevision() });
    expect(undo.ok).toBe(true);
    expect(storeNode(store, textId).text?.characters).toBe("Start");
    const redo = store.redo({ expected_revision: store.getRevision() });
    expect(redo.ok).toBe(true);
    expect(storeNode(store, textId).text?.characters).toBe(finalText);
  });

  it("opens with Enter on a selected text layer, isolates shortcuts, cancels with Escape, and commits once with Control+Enter", async () => {
    const { document, pageId, textId } = inlineDocument();
    const store = new DocumentStore({ document });
    const previews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const undoSpy = vi.fn();
    const mockEditor: EditorSession = {
      storage: null,
      revision: store.getRevision(),
      canUndo: false,
      canRedo: false,
      undoTarget: null,
      historyUnavailable: false,
      history: [],
      namedPoints: [],
      conflict: null,
      notice: null,
      apply: (batch) => commands(batch),
      undo: () => undoSpy(),
      redo: () => {},
      save: () => {},
      notify: () => {},
      nameCheckpoint: () => null,
      copyNamedPoint: async () => ({ ok: false, message: "not used" }),
      restore: () => {},
    };

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={missingWasm}
          editor={mockEditor}
          onPreview={(batch) => previews(batch)}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/WASM is unavailable/));
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    fireEvent.click(within(tree).getByRole("treeitem", { name: /Nagłówek, tekst/ }));
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Enter" });
    const textarea = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("Start");

    for (const key of ["v", "f", "r", "o", "t", "h", "Delete", "Backspace", "ArrowRight", " "]) {
      fireEvent.keyDown(textarea, { key });
    }
    expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
    expect(store.getDocument().manifest.pages[0]!.nodes.some((item) => item.id.value === textId)).toBe(true);
    expect(commands).not.toHaveBeenCalled();
    const commitButton = screen.getByRole("button", { name: "Zatwierdź tekst" });
    fireEvent.keyDown(commitButton, { key: "z", ctrlKey: true });
    expect(undoSpy).not.toHaveBeenCalled();

    fireEvent.change(textarea, { target: { value: "Do cofnięcia" } });
    expect(previews).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(canvas).toHaveFocus();
    expect(store.getRevision()).toBe(7);
    expect(storeNode(store, textId).text?.characters).toBe("Start");
    expect(previews).not.toHaveBeenCalled();
    expect(commands).not.toHaveBeenCalled();

    fireEvent.keyDown(canvas, { key: "Enter" });
    const reopened = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    expect(reopened).toHaveValue("Start");
    fireEvent.change(reopened, { target: { value: "Linia 1\nLinia 2" } });
    fireEvent.keyDown(reopened, { key: "Enter", ctrlKey: true });
    expect(previews).toHaveBeenCalledTimes(1);
    expect(commands).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(8);
    expect(storeNode(store, textId).text?.characters).toBe("Linia 1\nLinia 2");
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(canvas).toHaveFocus();
  });

  it("blocks opening and committing locked, hidden, and ancestor-protected text layers", async () => {
    const { document, pageId } = inlineDocument();
    const page = document.manifest.pages[0]!;
    const lockedText = node("locked-text", null, [], {
      name: "Locked Text",
      kind: "text",
      locked: true,
      geometry: { x: 600, y: 400, width: 80, height: 30, rotation: 0 },
    });
    lockedText.text = { characters: "Locked", font_size: 16, font_id: PINNED_FONT_ID };
    const hiddenText = node("hidden-text", null, [], {
      name: "Hidden Text",
      kind: "text",
      visible: false,
      geometry: { x: 10, y: 50, width: 80, height: 30, rotation: 0 },
    });
    hiddenText.text = { characters: "Hidden", font_size: 16, font_id: PINNED_FONT_ID };
    const lockedFrame = node("locked-frame", null, ["child-text"], {
      name: "Locked Frame",
      kind: "frame",
      locked: true,
      geometry: { x: 200, y: 10, width: 120, height: 80, rotation: 0 },
    });
    const childText = node("child-text", "locked-frame", [], {
      name: "Child Text",
      kind: "text",
      geometry: { x: 10, y: 10, width: 80, height: 30, rotation: 0 },
    });
    childText.text = { characters: "Child", font_size: 16, font_id: PINNED_FONT_ID };
    const hiddenFrame = node("hidden-frame", null, ["hidden-child"], {
      name: "Hidden Frame",
      kind: "frame",
      visible: false,
      geometry: { x: 200, y: 110, width: 120, height: 80, rotation: 0 },
    });
    const hiddenChild = node("hidden-child", "hidden-frame", [], {
      name: "Hidden Child",
      kind: "text",
      geometry: { x: 10, y: 10, width: 80, height: 30, rotation: 0 },
    });
    hiddenChild.text = { characters: "Hidden Child", font_size: 16, font_id: PINNED_FONT_ID };
    page.nodes.push(lockedText, hiddenText, lockedFrame, childText, hiddenFrame, hiddenChild);
    page.ordered_root_ids.push(
      { value: "locked-text" },
      { value: "hidden-text" },
      { value: "locked-frame" },
      { value: "hidden-frame" },
    );

    const cases = [
      { id: "locked-text", message: "Warstwa Locked Text jest zablokowana." },
      { id: "hidden-text", message: "Warstwa Hidden Text jest ukryta." },
      { id: "child-text", message: "Warstwa Child Text jest w zablokowanej warstwie." },
      { id: "hidden-child", message: "Warstwa Hidden Child jest w ukrytej warstwie." },
    ];
    for (const item of cases) {
      const store = new DocumentStore({ document });
      const previews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
      const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
      const { unmount } = render(
        <CanvasViewport
          document={store.getDocument()}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={[item.id]}
          onSelectionChange={() => {}}
          loadRenderer={missingWasm}
          onPreview={previews}
          onCommand={commands}
        />,
      );
      const canvas = screen.getByRole("application", { name: "Płótno projektu" });
      await waitFor(() => expect(canvas).not.toHaveAttribute("aria-busy"));
      canvas.focus();
      fireEvent.keyDown(canvas, { key: "Enter" });
      expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(item.message);
      expect(previews).not.toHaveBeenCalled();
      expect(commands).not.toHaveBeenCalled();
      unmount();
    }

    // Pointer double-click on a locked text layer is blocked too.
    const pointerStore = new DocumentStore({ document });
    const pointerPreviews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(pointerStore, batch));
    const pointerCommands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(pointerStore, batch));
    const pointerRender = render(
      <CanvasViewport
        document={pointerStore.getDocument()}
        pageId={pageId}
        tool="select"
        onToolChange={() => {}}
        selection={[]}
        onSelectionChange={() => {}}
        initialCamera={{ x: 0, y: 0, zoom: 1 }}
        loadRenderer={async () => makeInlineRenderer()}
        onPreview={pointerPreviews}
        onCommand={pointerCommands}
      />,
    );
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    const pointerView = screen.getByRole("application", { name: "Płótno projektu" });
    mockViewRect(pointerView);
    fireEvent.doubleClick(pointerView, { clientX: 640, clientY: 415 });
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Warstwa Locked Text jest zablokowana.");
    expect(pointerPreviews).not.toHaveBeenCalled();
    expect(pointerCommands).not.toHaveBeenCalled();
    pointerRender.unmount();

    // A layer locked while editing cannot be committed.
    const { document: editDocument, pageId: editPageId, textId } = inlineDocument();
    const editStore = new DocumentStore({ document: editDocument });
    const editPreviews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(editStore, batch));
    const editCommands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(editStore, batch));
    function EditHarness() {
      const [doc, setDoc] = React.useState(() => editStore.getDocument());
      return (
        <>
          <button
            type="button"
            onClick={() => {
              const result = applyCanvasCommand(editStore, {
                expected_revision: editStore.getRevision(),
                operations: [
                  { kind: "UpdateNode", id: { value: textId }, patch: { locked: true } },
                ],
              });
              if (result.ok) setDoc(editStore.getDocument());
            }}
          >
            Lock layer
          </button>
          <CanvasViewport
            document={doc}
            pageId={editPageId}
            tool="select"
            onToolChange={() => {}}
            selection={[textId]}
            onSelectionChange={() => {}}
            loadRenderer={missingWasm}
            onPreview={editPreviews}
            onCommand={editCommands}
          />
        </>
      );
    }
    render(<EditHarness />);
    const editCanvas = screen.getByRole("application", { name: "Płótno projektu" });
    // The note that the canvas loads is a status too, so it has to be gone first.
    await waitFor(() => expect(editCanvas).not.toHaveAttribute("aria-busy"));
    editCanvas.focus();
    fireEvent.keyDown(editCanvas, { key: "Enter" });
    const editTextarea = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    fireEvent.change(editTextarea, { target: { value: "Nie zapisuj" } });
    fireEvent.click(screen.getByRole("button", { name: "Lock layer" }));
    expect(editStore.getRevision()).toBe(8);
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź tekst" }));
    expect(editPreviews).not.toHaveBeenCalled();
    expect(editCommands).not.toHaveBeenCalled();
    expect(editStore.getRevision()).toBe(8);
    expect(storeNode(editStore, textId).text?.characters).toBe("Start");
    expect(screen.getByRole("status")).toHaveTextContent("Warstwa Nagłówek jest zablokowana.");
    expect(editTextarea).toHaveValue("Nie zapisuj");
    fireEvent.keyDown(editTextarea, { key: "Escape" });
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("refused-text")).not.toBeInTheDocument();
  });

  it("keeps the local draft when preview or command fails and commits once after a retry", async () => {
    const { document, pageId, textId } = inlineDocument();
    const store = new DocumentStore({ document });
    let failPreview = false;
    let failCommand = false;
    const previews = vi.fn((batch: CanvasBatch) => {
      if (failPreview) {
        return {
          ok: false as const,
          error: new CommandError("REVISION_CONFLICT", "Preview is stale."),
        };
      }
      return previewCanvasCommand(store, batch);
    });
    const commands = vi.fn((batch: CanvasBatch) => {
      if (failCommand) {
        return {
          ok: false as const,
          error: new CommandError("REVISION_CONFLICT", "Command is stale."),
        };
      }
      return applyCanvasCommand(store, batch);
    });

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool="select"
          onToolChange={() => {}}
          selection={[textId]}
          onSelectionChange={() => {}}
          loadRenderer={missingWasm}
          onPreview={(batch) => previews(batch)}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    // The note that the canvas loads is a status too, so it has to be gone first.
    await waitFor(() => expect(canvas).not.toHaveAttribute("aria-busy"));
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Enter" });
    const textarea = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Nowy tekst" } });

    failPreview = true;
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź tekst" }));
    expect(previews).toHaveBeenCalledTimes(1);
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(7);
    expect(screen.getByRole("status")).toHaveTextContent("Preview is stale.");
    expect(screen.getByLabelText(/Edytuj tekst: Nagłówek/)).toHaveValue("Nowy tekst");

    failPreview = false;
    failCommand = true;
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź tekst" }));
    expect(previews).toHaveBeenCalledTimes(2);
    expect(commands).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(7);
    expect(screen.getByRole("status")).toHaveTextContent("Command is stale.");
    expect(screen.getByLabelText(/Edytuj tekst: Nagłówek/)).toHaveValue("Nowy tekst");

    failCommand = false;
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź tekst" }));
    expect(previews).toHaveBeenCalledTimes(3);
    expect(commands).toHaveBeenCalledTimes(2);
    expect(store.getRevision()).toBe(8);
    expect(storeNode(store, textId).text?.characters).toBe("Nowy tekst");
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(canvas).toHaveFocus();
  });

  // Until P0-B-01 this test expected the typed text to be thrown away here. Leaving is not cancelling:
  // the text now goes to its own layer on the page it was typed on. Escape still drops it (above).
  it("writes the text to its own page when the active page changes under the editor", async () => {
    const { document, pageId, textId } = inlineDocument();
    const secondPage: Page = {
      id: { value: "page-second" },
      name: "Second",
      nodes: [],
      ordered_root_ids: [],
    };
    document.manifest.pages.push(secondPage);
    const store = new DocumentStore({ document });
    const previews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));

    function Harness() {
      const [activePageId, setActivePageId] = React.useState(pageId);
      return (
        <>
          <button type="button" onClick={() => setActivePageId("page-second")}>
            Go second
          </button>
          <CanvasViewport
            document={store.getDocument()}
            pageId={activePageId}
            tool="select"
            onToolChange={() => {}}
            selection={[textId]}
            onSelectionChange={() => {}}
            loadRenderer={missingWasm}
            onPreview={previews}
            onCommand={commands}
          />
        </>
      );
    }

    render(<Harness />);
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Enter" });
    const textarea = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Stara strona" } });
    fireEvent.click(screen.getByRole("button", { name: "Go second" }));
    expect(screen.queryByLabelText(/Edytuj tekst/)).not.toBeInTheDocument();
    expect(previews).toHaveBeenCalledTimes(1);
    expect(commands).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(8);
    expect(storeNode(store, textId).text?.characters).toBe("Stara strona");
    expect(store.getDocument().manifest.pages[1]!.nodes).toEqual([]);
  });

  /** The canvas beside a control of the page, with the text layer open and `typed` in it. */
  async function openLeavable(typed: string, change: (store: DocumentStore, textId: string) => void = () => {}) {
    const { document, pageId, textId } = inlineDocument();
    // Kept texts are remembered by document, so every test here has its own.
    document.manifest.document_id = { value: `leave-${typed}` };
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const pressed = vi.fn();
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [shown, setShown] = React.useState(true);
      return (
        <>
          <button type="button" onPointerDown={() => pressed(storeNode(store, textId)?.text?.characters)}>
            Elsewhere
          </button>
          <button
            type="button"
            onClick={() => {
              change(store, textId);
              setDoc(store.getDocument());
            }}
          >
            Change
          </button>
          <button type="button" onClick={() => setShown((value) => !value)}>
            Stage
          </button>
          {shown ? (
            <CanvasViewport
              document={doc}
              pageId={pageId}
              tool="select"
              onToolChange={() => {}}
              selection={[textId]}
              onSelectionChange={() => {}}
              loadRenderer={missingWasm}
              onCommand={(batch) => {
                const result = commands(batch);
                if (result.ok) setDoc(store.getDocument());
                return result;
              }}
            />
          ) : null}
        </>
      );
    }
    render(<Harness />);
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    canvas.focus();
    fireEvent.keyDown(canvas, { key: "Enter" });
    const textarea = (await screen.findByLabelText(/Edytuj tekst: Nagłówek/)) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: typed } });
    return { store, textId, commands, pressed, textarea, canvas };
  }
  const update = (patch: Record<string, unknown>) => (store: DocumentStore, id: string) => {
    const result = applyCanvasCommand(store, { expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: { value: id }, patch }] } as CanvasBatch);
    if (!result.ok) throw result.error;
  };

  it("writes the text before the pressed control hears of the press, and once for press, blur and unmount", async () => {
    const { store, textId, commands, pressed, textarea } = await openLeavable("Do końca");
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    fireEvent.pointerDown(elsewhere);
    fireEvent.blur(textarea, { relatedTarget: elsewhere });
    elsewhere.focus();
    fireEvent.click(elsewhere);
    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    expect(pressed).toHaveBeenCalledWith("Do końca");
    expect(commands).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(8);
    expect(storeNode(store, textId).text?.characters).toBe("Do końca");
    expect(elsewhere).toHaveFocus();
  });

  it("keeps the editor open when only the window loses the focus, and writes the text for safety", async () => {
    const { store, textId, commands, textarea } = await openLeavable("Inne okno");
    expect(textarea).toHaveFocus();
    fireEvent.blur(textarea); // The document keeps its active element: that is what a window switch looks like.
    expect(screen.getByLabelText(/Edytuj tekst: Nagłówek/)).toBe(textarea);
    expect(storeNode(store, textId).text?.characters).toBe("Inne okno");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByLabelText(/Edytuj tekst: Nagłówek/)).not.toBeInTheDocument();
    expect(commands).toHaveBeenCalledTimes(1);
  });

  it("writes the text when the page is being closed", async () => {
    const { store, textId, commands } = await openLeavable("Zamykam");
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("beforeunload"));
    expect(commands).toHaveBeenCalledTimes(1);
    expect(storeNode(store, textId).text?.characters).toBe("Zamykam");
  });

  it("an untouched draft does not undo what someone else wrote into the layer", async () => {
    const { store, textId, commands } = await openLeavable("Start", update({ text: { characters: "Od agenta", font_size: 20, font_id: PINNED_FONT_ID } }));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByLabelText(/Edytuj tekst: Nagłówek/)).not.toBeInTheDocument();
    expect(commands).not.toHaveBeenCalled();
    expect(storeNode(store, textId).text?.characters).toBe("Od agenta");
  });

  it("a layer locked meanwhile: the text is refused, kept through a change of the stage, and goes back into the editor", async () => {
    let locked = true;
    const { store, textId, commands } = await openLeavable("Sketch under lock", (into, id) => {
      update({ locked })(into, id);
      locked = !locked;
    });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(commands).not.toHaveBeenCalled();
    expect(storeNode(store, textId).text?.characters).toBe("Start");
    const notice = screen.getByTestId("refused-text");
    expect(notice).toHaveTextContent("Nie zapisano tekstu warstwy Nagłówek. Warstwa Nagłówek jest zablokowana.");
    expect(within(notice).getByLabelText("Niezapisany tekst")).toHaveValue("Sketch under lock");
    expect(within(notice).queryByRole("button", { name: "Wróć do edycji" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    expect(screen.queryByTestId("refused-text")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stage" }));
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    fireEvent.click(within(screen.getByTestId("refused-text")).getByRole("button", { name: "Wróć do edycji" }));
    expect(screen.queryByTestId("refused-text")).not.toBeInTheDocument();
    expect(await screen.findByLabelText(/Edytuj tekst: Nagłówek/)).toHaveValue("Sketch under lock");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Elsewhere" }));
    expect(commands).toHaveBeenCalledTimes(1);
    expect(storeNode(store, textId).text?.characters).toBe("Sketch under lock");
  });

  it("a layer deleted meanwhile: the text is offered for copying and goes to no other layer", async () => {
    const { store, commands } = await openLeavable("Osierocony", (into, id) => {
      const result = applyCanvasCommand(into, { expected_revision: into.getRevision(), operations: [{ kind: "DeleteNode", id: { value: id } }] } as CanvasBatch);
      if (!result.ok) throw result.error;
    });
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const notice = await screen.findByTestId("refused-text");
    expect(within(notice).getByLabelText("Niezapisany tekst")).toHaveValue("Osierocony");
    expect(commands).not.toHaveBeenCalled();
    expect(JSON.stringify(store.getDocument().manifest.pages)).not.toContain("Osierocony");
    fireEvent.click(within(notice).getByRole("button", { name: "Odrzuć tekst" }));
    expect(screen.queryByTestId("refused-text")).not.toBeInTheDocument();
  });
});

describe("M1-09.04 create tools and pointer draft cancellation", () => {
  it("activates all four tools from toolbar and shortcuts, cancels drafts with Escape, and commits each drag once", async () => {
    const fixture = loadFixture();
    const fixtureDocument = fixture.document;
    const page = fixtureDocument.manifest.pages[0]!;
    page.nodes = [];
    page.ordered_root_ids = [];
    fixtureDocument.manifest.revision = 1;
    const store = new DocumentStore({ document: fixtureDocument });
    const pageId = page.id.value;
    const previews = vi.fn((batch: CanvasBatch) => previewCanvasCommand(store, batch));
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));

    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <Design
          document={doc}
          pageId={pageId}
          loadRenderer={missingWasm}
          onPreview={(batch) => previews(batch)}
          onCommand={(batch) => {
            const result = commands(batch);
            if (result.ok) setDoc(store.getDocument());
            return result;
          }}
        />
      );
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/WASM is unavailable/));
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    Object.defineProperty(canvas, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 640,
        bottom: 400,
        width: 640,
        height: 400,
        toJSON: () => ({}),
      }),
    });
    const tools = [
      { label: "Ramka (F)", key: "f", kind: "frame", row: /Ramka 1, ramka/ },
      { label: "Prostokąt (R)", key: "r", kind: "rectangle", row: /Prostokąt 1, prostokąt/ },
      { label: "Elipsa (O)", key: "o", kind: "ellipse", row: /Elipsa 1, elipsa/ },
      { label: "Tekst (T)", key: "t", kind: "text", row: /Tekst 1, tekst/ },
    ];
    const createdLabel: Record<string, string> = { frame: "ramkę", rectangle: "prostokąt", ellipse: "elipsę", text: "tekst" };
    let pointerId = 1;

    // Toolbar activation and Escape while stationary or dragging must leave no node, revision or undo.
    for (const tool of tools) {
      const button = screen.getByRole("button", { name: tool.label, exact: true });
      fireEvent.click(button);
      expect(button).toHaveAttribute("aria-pressed", "true");

      const stationaryId = pointerId++;
      fireEvent.pointerDown(canvas, { button: 0, clientX: 20, clientY: 20, pointerId: stationaryId });
      fireEvent.keyDown(canvas, { key: "Escape" });
      expect(screen.getByText("Anulowano podgląd.")).toBeInTheDocument();
      expect(button).toHaveAttribute("aria-pressed", "true");
      fireEvent.pointerUp(canvas, { button: 0, clientX: 20, clientY: 20, pointerId: stationaryId });

      const dragId = pointerId++;
      fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10, pointerId: dragId });
      fireEvent.pointerMove(canvas, { clientX: 110, clientY: 90, pointerId: dragId });
      expect(document.querySelector(".lh-canvas-draft")).not.toBeNull();
      fireEvent.keyDown(canvas, { key: "Escape" });
      expect(document.querySelector(".lh-canvas-draft")).toBeNull();
      fireEvent.pointerUp(canvas, { clientX: 110, clientY: 90, pointerId: dragId });

      expect(previews).not.toHaveBeenCalled();
      expect(commands).not.toHaveBeenCalled();
      expect(store.getRevision()).toBe(1);
      expect(screen.queryAllByRole("treeitem")).toHaveLength(0);
      expect(button).toHaveAttribute("aria-pressed", "true");
    }

    // Shortcut activation and a successful pointer drag commit once for each type.
    canvas.focus();
    for (const [index, tool] of tools.entries()) {
      fireEvent.keyDown(canvas, { key: tool.key });
      expect(screen.getByRole("button", { name: tool.label, exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      const dragId = pointerId++;
      // Each beside the one before: the view does not move after a draw, and a drag that starts in a frame draws into it.
      const left = 20 + index * 130;
      fireEvent.pointerDown(canvas, { button: 0, clientX: left, clientY: 20, pointerId: dragId });
      fireEvent.pointerMove(canvas, { clientX: left + 110, clientY: 100, pointerId: dragId });
      expect(document.querySelector(".lh-canvas-draft")).not.toBeNull();
      fireEvent.pointerUp(canvas, { clientX: left + 110, clientY: 100, pointerId: dragId });
      if (tool.kind === "text") {
        const inline = screen.getByLabelText(/Edytuj tekst/);
        fireEvent.change(inline, { target: { value: "Ala" } });
        fireEvent.keyDown(inline, { key: "Enter", ctrlKey: true });
      }
      await screen.findByRole("treeitem", { name: tool.row });
      expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
      expect(commands).toHaveBeenCalledTimes(index + 1);
      expect(store.getRevision()).toBe(index + 2);
      expect(screen.getByText(`Utworzono ${createdLabel[tool.kind]} w wersji ${index + 2}.`)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("treeitem")).toHaveLength(4);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes.map((item) => item.kind).sort()).toEqual(["ellipse", "frame", "rect", "text"]);
    expect(nodes.every((item) => item.parent_id === null)).toBe(true);
  });
});
