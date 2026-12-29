// V5-F08: where the tool row has no room for the zoom tool, it must still show that the tool is on.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CommandError } from "@layouthero/core";
import { Design } from "./Design.tsx";
import { instantiateStarterKit } from "../kits/starterKits.ts";

async function missingWasm(): Promise<never> {
  throw new Error("no wasm in jsdom");
}

describe("the zoom tool in a narrow tool row", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes the place of the hand while it is on, so that a finger sees it and can leave it", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.startsWith("(max-width: 600px)"), addEventListener: () => undefined, removeEventListener: () => undefined }));
    const document = instantiateStarterKit("kit-saas", "Narrow");
    const refused = () => ({ ok: false, error: new CommandError("VALIDATION", "not used") }) as const;
    render(<Design document={document} pageId={document.manifest.pages[0]!.id.value} loadRenderer={missingWasm} onCommand={refused} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("no wasm in jsdom"));
    const row = screen.getByRole("group", { name: "Narzędzia i historia" });
    const names = () => [...row.querySelectorAll("button")].map((button) => button.getAttribute("title"));
    const before = names();
    expect(before.some((name) => name?.startsWith("Narzędzie powiększenia"))).toBe(false);
    fireEvent.keyDown(window.document.body, { key: "z", code: "KeyZ" });
    fireEvent.keyUp(window.document.body, { key: "z", code: "KeyZ" });
    const on = row.querySelector('button[title^="Narzędzie powiększenia"]')!;
    expect(on).toHaveAttribute("aria-pressed", "true");
    expect(names()).toHaveLength(before.length);
    // A second press puts it away.
    fireEvent.click(on);
    expect(names()).toEqual(before);
  });
});
