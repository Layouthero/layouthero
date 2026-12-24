// ED28/ED29 UI: mask and boolean actions from the command palette on the real DocumentStore.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node } from "@layouthero/core";
import { EditorChrome } from "../editor/EditorChrome.tsx";
import type { EditorSession } from "../editor/useEditorSession.ts";
import { useSelectionSurface } from "./useSelectionSurface.ts";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

function Harness({ store, selection }: { store: DocumentStore; selection: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const surfaceActions = useSelectionSurface({
    document: doc,
    pageId: "page-1",
    selection,
    canEdit: true,
    onPreview: (batch) => previewCanvasCommand(store, batch),
    onCommand: (batch) => {
      const result = applyCanvasCommand(store, batch);
      if (result.ok) setDoc(store.getDocument());
      return result;
    },
  });
  const editor = {
    storage: null,
    history: [],
    namedPoints: [],
    compareRevision: () => null,
    canUndo: false,
    canRedo: false,
    conflict: null,
    notice: null,
    notify: () => {},
    undo: () => {},
    redo: () => {},
    save: () => {},
  } as unknown as EditorSession;
  return (
    <EditorChrome
      editor={editor}
      canEdit
      selectionCount={selection.length}
      canvasReady
      tool="select"
      onTool={() => {}}
      canvasActions={{ current: null }}
      surfaceActions={surfaceActions}
    />
  );
}

function setup(nodes: Node[], selection: string[]) {
  const store = new DocumentStore({ document: makeSurfaceDocument(nodes) });
  render(<Harness store={store} selection={selection} />);
  return store;
}

function node(store: DocumentStore, id: string): Node {
  return store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
}

function runCommand(name: RegExp | string) {
  fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
  fireEvent.click(screen.getByRole("option", { name }));
}

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("ED28 mask actions", () => {
  const photo = () => makeSurfaceNode("photo", { name: "Photo" });
  const circle = () => makeSurfaceNode("circle", { kind: "ellipse", name: "Circle" });

  it("makes a mask from two selected layers, releases it, one undo step each", () => {
    const store = setup([photo(), circle()], ["photo", "circle"]);
    const revision = store.getRevision();
    runCommand(/Maska z zaznaczenia/);
    expect(node(store, "photo").surface?.mask).toEqual({ kind: "alpha", mask_id: "circle" });
    expect(node(store, "circle").surface).toBeUndefined();
    expect(store.getRevision()).toBe(revision + 1);
    expect(screen.getByRole("status")).toHaveTextContent("Utworzono maskę.");

    runCommand("Zwolnij maskę");
    expect(node(store, "photo").surface).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(node(store, "photo").surface?.mask?.mask_id).toBe("circle");
    expect(store.undo().ok).toBe(true);
    expect(node(store, "photo").surface).toBeUndefined();
  });

  it("makes a vector mask through the command palette, one undo step (D63)", () => {
    const store = setup([photo(), circle()], ["photo", "circle"]);
    const revision = store.getRevision();
    runCommand(/Maska wektorowa z zaznaczenia/);
    expect(node(store, "photo").surface?.mask).toEqual({ kind: "vector", mask_id: "circle" });
    expect(store.getRevision()).toBe(revision + 1);
    expect(screen.getByRole("status")).toHaveTextContent("Utworzono maskę wektorową.");
    expect(store.undo().ok).toBe(true);
    expect(node(store, "photo").surface).toBeUndefined();
  });

  it("applies one mask to several layers in a single batch", () => {
    const store = setup(
      [photo(), makeSurfaceNode("photo2"), circle()],
      ["photo", "photo2", "circle"],
    );
    runCommand(/Maska z zaznaczenia/);
    expect(node(store, "photo").surface?.mask?.mask_id).toBe("circle");
    expect(node(store, "photo2").surface?.mask?.mask_id).toBe("circle");
    expect(store.undo().ok).toBe(true);
    expect(node(store, "photo").surface).toBeUndefined();
    expect(node(store, "photo2").surface).toBeUndefined();
  });

  it("rejects a mask that is an ancestor of the masked layer and leaves the document unchanged", () => {
    const parent = makeSurfaceNode("frame", { kind: "frame", children: [{ value: "photo" }] });
    const child = makeSurfaceNode("photo", { parent_id: { value: "frame" } });
    const store = setup([parent, child], ["photo", "frame"]);
    const before = JSON.stringify(store.getDocument());
    runCommand(/Maska z zaznaczenia/);
    expect(screen.getByRole("alert")).toHaveTextContent(/is an ancestor of photo/);
    expect(JSON.stringify(store.getDocument())).toBe(before);
  });

  it("shows why mask actions are unavailable for one layer", () => {
    const store = setup([photo()], ["photo"]);
    fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
    const option = screen.getByRole("option", { name: /Maska z zaznaczenia/ });
    expect(option).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByText(/Zaznacz co najmniej dwie warstwy/).length).toBeGreaterThan(0);
    fireEvent.click(option);
    expect(node(store, "photo").surface).toBeUndefined();
    expect(screen.getByRole("option", { name: "Zwolnij maskę" })).toHaveAttribute("aria-disabled", "true");
  });
});

describe("ED29 boolean actions", () => {
  const group = () =>
    makeSurfaceNode("group", { kind: "frame", children: [{ value: "a" }, { value: "b" }] });
  const a = () => makeSurfaceNode("a", { parent_id: { value: "group" } });
  const b = () =>
    makeSurfaceNode("b", {
      parent_id: { value: "group" },
      geometry: { x: 5, y: 0, width: 100, height: 40, rotation: 0 },
    });

  it("applies, switches and releases a boolean operation on a frame's children", () => {
    const store = setup([group(), a(), b()], ["group"]);
    const revision = store.getRevision();
    runCommand("Operacja logiczna: suma");
    expect(node(store, "group").surface?.boolean).toEqual({ op: "union", argument_ids: ["a", "b"] });
    expect(store.getRevision()).toBe(revision + 1);
    runCommand("Operacja logiczna: odejmowanie");
    expect(node(store, "group").surface?.boolean?.op).toBe("subtract");
    // arguments stay editable children
    expect(node(store, "a").parent_id?.value).toBe("group");
    runCommand("Zwolnij operację logiczną");
    expect(node(store, "group").surface).toBeUndefined();
    expect(store.undo().ok).toBe(true);
    expect(node(store, "group").surface?.boolean?.op).toBe("subtract");
    expect(store.undo().ok).toBe(true);
    expect(node(store, "group").surface?.boolean?.op).toBe("union");
  });

  it("is unavailable for a frame with one child", () => {
    const lone = makeSurfaceNode("lone", { kind: "frame", children: [{ value: "only" }] });
    const only = makeSurfaceNode("only", { parent_id: { value: "lone" } });
    const store = setup([lone, only, makeSurfaceNode("x")], ["lone"]);
    const before = JSON.stringify(store.getDocument());
    fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
    const option = screen.getByRole("option", { name: "Operacja logiczna: część wspólna" });
    expect(option).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(option);
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(screen.getAllByText(/Zaznacz co najmniej dwa kształty obok siebie/).length).toBeGreaterThan(0);
  });
});
