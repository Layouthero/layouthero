// What the checks of the eighth assessment share.
import type { Page } from "playwright";

/** The window as the assessor had it: without the tutorial of a first run and the closeable warning about the storage. */
export async function quiet(page: Page): Promise<void> {
  for (const part of [page.getByTestId("storage-warning").locator(".lh-storage-notice-close"), page.locator(".lh-tutorial").getByRole("button", { name: /samouczek|tutorial|Zamknij|Close/i })]) {
    if (await part.first().isVisible().catch(() => false)) await part.first().click();
  }
}
