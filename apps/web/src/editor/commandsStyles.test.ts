// V5-F11 (0.4.10): Save as style and Reset to text style are commands in the list, without a default key.
import { describe, expect, it, vi } from "vitest";
import { buildEditorCommands, type EditorCommandActions, type EditorCommandContext } from "./commands.ts";

const ctx = (over: Partial<EditorCommandContext> = {}): EditorCommandContext => ({
  canEdit: true, canUndo: false, canRedo: false, dirty: false, saving: false,
  selectionCount: 1, canvasReady: true, tool: "select", ...over,
});

function withStyleActions() {
  const saveAsStyle = vi.fn();
  const resetToTextStyle = vi.fn();
  const actions = { setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(), save: vi.fn(), openHistory: vi.fn(), openPalette: vi.fn(), deleteSelection: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fitPage: vi.fn(), fitSelection: vi.fn(), focusLayers: vi.fn(), focusInspector: vi.fn(), saveAsStyle, resetToTextStyle } as unknown as EditorCommandActions;
  return { actions, saveAsStyle, resetToTextStyle };
}

describe("style commands", () => {
  it("lists Save as style and Reset to text style, both without a default key", () => {
    const { actions } = withStyleActions();
    const commands = buildEditorCommands(ctx(), actions);
    for (const id of ["save-as-style", "reset-to-text-style"]) {
      const command = commands.find((item) => item.id === id)!;
      expect(command, id).toBeTruthy();
      expect(command.shortcut).toBeNull();
      expect(command.defaultShortcut).toBeNull();
      expect(command.available).toBe(true);
    }
  });

  it("runs the supplied actions", () => {
    const { actions, saveAsStyle, resetToTextStyle } = withStyleActions();
    const commands = buildEditorCommands(ctx(), actions);
    commands.find((item) => item.id === "save-as-style")!.run();
    commands.find((item) => item.id === "reset-to-text-style")!.run();
    expect(saveAsStyle).toHaveBeenCalledTimes(1);
    expect(resetToTextStyle).toHaveBeenCalledTimes(1);
  });

  it("is unavailable with no selection, with several layers, or when not editing", () => {
    const { actions } = withStyleActions();
    for (const over of [{ selectionCount: 0 }, { selectionCount: 2 }, { canEdit: false }]) {
      const commands = buildEditorCommands(ctx(over), actions);
      expect(commands.find((item) => item.id === "save-as-style")!.available).toBe(false);
      expect(commands.find((item) => item.id === "reset-to-text-style")!.available).toBe(false);
    }
  });

  it("reset is unavailable with a reason when the layer is not a text, is locked, or stands in an instance", () => {
    const { actions } = withStyleActions();
    const reset = (over: Partial<EditorCommandContext>) => buildEditorCommands(ctx(over), actions).find((item) => item.id === "reset-to-text-style")!;
    expect(reset({ selectionIsText: false }).available).toBe(false);
    expect(reset({ selectionIsText: false }).unavailableReason).toMatch(/text|tekstu/i);
    expect(reset({ selectionIsText: true, selectionIsLocked: true }).available).toBe(false);
    expect(reset({ selectionIsText: true, selectionIsLocked: true }).unavailableReason).toMatch(/locked|zablokowana/i);
    expect(reset({ selectionIsText: true, selectionInsideInstance: true }).available).toBe(false);
    expect(reset({ selectionIsText: true, selectionInsideInstance: true }).unavailableReason).toMatch(/instance|instancji/i);
    // Save as style does not care about those three: a locked rectangle still saves.
    expect(buildEditorCommands(ctx({ selectionIsText: false, selectionIsLocked: true }), actions).find((item) => item.id === "save-as-style")!.available).toBe(true);
  });

  it("is hidden when the host supplies no action", () => {
    const actions = { setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(), save: vi.fn(), openHistory: vi.fn(), openPalette: vi.fn(), deleteSelection: vi.fn(), zoomIn: vi.fn(), zoomOut: vi.fn(), fitPage: vi.fn(), fitSelection: vi.fn(), focusLayers: vi.fn(), focusInspector: vi.fn() } as unknown as EditorCommandActions;
    const commands = buildEditorCommands(ctx(), actions);
    expect(commands.find((item) => item.id === "save-as-style")).toBeUndefined();
    expect(commands.find((item) => item.id === "reset-to-text-style")).toBeUndefined();
  });
});
