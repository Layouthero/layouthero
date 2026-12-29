import { translateNow } from "../i18n/index.ts";
import { commandForShortcut, formatShortcut, type EditorCommand } from "./commands.ts";
import { isIsolatedKeyEvent, isTextEntry } from "./inputGuard.ts";
import { eventToCombo, isDialogContext, isWidgetLocalKey } from "./keymap.ts";

/**
 * UX09: the one place a keydown becomes a registry command.
 *
 * Precedence (first match wins, the key is then left alone): text inputs and the inline text
 * editor, IME composition, dialogs, composite widgets that own the key (layer tree L/H/arrows).
 * Then: unavailable commands never run (read-only views report instead of writing); key-repeat
 * only re-fires commands marked repeatable; the repeats of a held nudge are applied together on keyup,
 * in the undo step of its first press.
 */
export interface KeyDispatcherOptions {
  getCommands: () => readonly EditorCommand[];
  /** Applies the summed repeats of a held move key; they belong to the undo step of the press. */
  applyNudge: (dx: number, dy: number) => void;
  /** The same for a held resize key. */
  applyResize?: (dw: number, dh: number) => void;
  notify: (message: string) => void;
  isSuspended?: () => boolean;
  /** The components view is open: canvas keys must not reach layers a person cannot see. */
  viewOpen?: () => boolean;
  /**
   * A110: a digit where layers are selected. Returns true when it was taken as their opacity; otherwise the key keeps
   * the command it has.
   */
  typeDigit?: (digit: number, repeat: boolean) => boolean;
  /** Restrict to these command ids (viewport fallback without editor chrome). */
  only?: ReadonlySet<string>;
}

export interface KeyDispatcher {
  /** Returns true when the event was consumed by a command. */
  onKeyDown: (event: KeyboardEvent) => boolean;
  onKeyUp: (event: KeyboardEvent) => void;
  flush: () => void;
}

export function createKeyDispatcher(options: KeyDispatcherOptions): KeyDispatcher {
  type Held = { apply: (x: number, y: number) => void; x: number; y: number };
  let pending: Held | null = null;

  const flush = () => {
    if (!pending) return;
    const { apply, x, y } = pending;
    pending = null;
    if ((x !== 0 || y !== 0) && !options.viewOpen?.()) apply(x, y);
  };

  /** What a move or resize key adds to what is waiting, or null for any other command. */
  const heldStep = (command: EditorCommand): Held | null => {
    if (command.nudge) return { apply: options.applyNudge, x: command.nudge.dx, y: command.nudge.dy };
    if (command.resize && options.applyResize) return { apply: options.applyResize, x: command.resize.dw, y: command.resize.dh };
    return null;
  };
  const sum = (a: number, b: number) => Math.round((a + b) * 1e6) / 1e6;
  const add = (step: Held) => {
    if (pending && pending.apply !== step.apply) flush();
    pending = { apply: step.apply, x: sum(pending?.x ?? 0, step.x), y: sum(pending?.y ?? 0, step.y) };
  };

  /** What still works while the components view is open: history, the command list, layout, help, save. */
  const VIEW_OPEN_ALLOWED = new Set([
    "undo", "redo", "save", "palette", "history",
    "toggle-left-panel", "toggle-right-panel", "toggle-focus", "reset-layout",
  ]);
  const viewOpen = () => options.viewOpen?.() ?? false;

  /**
   * Save works from every field, else the browser offers to save its page. What is typed is part of what is saved:
   * a field stores it when it loses the focus; the text on the canvas stores it itself and stays open.
   */
  const saveFromField = (event: KeyboardEvent): boolean => {
    if (event.isComposing || !(event.ctrlKey || event.metaKey) || !isTextEntry(event.target)) return false;
    const combo = eventToCombo(event);
    const save = () => {
      const found = combo ? commandForShortcut(options.getCommands(), combo) : null;
      return found && found !== "conflict" && found.id === "save" ? found : null;
    };
    if (!save()) return false;
    event.preventDefault();
    if (event.repeat) return true;
    const field = event.target as HTMLElement;
    if (!field.closest("[data-inline-editor]")) {
      field.blur();
      field.focus();
    }
    // After the stored text has reached the commands: until then the project may count as saved.
    setTimeout(() => {
      const found = save();
      if (found?.available) found.run();
    }, 0);
    return true;
  };

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (options.isSuspended?.()) return false;
    if (isDialogContext(event.target)) return false;
    if (saveFromField(event)) return true;
    if (isIsolatedKeyEvent(event)) return false;
    if (isWidgetLocalKey(event)) return false;
    const combo = eventToCombo(event);
    if (!combo) return false;
    const found = commandForShortcut(options.getCommands(), combo);
    if (viewOpen() && found !== "conflict" && !VIEW_OPEN_ALLOWED.has(found?.id ?? "")) return false;
    // A digit is opacity only where the person has not given it another command.
    const free = !found || (found !== "conflict" && found.id.startsWith("preview-"));
    const plain = !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey);
    if (!viewOpen() && free && plain && /^[0-9]$/.test(event.key) && options.typeDigit?.(Number(event.key), event.repeat)) {
      event.preventDefault();
      return true;
    }
    if (!found) return false;
    if (options.only && found !== "conflict" && !options.only.has(found.id)) return false;
    const bare = !(event.ctrlKey || event.metaKey);
    if (found === "conflict") {
      event.preventDefault();
      options.notify(translateNow("command.shortcutConflict", { combo: formatShortcut(combo) ?? combo }));
      return true;
    }
    if (!found.available) {
      // Bare keys are silent when they cannot run (no selection, read-only); Mod combos explain why.
      // So are the resize keys: with nothing to resize, Cmd and an arrow stay Back, Forward and scrolling.
      if (bare || found.resize) return false;
      event.preventDefault();
      options.notify(found.unavailableReason ?? translateNow("command.unavailable"));
      return true;
    }
    // A control that has taken Cmd or Ctrl and an arrow (a slider, tabs, a menu) has acted on it: once is enough.
    if (found.resize && event.defaultPrevented) return false;
    // Let the native paste event reach the clipboard handler (it carries images/files).
    if (found.id === "paste") return false;
    event.preventDefault();
    const step = heldStep(found);
    if (event.repeat) {
      if (step) {
        add(step);
        return true;
      }
      if (!found.repeatable) return true;
    } else {
      // A Mac sends no keyup for an arrow while Cmd is held, so what was repeated can still be waiting. It goes with
      // the press before; this press is a step of its own.
      flush();
    }
    found.run();
    return true;
  };

  const onKeyUp = () => flush();

  return { onKeyDown, onKeyUp, flush };
}
