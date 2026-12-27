/**
 * An answer that arrives while a letter goes into a field (such as the free space after a save) can ask React for a
 * redraw. If that redraw comes after the letter is in the field and before React has read it, the field is drawn with
 * its old value and the letter is gone. The browser runs what is waiting after any listener returns, so a listener for
 * the moment before the letter lets the redraw happen first.
 */
export function redrawBeforeLetters(target: Window = window): void {
  target.addEventListener("beforeinput", () => undefined, true);
}
