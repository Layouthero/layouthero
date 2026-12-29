/** V5-F08: the keys this release takes may already do something else for a person who chose them. */
import { describe, expect, it } from "vitest";
import { buildEditorCommands, commandForShortcut, type EditorCommandActions, type EditorCommandContext } from "./commands.ts";
import { resolveBinding, sanitizeKeymap } from "./keymap.ts";

const actions = { setTool: () => {}, showFrame: () => {}, zoomTo: () => {}, resize: () => {}, duplicate: () => {}, nudge: () => {} } as unknown as EditorCommandActions;
const context = { canEdit: true, canvasReady: true, selectionCount: 1 } as unknown as EditorCommandContext;

describe("a key a person had given to a command of their own choice", () => {
  it.each([
    ["N", "rect", "next-frame"],
    ["Shift+N", "ellipse", "previous-frame"],
    ["Z", "line", "zoom-tool"],
    ["Mod+ArrowUp", "duplicate", "resize-shorter"],
    ["Mod+Shift+ArrowRight", "text", "resize-wider-big"],
  ])("stays theirs: %s for %s", (combo, theirs, taken) => {
    const keymap = sanitizeKeymap({ profile: "custom", overrides: { [theirs]: combo } });
    const found = commandForShortcut(buildEditorCommands(context, actions, keymap), combo);
    expect(found === "conflict" ? found : found?.id).toBe(theirs);
    // The lists of keys show the newer command without one, so another can be chosen.
    expect(resolveBinding(taken, combo, keymap)).toBeNull();
  });

  it("is the newer command's again when the person lets it go", () => {
    const keymap = sanitizeKeymap({ profile: "custom", overrides: { rect: "R" } });
    const found = commandForShortcut(buildEditorCommands(context, actions, keymap), "N");
    expect(found === "conflict" ? found : found?.id).toBe("next-frame");
  });
});
