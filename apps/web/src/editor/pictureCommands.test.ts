import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildEditorCommands, commandForShortcut, matchEditorShortcut, type EditorCommandActions, type EditorCommandContext } from "./commands.ts";
import { canvasMenuItems } from "./CanvasMenu.tsx";
import { setLocale } from "../i18n/index.ts";

const context: EditorCommandContext = { canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false, selectionCount: 1, canvasReady: true, tool: "select" };
const noop = () => {};
const actions = (more: Partial<EditorCommandActions>): EditorCommandActions => ({
  setTool: noop, undo: noop, redo: noop, save: noop, openHistory: noop, openPalette: noop,
  deleteSelection: noop, zoomIn: noop, zoomOut: noop, fitPage: noop, fitSelection: noop,
  focusLayers: noop, focusInspector: noop, ...more,
});
const key = { key: "C", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false };

describe("V5-F14 picture commands", () => {
  beforeEach(() => setLocale("en"));

  it("copies the chosen layers as PNG with Mod+Shift+C", () => {
    const copyPng = vi.fn();
    const commands = buildEditorCommands(context, actions({ copyPng, exportPicture: noop }));
    expect(matchEditorShortcut(key)).toBe("Mod+Shift+C");
    const found = commandForShortcut(commands, "Mod+Shift+C");
    expect(found).toMatchObject({ id: "copy-png", label: "Copy as PNG", available: true });
    if (found && found !== "conflict") found.run();
    expect(copyPng).toHaveBeenCalledTimes(1);
    expect(commands.filter((command) => command.shortcutConflict)).toEqual([]);
  });

  it("needs a chosen layer, and works where nothing may be edited", () => {
    const all = actions({ copyPng: noop, exportPicture: noop });
    for (const id of ["copy-png", "export-picture"]) {
      const find = (ctx: EditorCommandContext) => buildEditorCommands(ctx, all).find((command) => command.id === id)!;
      expect(find({ ...context, selectionCount: 0 }).available).toBe(false);
      expect(find({ ...context, canEdit: false }).available).toBe(true);
    }
  });

  it("is in the menu of the canvas", () => {
    const commands = buildEditorCommands(context, actions({ copyPng: noop, exportPicture: noop }));
    const ids = canvasMenuItems(commands, 1).map((item) => item.id);
    expect(ids).toContain("copy-png");
    expect(ids).toContain("export-picture");
  });

  it("copies them as SVG code from the menu of the canvas", () => {
    const copySvg = vi.fn();
    const commands = buildEditorCommands(context, actions({ copyPng: noop, copySvg, exportPicture: noop }));
    const ids = canvasMenuItems(commands, 1).map((item) => item.id);
    expect(ids.slice(ids.indexOf("copy-png"), ids.indexOf("copy-png") + 3)).toEqual(["copy-png", "copy-svg", "export-picture"]);
    commands.find((command) => command.id === "copy-svg")!.run();
    expect(copySvg).toHaveBeenCalledTimes(1);
  });

  it("is left out where the editor cannot do it", () => {
    expect(buildEditorCommands(context, actions({})).filter((command) => command.id === "copy-png" || command.id === "export-picture")).toEqual([]);
  });
});
