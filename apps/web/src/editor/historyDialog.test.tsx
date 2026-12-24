// OCENA2-16: the history says in short lines what going back does, and a message of a failure can be closed.
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import type { Document } from "@layouthero/core";
import { createBlankDocument } from "../storage/index.ts";
import { EditorChrome } from "./EditorChrome.tsx";
import { HistoryDialog } from "./HistoryDialog.tsx";
import type { RevisionComparison, SessionHistoryEntry } from "./history.ts";
import type { EditorSession } from "./useEditorSession.ts";

const blank = createBlankDocument({ title: "Historia" });
if (!blank.ok) throw new Error(blank.error.message);
const at = (revision: number): Document => ({ ...blank.value, manifest: { ...blank.value.manifest, revision } });
const entry = (revision: number, over: Partial<SessionHistoryEntry> = {}): SessionHistoryEntry => ({
  id: `rev-${revision}`, revision, kind: "edit", label: `Zmiana ${revision}`, at: "2026-12-22T09:00:00.000Z", name: null, nodeCount: revision, ...over,
});
const difference = (over: Partial<RevisionComparison>): RevisionComparison => ({
  currentRevision: 4, selectedRevision: 3, currentNodeCount: 4, selectedNodeCount: 3, onlyCurrent: [], onlySelected: [], changed: [], titleChanged: false, sameContent: false, summary: "", ...over,
});
const session = (over: Partial<EditorSession> = {}): EditorSession => ({
  storage: null, revision: 4, canUndo: true, canRedo: false, undoTarget: 3, historyUnavailable: false,
  history: [entry(2), entry(3), entry(4)],
  namedPoints: [{ id: "point-1", name: "Początek", revision: 1, document: at(1), createdAt: "2026-12-20T09:00:00.000Z" }, { id: "point-3", name: "Przed zmianą", revision: 3, document: at(3), createdAt: "2026-12-22T09:00:00.000Z" }],
  conflict: null, notice: null, restorable: [2, 3], documentAt: at, compareRevision: () => difference({}),
  apply: () => { throw new Error("not used"); },
  undo: () => {}, redo: () => {}, save: () => {}, notify: () => {}, restore: () => {}, nameCheckpoint: () => null, copyNamedPoint: async () => ({ ok: false, message: "" }),
  ...over,
});
const noEngine = () => Promise.reject(new Error("no engine here"));
const open = (over: Partial<EditorSession> = {}) => render(<HistoryDialog open editor={session(over)} onClose={() => {}} loadRenderer={noEngine} />);
const rows = () => within(screen.getByRole("list", { name: "Wersje" })).getAllByRole("button");

describe("OCENA2-16 the history", () => {
  it("shows the present first, ready to be named, with nothing to go back to", () => {
    open();
    expect(rows().map((row) => [row.getAttribute("aria-pressed"), row.getAttribute("aria-label")!.split(",")[0]])).toEqual([
      ["true", "Wersja 4: Zmiana 4"],
      ["false", "Wersja 3: Przed zmianą — Zmiana 3"],
      ["false", "Wersja 2: Zmiana 2"],
      ["false", "Wersja 1: Początek"],
    ]);
    expect(screen.getByLabelText("Nazwa punktu")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Przywróć zaznaczony punkt" })).toBeNull();
    expect(screen.queryByRole("status", { name: "Porównanie wersji" })).toBeNull();
  });

  it("says only what changes, and counts the names after the sixth", () => {
    const names = ["A", "B", "C", "D", "E", "F", "G", "H"];
    open({ compareRevision: () => difference({ onlyCurrent: names, changed: ["Tło"] }) });
    fireEvent.click(screen.getByRole("button", { name: /^Wersja 2:/ }));
    const lines = within(screen.getByRole("status", { name: "Porównanie wersji" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(lines).toEqual(["Znikną: A, B, C, D, E, F i jeszcze 2", "Zmienią się: Tło"]);
    expect(screen.queryByLabelText("Nazwa punktu")).toBeNull();
  });

  it("offers a copy of a named point, also of one that undo no longer reaches", () => {
    const restore = vi.fn();
    open({ restore });
    fireEvent.click(screen.getByRole("button", { name: "Nazwane: 2" }));
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Przed zmianą/ }));
    expect(screen.getByRole("button", { name: "Otwórz jako kopię projektu" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }));
    expect(restore).toHaveBeenCalledWith("rev-3");
    fireEvent.click(screen.getByRole("button", { name: /Początek/ }));
    expect(screen.getByRole("button", { name: "Otwórz jako kopię projektu" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Przywróć zaznaczony punkt" })).toBeDisabled();
    expect(screen.getByText("Tego stanu nie ma już w historii cofania. Możesz otworzyć jego kopię.")).toBeInTheDocument();
  });

  it("after going back shows the new present", () => {
    const view = open();
    fireEvent.click(screen.getByRole("button", { name: /^Wersja 2:/ }));
    screen.getByRole("button", { name: "Przywróć zaznaczony punkt" }).focus();
    view.rerender(<HistoryDialog open editor={session({ revision: 5, history: [entry(2), entry(3), entry(4), entry(5)] })} onClose={() => {}} loadRenderer={noEngine} />);
    expect(rows()[0]).toHaveAttribute("aria-pressed", "true");
    expect(rows()[0]).toHaveAccessibleName(/^Wersja 5:/);
    // The button that went back is gone; the keyboard goes on from the new present.
    expect(rows()[0]).toHaveFocus();
  });

  it("Escape closes the window also when nothing in it has the focus", () => {
    const onClose = vi.fn();
    render(<HistoryDialog open editor={session()} onClose={onClose} loadRenderer={noEngine} />);
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("OCENA2-16 the message at the bottom of the editor", () => {
  const chrome = (over: Partial<EditorSession>) =>
    render(<EditorChrome editor={session(over)} canEdit selectionCount={0} canvasReady tool="select" onTool={() => {}} canvasActions={React.createRef()} />);

  it("a failure can be closed", () => {
    const dismissNotice = vi.fn();
    chrome({ notice: "Import nie powiódł się.", noticeLevel: "error", dismissNotice });
    expect(screen.getByRole("alert")).toHaveTextContent(/^Import nie powiódł się\.$/);
    fireEvent.click(screen.getByRole("button", { name: "Zamknij komunikat" }));
    expect(dismissNotice).toHaveBeenCalledTimes(1);
  });

  it("a fact leaves by itself and has no button", () => {
    chrome({ notice: "Cofnięto.", dismissNotice: () => {} });
    expect(screen.getByRole("status")).toHaveTextContent("Cofnięto.");
    expect(screen.queryByRole("button", { name: "Zamknij komunikat" })).toBeNull();
  });
});
