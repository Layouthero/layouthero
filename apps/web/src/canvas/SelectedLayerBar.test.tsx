import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SelectedLayerBar } from "./SelectedLayerBar.tsx";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

describe("what is chosen, on a phone", () => {
  const page = makeSurfaceDocument([makeSurfaceNode("r1", { name: "Karta" }), makeSurfaceNode("r2")]).manifest.pages[0]!;

  it("names the layer with its size and opens its properties", () => {
    const onOpen = vi.fn();
    const { rerender } = render(<SelectedLayerBar page={page} selection={["r1"]} projectedNodes={null} onOpen={onOpen} />);
    const bar = screen.getByRole("group", { name: "Zaznaczona warstwa" });
    const { width, height } = page.nodes[0]!.geometry;
    expect(bar).toHaveTextContent(`Karta${width} × ${height}`);
    fireEvent.click(screen.getByRole("button", { name: "Właściwości" }));
    expect(onOpen).toHaveBeenCalledOnce();
    rerender(<SelectedLayerBar page={page} selection={["r1", "r2"]} projectedNodes={null} onOpen={onOpen} />);
    expect(bar).toHaveTextContent("Zaznaczone warstwy: 2.");
    // Nothing is chosen, or the chosen layer has just been deleted.
    for (const selection of [[], ["gone"]]) {
      rerender(<SelectedLayerBar page={page} selection={selection} projectedNodes={null} onOpen={onOpen} />);
      expect(screen.queryByRole("group")).toBeNull();
    }
  });
});
