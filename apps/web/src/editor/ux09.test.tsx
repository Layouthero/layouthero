import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, type Document } from "@layouthero/core";
import type { RustRenderer, RendererScene } from "@layouthero/renderer";
import { EditorChrome } from "./EditorChrome.tsx";
import { KeymapSettings } from "./KeymapSettings.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { ariaShortcut, buildEditorCommands, checkRebind, formatShortcut, KEYMAP_ENTRIES, labelWithBinding, normalizeQuery, type EditorCommand } from "./commands.ts";
import { createKeyDispatcher } from "./keyDispatch.ts";
import { eventToCombo, reservedKind, sanitizeKeymap } from "./keymap.ts";
import { CanvasViewport, type CanvasActions } from "../canvas/CanvasViewport.tsx";
import { Design } from "../routes/Design.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import type { CanvasBatch, CanvasTool } from "../canvas/types.ts";
import {
  PREFERENCES_STORAGE_KEY,
  getKeymapSnapshot,
  resetPreferencesCacheForTests,
  setKeymap,
} from "../preferences.ts";

function resetStore() {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
}

beforeEach(resetStore);
afterEach(() => {
  cleanup();
  resetStore();
});

type Mocked = { [K in keyof CanvasActions]: ReturnType<typeof vi.fn> };

function mockActions(): Mocked {
  return {
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    fitPage: vi.fn(),
    fitSelection: vi.fn(),
    deleteSelection: vi.fn(),
    groupSelection: vi.fn(),
    ungroupSelection: vi.fn(),
    duplicate: vi.fn(),
    nudge: vi.fn(),
    toggleOutline: vi.fn(),
    togglePixelSnap: vi.fn(),
    setPreviewWidth: vi.fn(),
    focus: vi.fn(),
  };
}

/** Editor chrome with NO focused canvas: keys go to document.body / other elements. */
function mountChrome(options: { canEdit?: boolean; selectionCount?: number } = {}) {
  const actions = mockActions();
  const onTool = vi.fn<(tool: CanvasTool) => void>();
  const ref = { current: actions as unknown as CanvasActions };
  const view = render(
    <EditorChrome
      editor={null}
      canEdit={options.canEdit ?? true}
      selectionCount={options.selectionCount ?? 2}
      canvasReady
      tool="select"
      onTool={onTool}
      canvasActions={ref}
    />,
  );
  return { actions, onTool, ...view };
}

const press = (target: Element | Window, init: KeyboardEventInit) => fireEvent.keyDown(target, init);

describe("UX09 registry dispatch without canvas focus", () => {
  it.each([
    ["V", { key: "v" }, "select"],
    ["F", { key: "f" }, "frame"],
    ["R", { key: "r" }, "rect"],
    ["O", { key: "o" }, "ellipse"],
    ["L", { key: "l" }, "line"],
    ["T", { key: "t" }, "text"],
    ["H", { key: "h" }, "hand"],
  ] as const)("tool key %s selects the tool from document.body", (_name, init, tool) => {
    const { onTool } = mountChrome();
    press(document.body, init);
    expect(onTool).toHaveBeenCalledWith(tool);
  });

  it.each([
    ["Mod+D duplicate", { key: "d", ctrlKey: true }, "duplicate", []],
    ["Delete", { key: "Delete" }, "deleteSelection", []],
    ["Backspace", { key: "Backspace" }, "deleteSelection", []],
    ["Shift+O outline", { key: "O", shiftKey: true }, "toggleOutline", []],
    ["Shift+P pixel snap", { key: "P", shiftKey: true }, "togglePixelSnap", []],
    ["1 width", { key: "1" }, "setPreviewWidth", [320]],
    ["2 width", { key: "2" }, "setPreviewWidth", [390]],
    ["3 width", { key: "3" }, "setPreviewWidth", [768]],
    ["4 width", { key: "4" }, "setPreviewWidth", [1440]],
    ["+ zoom in", { key: "+", shiftKey: true }, "zoomIn", []],
    ["= zoom in", { key: "=" }, "zoomIn", []],
    ["- zoom out", { key: "-" }, "zoomOut", []],
    ["Shift+1 fit page", { key: "!", code: "Digit1", shiftKey: true }, "fitPage", []],
    ["Shift+2 fit selection", { key: "@", code: "Digit2", shiftKey: true }, "fitSelection", []],
    ["ArrowLeft nudge", { key: "ArrowLeft" }, "nudge", [-1, 0]],
    ["ArrowRight nudge", { key: "ArrowRight" }, "nudge", [1, 0]],
    ["ArrowUp nudge", { key: "ArrowUp" }, "nudge", [0, -1]],
    ["ArrowDown nudge", { key: "ArrowDown" }, "nudge", [0, 1]],
    ["Shift+ArrowRight x10", { key: "ArrowRight", shiftKey: true }, "nudge", [10, 0]],
    ["Shift+ArrowUp x10", { key: "ArrowUp", shiftKey: true }, "nudge", [0, -10]],
  ] as const)("%s runs the registry command", (_name, init, action, args) => {
    // The digits are the opacity of a selection (A110); with nothing selected they choose the preview width.
    const { actions } = mountChrome(action === "setPreviewWidth" ? { selectionCount: 0 } : {});
    press(document.body, init);
    expect(actions[action]).toHaveBeenCalledTimes(1);
    expect(actions[action]).toHaveBeenCalledWith(...args);
  });

  it("P picks the Pen tool and nothing else (D64): it does not toggle pixel snap", () => {
    const { actions, onTool } = mountChrome();
    press(document.body, { key: "p" });
    expect(onTool).toHaveBeenCalledTimes(1);
    expect(onTool).toHaveBeenCalledWith("pen");
    press(document.body, { key: "P", shiftKey: false });
    expect(onTool).toHaveBeenCalledTimes(2);
    expect(actions.togglePixelSnap).not.toHaveBeenCalled();
    expect(KEYMAP_ENTRIES.filter((entry) => entry.defaultShortcut === "P").map((entry) => entry.id)).toEqual(["pen"]);
  });

  it("no other command may take bare P, but Pen may be rebound back to it", () => {
    const entries = KEYMAP_ENTRIES.map((entry) => ({ id: entry.id, shortcut: entry.defaultShortcut }));
    expect(checkRebind("rect", "P", entries)).toMatchObject({ ok: false, reason: "reserved", kind: "pen" });
    expect(checkRebind("pen", "P", entries)).toEqual({ ok: true });
  });
});

describe("UX09 context precedence", () => {
  it("ignores keys in text fields, IME composition and dialogs", () => {
    const { actions, onTool } = mountChrome();
    const input = document.createElement("input");
    document.body.appendChild(input);
    press(input, { key: "v" });
    press(input, { key: "d", ctrlKey: true });
    press(input, { key: "ArrowRight" });
    const area = document.createElement("textarea");
    document.body.appendChild(area);
    press(area, { key: "Delete" });
    press(document.body, { key: "v", isComposing: true });
    press(document.body, { key: "Process", keyCode: 229 });
    press(document.body, { key: "d", ctrlKey: true, isComposing: true });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    const inside = document.createElement("button");
    dialog.appendChild(inside);
    document.body.appendChild(dialog);
    press(inside, { key: "v" });
    // Even focus outside, an open modal keeps the keyboard.
    press(document.body, { key: "Delete" });
    press(document.body, { key: "d", ctrlKey: true });
    expect(onTool).not.toHaveBeenCalled();
    for (const fn of Object.values(actions)) expect(fn).not.toHaveBeenCalled();
    dialog.remove();
    press(document.body, { key: "v" });
    expect(onTool).toHaveBeenCalledWith("select");
  });

  it("a list, a box, a slider and the colour picker keep bare keys, and let the editor's commands through", () => {
    const { actions, onTool } = mountChrome();
    const popover = document.createElement("div");
    popover.setAttribute("role", "dialog");
    popover.setAttribute("data-editor-popover", "");
    const swatch = document.createElement("button");
    popover.appendChild(swatch);
    const controls: HTMLElement[] = [document.createElement("select"), popover];
    for (const type of ["checkbox", "range", "color"]) controls.push(Object.assign(document.createElement("input"), { type }));
    for (const control of controls) {
      document.body.appendChild(control);
      const target = control === popover ? swatch : control;
      actions.duplicate.mockClear();
      press(target, { key: "v" });
      press(target, { key: "Delete" });
      expect(onTool).not.toHaveBeenCalled();
      expect(actions.deleteSelection).not.toHaveBeenCalled();
      press(target, { key: "d", ctrlKey: true });
      expect(actions.duplicate).toHaveBeenCalledTimes(1);
      control.remove();
    }
  });

  describe("fields and the commands of the document", () => {
    const run = { undo: vi.fn(), redo: vi.fn(), save: vi.fn() };
    const command = (id: keyof typeof run, shortcut: string) => ({ id, shortcut, available: true, run: run[id] }) as unknown as EditorCommand;
    const dispatcher = createKeyDispatcher({
      getCommands: () => [command("undo", "Mod+Z"), command("redo", "Mod+Shift+Z"), command("save", "Mod+S")],
      applyNudge: vi.fn(),
      notify: vi.fn(),
    });
    const listen = (event: KeyboardEvent) => void dispatcher.onKeyDown(event);
    beforeEach(() => {
      Object.values(run).forEach((fn) => fn.mockClear());
      window.addEventListener("keydown", listen);
    });
    afterEach(() => window.removeEventListener("keydown", listen));

    it("undo in a field takes back the letters while something is typed, else the last edit", () => {
      render(<NumberField id="width" label="Szerokość" value={10} onCommit={() => true} />);
      const field = screen.getByRole("spinbutton", { name: "Szerokość" });
      field.focus();
      press(field, { key: "z", metaKey: true });
      press(field, { key: "Z", metaKey: true, shiftKey: true });
      expect([run.undo.mock.calls.length, run.redo.mock.calls.length]).toEqual([1, 1]);
      fireEvent.change(field, { target: { value: "120" } });
      press(field, { key: "z", metaKey: true });
      expect(run.undo).toHaveBeenCalledTimes(1);
      press(field, { key: "c", metaKey: true });
    });

    it("save in a field stores what is typed, saves once, and leaves the field in focus", async () => {
      const order: string[] = [];
      run.save.mockImplementation(() => void order.push("save"));
      render(<NumberField id="width" label="Szerokość" value={10} onCommit={(value) => void order.push(`width ${value}`)} />);
      const field = screen.getByRole("spinbutton", { name: "Szerokość" });
      field.focus();
      fireEvent.change(field, { target: { value: "120" } });
      expect(press(field, { key: "s", metaKey: true })).toBe(false);
      await waitFor(() => expect(order).toEqual(["width 120", "save"]));
      expect(document.activeElement).toBe(field);
    });
  });

  it("layer tree keeps its own L/H/arrow keys but passes registry-only keys", () => {
    const { actions, onTool } = mountChrome();
    const tree = document.createElement("div");
    tree.setAttribute("role", "tree");
    tree.tabIndex = 0;
    document.body.appendChild(tree);
    press(tree, { key: "h" });
    press(tree, { key: "ArrowDown" });
    press(tree, { key: "ArrowRight", shiftKey: true });
    expect(onTool).not.toHaveBeenCalled();
    expect(actions.nudge).not.toHaveBeenCalled();
    press(tree, { key: "Delete" });
    expect(actions.deleteSelection).toHaveBeenCalledTimes(1);
    tree.remove();
  });

  it("read-only view blocks mutating commands, no selection blocks selection commands", () => {
    const readOnly = mountChrome({ canEdit: false });
    for (const init of [
      { key: "v" },
      { key: "d", ctrlKey: true },
      { key: "Delete" },
      { key: "ArrowRight" },
    ] as KeyboardEventInit[]) {
      press(document.body, init);
    }
    expect(readOnly.onTool).not.toHaveBeenCalled();
    expect(readOnly.actions.duplicate).not.toHaveBeenCalled();
    expect(readOnly.actions.deleteSelection).not.toHaveBeenCalled();
    expect(readOnly.actions.nudge).not.toHaveBeenCalled();
    // View-only commands still work in a read-only view.
    press(document.body, { key: "-" });
    expect(readOnly.actions.zoomOut).toHaveBeenCalledTimes(1);
    readOnly.unmount();

    const none = mountChrome({ selectionCount: 0 });
    press(document.body, { key: "Delete" });
    press(document.body, { key: "ArrowLeft" });
    expect(none.actions.deleteSelection).not.toHaveBeenCalled();
    expect(none.actions.nudge).not.toHaveBeenCalled();
  });
});

describe("UX09 key-repeat", () => {
  it("does not double-dispatch non-repeatable commands; zoom may repeat", () => {
    const { actions, onTool } = mountChrome();
    press(document.body, { key: "d", ctrlKey: true });
    press(document.body, { key: "d", ctrlKey: true, repeat: true });
    press(document.body, { key: "d", ctrlKey: true, repeat: true });
    expect(actions.duplicate).toHaveBeenCalledTimes(1);
    press(document.body, { key: "Delete" });
    press(document.body, { key: "Delete", repeat: true });
    expect(actions.deleteSelection).toHaveBeenCalledTimes(1);
    press(document.body, { key: "r" });
    press(document.body, { key: "r", repeat: true });
    expect(onTool).toHaveBeenCalledTimes(1);
    press(document.body, { key: "=" });
    press(document.body, { key: "=", repeat: true });
    expect(actions.zoomIn).toHaveBeenCalledTimes(2);
  });

  it("applies the repeats of a held nudge together on keyup, as the rest of its press", () => {
    const { actions } = mountChrome();
    press(document.body, { key: "ArrowRight" });
    expect(actions.nudge).toHaveBeenCalledTimes(1);
    expect(actions.nudge).toHaveBeenLastCalledWith(1, 0);
    for (let i = 0; i < 4; i += 1) press(document.body, { key: "ArrowRight", repeat: true });
    expect(actions.nudge).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(document.body, { key: "ArrowRight" });
    expect(actions.nudge).toHaveBeenCalledTimes(2);
    expect(actions.nudge).toHaveBeenLastCalledWith(4, 0, true);
    fireEvent.keyUp(document.body, { key: "ArrowRight" });
    expect(actions.nudge).toHaveBeenCalledTimes(2);
  });

  it("flushes a pending nudge when the window loses focus", () => {
    const { actions } = mountChrome();
    press(document.body, { key: "ArrowDown", shiftKey: true });
    press(document.body, { key: "ArrowDown", shiftKey: true, repeat: true });
    fireEvent.blur(window);
    expect(actions.nudge).toHaveBeenLastCalledWith(0, 10, true);
    expect(actions.nudge).toHaveBeenCalledTimes(2);
  });
});

describe("UX09 viewport nudge and pixel snap (standalone fallback uses the same registry)", () => {
  const fixturePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
  );
  async function missingWasm(): Promise<never> {
    throw new Error("Rust renderer WASM is unavailable (test)");
  }
  function mountViewport(selection: string[]) {
    const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
    // The layers stand on their own X and Y: one held by an auto layout does not move with the arrows.
    for (const node of document.manifest.pages[0]!.nodes) node.layout = { kind: "none" };
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [tool, setTool] = React.useState<CanvasTool>("select");
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool={tool}
          onToolChange={setTool}
          selection={selection}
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
    render(<Harness />);
    return { store, commands, view: screen.getByRole("application", { name: "Płótno projektu" }) };
  }

  it("nudges a multi-selection as ONE transaction per keypress and coalesces repeats", () => {
    const { store, commands, view } = mountViewport(["card", "orbit", "turned"]);
    const before = store.getRevision();
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(commands).toHaveBeenCalledTimes(1);
    const batch = commands.mock.calls[0]![0];
    expect(batch.operations).toHaveLength(3);
    expect(batch.operations.every((op) => op.kind === "UpdateNode")).toBe(true);
    expect(store.getRevision()).toBe(before + 1);
    const page = store.getDocument().manifest.pages[0]!;
    expect(["card", "orbit", "turned"].map((id) => page.nodes.find((n) => n.id.value === id)!.geometry.x)).toEqual([1, 1, 1]);

    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(view, { key: "ArrowRight", shiftKey: true, repeat: true });
    expect(commands).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(view, { key: "ArrowRight", shiftKey: true });
    expect(commands).toHaveBeenCalledTimes(2);
    expect(commands.mock.calls[1]![0].operations).toHaveLength(3);
    expect(store.getRevision()).toBe(before + 2);
    const after = store.getDocument().manifest.pages[0]!;
    expect(after.nodes.find((n) => n.id.value === "card")!.geometry.x).toBe(51);
  });

  it("does not nudge layers its parent puts in place, and coalesces repeats into nothing", () => {
    // The fixture's layers sit in a column frame: the parent puts them in place, so an arrow
    // writes no x and y nobody sees (V5-W02, 0.5.0). A mixed selection moves only the rest.
    const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
    const store = new DocumentStore({ document });
    const commands = vi.fn((batch: CanvasBatch) => applyCanvasCommand(store, batch));
    const pageId = store.getDocument().manifest.pages[0]!.id.value;
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      const [tool, setTool] = React.useState<CanvasTool>("select");
      return (
        <CanvasViewport
          document={doc}
          pageId={pageId}
          tool={tool}
          onToolChange={setTool}
          selection={["card", "orbit", "turned"]}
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
    render(<Harness />);
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    const before = store.getRevision();
    const xs = () => store.getDocument().manifest.pages[0]!.nodes.filter((n) => ["card", "orbit", "turned"].includes(n.id.value)).map((n) => n.geometry.x);
    const initial = xs();
    fireEvent.keyDown(view, { key: "ArrowRight" });
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(before);
    expect(xs()).toEqual(initial);

    for (let i = 0; i < 5; i += 1) fireEvent.keyDown(view, { key: "ArrowRight", shiftKey: true, repeat: true });
    fireEvent.keyUp(view, { key: "ArrowRight", shiftKey: true });
    expect(commands).not.toHaveBeenCalled();
    expect(store.getRevision()).toBe(before);
    expect(xs()).toEqual(initial);
  });

  it("P no longer toggles pixel snap; Shift+P does", () => {
    mountViewport(["card"]);
    const view = screen.getByRole("application", { name: "Płótno projektu" });
    const button = () => screen.getByRole("button", { name: /Przyciąganie do pikseli/ });
    const initial = button().getAttribute("aria-pressed");
    fireEvent.keyDown(view, { key: "p" });
    expect(button().getAttribute("aria-pressed")).toBe(initial);
    fireEvent.keyDown(view, { key: "P", shiftKey: true });
    expect(button().getAttribute("aria-pressed")).not.toBe(initial);
    expect(button().getAttribute("title")).toContain("Shift+P");
  });
});

describe("UX09 Design route dispatch (editor focused, canvas not)", () => {
  function fakeRenderer(): RustRenderer {
    const sceneFor = (doc: Document, width: number, height: number): RendererScene => ({
      revision: doc.manifest.revision,
      width,
      height,
      layoutContentHash: `ux09-${width}`,
      nodes: [],
      diagnostics: [],
      png: new Uint8Array(0),
      rgba: new Uint8Array(width * height * 4),
    });
    return {
      project: sceneFor,
      projectWire: (_w, width, height) => sceneFor(instantiateStarterKit("kit-saas"), width, height),
      projectShapes: sceneFor,
      projectShapesWire: (_w, width, height) => sceneFor(instantiateStarterKit("kit-saas"), width, height),
      hitTest: () => null,
      dispose: () => {},
    };
  }

  it("changes tool and preview width from document.body", async () => {
    const initial = instantiateStarterKit("kit-saas", "UX09");
    const pageId = initial.manifest.pages[0]!.id.value;
    const store = new DocumentStore({ document: initial });
    function Harness() {
      const [document, setDocument] = React.useState(store.getDocument());
      return (
        <Design
          document={document}
          pageId={pageId}
          loadRenderer={async () => fakeRenderer()}
          onPreview={(batch) => previewCanvasCommand(store, batch)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }
    render(<Harness />);
    await screen.findByRole("application", { name: "Płótno projektu" });
    await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
    (document.activeElement as HTMLElement | null)?.blur();
    press(document.body, { key: "r" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Prostokąt (R)" })).toHaveAttribute("aria-pressed", "true"));
    press(document.body, { key: "2" });
    await waitFor(() => expect(screen.getByRole("button", { name: "390", exact: true })).toHaveAttribute("aria-pressed", "true"));
  });
});

describe("UX09 keymap model", () => {
  it("normalises events to combos", () => {
    const base = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    expect(eventToCombo({ ...base, key: "v" })).toBe("V");
    expect(eventToCombo({ ...base, key: "d", metaKey: true })).toBe("Mod+D");
    expect(eventToCombo({ ...base, key: "Z", ctrlKey: true, shiftKey: true })).toBe("Mod+Shift+Z");
    expect(eventToCombo({ ...base, key: "+", shiftKey: true })).toBe("+");
    expect(eventToCombo({ ...base, key: "Backspace" })).toBe("Delete");
    expect(eventToCombo({ ...base, key: "!", code: "Digit1", shiftKey: true })).toBe("Shift+1");
    expect(eventToCombo({ ...base, key: "å", code: "KeyA", altKey: true })).toBe("Alt+A");
    expect(eventToCombo({ ...base, key: "Shift", shiftKey: true })).toBeNull();
  });

  it("knows a letter with Alt on a Mac, where the key gives a sign", () => {
    const pressed = (key: string, code: string, over: Partial<Parameters<typeof eventToCombo>[0]> = {}) =>
      eventToCombo({ key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: true, ...over });
    expect(pressed("˙", "KeyH")).toBe("Alt+H");
    expect(pressed("∑", "KeyW")).toBe("Alt+W");
    expect(pressed("√", "KeyV")).toBe("Alt+V");
    expect(pressed("©", "KeyG", { metaKey: true })).toBe("Mod+Alt+G");
    expect(pressed("◊", "KeyV", { metaKey: true, shiftKey: true })).toBe("Mod+Alt+Shift+V");
  });

  it("refuses reserved browser, accessibility and Pen combos", () => {
    for (const combo of ["Mod+W", "Mod+T", "Mod+N", "Mod+Q", "Mod+L", "F5", "Mod+R"]) {
      expect(reservedKind(combo)).toBe("browser");
    }
    expect(reservedKind("P")).toBe("pen");
    expect(reservedKind("Escape")).toBe("accessibility");
    expect(reservedKind("Mod+D")).toBeNull();
    expect(sanitizeKeymap({ profile: "custom", overrides: { duplicate: "Mod+W", select: "Mod+J", x: 5 } })).toEqual({
      profile: "custom",
      overrides: { select: "Mod+J" },
    });
  });

  it("detects duplicate bindings through annotateShortcutConflicts and refuses", () => {
    const entries = KEYMAP_ENTRIES.map((entry) => ({ id: entry.id, shortcut: entry.defaultShortcut }));
    expect(checkRebind("duplicate", "V", entries)).toEqual({ ok: false, reason: "conflict", otherIds: ["select"] });
    expect(checkRebind("duplicate", "Mod+J", entries)).toEqual({ ok: true });
    expect(checkRebind("duplicate", "Mod+W", entries)).toMatchObject({ ok: false, reason: "reserved" });
  });

  it("every default binding is unique and formats with the active label", () => {
    const seen = new Map<string, string>();
    for (const entry of KEYMAP_ENTRIES) {
      if (!entry.defaultShortcut) continue;
      expect(seen.get(entry.defaultShortcut), `${entry.id} vs ${seen.get(entry.defaultShortcut)}`).toBeUndefined();
      seen.set(entry.defaultShortcut, entry.id);
    }
    expect(labelWithBinding("Ramka (F)", "Mod+J", "Linux")).toBe("Ramka (Ctrl+J)");
    expect(labelWithBinding("Ramka (F)", "Mod+J", "MacIntel")).toBe("Ramka (⌘J)");
    expect(["Mod+Shift+Z", "Mod+Alt+1", "Shift+ArrowUp", "Mod++", "+", "Delete", "F"].map((combo) => formatShortcut(combo, "MacIntel"))).toEqual(["⇧⌘Z", "⌥⌘1", "⇧↑", "⌘+", "+", "⌫", "F"]);
    expect(["Mod+Shift+Z", "Shift+ArrowUp", "Mod++", "Delete"].map((combo) => formatShortcut(combo, "Linux"))).toEqual(["Ctrl+Shift+Z", "Shift+↑", "Ctrl++", "Delete"]);
    expect([ariaShortcut("Mod+Shift+Z", "MacIntel"), ariaShortcut("Mod+Shift+Z", "Linux")]).toEqual(["Meta+Shift+Z", "Control+Shift+Z"]);
    expect(["⇧⌘Z", "⌘+Z", "Ctrl+Z", "cmd+z"].map(normalizeQuery)).toEqual(["shift+mod+z", "mod+z", "mod+z", "mod+z"]);
    expect(labelWithBinding("Ramka (F)", null)).toBe("Ramka");
  });
});

describe("UX09 custom keymap: persistence, dispatch, palette", () => {
  it("persists across reload and drives dispatch", () => {
    setKeymap({ profile: "custom", overrides: { duplicate: "Mod+J" } });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).keymap).toEqual({
      profile: "custom",
      overrides: { duplicate: "Mod+J" },
    });
    resetPreferencesCacheForTests(); // simulate reload: next read comes from localStorage
    expect(getKeymapSnapshot()).toEqual({ profile: "custom", overrides: { duplicate: "Mod+J" } });
    const { actions } = mountChrome();
    press(document.body, { key: "d", ctrlKey: true });
    expect(actions.duplicate).not.toHaveBeenCalled();
    press(document.body, { key: "j", ctrlKey: true });
    expect(actions.duplicate).toHaveBeenCalledTimes(1);
  });

  it("palette shows the custom binding, toolbar label follows it", () => {
    setKeymap({ profile: "custom", overrides: { duplicate: "Mod+J", rect: "Mod+B" } });
    mountChrome();
    press(document.body, { key: "k", ctrlKey: true });
    const list = screen.getByRole("listbox", { name: "Polecenia" });
    const row = within(list).getByRole("option", { name: /Duplikuj zaznaczenie/ });
    expect(row.textContent).toContain("Ctrl+J");
    expect(row.textContent).not.toContain("Ctrl+D");
    const rect = within(list).getByRole("option", { name: /Prostokąt/ });
    expect(rect.textContent).toContain("Ctrl+B");
    expect(rect.textContent).not.toContain("(R)");
  });

  it("palette runs the same command the key runs", () => {
    const { actions } = mountChrome();
    press(document.body, { key: "k", ctrlKey: true });
    fireEvent.click(screen.getByRole("option", { name: /Duplikuj zaznaczenie/ }));
    expect(actions.duplicate).toHaveBeenCalledTimes(1);
  });

  it("dispatcher reports a duplicate binding instead of running either command", () => {
    const notify = vi.fn();
    const commands = buildEditorCommands(
      { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 1, canvasReady: true, tool: "select" },
      {
        setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(), save: vi.fn(), openHistory: vi.fn(), openPalette: vi.fn(),
        deleteSelection: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fitPage: vi.fn(), fitSelection: vi.fn(),
        focusLayers: vi.fn(), focusInspector: vi.fn(), duplicate: vi.fn(),
      },
      { profile: "custom", overrides: { duplicate: "V" } },
    );
    const dispatcher = createKeyDispatcher({ getCommands: () => commands, applyNudge: vi.fn(), notify });
    const event = new KeyboardEvent("keydown", { key: "v", cancelable: true });
    expect(dispatcher.onKeyDown(event)).toBe(true);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("przypisany więcej niż jednemu poleceniu"));
  });
});

describe("UX09 keymap settings UI", () => {
  const rebind = (name: string) => fireEvent.click(screen.getByRole("button", { name: `Zmień skrót: ${name}` }));

  it("rebinds by pressing a combo, persists it and shows Custom; reset one and reset all", () => {
    render(<KeymapSettings />);
    expect(screen.getByTestId("keymap-profile").textContent).toContain("Domyślny LayoutHero");
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+D");
    rebind("Duplikuj zaznaczenie");
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+J");
    expect(screen.getByTestId("keymap-profile").textContent).toContain("własne zmiany");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).keymap.overrides).toEqual({ duplicate: "Mod+J" });

    fireEvent.click(screen.getByRole("button", { name: "Przywróć domyślny skrót: Duplikuj zaznaczenie" }));
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+D");
    expect(screen.getByTestId("keymap-profile").textContent).toContain("Domyślny LayoutHero");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).keymap).toBeUndefined();

    rebind("Duplikuj zaznaczenie");
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    rebind("Rączka");
    fireEvent.keyDown(window, { key: "k", altKey: true });
    fireEvent.click(screen.getByRole("button", { name: "Przywróć wszystkie skróty" }));
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+D");
    expect(screen.getByTestId("keymap-binding-hand").textContent).toBe("H");
    expect(getKeymapSnapshot()).toEqual({ profile: "default", overrides: {} });
  });

  it("refuses a duplicate binding with a visible conflict and keeps both bindings", () => {
    render(<KeymapSettings />);
    rebind("Duplikuj zaznaczenie");
    fireEvent.keyDown(window, { key: "v" });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("jest już przypisany do „Wybierz”");
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+D");
    expect(screen.getByTestId("keymap-binding-select").textContent).toBe("V");
    expect(getKeymapSnapshot().profile).toBe("default");
  });

  it.each([
    [{ key: "w", ctrlKey: true }, "zarezerwowany przez przeglądarkę"],
    [{ key: "t", ctrlKey: true }, "zarezerwowany przez przeglądarkę"],
    [{ key: "n", metaKey: true }, "zarezerwowany przez przeglądarkę"],
    [{ key: "q", ctrlKey: true }, "zarezerwowany przez przeglądarkę"],
    [{ key: "l", ctrlKey: true }, "zarezerwowany przez przeglądarkę"],
    [{ key: "F5" }, "zarezerwowany przez przeglądarkę"],
    [{ key: "r", ctrlKey: true }, "zarezerwowany przez przeglądarkę"],
    [{ key: "p" }, "Pióro"],
  ] as const)("refuses reserved combo %j", (init, message) => {
    render(<KeymapSettings />);
    rebind("Duplikuj zaznaczenie");
    fireEvent.keyDown(window, init);
    expect(screen.getByRole("alert").textContent).toContain(message);
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+D");
  });

  it("Escape cancels capture without changes", () => {
    render(<KeymapSettings />);
    rebind("Duplikuj zaznaczenie");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText(/Naciśnij nową kombinację/)).toBeNull();
    expect(screen.getByTestId("keymap-binding-duplicate").textContent).toBe("Ctrl+D");
  });
});
