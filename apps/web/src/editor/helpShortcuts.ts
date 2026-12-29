import type { MessageKey } from "../i18n/pl.ts";
import { formatShortcut } from "./commands.ts";

/** The first shortcuts for a new person, as the starter materials show them. Help has them all, with the person's own changes. */
export const START_SHORTCUTS = [
  { label: "help.shortcut.selectTool", shortcut: "V" },
  { label: "help.shortcut.frame", shortcut: "F" },
  { label: "help.shortcut.rect", shortcut: "R" },
  { label: "help.shortcut.ellipse", shortcut: "O" },
  { label: "help.shortcut.line", shortcut: "L" },
  { label: "help.shortcut.text", shortcut: "T" },
  { label: "help.shortcut.hand", shortcut: "H" },
  { label: "help.shortcut.pen", shortcut: "P" },
  { label: "help.shortcut.undo", shortcut: "Mod+Z" },
  { label: "help.shortcut.palette", shortcut: "Mod+K" },
] as const satisfies readonly { label: MessageKey; shortcut: string }[];

/** What the mouse does on the canvas with a key held, and the keys that go through the layers. They have no command, so nothing else names them. */
export const CANVAS_GESTURES = ["pan", "zoom", "add", "inside", "under", "copy", "axis", "ratio", "centre", "measure", "editText", "enter", "leave", "nudge", "resize", "opacity"] as const;

/** The signs of the held keys on this computer, for the sentences of `CANVAS_GESTURES`. */
export function heldKeys(): { mod: string; alt: string; shift: string } {
  return { mod: formatShortcut("Mod")!, alt: formatShortcut("Alt")!, shift: formatShortcut("Shift")! };
}
