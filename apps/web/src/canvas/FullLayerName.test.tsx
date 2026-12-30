// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { FullLayerName } from "./FullLayerName.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Tree({ stored, shown }: { stored: string; shown: string }) {
  const tree = React.useRef<HTMLDivElement>(null);
  return (
    <div ref={tree} role="tree" tabIndex={0}>
      <div id="row">
        <span data-layer-name={stored}>{shown}</span>
      </div>
      <FullLayerName tree={tree} rowId="row" />
    </div>
  );
}

async function pill(stored: string, shown: string): Promise<string | null> {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(60);
  render(<Tree stored={stored} shown={shown} />);
  const tree = screen.getByRole("tree");
  await act(async () => {
    tree.focus();
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    window.dispatchEvent(new Event("resize"));
  });
  return screen.getByTestId("full-layer-name").textContent;
}

describe("the full name over a narrow row", () => {
  it("shows a long name whole", async () => {
    expect(await pill("A headline that is much too long", "A headline that is much too long")).toBe("A headline that is much too long");
  });

  it("shows the words of the row for a layer without a name, never an empty label", async () => {
    expect(await pill("", "Unnamed layer")).toBe("Unnamed layer");
  });
});
