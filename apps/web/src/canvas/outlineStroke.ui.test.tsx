import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { buildEditorCommands } from "../editor/commands.ts";

describe("outline stroke and flatten commands", () => {
  it("lists Outline stroke and Flatten with no shortcut", () => {
    const commands = buildEditorCommands(
      {
        canEdit: true,
        selectionCount: 1,
        surfaceUnavailable: { "outline-stroke": null, flatten: "The layer has no stroke to outline." },
      } as never,
      { surface: () => {} } as never,
    );
    const outline = commands.find((command) => command.id === "outline-stroke");
    const flatten = commands.find((command) => command.id === "flatten");
    expect(["Outline stroke", "Zamień obrys na kształt"]).toContain(outline?.label);
    expect(outline?.shortcut).toBeNull();
    expect(["Flatten", "Spłaszcz"]).toContain(flatten?.label);
    expect(flatten?.shortcut).toBeNull();
    expect(flatten?.available).toBe(false);
    expect(flatten?.unavailableReason).toBe("The layer has no stroke to outline.");
  });
});
