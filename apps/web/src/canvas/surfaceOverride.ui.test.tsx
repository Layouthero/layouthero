// 0.3.6: SurfaceInspector in override mode writes whole lists back as instance overrides.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import * as React from "react";
import { SurfaceInspector } from "./SurfaceInspector.tsx";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const node = makeSurfaceNode("box", {
  surface: {
    fills: [{ id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 10, g: 20, b: 30, a: 255 } } }],
    shadows: [{ id: "shadow-1", visible: true, kind: "outer", offset_x: 0, offset_y: 4, blur: 8, spread: 0, color: { r: 0, g: 0, b: 0, a: 64 } }],
  },
});

describe("SurfaceInspector override mode", () => {
  it("removing a fill writes the empty list once", () => {
    const setList = vi.fn();
    render(
      <SurfaceInspector
        document={makeSurfaceDocument([node])}
        node={node}
        disabled={false}
        apply={() => true}
        onError={() => {}}
        override={{ setList }}
      />,
    );
    expect(screen.queryByText("Narożniki")).toBeNull();
    // Removing the fill writes the empty list, exactly once.
    screen.getByLabelText("Wypełnienie 1: usuń").click();
    expect(setList).toHaveBeenCalledTimes(1);
    expect(setList).toHaveBeenCalledWith("fills", []);
  });
});
