// The menus of the Design bar, for tests in a real browser.
import type { Locator, Page } from "playwright";

/** On a phone the bar has one menu for everything but the panels, the preview and the export. */
const MORE = /^(Więcej działań|More actions)$/;

/** The button of the Project menu in the Design bar, or of the one menu of a phone. */
export const projectMenuButton = (page: Page): Locator =>
  page.locator(".lh-design-bar").getByRole("button", { name: new RegExp(`^(Projekt|Project)(: |$)|${MORE.source}`) });

/** Chooses a command from the Project menu of the Design bar. */
export async function fromProjectMenu(page: Page, name: string | RegExp): Promise<void> {
  await projectMenuButton(page).click();
  await page.getByRole("menuitem", { name }).click();
}

/** The button of the menu on the row of the open page. */
export const pageMenuButton = (page: Page): Locator => page.getByRole("button", { name: /^(Akcje strony|Page actions)$/ });

/** Chooses a command from the menu of the open page. A desktop menu names the key after the command. */
export async function fromPageMenu(page: Page, command: string): Promise<void> {
  await pageMenuButton(page).click();
  // Not "Delete pages…" for "Delete page".
  await page.getByRole("menuitem", { name: new RegExp(`^${command}(?!s)`) }).click();
}

/** Runs a command from the command palette. */
export async function fromPalette(page: Page, name: string | RegExp): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name }).first().click();
}

/** Presses the button of the assistant, or its entry in the menu of a phone. */
export async function openAssistant(page: Page): Promise<void> {
  const name = /^(Asystent AI|AI assistant)$/;
  await page.locator(".lh-design-bar").first().waitFor();
  const bar = page.locator(".lh-design-bar");
  if (await bar.getByRole("button", { name: MORE }).isVisible()) await fromProjectMenu(page, name);
  else await bar.getByRole("button", { name }).click();
}

/** Opens the View menu when it is closed and finds one of its switches (of the window or of the canvas). */
export async function viewSwitch(page: Page, name: string | RegExp): Promise<Locator> {
  if (!(await page.locator(".lh-view-menu").isVisible())) {
    const trigger = page.locator(".lh-design-bar").getByRole("button", { name: /^(Widok|View)$/ });
    if (await page.locator(".lh-design-bar").getByRole("button", { name: MORE }).isVisible()) await fromProjectMenu(page, /^(Widok|View)$/);
    else await trigger.click();
  }
  return page.locator(".lh-view-menu, .lh-canvas-toolbar").getByRole("button", { name });
}

/** Uses one switch of the View menu and closes the menu, so that it does not lie over the canvas. */
export async function toggleView(page: Page, name: string | RegExp): Promise<void> {
  await (await viewSwitch(page, name)).click();
  await closeViewMenu(page);
}

export async function closeViewMenu(page: Page): Promise<void> {
  // Focus mode takes the bar away, and the menu with it.
  if (!(await page.locator(".lh-view-menu").isVisible())) return;
  const trigger = page.locator(".lh-design-bar").getByRole("button", { name: /^(Widok|View)$/ });
  if (await trigger.isVisible()) await trigger.click();
  // Only where a phone has the other menu: with the bar gone, Escape would end the focus mode.
  else if (await page.locator(".lh-design-bar").getByRole("button", { name: MORE }).isVisible()) await page.keyboard.press("Escape");
}
