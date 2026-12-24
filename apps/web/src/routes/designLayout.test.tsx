import { viewSwitch } from "../test/designBar.ts";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentStore } from "@layouthero/core";
import { Design } from "./Design.tsx";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import type { EditorSession } from "../editor/useEditorSession.ts";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences";
import { DEFAULT_LAYOUT, getLayoutSnapshot, resetLayoutCacheForTests } from "../layoutPreferences";
import { buildEditorCommands, matchEditorShortcut, annotateShortcutConflicts } from "../editor/commands.ts";

async function missingWasm(): Promise<never> {
  throw new Error("no wasm in jsdom");
}

function setup() {
  const document = instantiateStarterKit("kit-saas", "UX04");
  const store = new DocumentStore({ document });
  const commands = vi.fn((batch: Parameters<typeof applyCanvasCommand>[1]) => applyCanvasCommand(store, batch));
  const editor: EditorSession = {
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
        editor={editor}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const res = commands(batch);
          if (res.ok) setDoc(store.getDocument());
          return res;
        }}
      />
    );
  }
  return { store, commands, Harness };
}

const leftSep = () => screen.getByRole("separator", { name: "Szerokość panelu warstw" });
const rightSep = () => screen.getByRole("separator", { name: "Szerokość panelu inspektora" });
const layersAside = () => document.querySelector<HTMLElement>('aside[data-panel="layers"]')!;
const inspectorAside = () => document.querySelector<HTMLElement>('aside[data-panel="inspector"]')!;
const workspace = () => document.querySelector<HTMLElement>(".lh-design-workspace")!;

describe("UX04 resizable, collapsible Design panels", () => {
  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    resetLayoutCacheForTests();
  });
  afterEach(() => {
    cleanup();
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    resetLayoutCacheForTests();
  });

  it("resizes by keyboard with aria values, clamps and Home/End; double-click restores default", () => {
    const { Harness, store } = setup();
    const revision = store.getRevision();
    render(<Harness />);
    const left = leftSep();
    expect(left).toHaveAttribute("aria-orientation", "vertical");
    expect(left).toHaveAttribute("aria-valuemin", "180");
    expect(left).toHaveAttribute("aria-valuemax", "360");
    expect(left).toHaveAttribute("aria-valuenow", "228");
    left.focus();
    fireEvent.keyDown(left, { key: "ArrowRight" });
    expect(left).toHaveAttribute("aria-valuenow", "244");
    fireEvent.keyDown(left, { key: "ArrowLeft", shiftKey: true });
    expect(left).toHaveAttribute("aria-valuenow", "196");
    fireEvent.keyDown(left, { key: "End" });
    expect(left).toHaveAttribute("aria-valuenow", "360");
    fireEvent.keyDown(left, { key: "ArrowRight" });
    expect(left).toHaveAttribute("aria-valuenow", "360");
    expect(workspace().style.getPropertyValue("--lh-left-w")).toBe("360px");
    fireEvent.keyDown(left, { key: "Home" });
    expect(left).toHaveAttribute("aria-valuenow", "180");
    fireEvent.doubleClick(left);
    expect(left).toHaveAttribute("aria-valuenow", "228");

    const right = rightSep();
    expect(right).toHaveAttribute("aria-valuemin", "248");
    expect(right).toHaveAttribute("aria-valuemax", "420");
    // The right handle is on the panel's left edge: ArrowLeft widens, ArrowRight narrows.
    fireEvent.keyDown(right, { key: "ArrowLeft" });
    expect(right).toHaveAttribute("aria-valuenow", "284");
    fireEvent.keyDown(right, { key: "ArrowRight", shiftKey: true });
    expect(right).toHaveAttribute("aria-valuenow", "248");
    fireEvent.keyDown(right, { key: "End" });
    expect(right).toHaveAttribute("aria-valuenow", "420");
    expect(store.getRevision()).toBe(revision);
  });

  it("resizes by pointer drag, clamps, and Escape during the drag restores the start width", () => {
    const { Harness } = setup();
    render(<Harness />);
    const left = leftSep();
    fireEvent.pointerDown(left, { pointerId: 1, button: 0, clientX: 300 });
    fireEvent.pointerMove(left, { pointerId: 1, clientX: 340 });
    expect(left).toHaveAttribute("aria-valuenow", "268");
    fireEvent.pointerMove(left, { pointerId: 1, clientX: 900 });
    expect(left).toHaveAttribute("aria-valuenow", "360");
    fireEvent.pointerMove(left, { pointerId: 1, clientX: 10 });
    expect(left).toHaveAttribute("aria-valuenow", "180");
    fireEvent.pointerUp(left, { pointerId: 1 });
    fireEvent.pointerMove(left, { pointerId: 1, clientX: 400 });
    expect(left).toHaveAttribute("aria-valuenow", "180");

    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    const cameraBefore = canvas.getAttribute("data-camera")!.split(",")[2];
    const right = rightSep();
    fireEvent.pointerDown(right, { pointerId: 2, button: 0, clientX: 800 });
    fireEvent.pointerMove(right, { pointerId: 2, clientX: 740 });
    expect(right).toHaveAttribute("aria-valuenow", "328");
    fireEvent.keyDown(right, { key: "Escape" });
    expect(right).toHaveAttribute("aria-valuenow", "268");
    fireEvent.pointerMove(right, { pointerId: 2, clientX: 700 });
    expect(right).toHaveAttribute("aria-valuenow", "268");
    // Camera scale is untouched by panel resizing.
    expect(canvas.getAttribute("data-camera")!.split(",")[2]).toBe(cameraBefore);
  });

  it("collapses and expands each panel with named buttons and keeps the panel mounted", () => {
    const { Harness } = setup();
    render(<Harness />);
    const hideLeft = viewSwitch("Ukryj panel warstw");
    fireEvent.click(hideLeft);
    expect(layersAside()).toHaveAttribute("hidden");
    expect(workspace().dataset.left).toBe("hidden");
    expect(screen.queryByRole("separator", { name: "Szerokość panelu warstw" })).toBeNull();
    fireEvent.click(viewSwitch("Pokaż panel warstw"));
    expect(layersAside()).not.toHaveAttribute("hidden");
    fireEvent.click(viewSwitch("Ukryj panel inspektora"));
    expect(inspectorAside()).toHaveAttribute("hidden");
    expect(workspace().dataset.right).toBe("hidden");
    expect(getLayoutSnapshot().rightCollapsed).toBe(true);
    fireEvent.click(viewSwitch("Pokaż panel inspektora"));
    expect(inspectorAside()).not.toHaveAttribute("hidden");
    // The way back stands at the edge of the canvas too, where the panel was.
    fireEvent.click(viewSwitch("Ukryj panel inspektora"));
    const back = document.querySelector<HTMLElement>(".lh-panel-back")!;
    expect(back).toHaveAccessibleName("Pokaż panel inspektora");
    fireEvent.click(back);
    expect(inspectorAside()).not.toHaveAttribute("hidden");
    expect(document.querySelector(".lh-panel-back")).toBeNull();
  });

  it("Focus mode hides both panels and extra chrome, keeps an exit control, and Escape leaves it", () => {
    const { Harness } = setup();
    const { container } = render(<Harness />);
    fireEvent.click(viewSwitch("Tryb skupienia"));
    expect(container.querySelector(".lh-design--focus")).toBeTruthy();
    expect(document.documentElement.dataset.lhFocus).toBe("true");
    expect(layersAside()).toHaveAttribute("hidden");
    expect(inspectorAside()).toHaveAttribute("hidden");
    screen.getByRole("button", { name: "Wyjdź z trybu skupienia" });
    expect(viewSwitch("Tryb skupienia")).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(container.querySelector(".lh-design--focus")).toBeNull();
    expect(document.documentElement.dataset.lhFocus).toBeUndefined();
    expect(layersAside()).not.toHaveAttribute("hidden");
    // Exit button works too.
    fireEvent.click(viewSwitch("Tryb skupienia"));
    fireEvent.click(screen.getByRole("button", { name: "Wyjdź z trybu skupienia" }));
    expect(container.querySelector(".lh-design--focus")).toBeNull();
  });

  it("leaving Focus restores the panel layout and the selection (X.13)", () => {
    const { Harness } = setup();
    render(<Harness />);
    const textItem = screen.getAllByRole("treeitem").find((item) => /text|tekst/i.test(item.getAttribute("aria-label") ?? ""))!;
    fireEvent.click(textItem);
    const selectedLabels = () =>
      within(layersAside()).getAllByRole("treeitem", { hidden: true })
        .filter((item) => item.getAttribute("aria-selected") === "true")
        .map((item) => item.getAttribute("aria-label"));
    const before = selectedLabels();
    expect(before).toHaveLength(1);
    fireEvent.click(viewSwitch("Ukryj panel warstw"));
    const layout = getLayoutSnapshot();
    for (const leave of [
      () => fireEvent.keyDown(window, { key: "Escape" }),
      () => fireEvent.click(screen.getByRole("button", { name: "Wyjdź z trybu skupienia" })),
    ]) {
      fireEvent.click(viewSwitch("Tryb skupienia"));
      expect(inspectorAside()).toHaveAttribute("hidden");
      leave();
      expect(layersAside()).toHaveAttribute("hidden");
      expect(inspectorAside()).not.toHaveAttribute("hidden");
      expect(getLayoutSnapshot()).toEqual(layout);
      expect(selectedLabels()).toEqual(before);
    }
  });

  it("Escape reaches other consumers first: inspector draft, prior preventDefault, open dialog", () => {
    const { Harness } = setup();
    const { container } = render(<Harness />);
    // Select a text layer so the inspector exposes a draft textarea.
    const textItem = screen.getAllByRole("treeitem").find((item) => /text|tekst/i.test(item.getAttribute("aria-label") ?? ""));
    expect(textItem).toBeTruthy();
    fireEvent.click(textItem!);
    const textarea = within(inspectorAside()).getAllByRole("textbox").find((el) => el.tagName === "TEXTAREA") as
      | HTMLTextAreaElement
      | undefined;
    expect(textarea).toBeTruthy();
    fireEvent.click(viewSwitch("Tryb skupienia"));
    expect(container.querySelector(".lh-design--focus")).toBeTruthy();
    const original = textarea!.value;
    fireEvent.change(textarea!, { target: { value: `${original} szkic` } });
    // 1) draft Esc is consumed by the inspector; Focus stays.
    fireEvent.keyDown(textarea!, { key: "Escape" });
    expect(textarea!.value).toBe(original);
    expect(container.querySelector(".lh-design--focus")).toBeTruthy();
    // 2) another consumer already handled it.
    const consumer = (event: KeyboardEvent) => event.preventDefault();
    window.addEventListener("keydown", consumer, true);
    fireEvent.keyDown(document.body, { key: "Escape" });
    window.removeEventListener("keydown", consumer, true);
    expect(container.querySelector(".lh-design--focus")).toBeTruthy();
    // 3) an open modal dialog wins.
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(container.querySelector(".lh-design--focus")).toBeTruthy();
    dialog.remove();
    // 4) nothing else active: Focus exits.
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(container.querySelector(".lh-design--focus")).toBeNull();
  });

  it("restore default layout resets widths, collapse and Focus", () => {
    const { Harness } = setup();
    render(<Harness />);
    const reset = () => viewSwitch("Przywróć domyślny układ paneli");
    // With the default layout there is nothing to restore, and the button says so.
    expect(reset()).toHaveAttribute("aria-disabled", "true");
    fireEvent.keyDown(leftSep(), { key: "End" });
    fireEvent.click(viewSwitch("Ukryj panel inspektora"));
    fireEvent.click(viewSwitch("Tryb skupienia"));
    expect(reset()).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(reset());
    expect(reset()).toHaveAttribute("aria-disabled", "true");
    expect(getLayoutSnapshot()).toEqual(DEFAULT_LAYOUT);
    expect(leftSep()).toHaveAttribute("aria-valuenow", "228");
    expect(inspectorAside()).not.toHaveAttribute("hidden");
  });

  it("persists across remount; corrupt or throwing storage falls back to defaults without crashing", () => {
    const first = setup();
    const view = render(<first.Harness />);
    fireEvent.keyDown(leftSep(), { key: "End" });
    fireEvent.click(viewSwitch("Ukryj panel inspektora"));
    view.unmount();
    resetLayoutCacheForTests();
    const second = setup();
    render(<second.Harness />);
    expect(leftSep()).toHaveAttribute("aria-valuenow", "360");
    expect(inspectorAside()).toHaveAttribute("hidden");
    cleanup();

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: "light", layout: { leftWidth: "x", focus: 3 } }));
    resetLayoutCacheForTests();
    const third = setup();
    render(<third.Harness />);
    expect(leftSep()).toHaveAttribute("aria-valuenow", "228");
    cleanup();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    resetLayoutCacheForTests();
    const fourth = setup();
    render(<fourth.Harness />);
    expect(leftSep()).toHaveAttribute("aria-valuenow", "228");
    fireEvent.keyDown(leftSep(), { key: "End" });
    expect(leftSep()).toHaveAttribute("aria-valuenow", "360");
    vi.restoreAllMocks();
  });

  it("layout actions never change the document revision or enter history", () => {
    const { Harness, store, commands } = setup();
    const revision = store.getRevision();
    render(<Harness />);
    fireEvent.keyDown(leftSep(), { key: "End" });
    fireEvent.click(viewSwitch("Ukryj panel warstw"));
    fireEvent.click(viewSwitch("Tryb skupienia"));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(viewSwitch("Przywróć domyślny układ paneli"));
    expect(store.getRevision()).toBe(revision);
    expect(commands).not.toHaveBeenCalled();
  });

  it("registry commands and Mod shortcuts drive the layout without key conflicts", () => {
    const { Harness } = setup();
    const { container } = render(<Harness />);
    const ev = (init: KeyboardEventInit) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));
    ev({ key: "1", code: "Digit1", ctrlKey: true, altKey: true });
    expect(layersAside()).toHaveAttribute("hidden");
    ev({ key: "2", code: "Digit2", ctrlKey: true, altKey: true });
    expect(inspectorAside()).toHaveAttribute("hidden");
    ev({ key: "\\", code: "Backslash", ctrlKey: true });
    expect(container.querySelector(".lh-design--focus")).toBeTruthy();
    ev({ key: "\\", code: "Backslash", ctrlKey: true });
    expect(container.querySelector(".lh-design--focus")).toBeNull();
    expect(matchEditorShortcut({ key: "¡", code: "Digit1", ctrlKey: false, metaKey: true, shiftKey: false, altKey: true })).toBe("Mod+Alt+1");

    const noop = () => undefined;
    const list = buildEditorCommands(
      { canEdit: true, canUndo: true, canRedo: true, dirty: true, saving: false, selectionCount: 1, canvasReady: true, tool: "select" },
      {
        setTool: noop, undo: noop, redo: noop, save: noop, openHistory: noop, openPalette: noop, deleteSelection: noop,
        zoomIn: noop, zoomOut: noop, fitPage: noop, fitSelection: noop, focusLayers: noop, focusInspector: noop,
        copy: noop, paste: noop, pasteInPlace: noop, copyStyle: noop, pasteStyle: noop, group: noop, ungroup: noop,
        toggleLeftPanel: noop, toggleRightPanel: noop, toggleFocus: noop, resetLayout: noop,
      },
    );
    for (const id of ["toggle-left-panel", "toggle-right-panel", "toggle-focus", "reset-layout"]) {
      expect(list.find((c) => c.id === id)).toBeTruthy();
    }
    expect(list.filter((c) => c.shortcutConflict)).toEqual([]);
    expect(annotateShortcutConflicts(list).some((c) => c.shortcutConflict)).toBe(false);
    // Without actions the commands are omitted (read-only surfaces).
    expect(
      buildEditorCommands(
        { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 0, canvasReady: true, tool: "select" },
        { setTool: noop, undo: noop, redo: noop, save: noop, openHistory: noop, openPalette: noop, deleteSelection: noop, zoomIn: noop, zoomOut: noop, fitPage: noop, fitSelection: noop, focusLayers: noop, focusInspector: noop },
      ).some((c) => c.id === "toggle-focus"),
    ).toBe(false);
  });
});
