// V5-F11: the selection commands in the command list and on their keys.
import { describe, expect, it, vi } from "vitest";
import { buildEditorCommands, type EditorCommandActions, type EditorCommandContext } from "./commands.ts";
import { createKeyDispatcher } from "./keyDispatch.ts";
import { keymapGroup } from "./keymapGroups.ts";
import { DEFAULT_KEYMAP, reservedKind, selectProfile, type KeymapPreference } from "./keymap.ts";
import { SELECTION_COMMANDS } from "./selectionCommands.ts";

const context: EditorCommandContext = {
  canEdit: true, canUndo: true, canRedo: true, dirty: true, saving: false, selectionCount: 1, canvasReady: true, tool: "select",
};
const KEYMAPS: [string, KeymapPreference][] = [["default", DEFAULT_KEYMAP], ["figma", selectProfile("figma")], ["sketch", selectProfile("sketch")]];
const actions = () => ({ select: vi.fn(), selectAll: vi.fn(), setTool: vi.fn() }) satisfies Partial<EditorCommandActions>;
const build = (ctx = context, keymap = DEFAULT_KEYMAP, done: Partial<EditorCommandActions> = actions()) =>
  buildEditorCommands(ctx, done as unknown as EditorCommandActions, keymap);

function press(init: KeyboardEventInit, over: Partial<EditorCommandContext> = {}, target?: HTMLElement) {
  const done = actions();
  const commands = build({ ...context, ...over }, DEFAULT_KEYMAP, done);
  const dispatcher = createKeyDispatcher({ getCommands: () => commands, applyNudge: vi.fn(), notify: vi.fn() });
  const event = new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init });
  if (target) Object.defineProperty(event, "target", { value: target });
  dispatcher.onKeyDown(event);
  return done.select.mock.calls.map(([id]) => id);
}

describe("V5-F11 selection commands", () => {
  it("are all in the command list, in the group of editing", () => {
    const ids = build().map((command) => command.id);
    for (const command of SELECTION_COMMANDS) {
      expect(ids, command.id).toContain(command.id);
      expect(keymapGroup(command.id), command.id).toBe("edit");
    }
  });

  it.each(KEYMAPS)("take no key that another command or the browser has, with the %s keys", (_, keymap) => {
    const commands = build(context, keymap);
    expect(commands.filter((command) => command.shortcutConflict).map((command) => command.id)).toEqual([]);
    for (const spec of SELECTION_COMMANDS) {
      const command = commands.find((item) => item.id === spec.id)!;
      expect(command.shortcut, spec.id).toBe(spec.shortcut);
      if (command.shortcut === null) continue;
      expect(reservedKind(command.shortcut), spec.id).toBeNull();
      expect(commands.filter((item) => item.shortcut === command.shortcut).map((item) => item.id)).toEqual([spec.id]);
    }
  });

  it("keeps Insert component and Invert selection on separate default shortcuts", () => {
    const commands = build(context, DEFAULT_KEYMAP, { ...actions(), insertComponent: vi.fn() });
    const insert = commands.find((command) => command.id === "insert-component");
    const invert = commands.find((command) => command.id === "select-invert");
    expect(insert).toMatchObject({ shortcut: "Shift+I", shortcutConflict: false });
    expect(invert).toMatchObject({ shortcut: "Alt+Shift+I", shortcutConflict: false });
  });

  it.each(KEYMAPS)("bind Show only selection to a key of its own, with the %s keys", (_, keymap) => {
    const commands = buildEditorCommands(context, { ...actions(), showOnly: vi.fn() } as unknown as EditorCommandActions, keymap);
    const command = commands.find((item) => item.id === "show-only")!;
    expect([command.shortcut, command.shortcutConflict, keymapGroup(command.id)]).toEqual(["Shift+F", false, "view"]);
    expect(commands.filter((item) => item.shortcut === "Shift+F")).toHaveLength(1);
    expect(reservedKind("Shift+F")).toBeNull();
  });

  it.each([["Shift+F", "show-only"], ["Alt+Shift+I", "select-invert"], ["Shift+M", "select-matching"], [".", "select-next"], [",", "select-previous"]])(
    "leave %s to the command a person had given it before",
    (combo, newcomer) => {
      const keymap: KeymapPreference = { profile: "custom", overrides: { "zoom-in": combo } };
      const commands = buildEditorCommands(context, { ...actions(), showOnly: vi.fn() } as unknown as EditorCommandActions, keymap);
      expect(commands.filter((command) => command.shortcutConflict)).toEqual([]);
      expect(commands.filter((command) => command.shortcut === combo).map((command) => command.id)).toEqual(["zoom-in"]);
      expect(commands.find((command) => command.id === newcomer)!.shortcut).toBeNull();
    },
  );

  it("names the way out while only a part is shown, also with nothing chosen", () => {
    const only = (over: Partial<EditorCommandContext>) =>
      buildEditorCommands({ ...context, ...over }, { ...actions(), showOnly: vi.fn() } as unknown as EditorCommandActions).find((item) => item.id === "show-only")!;
    expect(only({ selectionCount: 0 }).available).toBe(false);
    expect(only({ selectionCount: 0, showingOnly: true })).toMatchObject({ available: true, label: only({ showingOnly: true }).label });
    expect(only({ showingOnly: true }).label).not.toBe(only({}).label);
  });

  it("show a key that another part handles without binding it", () => {
    const commands = build();
    for (const id of ["select-parent", "select-children", "select-siblings"]) {
      const command = commands.find((item) => item.id === id)!;
      expect([command.shortcut, command.rebindable], id).toEqual([null, false]);
      expect(command.keyHint, id).toBeTruthy();
    }
  });

  it("run from their keys", () => {
    expect(press({ key: ".", code: "Period" })).toEqual(["select-next"]);
    expect(press({ key: ",", code: "Comma" })).toEqual(["select-previous"]);
    expect(press({ key: "I", code: "KeyI", shiftKey: true, altKey: true })).toEqual(["select-invert"]);
    expect(press({ key: "M", code: "KeyM", shiftKey: true })).toEqual(["select-matching"]);
  });

  it("leave the keys to a field that is typed in", () => {
    const field = document.body.appendChild(document.createElement("input"));
    expect(press({ key: ".", code: "Period" }, {}, field)).toEqual([]);
    expect(press({ key: "M", code: "KeyM", shiftKey: true }, {}, field)).toEqual([]);
    field.remove();
  });

  it("that start from a chosen layer do nothing without one", () => {
    expect(press({ key: ".", code: "Period" }, { selectionCount: 0 })).toEqual([]);
    expect(press({ key: "I", code: "KeyI", shiftKey: true, altKey: true }, { selectionCount: 0 })).toEqual(["select-invert"]);
    const commands = build({ ...context, selectionCount: 0 });
    for (const spec of SELECTION_COMMANDS) {
      expect(commands.find((item) => item.id === spec.id)!.available, spec.id).toBe(!spec.needsSelection);
    }
  });
});
