import { fromProjectMenu } from "../test/designBar.ts";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ApplyResult, type CommandResult } from "@layouthero/core";
import { Design } from "./Design";
import { instantiateStarterKit } from "../kits/starterKits";

describe("Asset browser → Import asset", () => {
  it("shows the import wizard alone (never under the asset drawer) and returns focus to the menu it was opened from", async () => {
    const document = instantiateStarterKit("kit-saas", "Import z zasobów");
    render(
      <Design
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        onCommand={() => ({ ok: true, value: { revision: 1, changed_ids: [], undo_ref: 0 } }) as CommandResult<ApplyResult>}
        loadRenderer={() => new Promise(() => undefined)}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Projekt" });
    fromProjectMenu("Zasoby…");
    const browser = screen.getByRole("dialog", { name: "Przeglądarka zasobów" });

    fireEvent.click(within(browser).getAllByRole("button", { name: "Importuj zasób" })[0]!);

    const wizard = await screen.findByRole("dialog", { name: "Importuj plik" });
    // Two open modal drawers would stack and cover the wizard's confirm button.
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.queryByRole("dialog", { name: "Przeglądarka zasobów" })).not.toBeInTheDocument();
    await waitFor(() => expect(wizard.contains(window.document.activeElement)).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "Zamknij: Importuj plik" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(window.document.activeElement).toBe(trigger));
  });
});
