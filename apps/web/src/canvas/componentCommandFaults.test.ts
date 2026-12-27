import { describe, expect, it } from "vitest";
import { createInstanceCommand } from "./componentCommand.ts";
import { buttonComponent, makeDsDoc } from "./dsUi.fixture.tsx";

// Whatever Insert answers when it fails is a sentence from en.ts/pl.ts, never a message of the core.
describe("createInstanceCommand refusals", () => {
  it("says an invalid variant in Polish, not the core's words", () => {
    const built = createInstanceCommand({
      document: makeDsDoc(),
      pageId: "page-1",
      componentId: "comp-btn",
      variant: { tone: "nope" },
    });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.message).toBe("Nieprawidłowy wariant komponentu.");
  });

  it("says an invalid override in Polish, not the core's words", () => {
    const built = createInstanceCommand({
      document: makeDsDoc(),
      pageId: "page-1",
      componentId: "comp-btn",
      overrides: { "btn-label.text.characters": 42 },
    });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.message).toBe("Nieprawidłowe nadpisanie w instancji komponentu.");
  });
});
