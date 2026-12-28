// V5-F14: the slice tool came with a key, after people had chosen keys of their own.
import { describe, expect, it } from "vitest";
import { buildEditorCommands } from "./commands.ts";
import type { KeymapPreference } from "./keymap.ts";

const keysOf = (keymap: KeymapPreference) => {
  const commands = buildEditorCommands({ canEdit: true, selectionCount: 1, canvasReady: true } as never, {} as never, keymap);
  return (id: string) => commands.find((command) => command.id === id)!;
};

describe("the key of the slice tool", () => {
  it("is S", () => {
    expect(keysOf({ profile: "default", overrides: {} })("slice").shortcut).toBe("S");
  });

  it("gives way to a command the person had given S to", () => {
    const command = keysOf({ profile: "custom", overrides: { duplicate: "S" } });
    expect(command("duplicate").shortcut).toBe("S");
    expect(command("duplicate").shortcutConflict).toBe(false);
    expect(command("slice").shortcut).toBeNull();
  });
});
