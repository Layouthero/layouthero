// The form that adds a model waits behind a button once one is saved. This opens it the way a person does, and leaves an open one open.
import type { Page } from "playwright";

export async function openAddModel(page: Page): Promise<void> {
  const form = page.getByTestId("add-model");
  await form.waitFor({ state: "attached" });
  if (!(await form.isVisible())) await page.getByTestId("local-model").getByRole("button", { name: /^(Dodaj model|Add a model)$/ }).click();
}
