// Mod+S when the browser storage has nothing to save and the project is connected to a file.
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { EditorChrome } from "./EditorChrome.tsx";
import type { EditorSession } from "./useEditorSession.ts";
import type { DiskFileUiState } from "./diskFileActions.ts";

function press(diskState: DiskFileUiState, status: "clean" | "saving" = "clean") {
  const save = vi.fn();
  const editor = {
    storage: { dirty: false, status },
    history: [],
    namedPoints: [],
    compareRevision: () => null,
    canUndo: false,
    canRedo: false,
    conflict: null,
    notice: null,
    notify: () => {},
    save,
    diskState,
  } as unknown as EditorSession;
  render(<EditorChrome editor={editor} canEdit selectionCount={0} canvasReady tool="select" onTool={() => {}} canvasActions={{ current: null }} />);
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  return save;
}

describe("Mod+S with a connected file", () => {
  it.each(["saved", "notWritten", "notConnected"] as const)("reaches the file of a clean document (%s)", (kind) => {
    expect(press({ kind, fileName: "a.lhproj" })).toHaveBeenCalledOnce();
  });

  it("reaches the file while the browser is still saving", () => {
    expect(press({ kind: "notWritten", fileName: "a.lhproj" }, "saving")).toHaveBeenCalledOnce();
  });

  it("has nothing to do on a clean document without a file", () => {
    expect(press({ kind: "unconnected" })).not.toHaveBeenCalled();
    expect(press({ kind: "unsupported" })).not.toHaveBeenCalled();
  });
});

describe("Open file… where the browser cannot open a file in place", () => {
  it("is not offered as a command that does nothing", () => {
    const editor = { storage: null, history: [], namedPoints: [], compareRevision: () => null, notify: () => {}, openFile: () => {}, saveAs: () => {}, diskState: { kind: "unsupported" } } as unknown as EditorSession;
    render(<EditorChrome editor={editor} canEdit selectionCount={0} canvasReady tool="select" onTool={() => {}} canvasActions={{ current: null }} />);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("option", { name: /Otwórz plik|Open file/ })).toBeNull();
    expect(screen.getByRole("option", { name: /Zapisz jako|Save as/ })).toBeInTheDocument();
  });
});
