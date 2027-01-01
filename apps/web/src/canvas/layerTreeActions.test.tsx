// D38 / UX05: layer tree multi-select, context menu, inline rename, delete and duplicate.
// Real DocumentStore + real command builders; no mocked command logic.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, type Document, type Node } from "@layouthero/core";
import { LayerTree } from "./LayerTree.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { setLocale } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";

afterEach(cleanup);

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function makeNode(id: string, parent: string | null, children: string[], extra: Partial<Node> = {}): Node {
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
    max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

/** Visible order: bg, F1, r1, mid, r1b, r2, lr (locked), r3. */
function fixtureDocument(): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  page.id = { value: "page-1" };
  page.nodes = [
    makeNode("bg", null, [], { name: "Tło" }),
    makeNode("F1", null, ["r1", "mid", "r1b"], { kind: "frame", name: "Ramka 1", geometry: { x: 100, y: 100, width: 400, height: 400, rotation: 0 } }),
    makeNode("r1", "F1", [], { name: "R1" }),
    makeNode("mid", "F1", [], { name: "Mid" }),
    makeNode("r1b", "F1", [], { name: "R1b" }),
    makeNode("r2", null, [], { name: "R2" }),
    makeNode("r3", null, [], { name: "R3" }),
    makeNode("lr", null, [], { name: "Zablokowany", locked: true }),
  ];
  page.ordered_root_ids = ["bg", "F1", "r2", "lr", "r3"].map((value) => ({ value }));
  page.sections = [];
  document.manifest.pages = [page];
  return document;
}

function harness(opts: { onSelectOnCanvas?: (ids: string[]) => void; connected?: boolean; initialSelection?: string[]; onCopyPng?: (ids: string[]) => void; onOutlineStroke?: (ids: readonly string[]) => void; onFlatten?: (ids: readonly string[]) => void; actions?: Partial<React.ComponentProps<typeof LayerTree>> } = {}) {
  const store = new DocumentStore({ document: fixtureDocument() });
  const page = () => store.getDocument().manifest.pages[0]!;
  const byId = (id: string) => page().nodes.find((node) => node.id.value === id);
  const onCommand = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
  const selections: string[][] = [];
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const [selection, setSelection] = React.useState<string[]>(opts.initialSelection ?? []);
    return (
      <LayerTree
        document={doc}
        pageId="page-1"
        selection={selection}
        onSelectionChange={(ids) => {
          selections.push(ids);
          setSelection(ids);
        }}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={
          opts.connected === false
            ? undefined
            : (batch) => {
                const result = onCommand(batch);
                if (result.ok) setDoc(store.getDocument());
                return result;
              }
        }
        onSelectOnCanvas={opts.onSelectOnCanvas}
        onCopyPng={opts.onCopyPng}
        onOutlineStroke={opts.onOutlineStroke}
        onFlatten={opts.onFlatten}
        outlineReason={null}
        flattenReason={null}
        {...opts.actions}
      />
    );
  }
  const view = render(<Harness />);
  return { store, page, byId, onCommand, selections, view };
}

function row(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;
}
const tree = () => screen.getByRole("tree");
const selected = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="treeitem"][aria-selected="true"]')).map((el) => el.dataset.nodeId);

describe("D38 layer tree multi-select", () => {
  it("declares a multiselectable tree", () => {
    harness();
    expect(tree().getAttribute("aria-multiselectable")).toBe("true");
  });

  it("Ctrl/Cmd+click toggles rows in and out of the selection", () => {
    harness();
    fireEvent.click(row("r2"));
    fireEvent.click(row("r3"), { ctrlKey: true });
    expect(selected()).toEqual(["r3", "r2"]);
    fireEvent.click(row("bg"), { metaKey: true });
    expect(selected()).toEqual(["r3", "r2", "bg"]);
    fireEvent.click(row("r2"), { ctrlKey: true });
    expect(selected()).toEqual(["r3", "bg"]);
  });

  it("Shift+click selects the range in visible tree order, skipping blocked rows", () => {
    harness();
    fireEvent.click(row("r1"));
    fireEvent.click(row("r2"), { shiftKey: true });
    expect(selected()).toEqual(["r2", "F1", "r1b", "mid", "r1"]);
    // Re-ranging keeps the anchor (r1), also downwards.
    fireEvent.click(row("bg"), { shiftKey: true });
    expect(selected()).toEqual(["r1", "bg"]);
    fireEvent.click(row("bg"));
    fireEvent.click(row("r3"), { shiftKey: true });
    expect(selected()).not.toContain("lr");
    expect(selected()).toEqual(["r3", "r2", "F1", "r1b", "mid", "r1", "bg"]);
  });

  it("Shift+click range follows collapsed rows (children hidden from the order)", () => {
    harness();
    fireEvent.click(screen.getByTestId("layer-toggle-F1"));
    fireEvent.click(row("bg"));
    fireEvent.click(row("r2"), { shiftKey: true });
    expect(selected()).toEqual(["r2", "F1", "bg"]);
  });

  it("Shift+Arrow extends the range from the keyboard", () => {
    harness();
    tree().focus();
    fireEvent.click(row("r2"));
    // The locked row sits between r2 and r3: stepping onto it keeps the selection, stepping past it skips it.
    fireEvent.keyDown(tree(), { key: "ArrowUp", shiftKey: true });
    expect(selected()).toEqual(["r2"]);
    fireEvent.keyDown(tree(), { key: "ArrowUp", shiftKey: true });
    expect(selected()).toEqual(["r3", "r2"]);
  });

  it("Ctrl+click on a blocked row does not select it and explains why", () => {
    const { selections } = harness();
    fireEvent.click(row("lr"), { ctrlKey: true });
    expect(selections).toHaveLength(0);
    expect(screen.getByRole("status").textContent).toContain("zablokowana");
  });
});

describe("D38 layer tree context menu", () => {
  it("right click selects the row and opens a menu with the real actions", () => {
    harness({ onSelectOnCanvas: () => undefined });
    fireEvent.contextMenu(row("r2"), { clientX: 40, clientY: 60 });
    expect(selected()).toEqual(["r2"]);
    const menu = screen.getByRole("menu");
    const labels = within(menu).getAllByRole("menuitem").map((item) => item.textContent?.replace(/F2|Del|H|L|(⌥⌘|Ctrl\+Alt\+)G|(Ctrl\+|⌘)[DG[\]]|(⇧|Shift\+)A|[[\]]/g, "").trim());
    const order = ["Przesuń na wierzch", "Przesuń wyżej", "Przesuń niżej", "Przesuń na spód", "Grupuj zaznaczenie", "Ramka z zaznaczenia", "Dodaj auto layout"];
    expect(labels).toEqual(["Zmień nazwę", "Duplikuj", ...order, "Ukryj", "Zablokuj", "Zaznacz na płótnie", "Usuń"]);
    expect(menu.getAttribute("aria-label")).toBe("Działania na warstwie R2");
  });

  it("shows a sign beside every action", () => {
    const act = () => undefined;
    harness({ onSelectOnCanvas: act, onCopyPng: act, actions: { onReplaceWithComponent: act, onCreateComponent: act, onMoveToPage: act } });
    fireEvent.contextMenu(row("r2"));
    const bare = within(screen.getByRole("menu")).getAllByRole("menuitem").filter((item) => !item.querySelector("svg"));
    expect(bare.map((item) => item.textContent)).toEqual([]);
  });

  it("is keyboard-operable: Shift+F10 and Menu key open it, arrows move, Esc closes and restores focus to the tree", () => {
    harness();
    tree().focus();
    fireEvent.click(row("r3"));
    fireEvent.keyDown(tree(), { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(tree());
    fireEvent.keyDown(tree(), { key: "ContextMenu" });
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("Hide / Lock go through UpdateNode and the menu offers the opposite afterwards", () => {
    const { byId, onCommand } = harness();
    fireEvent.contextMenu(row("r2"));
    fireEvent.click(screen.getByTestId("layer-menu-visibility"));
    expect(byId("r2")!.visible).toBe(false);
    expect(onCommand.mock.calls[0]![0].operations[0]).toMatchObject({ kind: "UpdateNode", patch: { visible: false } });
    fireEvent.contextMenu(row("r2"));
    expect(screen.getByTestId("layer-menu-visibility").textContent).toContain("Pokaż");
    fireEvent.click(screen.getByTestId("layer-menu-visibility"));
    expect(byId("r2")!.visible).toBe(true);
    fireEvent.contextMenu(row("r3"));
    fireEvent.click(screen.getByTestId("layer-menu-lock"));
    expect(byId("r3")!.locked).toBe(true);
  });

  it("orders and groups the rows of the menu", () => {
    const { page, byId } = harness();
    const roots = () => page().ordered_root_ids.map((id) => id.value).filter((id) => ["bg", "F1", "r2", "r3"].includes(id));
    const choose = (id: string, action: string) => {
      fireEvent.contextMenu(row(id));
      fireEvent.click(screen.getByTestId(`layer-menu-${action}`));
    };
    expect(roots()).toEqual(["bg", "F1", "r2", "r3"]);
    choose("r3", "stack-back");
    expect(roots()).toEqual(["r3", "bg", "F1", "r2"]);
    choose("r3", "stack-forward");
    expect(roots()).toEqual(["bg", "r3", "F1", "r2"]);
    expect(selected()).toEqual(["r3"]);
    choose("r3", "group");
    const group = byId("r3")!.parent_id!.value;
    expect(selected()).toEqual([group]);
    expect(screen.queryByTestId("layer-menu-ungroup")).toBeNull();
    choose(group, "ungroup");
    expect(byId("r3")!.parent_id).toBeNull();
    expect(byId(group)).toBeUndefined();
  });

  it("a locked row only offers unlock/hide; rename, duplicate and delete are disabled", () => {
    harness();
    fireEvent.contextMenu(row("lr"));
    expect(screen.getByTestId("layer-menu-lock").textContent).toContain("Odblokuj");
    for (const id of ["rename", "duplicate", "stack-front", "group", "delete"]) {
      expect(screen.getByTestId(`layer-menu-${id}`)).toBeDisabled();
    }
    expect(screen.getByTestId("layer-menu-lock")).not.toBeDisabled();
  });

  it("applies to the whole multi-selection and drops single-row Rename", () => {
    const { page } = harness();
    fireEvent.click(row("r2"));
    fireEvent.click(row("r3"), { ctrlKey: true });
    fireEvent.contextMenu(row("r3"));
    expect(screen.queryByTestId("layer-menu-rename")).toBeNull();
    fireEvent.click(screen.getByTestId("layer-menu-delete"));
    expect(page().nodes.some((node) => node.id.value === "r2" || node.id.value === "r3")).toBe(false);
  });

  it("offers the picture of a choice that holds a hidden layer, and none of a hidden layer alone", () => {
    const onCopyPng = vi.fn();
    harness({ onCopyPng });
    fireEvent.contextMenu(row("r2"));
    fireEvent.click(screen.getByTestId("layer-menu-visibility"));
    fireEvent.contextMenu(row("r2"));
    expect(screen.getByTestId("layer-menu-copy-png")).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    fireEvent.click(row("r3"), { ctrlKey: true });
    fireEvent.contextMenu(row("r2"));
    fireEvent.click(screen.getByTestId("layer-menu-copy-png"));
    expect(onCopyPng).toHaveBeenCalledWith(expect.arrayContaining(["r2", "r3"]));
  });

  it("Select on canvas selects the targets and calls the canvas hook", () => {
    const onSelectOnCanvas = vi.fn();
    harness({ onSelectOnCanvas });
    fireEvent.contextMenu(row("bg"));
    fireEvent.click(screen.getByTestId("layer-menu-select-canvas"));
    expect(onSelectOnCanvas).toHaveBeenCalledWith(["bg"]);
  });

  it("without commands the menu shows only non-mutating actions, or none", () => {
    harness({ connected: false });
    fireEvent.contextMenu(row("r2"));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("D38 inline rename", () => {
  it("F2 renames inline: Enter commits one UpdateNode, focus returns to the tree", () => {
    const { byId, store, onCommand } = harness();
    tree().focus();
    fireEvent.click(row("r2"));
    const revision = store.getRevision();
    fireEvent.keyDown(tree(), { key: "F2" });
    const input = screen.getByTestId("layer-rename-r2") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("R2");
    fireEvent.change(input, { target: { value: "Przycisk" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(byId("r2")!.name).toBe("Przycisk");
    expect(store.getRevision()).toBe(revision + 1);
    expect(onCommand.mock.calls[0]![0].operations).toEqual([
      expect.objectContaining({ kind: "UpdateNode", patch: { name: "Przycisk" } }),
    ]);
    expect(screen.queryByTestId("layer-rename-r2")).toBeNull();
    expect(document.activeElement).toBe(tree());
    expect(store.undo().ok).toBe(true);
    expect(byId("r2")!.name).toBe("R2");
  });

  it("double click renames; Escape cancels without a command", () => {
    const { byId, onCommand } = harness();
    fireEvent.doubleClick(row("r3"));
    const input = screen.getByTestId("layer-rename-r3");
    fireEvent.change(input, { target: { value: "Zmiana" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCommand).not.toHaveBeenCalled();
    expect(byId("r3")!.name).toBe("R3");
  });

  it("an empty name is rejected with a Polish message and nothing is written", () => {
    const { byId, onCommand } = harness();
    fireEvent.doubleClick(row("r3"));
    const input = screen.getByTestId("layer-rename-r3");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommand).not.toHaveBeenCalled();
    expect(byId("r3")!.name).toBe("R3");
    expect(screen.getByRole("status").textContent).toContain("Nazwa warstwy nie może być pusta");
  });

  it("blur commits; typing Delete/Backspace/Ctrl+D inside the input never reaches the tree actions", () => {
    const { byId, page } = harness();
    fireEvent.doubleClick(row("r3"));
    const input = screen.getByTestId("layer-rename-r3");
    fireEvent.keyDown(input, { key: "Backspace" });
    fireEvent.keyDown(input, { key: "d", ctrlKey: true });
    expect(page().nodes.some((node) => node.id.value === "r3")).toBe(true);
    fireEvent.change(input, { target: { value: "Po blur" } });
    fireEvent.blur(input);
    expect(byId("r3")!.name).toBe("Po blur");
  });

  it("locked rows cannot be renamed", () => {
    const { onCommand } = harness();
    fireEvent.doubleClick(row("lr"));
    expect(screen.queryByTestId("layer-rename-lr")).toBeNull();
    expect(onCommand).not.toHaveBeenCalled();
  });
});

describe("the row of a hidden layer", () => {
  const eye = (id: string) => screen.getByTestId(`layer-visibility-${id}`);
  const rename = (id: string, name: string) => {
    fireEvent.keyDown(tree(), { key: "F2" });
    const input = screen.getByTestId(`layer-rename-${id}`);
    fireEvent.change(input, { target: { value: name } });
    fireEvent.keyDown(input, { key: "Enter" });
  };

  it("selects, renames and shows the layer", () => {
    const { byId } = harness();
    fireEvent.click(eye("r2"));
    expect(row("r2").getAttribute("aria-disabled")).toBeNull();
    expect(row("r2").className).not.toContain("lh-layer-row--blocked");
    tree().focus();
    fireEvent.click(row("r2"));
    expect(selected()).toEqual(["r2"]);
    rename("r2", "Ukryta");
    expect(byId("r2")!.name).toBe("Ukryta");
    fireEvent.click(eye("r2"));
    expect(byId("r2")!.visible).toBe(true);
  });

  it("renames a layer inside a hidden one", () => {
    const { byId } = harness();
    fireEvent.click(eye("F1"));
    tree().focus();
    fireEvent.click(row("r1"));
    expect(selected()).toEqual(["r1"]);
    rename("r1", "W ukrytej");
    expect(byId("r1")!.name).toBe("W ukrytej");
  });

  it("offers in its menu what a hidden layer can do", () => {
    harness();
    fireEvent.click(eye("r2"));
    fireEvent.contextMenu(row("r2"));
    expect(selected()).toEqual(["r2"]);
    for (const id of ["rename", "visibility", "lock"]) expect(screen.getByTestId(`layer-menu-${id}`)).not.toBeDisabled();
    // Hidden layers are still refused by these edits, so the menu does not offer them.
    for (const id of ["duplicate", "stack-front", "group", "delete"]) expect(screen.getByTestId(`layer-menu-${id}`)).toBeDisabled();
  });

  it("stays closed when it is locked as well", () => {
    harness();
    fireEvent.click(eye("lr"));
    fireEvent.click(row("lr"));
    expect(selected()).toEqual([]);
    expect(row("lr").getAttribute("aria-disabled")).toBe("true");
  });

  it("is taken into a range only where the range starts or ends on it", () => {
    harness();
    fireEvent.click(eye("mid"));
    fireEvent.click(row("r1"));
    fireEvent.click(row("r1b"), { shiftKey: true });
    expect(selected()).toEqual(["r1b", "r1"]);
    fireEvent.click(row("mid"), { shiftKey: true });
    expect(selected()).toEqual(["mid", "r1"]);
  });
});

describe("D38 delete and duplicate", () => {
  it("Delete removes the selection as ONE transaction, keeps focus on the next row, undo restores", () => {
    const { store, page } = harness();
    tree().focus();
    fireEvent.click(row("r2"));
    fireEvent.click(row("r3"), { ctrlKey: true });
    const revision = store.getRevision();
    fireEvent.keyDown(tree(), { key: "Delete" });
    expect(store.getRevision()).toBe(revision + 1);
    expect(page().nodes.map((node) => node.id.value)).not.toContain("r2");
    expect(selected()).toEqual([]);
    expect(document.activeElement).toBe(tree());
    expect(tree().getAttribute("aria-activedescendant")).toBe(row("lr").id);
    expect(store.undo().ok).toBe(true);
    expect(page().nodes.map((node) => node.id.value)).toContain("r2");
  });

  it("deleting the last row moves the active row to the previous one", () => {
    harness();
    tree().focus();
    fireEvent.click(row("r3"));
    fireEvent.keyDown(tree(), { key: "Backspace" });
    expect(tree().getAttribute("aria-activedescendant")).toBe(row("lr").id);
  });

  it("deleting a frame deletes its subtree once (no duplicate ops for selected descendants)", () => {
    const { onCommand, page } = harness();
    tree().focus();
    fireEvent.click(row("F1"));
    fireEvent.click(row("r1"), { ctrlKey: true });
    fireEvent.keyDown(tree(), { key: "Delete" });
    expect(onCommand.mock.calls[0]![0].operations).toHaveLength(1);
    expect(page().nodes.some((node) => node.id.value === "r1")).toBe(false);
  });

  it("Delete on a locked descendant refuses with a message and writes nothing", () => {
    const { onCommand } = harness();
    tree().focus();
    fireEvent.keyDown(tree(), { key: "Home" });
    fireEvent.keyDown(tree(), { key: "ArrowDown" });
    fireEvent.keyDown(tree(), { key: "Delete" });
    expect(onCommand).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("Nie można usunąć");
  });

  it("leaves Ctrl/Cmd+D to the editor key registry (UX09), so a rebound Duplicate applies in the tree too", () => {
    // Behaviour changed on purpose: the tree used to duplicate on a hard-coded Ctrl+D, which ignored the user's
    // keymap (ux09.browser caught it). The registry path is covered by batchE.browser and ux09.browser.
    const { store } = harness();
    tree().focus();
    fireEvent.click(row("F1"));
    const revision = store.getRevision();
    const prevented = !fireEvent.keyDown(tree(), { key: "d", ctrlKey: true });
    expect(prevented).toBe(false);
    expect(store.getRevision()).toBe(revision);
  });

  it("menu Duplicate and Delete use the same commands", () => {
    const { page } = harness();
    fireEvent.contextMenu(row("r2"));
    fireEvent.click(screen.getByTestId("layer-menu-duplicate"));
    expect(page().nodes.filter((node) => node.name === "R2")).toHaveLength(2);
    fireEvent.contextMenu(row("r3"));
    fireEvent.click(screen.getByTestId("layer-menu-delete"));
    expect(page().nodes.some((node) => node.id.value === "r3")).toBe(false);
  });
});

function stubPlatform(platform: string) {
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue(platform);
}
const visibility = () => screen.getByTestId("layer-menu-visibility");
const lock = () => screen.getByTestId("layer-menu-lock");

describe("H4 layer menu on a multi-selection follows the Figma rule", () => {
  afterEach(() => vi.restoreAllMocks());

  it("mixed visibility: any visible layer -> Hide for all; all hidden -> Show for all", () => {
    const { byId } = harness();
    fireEvent.click(row("r2"));
    fireEvent.contextMenu(row("r2"));
    fireEvent.click(visibility());
    expect(byId("r2")!.visible).toBe(false);
    fireEvent.click(row("r3"), { ctrlKey: true });
    expect(selected()).toEqual(["r3", "r2"]);
    // Right click on the HIDDEN row: the old rule would offer "Show" because of the clicked row.
    fireEvent.contextMenu(row("r2"));
    expect(visibility().textContent).toContain("Ukryj");
    fireEvent.click(visibility());
    expect(byId("r2")!.visible).toBe(false);
    expect(byId("r3")!.visible).toBe(false);
    fireEvent.contextMenu(row("r3"));
    expect(visibility().textContent).toContain("Pokaż");
    fireEvent.click(visibility());
    expect(byId("r2")!.visible).toBe(true);
    expect(byId("r3")!.visible).toBe(true);
  });

  it("mixed lock: any unlocked layer -> Lock for all; all locked -> Unlock for all", () => {
    const { byId } = harness({ initialSelection: ["r2", "lr"] });
    // Right click on the LOCKED row: the old rule would offer "Unlock" because of the clicked row.
    fireEvent.contextMenu(row("lr"));
    expect(lock().textContent).toContain("Zablokuj");
    fireEvent.click(lock());
    expect(byId("r2")!.locked).toBe(true);
    expect(byId("lr")!.locked).toBe(true);
    fireEvent.contextMenu(row("r2"));
    expect(lock().textContent).toContain("Odblokuj");
    fireEvent.click(lock());
    expect(byId("r2")!.locked).toBe(false);
    expect(byId("lr")!.locked).toBe(false);
  });

  it("a single row keeps its own state: hidden -> Show, locked -> Unlock", () => {
    harness();
    fireEvent.contextMenu(row("lr"));
    expect(lock().textContent).toContain("Odblokuj");
    expect(visibility().textContent).toContain("Ukryj");
  });
});

describe("H5 Ctrl+click on macOS opens the context menu instead of toggling selection", () => {
  afterEach(() => vi.restoreAllMocks());

  it("macOS: Ctrl+click opens the layer menu and keeps the multi-selection", () => {
    stubPlatform("MacIntel");
    harness();
    fireEvent.click(row("r2"));
    fireEvent.click(row("r3"), { metaKey: true });
    expect(selected()).toEqual(["r3", "r2"]);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(row("r2"), { ctrlKey: true, clientX: 30, clientY: 50 });
    expect(selected()).toEqual(["r3", "r2"]);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("macOS: Ctrl+click on an unselected row behaves like a right click (selects only it, opens the menu)", () => {
    stubPlatform("MacIntel");
    harness();
    fireEvent.click(row("r2"));
    fireEvent.click(row("r3"), { ctrlKey: true });
    expect(selected()).toEqual(["r3"]);
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("macOS: Cmd+click still toggles selection and opens no menu", () => {
    stubPlatform("MacIntel");
    harness();
    fireEvent.click(row("r2"));
    fireEvent.click(row("r3"), { metaKey: true });
    expect(selected()).toEqual(["r3", "r2"]);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Windows/Linux: Ctrl+click keeps toggling selection and opens no menu", () => {
    for (const platform of ["Win32", "Linux x86_64"]) {
      stubPlatform(platform);
      const view = harness();
      fireEvent.click(row("r2"));
      fireEvent.click(row("r3"), { ctrlKey: true });
      expect(selected()).toEqual(["r3", "r2"]);
      fireEvent.click(row("r2"), { ctrlKey: true });
      expect(selected()).toEqual(["r3"]);
      expect(screen.queryByRole("menu")).toBeNull();
      view.view.unmount();
    }
  });
});

describe("Cmd or Ctrl and the arrows in the layer tree", () => {
  it("are left to the editor, which resizes what is chosen: the tree does not move as well", () => {
    harness();
    tree().focus();
    fireEvent.click(row("r2"));
    const active = tree().getAttribute("aria-activedescendant");
    for (const key of ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]) {
      for (const mods of [{ ctrlKey: true }, { metaKey: true }, { ctrlKey: true, shiftKey: true }]) {
        // False when the tree takes the key: the editor then leaves it.
        expect(fireEvent.keyDown(tree(), { key, ...mods }), key).toBe(true);
        expect(tree().getAttribute("aria-activedescendant"), key).toBe(active);
      }
    }
  });
});

describe("layer menu outline and flatten", () => {
  it("acts on the right-clicked row, not on the selection", () => {
    const onOutlineStroke = vi.fn();
    const onFlatten = vi.fn();
    harness({ initialSelection: ["r3"], onOutlineStroke, onFlatten });
    fireEvent.contextMenu(row("r2"), { clientX: 40, clientY: 60 });
    fireEvent.click(screen.getByTestId("layer-menu-outline-stroke"));
    expect(onOutlineStroke).toHaveBeenCalledWith(["r2"]);
    fireEvent.contextMenu(row("r2"), { clientX: 40, clientY: 60 });
    fireEvent.click(screen.getByTestId("layer-menu-flatten"));
    expect(onFlatten).toHaveBeenCalledWith(["r2"]);
  });
});

describe("the focus after the button of a section is gone", () => {
  const settled = () => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  const focused = () => window.document.activeElement?.getAttribute("aria-label") ?? window.document.activeElement?.textContent;
  const press = async (button: HTMLElement) => {
    button.focus();
    fireEvent.click(button);
    await settled();
  };

  it("stays in the list of sections", async () => {
    setLocale("en");
    harness({ initialSelection: ["F1"] });
    // The first button gives way to the list.
    await press(screen.getByRole("button", { name: "New section" }));
    const rename = () => screen.getByRole("button", { name: /^Rename section/ });
    expect(focused()).toBe(rename().getAttribute("aria-label"));

    await press(rename());
    const name = screen.getByRole("textbox", { name: "Section name" });
    expect(window.document.activeElement).toBe(name);
    fireEvent.change(name, { target: { value: "Shop" } });
    fireEvent.submit(name.closest("form")!);
    await settled();
    expect(focused()).toBe("Rename section Shop");

    await press(rename());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Section name" }), { key: "Escape" });
    await settled();
    expect(focused()).toBe("Rename section Shop");

    await press(rename());
    await press(screen.getByRole("button", { name: "Cancel" }));
    expect(focused()).toBe("Rename section Shop");

    await press(screen.getByRole("button", { name: "Detach Ramka 1 from section Shop" }));
    expect(focused()).toBe("Rename section Shop");

    await press(screen.getByRole("button", { name: "Delete section Shop" }));
    expect(focused()).toContain("New section");
  });
});
