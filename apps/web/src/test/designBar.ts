// The menus of the Design bar, for tests in jsdom.
import { fireEvent, screen } from "@testing-library/react";
import { expect } from "vitest";

/** Chooses a command from the Project menu. */
export function fromProjectMenu(name: string | RegExp): void {
  const trigger = screen.getByRole("button", { name: /^(Projekt|Project)$/ });
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

/** Runs a command from the command palette. */
export function fromPalette(name: string | RegExp): void {
  fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
  fireEvent.click(screen.getByRole("option", { name }));
}

/** A switch of the View menu; opens the menu first when it is closed. */
export function viewSwitch(name: string | RegExp): HTMLElement {
  const trigger = screen.getByRole("button", { name: /^(Widok|View)$/ });
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
  // A closed panel has the same command at the edge of the canvas.
  const found = screen.getAllByRole("button", { name }).filter((button) => !button.classList.contains("lh-panel-back"));
  expect(found).toHaveLength(1);
  return found[0]!;
}
