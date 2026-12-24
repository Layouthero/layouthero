/** Inputs without text to edit: letters typed there are not a value. */
const CONTROLS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

interface GuardedKeyEvent {
  target: EventTarget | null;
  isComposing: boolean;
  keyCode: number;
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/** A place where text is typed: a field, a text area, the text on the canvas. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === "TEXTAREA") return true;
  if (target instanceof HTMLInputElement) return !CONTROLS.has(target.type);
  return target.closest("[data-inline-editor]") !== null || target.isContentEditable === true;
}

/**
 * Keys that stay with the control that has the focus. Text fields and IME keep native editing, with one exception:
 * in a field where nothing is typed (`data-idle`) undo and redo are those of the document, because the last edit
 * is already stored. A list, a box to tick, a slider and the colour picker keep the bare keys only.
 */
export function isIsolatedKeyEvent(event: GuardedKeyEvent): boolean {
  if (event.isComposing || event.keyCode === 229) return true;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  const command = Boolean(event.ctrlKey || event.metaKey) && !event.altKey;
  if (isTextEntry(target)) return !(command && target.dataset.idle !== undefined && /^[zy]$/i.test(event.key ?? ""));
  if (target.tagName === "INPUT" || target.tagName === "SELECT" || target.closest("[data-editor-popover]")) return !command;
  return false;
}
