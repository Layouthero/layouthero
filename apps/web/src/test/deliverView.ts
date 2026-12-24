import { fireEvent } from "@testing-library/react";

/** Deliver shows one part at a time: opens the one with this heading from the menu, as a person does. */
export function openDeliverPart(part: "export" | "diagnostics" | "preview" | "code" | "export-areas"): void {
  const item = document.querySelector<HTMLElement>(`.lh-subnav-item[data-target="deliver-${part}-heading"]`);
  if (!item) throw new Error(`Deliver has no part ${part} in its menu`);
  fireEvent.click(item);
}
