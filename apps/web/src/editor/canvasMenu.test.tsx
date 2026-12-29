// P2-B-02: the menu of the canvas is made of the commands of the registry.
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { CanvasMenu, canvasMenuItems, type OpenCanvasMenu } from "./CanvasMenu.tsx";
import { buildEditorCommands, type EditorCommandActions } from "./commands.ts";

const commandsFor = (selected: number, over: Partial<EditorCommandActions> = {}, selectionFlags?: { hidden: boolean; locked: boolean }) => {
  const none = () => undefined;
  return buildEditorCommands(
    { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: selected, canvasReady: true, tool: "select", selectionHasGroup: false, selectionFlags, surfaceUnavailable: { "bool-union": selected > 1 ? null : "no", "bool-release": "no", "mask-release": "no" } },
    {
      setTool: none, undo: none, redo: none, save: none, openHistory: none, openPalette: none, deleteSelection: none, zoomIn: none, zoomOut: none,
      fitPage: none, fitSelection: none, focusLayers: none, focusInspector: none, cut: none, selectAll: none, stack: none, surface: none, ...over,
    },
  );
};
const ids = (selected: number) => canvasMenuItems(commandsFor(selected), selected).map((item) => item.id);

describe("P2-B-02 the menu of the canvas", () => {
  it("offers what the selection can do, and what the page can do without one", () => {
    expect(ids(0)).toEqual(["paste", "paste-in-place", "select-all", "fit-page"]);
    expect(ids(1)).toEqual(expect.arrayContaining(["cut", "copy", "paste", "duplicate", "delete", "group"]));
    expect(ids(1)).toEqual(expect.arrayContaining(["stack-front", "stack-forward", "stack-backward", "stack-back"]));
    expect(ids(1)).not.toContain("bool-union");
    expect(ids(1)).not.toContain("ungroup");
    expect(ids(2)).toContain("bool-union");
  });

  it("over a layer leaves out what is about the page, and Delete stands alone at the end", () => {
    const items = canvasMenuItems(commandsFor(1, { pasteInPlace: () => undefined }), 1);
    expect(items.map((item) => item.id)).not.toEqual(expect.arrayContaining(["select-all"]));
    expect(items.map((item) => item.id)).not.toEqual(expect.arrayContaining(["paste-in-place"]));
    expect(items.at(-1)).toMatchObject({ id: "delete", danger: true, separatorBefore: true });
  });

  it("the four ways to join shapes share a row on a phone, under short names that are part of the full ones", () => {
    const items = canvasMenuItems(commandsFor(2, {}), 2).filter((item) => ["bool-union", "bool-subtract", "bool-intersect", "bool-xor"].includes(item.id));
    expect(items.map((item) => item.span)).toEqual(items.map(() => 1));
    const short = canvasMenuItems(commandsFor(2, { batchRename: () => undefined }), 2).filter((item) => item.shortLabel);
    expect(short.map((item) => item.id)).toEqual(expect.arrayContaining(["duplicate", "mask-make", "bool-union"]));
    for (const { label, shortLabel } of short) expect(label.toLowerCase()).toContain(shortLabel!.toLowerCase());
  });

  it("says what hiding and locking will do to the selected layers", () => {
    const labels = (flags?: { hidden: boolean; locked: boolean }) =>
      canvasMenuItems(commandsFor(1, { toggleFlag: () => undefined }, flags), 1).filter((item) => item.id.startsWith("toggle-")).map((item) => item.label);
    expect(labels({ hidden: false, locked: false })).toEqual(["Ukryj", "Zablokuj"]);
    expect(labels({ hidden: true, locked: true })).toEqual(["Pokaż", "Odblokuj"]);
    expect(labels()).toEqual(["Ukryj lub pokaż", "Zablokuj lub odblokuj"]);
  });

  it("opens at a point, runs a command and gives the keyboard back to the canvas; Escape only closes it", () => {
    const cut = vi.fn();
    const focusCanvas = vi.fn();
    const opener = React.createRef() as React.RefObject<OpenCanvasMenu | null>;
    render(<CanvasMenu opener={opener} commands={commandsFor(1, { cut })} selected={1} focusCanvas={focusCanvas} />);
    expect(screen.queryByRole("menu")).toBeNull();
    React.act(() => opener.current!({ x: 40, y: 50 }));
    expect(screen.getByRole("menu", { name: "Menu płótna" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Wytnij/ })).toHaveFocus();
    fireEvent.click(screen.getByRole("menuitem", { name: /Wytnij/ }));
    expect(cut).toHaveBeenCalledTimes(1);
    expect(focusCanvas).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
    React.act(() => opener.current!({ x: 40, y: 50 }));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(cut).toHaveBeenCalledTimes(1);
  });
});
