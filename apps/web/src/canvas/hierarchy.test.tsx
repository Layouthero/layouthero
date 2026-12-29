// UX05: group / ungroup / reparent / lock / hide. Real DocumentStore, no mocks of command logic.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, type Document, type Node, type Page } from "@layouthero/core";
import type { CanvasActions } from "./CanvasViewport.tsx";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { LayerTree } from "./LayerTree.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import {
  groupSelectionCommand,
  keyboardReparentCommand,
  reparentCommand,
  resolveDropTarget,
  stackCommand,
  ungroupSelectionCommand,
  type StackMove,
} from "./hierarchyCommand.ts";
import { buildEditorCommands, commandForShortcut, matchEditorShortcut } from "../editor/commands.ts";
import { EditorChrome } from "../editor/EditorChrome.tsx";
import { setLocale } from "../i18n/index.ts";
import type { EditorSession } from "../editor/useEditorSession.ts";
import type { CanvasBatch, CanvasTool } from "./types.ts";

afterEach(cleanup);

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function makeNode(
  id: string,
  parent: string | null,
  children: string[],
  extra: Partial<Node> = {},
): Node {
  return {
    id: { value: id },
    kind: extra.kind ?? "rect",
    name: extra.name ?? id,
    parent_id: parent ? { value: parent } : null,
    children: children.map((child) => ({ value: child })),
    visible: extra.visible ?? true,
    locked: extra.locked ?? false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: extra.layout ?? { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: extra.kind === "group" ? { kind: "none" } : { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function geo(x: number, y: number, width = 40, height = 30) {
  return { x, y, width, height, rotation: 0 };
}

/**
 * page-1 roots (back to front): bg, F1(frame 100,100) [r1, mid, r1b], r2, r3, F2(auto-layout row),
 * LF(locked frame) [lc], nest(frame) [inner(frame)].
 * page-2: other.
 */
function fixtureDocument(): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  const nodes: Node[] = [
    makeNode("bg", null, [], { name: "Tło", geometry: geo(0, 0, 20, 20) }),
    makeNode("F1", null, ["r1", "mid", "r1b"], { kind: "frame", name: "Ramka 1", geometry: geo(100, 100, 400, 400) }),
    makeNode("r1", "F1", [], { name: "R1", geometry: geo(10, 10, 50, 50) }),
    makeNode("mid", "F1", [], { name: "Mid", geometry: geo(70, 10, 20, 20) }),
    makeNode("r1b", "F1", [], { name: "R1b", geometry: geo(200, 20, 30, 30) }),
    makeNode("r2", null, [], { name: "R2", geometry: geo(600, 50, 80, 40) }),
    makeNode("r3", null, [], { name: "R3", geometry: geo(700, 300, 30, 30) }),
    makeNode("F2", null, [], {
      kind: "frame",
      name: "Ramka układu",
      geometry: geo(0, 600, 300, 100),
      layout: { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    }),
    makeNode("LF", null, ["lc"], { kind: "frame", name: "Zablokowana ramka", locked: true, geometry: geo(0, 800, 200, 200) }),
    makeNode("lc", "LF", [], { name: "W zablokowanej", geometry: geo(5, 5, 20, 20) }),
    makeNode("lr", null, [], { name: "Zablokowany", locked: true, geometry: geo(800, 800, 20, 20) }),
    makeNode("nest", null, ["inner"], { kind: "frame", name: "Gniazdo", geometry: geo(900, 0, 300, 300) }),
    makeNode("inner", "nest", [], { kind: "frame", name: "Interior", geometry: geo(10, 10, 100, 100) }),
  ];
  page.id = { value: "page-1" };
  page.nodes = nodes;
  page.ordered_root_ids = ["bg", "F1", "r2", "r3", "F2", "LF", "lr", "nest"].map((value) => ({ value }));
  page.sections = [];
  const other: Page = {
    id: { value: "page-2" },
    name: "Druga",
    nodes: [makeNode("other", null, [], { name: "Inna" })],
    ordered_root_ids: [{ value: "other" }],
  };
  document.manifest.pages = [page, other];
  return document;
}

function setup() {
  const store = new DocumentStore({ document: fixtureDocument() });
  const doc = () => store.getDocument();
  const page = () => doc().manifest.pages[0]!;
  const byId = (id: string) => page().nodes.find((node) => node.id.value === id)!;
  const world = (id: string) => {
    let x = 0;
    let y = 0;
    let current: Node | undefined = byId(id);
    while (current) {
      x += current.geometry.x;
      y += current.geometry.y;
      current = current.parent_id ? byId(current.parent_id.value) : undefined;
    }
    return { x, y };
  };
  const apply = (batch: CanvasBatch) => applyCanvasCommand(store, batch);
  return { store, doc, page, byId, world, apply };
}

function snapshot(page: Page) {
  return JSON.stringify({ nodes: page.nodes, roots: page.ordered_root_ids });
}

describe("P2-B-02 the order of layers", () => {
  const order = (page: Page, parent: string | null) =>
    (parent === null ? page.ordered_root_ids : page.nodes.find((node) => node.id.value === parent)!.children).map((id) => id.value).join(" ");
  const ROOTS = "bg F1 r2 r3 F2 LF lr nest";

  it.each<[StackMove, string[], string | null, string]>([
    ["front", ["bg"], null, "F1 r2 r3 F2 LF lr nest bg"],
    ["forward", ["bg"], null, "F1 bg r2 r3 F2 LF lr nest"],
    ["backward", ["r3"], null, "bg F1 r3 r2 F2 LF lr nest"],
    ["back", ["r3"], null, "r3 bg F1 r2 F2 LF lr nest"],
    // Layers that move together keep their order, and layers next to each other move as one block.
    ["front", ["r2", "bg"], null, "F1 r3 F2 LF lr nest bg r2"],
    ["back", ["nest", "r2"], null, "r2 nest bg F1 r3 F2 LF lr"],
    ["forward", ["r2", "r3"], null, "bg F1 F2 r2 r3 LF lr nest"],
    ["backward", ["F1", "r2"], null, "F1 r2 bg r3 F2 LF lr nest"],
    // One of them is at the end already: it stays, the other one still moves.
    ["forward", ["nest", "bg"], null, "F1 bg r2 r3 F2 LF lr nest"],
    ["front", ["r1"], "F1", "mid r1b r1"],
    ["backward", ["r1b"], "F1", "r1 r1b mid"],
  ])("%s of %j", (move, selection, parent, expected) => {
    const { doc, page, apply, store } = setup();
    const before = snapshot(page());
    const built = stackCommand({ document: doc(), pageId: "page-1", selection, move });
    if (!built.ok) throw new Error(built.message);
    expect(apply(built.batch).ok).toBe(true);
    expect(order(page(), parent)).toBe(expected);
    expect(built.selection).toEqual(selection);
    if (parent !== null) expect(order(page(), null)).toBe(ROOTS);
    expect(store.undo().ok).toBe(true);
    expect(snapshot(page())).toBe(before);
  });

  it("moves layers of two parents in one step, and says so when there is nothing to do", () => {
    const { doc, page, apply } = setup();
    const both = stackCommand({ document: doc(), pageId: "page-1", selection: ["r1", "bg"], move: "front" });
    if (!both.ok) throw new Error(both.message);
    expect(apply(both.batch).ok).toBe(true);
    expect(order(page(), "F1")).toBe("mid r1b r1");
    expect(order(page(), null).endsWith("nest bg")).toBe(true);
    expect(stackCommand({ document: doc(), pageId: "page-1", selection: ["bg"], move: "front" })).toEqual({ ok: false, message: "Tło: już na wierzchu." });
    expect(stackCommand({ document: doc(), pageId: "page-1", selection: ["F1"], move: "backward" })).toEqual({ ok: false, message: "Ramka 1: już na spodzie." });
    expect(stackCommand({ document: doc(), pageId: "page-1", selection: ["lr"], move: "back" }).ok).toBe(false);
    expect(stackCommand({ document: doc(), pageId: "page-1", selection: [], move: "back" }).ok).toBe(false);
  });

  it("says it in English for one layer and for several alike", () => {
    setLocale("en");
    try {
      const { doc } = setup();
      const says = (selection: string[], move: StackMove) => stackCommand({ document: doc(), pageId: "page-1", selection, move }).message;
      expect([says(["r1", "bg"], "front"), says(["r1", "r1b"], "back")]).toEqual(["Now in front: 2 layers.", expect.stringMatching(/(Now|Already) at the back: 2 layers\./)]);
      expect(says(["bg"], "back")).toBe("Already at the back: Tło.");
    } finally {
      setLocale("pl");
    }
  });
});

describe("UX05 group / ungroup commands", () => {
  it("groups root layers: bounds, parent, z-order at topmost, world position kept, one undo step", () => {
    const { store, page, byId, world, apply } = setup();
    const before = snapshot(page());
    const worlds = { r2: world("r2"), r3: world("r3") };
    const revision = store.getRevision();
    const built = groupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["r3", "r2"], makeId: () => "grp-1" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.selection).toEqual(["grp-1"]);
    expect(apply(built.batch).ok).toBe(true);
    expect(store.getRevision()).toBe(revision + 1);

    const group = byId("grp-1");
    expect(group.kind).toBe("group");
    expect(group.parent_id).toBeNull();
    expect(group.name).toBe("Grupa 1");
    expect(group.geometry).toEqual({ x: 600, y: 50, width: 130, height: 280, rotation: 0 });
    expect(group.children.map((id) => id.value)).toEqual(["r2", "r3"]);
    // r3 was topmost selected (index 3); two selected removed -> group lands at index 2 (before F2).
    expect(page().ordered_root_ids.map((id) => id.value)).toEqual(["bg", "F1", "grp-1", "F2", "LF", "lr", "nest"]);
    expect(world("r2")).toEqual(worlds.r2);
    expect(world("r3")).toEqual(worlds.r3);
    expect(byId("r2").geometry).toMatchObject({ x: 0, y: 0 });
    expect(byId("r3").geometry).toMatchObject({ x: 100, y: 250 });

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(snapshot(page())).toBe(before);
    expect(page().nodes.some((node) => node.id.value === "grp-1")).toBe(false);
  });

  it("groups inside a frame at the topmost selected position and keeps world position", () => {
    const { store, page, byId, world, apply } = setup();
    const worlds = { r1: world("r1"), r1b: world("r1b") };
    const built = groupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["r1", "r1b"], makeId: () => "grp-in" });
    if (!built.ok) throw new Error(built.message);
    apply(built.batch);
    expect(byId("F1").children.map((id) => id.value)).toEqual(["mid", "grp-in"]);
    expect(byId("grp-in").parent_id?.value).toBe("F1");
    expect(world("r1")).toEqual(worlds.r1);
    expect(world("r1b")).toEqual(worlds.r1b);
    expect(page().ordered_root_ids.map((id) => id.value)).toContain("F1");
  });

  it("mixed parents: group goes to the parent of the topmost selected layer, world positions kept", () => {
    const { store, byId, world, apply } = setup();
    const r1World = world("r1");
    const built = groupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["r1", "r2"], makeId: () => "grp-mix" });
    if (!built.ok) throw new Error(built.message);
    apply(built.batch);
    expect(byId("grp-mix").parent_id).toBeNull();
    expect(byId("r1").parent_id?.value).toBe("grp-mix");
    expect(world("r1")).toEqual(r1World);
  });

  it("rejects empty, locked, locked-ancestor, hidden and off-page selections without mutation", () => {
    const { store, page } = setup();
    const before = snapshot(page());
    const run = (selection: string[]) =>
      groupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection });
    const empty = run([]);
    expect(empty).toMatchObject({ ok: false });
    expect(run(["lr"])).toMatchObject({ ok: false, message: expect.stringContaining("zablokowana") });
    expect(run(["r2", "lc"])).toMatchObject({ ok: false, message: expect.stringContaining("w zablokowanej warstwie") });
    expect(run(["r2", "other"])).toMatchObject({ ok: false, message: expect.stringContaining("nie ma na tej stronie") });
    expect(snapshot(page())).toBe(before);
    const doc = store.getDocument();
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "r3")!.visible = false;
    expect(
      groupSelectionCommand({ document: doc, pageId: "page-1", selection: ["r3"] }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("ukryta") });
  });

  it("ungroups: children take the group z-position, world kept, group removed, selection = children, one undo", () => {
    const { store, page, byId, world, apply } = setup();
    const grouped = groupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["r2", "r3"], makeId: () => "grp-u" });
    if (!grouped.ok) throw new Error(grouped.message);
    apply(grouped.batch);
    const afterGroup = snapshot(page());
    const worlds = { r2: world("r2"), r3: world("r3") };
    const built = ungroupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["grp-u"] });
    if (!built.ok) throw new Error(built.message);
    expect(built.selection).toEqual(["r2", "r3"]);
    const revision = store.getRevision();
    apply(built.batch);
    expect(store.getRevision()).toBe(revision + 1);
    expect(page().nodes.some((node) => node.id.value === "grp-u")).toBe(false);
    expect(page().ordered_root_ids.map((id) => id.value)).toEqual(["bg", "F1", "r2", "r3", "F2", "LF", "lr", "nest"]);
    expect(world("r2")).toEqual(worlds.r2);
    expect(world("r3")).toEqual(worlds.r3);
    expect(byId("r2").geometry).toEqual({ x: 600, y: 50, width: 80, height: 40, rotation: 0 });
    store.undo();
    expect(snapshot(page())).toBe(afterGroup);
  });

  it("ungroup rejects a selection without a group and locked children", () => {
    const { store, page, apply } = setup();
    expect(
      ungroupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["r2"] }),
    ).toMatchObject({ ok: false, message: expect.stringContaining("Zaznacz grupę") });
    const grouped = groupSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["r2", "r3"], makeId: () => "grp-l" });
    if (!grouped.ok) throw new Error(grouped.message);
    apply(grouped.batch);
    const doc = store.getDocument();
    doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "r3")!.locked = true;
    const before = snapshot(page());
    expect(ungroupSelectionCommand({ document: doc, pageId: "page-1", selection: ["grp-l"] })).toMatchObject({
      ok: false,
      message: expect.stringContaining("zablokowana"),
    });
    expect(snapshot(page())).toBe(before);
  });
});

describe("UX05 reparent command", () => {
  it("reparents into a frame keeping world position and rejects cycles before any mutation", () => {
    const { store, page, byId, world, apply } = setup();
    const r2World = world("r2");
    const dropped = resolveDropTarget(page(), ["r2"], "F1", "inside");
    if (!dropped.ok) throw new Error(dropped.message);
    const built = reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["r2"], parentId: "F1", index: dropped.target.index });
    if (!built.ok) throw new Error(built.message);
    const revision = store.getRevision();
    apply(built.batch);
    expect(store.getRevision()).toBe(revision + 1);
    expect(byId("r2").parent_id?.value).toBe("F1");
    expect(byId("F1").children.map((id) => id.value)).toEqual(["r1", "mid", "r1b", "r2"]);
    expect(world("r2")).toEqual(r2World);

    const before = snapshot(page());
    const cycle = reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["nest"], parentId: "inner", index: 0 });
    expect(cycle).toMatchObject({ ok: false, message: expect.stringContaining("własny potomek") });
    const self = reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["nest"], parentId: "nest", index: 0 });
    expect(self).toMatchObject({ ok: false });
    expect(snapshot(page())).toBe(before);
    expect(store.getRevision()).toBe(revision + 1);
  });

  it("does not rewrite geometry for an auto-layout parent and says layout places it", () => {
    const { store } = setup();
    const built = reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["r2"], parentId: "F2", index: 0 });
    if (!built.ok) throw new Error(built.message);
    expect(built.layoutPlaced).toBe(true);
    expect(built.message).toContain("Układ automatyczny");
    expect(built.batch.operations.map((op) => op.kind)).toEqual(["MoveNode"]);
  });

  it("refuses locked sources and locked destinations", () => {
    const { store } = setup();
    expect(reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["lr"], parentId: "F1", index: 0 })).toMatchObject({ ok: false });
    expect(reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["r2"], parentId: "LF", index: 0 })).toMatchObject({ ok: false });
    expect(reparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["r2"], parentId: "r3", index: 0 })).toMatchObject({
      ok: false,
      message: expect.stringContaining("nie może zawierać"),
    });
  });

  it("keyboard out / in build the right parent and index", () => {
    const { store, page, byId, world, apply } = setup();
    const r1World = world("r1");
    const out = keyboardReparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["r1"], direction: "out" });
    if (!out.ok) throw new Error(out.message);
    apply(out.batch);
    expect(page().ordered_root_ids.map((id) => id.value).slice(0, 4)).toEqual(["bg", "F1", "r1", "r2"]);
    expect(world("r1")).toEqual(r1World);
    const into = keyboardReparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["r1"], direction: "in" });
    if (!into.ok) throw new Error(into.message);
    apply(into.batch);
    expect(byId("r1").parent_id?.value).toBe("F1");
    expect(byId("F1").children.map((id) => id.value).at(-1)).toBe("r1");
    expect(world("r1")).toEqual(r1World);
    expect(keyboardReparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["bg"], direction: "out" })).toMatchObject({ ok: false });
    expect(keyboardReparentCommand({ document: store.getDocument(), pageId: "page-1", ids: ["bg"], direction: "in" })).toMatchObject({ ok: false });
  });
});

function treeHarness() {
  const ctx = setup();
  const onCommand = vi.fn((batch: CanvasBatch) => ctx.apply(batch));
  const onSelect = vi.fn();
  function Harness() {
    const [doc, setDoc] = React.useState(() => ctx.store.getDocument());
    const [selection, setSelection] = React.useState<string[]>([]);
    return (
      <LayerTree
        document={doc}
        pageId="page-1"
        selection={selection}
        onSelectionChange={(ids) => {
          onSelect(ids);
          setSelection(ids);
        }}
        onPreview={(batch) => previewCanvasCommand(ctx.store, batch)}
        onCommand={(batch) => {
          const result = onCommand(batch);
          if (result.ok) setDoc(ctx.store.getDocument());
          return result;
        }}
      />
    );
  }
  render(<Harness />);
  return { ...ctx, onCommand, onSelect };
}

function row(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;
}

function mockRect(el: HTMLElement, top = 0, height = 32) {
  el.getBoundingClientRect = () =>
    ({ x: 0, y: top, left: 0, top, right: 200, bottom: top + height, width: 200, height, toJSON: () => ({}) }) as DOMRect;
}

describe("UX05 layer tree pointer reparent", () => {
  it("drags a row onto a frame row with an insertion indicator; one gesture = one transaction", () => {
    const { store, byId, world, onCommand } = treeHarness();
    const r2World = world("r2");
    const revision = store.getRevision();
    mockRect(row("F1"));
    fireEvent.pointerDown(row("r2"), { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(row("F1"), { clientX: 12, clientY: 16, pointerId: 1 });
    expect(row("F1").getAttribute("data-drop")).toBe("inside");
    expect(screen.getByTestId("layer-drop-hint").textContent).toContain("Upuść do „Ramka 1”");
    fireEvent.pointerUp(row("F1"), { clientX: 12, clientY: 16, pointerId: 1 });
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(revision + 1);
    expect(byId("r2").parent_id?.value).toBe("F1");
    expect(world("r2")).toEqual(r2World);
    expect(row("F1").getAttribute("data-drop")).toBeNull();
    expect(screen.getByRole("tree")).toHaveFocus();
    store.undo();
    expect(byId("r2").parent_id).toBeNull();
  });

  it("drops between rows: under a row is behind that layer", () => {
    const { byId, world } = treeHarness();
    const r3World = world("r3");
    mockRect(row("mid"), 0, 32);
    fireEvent.pointerDown(row("r3"), { button: 0, clientX: 5, clientY: 5, pointerId: 4 });
    fireEvent.pointerMove(row("mid"), { clientX: 8, clientY: 30, pointerId: 4 });
    expect(row("mid").getAttribute("data-drop")).toBe("after");
    fireEvent.pointerUp(row("mid"), { clientX: 8, clientY: 30, pointerId: 4 });
    expect(byId("F1").children.map((id) => id.value)).toEqual(["r1", "r3", "mid", "r1b"]);
    expect(world("r3")).toEqual(r3World);
  });

  it("Escape cancels the drag without mutation", () => {
    const { store, page, onCommand } = treeHarness();
    const before = snapshot(page());
    const revision = store.getRevision();
    mockRect(row("F1"));
    fireEvent.pointerDown(row("r2"), { button: 0, clientX: 10, clientY: 10, pointerId: 2 });
    fireEvent.pointerMove(row("F1"), { clientX: 12, clientY: 16, pointerId: 2 });
    expect(row("F1").getAttribute("data-drop")).toBe("inside");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(row("F1").getAttribute("data-drop")).toBeNull();
    fireEvent.pointerUp(row("F1"), { clientX: 12, clientY: 16, pointerId: 2 });
    expect(onCommand).not.toHaveBeenCalled();
    expect(snapshot(page())).toBe(before);
    expect(store.getRevision()).toBe(revision);
  });

  it("rejects a cycle before mutation with a visible message and invalid indicator", () => {
    const { page, onCommand } = treeHarness();
    const before = snapshot(page());
    mockRect(row("inner"));
    fireEvent.pointerDown(row("nest"), { button: 0, clientX: 10, clientY: 10, pointerId: 3 });
    fireEvent.pointerMove(row("inner"), { clientX: 12, clientY: 16, pointerId: 3 });
    expect(row("inner").getAttribute("data-drop-invalid")).toBe("true");
    fireEvent.pointerUp(row("inner"), { clientX: 12, clientY: 16, pointerId: 3 });
    expect(onCommand).not.toHaveBeenCalled();
    expect(snapshot(page())).toBe(before);
    expect(screen.getByRole("status").textContent).toContain("własny potomek");
  });

  it("does not start a drag from a locked layer or a toggle button", () => {
    const { page, onCommand } = treeHarness();
    const before = snapshot(page());
    mockRect(row("F1"));
    fireEvent.pointerDown(row("lr"), { button: 0, clientX: 10, clientY: 10, pointerId: 5 });
    fireEvent.pointerMove(row("F1"), { clientX: 12, clientY: 16, pointerId: 5 });
    expect(row("F1").getAttribute("data-drop")).toBeNull();
    fireEvent.pointerUp(row("F1"), { clientX: 12, clientY: 16, pointerId: 5 });
    expect(onCommand).not.toHaveBeenCalled();
    expect(snapshot(page())).toBe(before);
  });
});

describe("UX05 layer tree keyboard reparent, lock and hide", () => {
  function focusTree() {
    const tree = screen.getByRole("tree");
    tree.focus();
    return tree;
  }

  it("Alt+Shift+Arrow moves out of and into containers; one transaction each", () => {
    const { store, byId, world, onCommand } = treeHarness();
    const r1World = world("r1");
    const tree = focusTree();
    fireEvent.click(row("r1"));
    const revision = store.getRevision();
    fireEvent.keyDown(tree, { key: "ArrowLeft", altKey: true, shiftKey: true });
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(store.getRevision()).toBe(revision + 1);
    expect(byId("r1").parent_id).toBeNull();
    expect(world("r1")).toEqual(r1World);
    fireEvent.keyDown(tree, { key: "ArrowRight", altKey: true, shiftKey: true });
    expect(byId("r1").parent_id?.value).toBe("F1");
    expect(store.getRevision()).toBe(revision + 2);
    expect(world("r1")).toEqual(r1World);
  });

  it("keyboard reparent into a non-container reports a message and mutates nothing", () => {
    const { page, onCommand } = treeHarness();
    const before = snapshot(page());
    const tree = focusTree();
    fireEvent.click(row("r3"));
    fireEvent.keyDown(tree, { key: "ArrowRight", altKey: true, shiftKey: true });
    expect(onCommand).not.toHaveBeenCalled();
    expect(snapshot(page())).toBe(before);
    expect(screen.getByRole("status").textContent).toContain("nie jest ramką ani grupą");
  });

  it("lock and hide buttons have accessible names and use UpdateNode", () => {
    const { byId, onCommand } = treeHarness();
    const lock = within(row("r2")).getByRole("button", { name: "Zablokuj R2" });
    fireEvent.click(lock);
    expect(byId("r2").locked).toBe(true);
    expect(onCommand.mock.calls[0]?.[0].operations[0]).toMatchObject({ kind: "UpdateNode", patch: { locked: true } });
    expect(within(row("r2")).getByRole("button", { name: "Odblokuj R2" })).toBeInTheDocument();
    expect(row("r2").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(within(row("r2")).getByRole("button", { name: "Odblokuj R2" }));
    expect(byId("r2").locked).toBe(false);

    fireEvent.click(within(row("r2")).getByRole("button", { name: "Ukryj R2" }));
    expect(byId("r2").visible).toBe(false);
    expect(within(row("r2")).getByRole("button", { name: "Pokaż R2" })).toBeInTheDocument();
    expect(onCommand).toHaveBeenCalledTimes(3);
  });

  it("L and H toggle the active row from the keyboard and active-row buttons are tab stops", () => {
    const { byId } = treeHarness();
    const tree = focusTree();
    fireEvent.click(row("r3"));
    fireEvent.keyDown(tree, { key: "h" });
    expect(byId("r3").visible).toBe(false);
    fireEvent.keyDown(tree, { key: "l" });
    expect(byId("r3").locked).toBe(true);
    expect(within(row("r3")).getByRole("button", { name: /Odblokuj R3/ }).getAttribute("tabindex")).toBe("0");
    expect(within(row("bg")).getByRole("button", { name: /Zablokuj Tło/ }).getAttribute("tabindex")).toBe("-1");
  });

  it("locked and hidden layers cannot be selected from the tree", () => {
    const { onSelect } = treeHarness();
    fireEvent.click(row("lr"));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("jest zablokowana");
    fireEvent.click(row("lc"));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("w zablokowanej warstwie");
  });
});

describe("UX05 Mod+G / Mod+Shift+G through the editor command registry", () => {
  function chromeHarness(initial: string[]) {
    const store = new DocumentStore({ document: fixtureDocument() });
    const original = snapshot(store.getDocument().manifest.pages[0]!);
    const actionsRef: { current: CanvasActions | null } = { current: null };
    const selections: string[][] = [];
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [selection, setSelection] = React.useState<string[]>(initial);
      const [tool, setTool] = React.useState<CanvasTool>("select");
      const hasGroup = doc.manifest.pages[0]!.nodes.some((n) => n.kind === "group" && selection.includes(n.id.value));
      const editor = {
        canUndo: true,
        canRedo: false,
        storage: null,
        conflict: null,
        notice: null,
        history: [],
        namedPoints: [],
        compareRevision: () => null,
        undo: () => {
          const result = store.undo();
          if (result.ok) setDoc(store.getDocument());
        },
        redo: () => undefined,
        save: () => undefined,
        notify: () => undefined,
      } as unknown as EditorSession;
      return (
        <>
          <EditorChrome
            editor={editor}
            canEdit
            selectionCount={selection.length}
            canvasReady
            tool={tool}
            onTool={setTool}
            canvasActions={actionsRef}
            selectionHasGroup={hasGroup}
          />
          <CanvasViewport
            document={doc}
            pageId="page-1"
            tool={tool}
            onToolChange={setTool}
            selection={selection}
            onSelectionChange={(ids) => {
              selections.push(ids);
              setSelection(ids);
            }}
            loadRenderer={async () => {
              throw new Error("no wasm in test");
            }}
            initialCamera={{ x: 0, y: 0, zoom: 1 }}
            bindCommands={(actions) => {
              actionsRef.current = actions;
            }}
            onPreview={(batch) => previewCanvasCommand(store, batch)}
            onCommand={(batch) => {
              const result = applyCanvasCommand(store, batch);
              if (result.ok) setDoc(store.getDocument());
              return result;
            }}
          />
        </>
      );
    }
    render(<Harness />);
    return { store, original, selections };
  }

  it("Mod+G groups, Mod+Shift+G ungroups, undo restores exact ids and geometry", () => {
    const { store, original, selections } = chromeHarness(["r2", "r3"]);
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    canvas.focus();
    const revision = store.getRevision();
    fireEvent.keyDown(canvas, { key: "g", ctrlKey: true });
    expect(store.getRevision()).toBe(revision + 1);
    const page = store.getDocument().manifest.pages[0]!;
    const group = page.nodes.find((n) => n.kind === "group")!;
    expect(group.children.map((id) => id.value)).toEqual(["r2", "r3"]);
    expect(selections.at(-1)).toEqual([group.id.value]);

    fireEvent.keyDown(canvas, { key: "g", ctrlKey: true, shiftKey: true });
    expect(store.getRevision()).toBe(revision + 2);
    expect(store.getDocument().manifest.pages[0]!.nodes.some((n) => n.kind === "group")).toBe(false);
    expect(selections.at(-1)).toEqual(["r2", "r3"]);

    // two undos: ungroup, then group. Exact ids and geometry restored.
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    expect(snapshot(store.getDocument().manifest.pages[0]!)).toBe(original);
  });

  it("Mod+G with a locked layer reports and does not mutate; Ungroup is unavailable without a group", async () => {
    const { store } = chromeHarness(["lr"]);
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    await waitFor(() => expect(canvas).not.toHaveAttribute("aria-busy"));
    const revision = store.getRevision();
    fireEvent.keyDown(canvas, { key: "g", ctrlKey: true });
    expect(store.getRevision()).toBe(revision);
    expect(screen.getByRole("status").textContent).toContain("jest zablokowana");
    fireEvent.keyDown(canvas, { key: "g", ctrlKey: true, shiftKey: true });
    expect(store.getRevision()).toBe(revision);
  });
});

describe("UX05 registry bindings", () => {
  const ready = { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 2, canvasReady: true, tool: "select" as const };
  const actions = {
    setTool: () => undefined, undo: () => undefined, redo: () => undefined, save: () => undefined,
    openHistory: () => undefined, openPalette: () => undefined, deleteSelection: () => undefined,
    zoomIn: () => undefined, zoomOut: () => undefined, fitPage: () => undefined, fitSelection: () => undefined,
    focusLayers: () => undefined, focusInspector: () => undefined,
  };

  it("maps Mod+G / Mod+Shift+G without shortcut conflicts and gates Ungroup on a group", () => {
    const key = (init: object) => ({ key: "g", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...init });
    expect(matchEditorShortcut(key({}))).toBe("Mod+G");
    expect(matchEditorShortcut(key({ shiftKey: true }))).toBe("Mod+Shift+G");
    const commands = buildEditorCommands({ ...ready, selectionHasGroup: false }, actions);
    expect(commands.filter((c) => c.shortcutConflict)).toEqual([]);
    const group = commandForShortcut(commands, "Mod+G");
    const ungroup = commandForShortcut(commands, "Mod+Shift+G");
    expect(group).toMatchObject({ id: "group", available: true });
    expect(ungroup).toMatchObject({ id: "ungroup", available: false, unavailableReason: "Zaznaczenie nie zawiera grupy." });
    const withGroup = buildEditorCommands({ ...ready, selectionHasGroup: true }, actions);
    expect(withGroup.find((c) => c.id === "ungroup")?.available).toBe(true);
  });
});
